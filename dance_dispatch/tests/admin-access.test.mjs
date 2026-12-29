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
