import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

async function load(file, modules) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require: (id) => modules[id] ?? {}, console: { log() {}, error() {}, warn() {} }, Error, URL, Response, Request, Map, Set });
  return exports;
}

const NextResponse = { json: (body, options) => ({ body, status: options?.status ?? 200 }) };

function adminModule({ userId = 'member', error = null } = {}) {
  return load('../lib/admin.ts', {
    'server-only': {},
    '@/lib/auth-helpers': { requireAuth: async () => { if (!userId) throw new Error('Unauthorized'); return { id: userId }; } },
    '@/lib/supabase/service': { createServiceClient: () => ({
      from(table) {
        assert.equal(table, 'admin_users');
        let wanted;
        return {
          select() { return this; },
          eq(_column, value) { wanted = value; return this; },
          maybeSingle: async () => ({ data: !error && wanted === 'admin' ? { user_id: wanted } : null, error }),
        };
      },
    }) },
  });
}

test('only accounts in admin_users are admins', async () => {
  const { isAdmin } = await adminModule();
  assert.equal(await isAdmin('admin'), true);
  assert.equal(await isAdmin('member'), false);
  assert.equal(await isAdmin(null), false);
});

test('requireAdmin rejects other accounts and lookup failures', async () => {
  await assert.rejects((await adminModule()).requireAdmin(), /admin access required/);
  await assert.rejects((await adminModule({ userId: 'admin', error: { message: 'down' } })).requireAdmin(), /Failed to check/);
  assert.equal((await (await adminModule({ userId: 'admin' })).requireAdmin()).id, 'admin');
});

async function deleteReview(viewer, author) {
  const deleted = [];
  const query = { delete() { return this; }, eq(column, value) { deleted.push([column, value]); return this; }, then(resolve) { resolve({ error: null }); } };
  const route = await load('../app/api/reviews/[eventId]/route.ts', {
    'next/server': { NextResponse },
    '@/lib/auth-helpers': { requireAuth: async () => ({ id: viewer }) },
    '@/lib/admin': { requireAdmin: async () => { if (viewer !== 'admin') throw new Error('Unauthorized - admin access required'); } },
    '@/lib/supabase/server': { createClient: async () => ({ from: () => query }) },
  });
  const response = await route.DELETE({ url: `https://example.test/api/reviews/42?userId=${author}` }, { params: Promise.resolve({ eventId: '42' }) });
  return { status: response.status, deleted: deleted.length };
}

test('authors can delete their own review and only admins can delete others', async () => {
  assert.deepEqual(await deleteReview('member', 'member'), { status: 200, deleted: 2 });
  assert.deepEqual(await deleteReview('member', 'other'), { status: 401, deleted: 0 });
  assert.deepEqual(await deleteReview('admin', 'other'), { status: 200, deleted: 2 });
});

test('the approval log is limited to admins', async () => {
  const load3 = (file) => load(file, {
    'next/server': { NextResponse },
    '@/lib/auth-helpers': { requireAuth: async () => ({ id: 'member' }) },
    '@/lib/approval-admin': { requireApprovalAdmin: async () => { throw new Error('Unauthorized - approval admin access required'); } },
  });
  const request = { url: 'https://example.test', json: async () => ({ eventId: '42' }) };
  const approve = await load3('../app/api/approval-log/exclude-event/route.ts');
  const pending = await load3('../app/api/approval-log/pending-events/route.ts');
  const entities = await load3('../app/api/approval-log/pending-entities/route.ts');
  const edits = await load3('../app/api/approval-log/edit-requests/route.ts');
  const responses = await Promise.all([
    approve.POST(request), approve.DELETE(request), pending.GET(), pending.DELETE(request),
    entities.GET(), entities.PATCH(request), edits.GET(), edits.PATCH(request),
  ]);
  assert.deepEqual(responses.map((response) => response.status), Array(8).fill(401));
});

test('approving a party gives its submitter points from the server', async () => {
  const awards = [];
  const client = {
    rpc: async () => ({ error: null }),
    from: (table) => ({
      select() { return this; },
      eq() { return this; },
      maybeSingle: async () => ({ data: table === 'pending_events' ? { created_by: 'submitter' } : { title: 'Party' }, error: null }),
    }),
  };
  const source = await readFile(new URL('../app/api/approval-log/exclude-event/route.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const modules = {
    'next/server': { NextResponse },
    '@/lib/approval-admin': { requireApprovalAdmin: async () => ({ id: 'reviewer' }) },
    '@/lib/points': { awardPoints: async (...args) => { awards.push(args); return null; } },
    '@/lib/push-notifications': { sendPushToUser: async () => {} },
    '@/lib/utils_supabase_server': { revalidateCatalogCache() {} },
    '@supabase/supabase-js': { createClient: () => client },
  };
  const exports = {};
  runInNewContext(code, { exports, require: (id) => modules[id], console, Error, process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'url', SUPABASE_SERVICE_ROLE_KEY: 'key' } } });
  assert.equal((await exports.POST({ json: async () => ({ eventId: '4' }) })).status, 200);
  assert.deepEqual(awards, [['submitter', 'submit_event', '4', client]]);
});
