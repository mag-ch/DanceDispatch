import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

async function load(file, modules, globals = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017, esModuleInterop: true } }).outputText;
  const exports = {};
  runInNewContext(code, {
    exports, require: (id) => modules[id], console, Error, URL, URLSearchParams, Date, Intl,
    ...globals,
  });
  return exports;
}

const event = {
  id: 'calendar-1', summary: 'Dance', start: { date: '2026-11-18' }, end: { date: '2026-11-19' },
};

async function calendarSetup({ rejection = false, existing = false, rpcResult = 'inserted', rpcError = null, item = event } = {}) {
  const calls = [];
  let syncToken = null;
  const supabase = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() {
          if (table === 'google_calendar_sync_state') {
            return { data: syncToken ? { sync_token: syncToken } : null, error: null };
          }
          if (table === 'rejected_calendar_events') return { data: rejection ? { google_cal_id: event.id } : null };
          if (table === 'Events') return { data: existing ? { id: 1 } : null };
          throw new Error(`Unexpected table ${table}`);
        },
        async upsert(row) {
          if (table !== 'google_calendar_sync_state') throw new Error(`Unexpected upsert on ${table}`);
          syncToken = row.sync_token;
          calls.push(['syncToken', row.sync_token]);
          return { error: null };
        },
      };
    },
    async rpc(name, args) {
      calls.push(['rpc', name, JSON.parse(JSON.stringify(args))]);
      return { data: rpcResult, error: rpcError };
    },
  };
  const fetch = async (url) => {
    calls.push(['fetch', url]);
    if (url.includes('oauth2.googleapis.com')) return { ok: true, json: async () => ({ access_token: 'token' }) };
    if (url.includes('?')) return { ok: true, json: async () => ({ items: [item], nextSyncToken: 'next-token' }) };
    return { ok: true, json: async () => item };
  };
  const calendar = await load('../lib/google-calendar.ts', {
    'server-only': {},
    './supabase/service': { createServiceClient: () => supabase },
  }, {
    fetch,
    process: { env: {
      GOOGLE_CALENDAR_CLIENT_ID: 'client', GOOGLE_CALENDAR_CLIENT_SECRET: 'secret',
      GOOGLE_CALENDAR_REFRESH_TOKEN: 'refresh', GOOGLE_CALENDAR_ID: 'calendar',
    } },
  });
  return { calendar, calls };
}

test('sync skips tombstones and preserves approved existing events', async () => {
  for (const [options, field] of [[{ rejection: true }, 'skippedExcluded'], [{ existing: true }, 'skippedExisting']]) {
    const { calendar, calls } = await calendarSetup(options);
    const result = await calendar.syncGoogleCalendarEventsToSupabase();
    assert.equal(result[field], 1);
    assert.equal(calls.filter(([kind]) => kind === 'rpc').length, 0);
    assert.equal(calls.at(-1)[0], 'syncToken');
    assert.equal(calls.at(-1)[1], 'next-token');
  }
});

test('sync handles a concurrent rejection and advances its token only on success', async () => {
  const racing = await calendarSetup({ rpcResult: 'excluded' });
  const result = await racing.calendar.syncGoogleCalendarEventsToSupabase();
  assert.equal(result.skippedExcluded, 1);
  assert.equal('p_restore' in racing.calls.find(([kind]) => kind === 'rpc')[2], false);
  assert.equal(racing.calls.at(-1)[0], 'syncToken');

  const failing = await calendarSetup({ rpcError: { message: 'pending insert failed' } });
  await assert.rejects(failing.calendar.syncGoogleCalendarEventsToSupabase(), /pending insert failed/);
  assert.equal(failing.calls.some(([kind]) => kind === 'syncToken'), false);
});

test('calendar sync reuses the saved token for subsequent polling runs', async () => {
  const { calendar, calls } = await calendarSetup();
  await calendar.syncGoogleCalendarEventsToSupabase();
  const secondRun = await calendar.syncGoogleCalendarEventsToSupabase();
  const listRequests = calls
    .filter(([kind, url]) => kind === 'fetch' && url.includes('/events?'))
    .map(([, url]) => url);

  assert.equal(secondRun.syncMode, 'incremental');
  assert.match(listRequests[1], /syncToken=next-token/);
});

test('new calendar events are queued by the transactional import', async () => {
  const { calendar, calls } = await calendarSetup();
  const result = await calendar.syncGoogleCalendarEventsToSupabase();
  assert.equal(result.inserted, 1);
  assert.equal(result.pendingQueued, 1);
  const rpc = calls.find(([kind]) => kind === 'rpc');
  assert.equal(rpc[1], 'import_google_calendar_event');
  assert.equal(rpc[2].p_event.google_cal_id, 'calendar-1');
  assert.equal('p_restore' in rpc[2], false);
});

test('approval review requires membership in admin_users', async () => {
  let member = false;
  let databaseError = null;
  const approval = await load('../lib/approval-admin.ts', {
    'server-only': {},
    '@/lib/auth-helpers': { requireAuth: async () => ({ id: 'user-1' }) },
    '@/lib/supabase/service': { createServiceClient: () => ({
      from(table) {
        assert.equal(table, 'admin_users');
        return {
          select() { return this; },
          eq(column, value) {
            assert.equal(column, 'user_id');
            assert.equal(value, 'user-1');
            return this;
          },
          async maybeSingle() { return { data: member ? { user_id: 'user-1' } : null, error: databaseError }; },
        };
      },
    }) },
  });
  await assert.rejects(approval.requireApprovalAdmin(), /Unauthorized/);
  member = true;
  assert.equal((await approval.requireApprovalAdmin()).id, 'user-1');
  databaseError = new Error('database unavailable');
  await assert.rejects(approval.requireApprovalAdmin(), /database unavailable/);
});

test('host and venue decisions invoke the service-role review function', async () => {
  const calls = [];
  let allowed = true;
  let changed = true;
  const route = await load('../app/api/approval-log/pending-entities/route.ts', {
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/approval-admin': { requireApprovalAdmin: async () => {
      if (!allowed) throw new Error('Unauthorized');
      return { id: 'reviewer' };
    } },
    '@/lib/supabase/service': { createServiceClient: () => ({
      rpc: async (name, args) => { calls.push([name, args.p_kind, args.p_id, args.p_reviewer_id, args.p_approve]); return { data: changed, error: null }; },
    }) },
    '@/lib/utils_supabase_server': { revalidateCatalogCache: () => calls.push(['revalidate']) },
  });
  const request = (body) => route.PATCH({ json: async () => body });
  assert.equal((await request({ kind: 'venue', id: '2', approve: true })).status, 200);
  assert.deepEqual(calls, [['review_pending_entity', 'venue', '2', 'reviewer', true], ['revalidate']]);
  assert.equal((await request({ kind: 'event', id: '2', approve: true })).status, 400);
  changed = false;
  assert.equal((await request({ kind: 'host', id: '3', approve: false })).status, 409);
  allowed = false;
  assert.equal((await request({ kind: 'host', id: '3', approve: false })).status, 401);
});

test('edit conflicts are returned for explicit confirmation', async () => {
  const calls = [];
  const current = { 'item-1': { name: 'newer' }, 'item-2': null };
  let blocked = false;
  const route = await load('../app/api/approval-log/edit-requests/route.ts', {
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/approval-admin': { requireApprovalAdmin: async () => ({ id: 'reviewer' }) },
    '@/lib/supabase/service': { createServiceClient: () => ({
      rpc: async (name, args) => {
        calls.push([name, args.p_reviewer_id, args.p_expected_current]);
        if (blocked) return { data: null, error: { code: 'P0001', message: 'event venue must be approved first' } };
        return { data: args.p_expected_current ? { approved: true } : { conflict: true, current }, error: null };
      },
    }) },
    '@/lib/utils_supabase_server': { revalidateCatalogCache: () => calls.push(['revalidate']) },
  });
  const id = '12345678-1234-1234-1234-123456789abc';
  const request = (body) => route.PATCH({ json: async () => body });
  const conflict = await request({ id, approve: true });
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.body.current, current);
  assert.equal((await request({ id, approve: true, expectedCurrent: current })).status, 200);
  assert.equal(calls[0][0], 'approve_edit_request');
  assert.equal(calls[0][1], 'reviewer');
  assert.equal(calls[0][2], null);
  assert.deepEqual(calls[1][2], current);
  assert.equal(calls[2][0], 'revalidate');
  blocked = true;
  const dependency = await request({ id, approve: true });
  assert.equal(dependency.status, 409);
  assert.equal(dependency.body.error, 'event venue must be approved first');
});

test('edit queue returns individual linked items for each request', async () => {
  const items = [{ id: 'request', edit_request_items: [
    { id: 'item', table_name: 'host_media', operation: 'delete', record_id: 7, changes: null, previous: { link: 'old' } },
  ] }];
  let selected = '';
  const route = await load('../app/api/approval-log/edit-requests/route.ts', {
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/approval-admin': { requireApprovalAdmin: async () => ({ id: 'reviewer' }) },
    '@/lib/supabase/service': { createServiceClient: () => ({
      from(table) {
        assert.equal(table, 'edit_requests');
        return {
          select(value) { selected = value; return this; },
          eq() { return this; },
          async order() { return { data: items, error: null }; },
        };
      },
    }) },
    '@/lib/utils_supabase_server': {},
  });
  const response = await route.GET();
  assert.equal(response.status, 200);
  assert.match(selected, /edit_request_items\(id,table_name,operation,record_id,changes,previous\)/);
  assert.equal(response.body.items, items);
});

test("pending edit lookup returns only the signed-in user's latest pending edit for the target", async () => {
  const rows = [
    { submitted_by: 'user', status: 'pending', venue_id: '1', submitted_at: '2026-01-01T00:00:00Z' },
    { submitted_by: 'user', status: 'pending', venue_id: '1', submitted_at: '2026-02-01T00:00:00Z' },
    { submitted_by: 'other', status: 'pending', venue_id: '1', submitted_at: '2026-03-01T00:00:00Z' },
    { submitted_by: 'user', status: 'approved', venue_id: '1', submitted_at: '2026-04-01T00:00:00Z' },
    { submitted_by: 'user', status: 'pending', host_id: '1', submitted_at: '2026-05-01T00:00:00Z' },
  ];
  let allowed = true;
  let dbError = null;
  let calls = 0;
  const route = await load('../app/api/edit-requests/pending/route.ts', {
    '@/lib/auth-helpers': { requireAuth: async () => {
      if (!allowed) throw new Error('Unauthorized');
      return { id: 'user' };
    } },
    '@/lib/edit-request-submission': {
      validEditId: (value) => typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)),
    },
    '@/lib/supabase/service': { createServiceClient: () => ({
      from(table) {
        calls++;
        assert.equal(table, 'edit_requests');
        let matches = rows.slice();
        return {
          select(columns) { assert.equal(columns, 'submitted_at'); return this; },
          eq(column, value) { matches = matches.filter((row) => row[column] === value); return this; },
          order(column, options) {
            assert.equal(column, 'submitted_at');
            assert.equal(options.ascending, false);
            matches.sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
            return this;
          },
          limit(count) { assert.equal(count, 1); matches = matches.slice(0, count); return this; },
          async maybeSingle() { return { data: matches[0] ?? null, error: dbError }; },
        };
      },
    }) },
  }, { Response });
  const get = (query) => route.GET({ url: `http://localhost/api/edit-requests/pending?${query}` });
  const venue = await get('kind=venue&id=1');
  assert.equal((await venue.json()).submittedAt, '2026-02-01T00:00:00Z');
  assert.equal(venue.headers.get('cache-control'), 'private, no-store');
  assert.equal((await (await get('kind=host&id=1')).json()).submittedAt, '2026-05-01T00:00:00Z');
  assert.equal((await (await get('kind=venue&id=2')).json()).submittedAt, null);
  assert.equal((await get('kind=event&id=1')).status, 400);
  assert.equal((await get('kind=venue&id=0')).status, 400);
  assert.equal(calls, 3);
  allowed = false;
  assert.equal((await get('kind=venue&id=1')).status, 401);
  assert.equal(calls, 3);
  allowed = true;
  dbError = { message: 'database unavailable' };
  const failed = await get('kind=venue&id=1');
  assert.equal(failed.status, 500);
  assert.equal((await failed.json()).error, 'database unavailable');
});

test('event edits submit scalar and host changes together without updating the live event', async () => {
  const calls = [];
  const submission = {
    EditSubmissionError: class extends Error {},
    validEditId: (value) => typeof value === 'string' && /^[1-9]\d*$/.test(value),
    editErrorResponse: (error) => Response.json({ error: error.message }, { status: 400 }),
    submitEditRequest: async (...args) => { calls.push(args); return { changed: true, id: 'request' }; },
  };
  const route = await load('../app/api/events/[eventId]/route.tsx', {
    '@/lib/admin': {},
    '@/lib/auth-helpers': { requireAuth: async () => ({ id: 'submitter' }) },
    '@/lib/edit-request-submission': submission,
    '@/lib/supabase/service': { createServiceClient: () => { throw new Error('Unexpected live mutation'); } },
    '@/lib/utils_supabase_server': {},
  }, { Response });
  const response = await route.PATCH({ json: async () => ({ title: 'New title', hostIds: ['2', '3'] }) },
    { params: Promise.resolve({ eventId: '4' }) });
  assert.equal(response.status, 202);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'event');
  assert.equal(calls[0][1], '4');
  assert.equal(calls[0][2], 'submitter');
  assert.equal(JSON.stringify(calls[0][3]), JSON.stringify({ title: 'New title', _event_hosts: [2, 3] }));
});

test('event approval checks dependencies through the service function', async () => {
  const calls = [];
  let blocked = true;
  const client = {
    rpc: async (name, args) => {
      calls.push([name, args.p_event_id, args.p_reviewer_id]);
      return { error: blocked ? { code: 'P0001', message: 'event venue must be approved first' } : null };
    },
    from: () => ({
      select() { return this; },
      eq() { return this; },
      async maybeSingle() { return { data: null, error: null }; },
    }),
  };
  const route = await load('../app/api/approval-log/exclude-event/route.ts', {
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/approval-admin': { requireApprovalAdmin: async () => ({ id: 'reviewer' }) },
    '@/lib/push-notifications': { sendPushToUser: async () => {} },
    '@/lib/utils_supabase_server': { revalidateCatalogCache: () => calls.push(['revalidate']) },
    '@supabase/supabase-js': { createClient: () => client },
  }, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'url', SUPABASE_SERVICE_ROLE_KEY: 'key' } } });
  const request = () => route.POST({ json: async () => ({ eventId: '4' }) });
  assert.equal((await request()).status, 409);
  assert.equal(calls.length, 1);
  blocked = false;
  assert.equal((await request()).status, 200);
  assert.deepEqual(calls, [
    ['approve_pending_event', '4', 'reviewer'],
    ['approve_pending_event', '4', 'reviewer'],
    ['revalidate'],
  ]);
});

async function routeSetup({ authenticated = true, result = true, error = null } = {}) {
  const calls = [];
  const modules = {
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/approval-admin': { requireApprovalAdmin: async () => { if (!authenticated) throw new Error('Unauthorized'); } },
    '@/lib/supabase/service': { createServiceClient: () => ({
      rpc: async (name, args) => { calls.push([name, args.p_event_id]); return { data: result, error }; },
    }) },
    '@/lib/utils_supabase_server': { revalidateCatalogCache: () => calls.push(['revalidate']) },
    '@supabase/supabase-js': {},
  };
  const route = await load('../app/api/approval-log/pending-events/route.ts', modules);
  return { calls, request: (eventId) => route.DELETE({ json: async () => ({ eventId }) }) };
}

test('pending rejection validates inputs, authorizes, and invalidates cache only after success', async () => {
  const valid = await routeSetup();
  assert.equal((await valid.request('42')).status, 200);
  assert.deepEqual(valid.calls, [['reject_pending_event', '42'], ['revalidate']]);
  assert.equal((await valid.request('0')).status, 400);
  assert.equal((await (await routeSetup({ authenticated: false })).request('42')).status, 401);
  assert.equal((await (await routeSetup({ result: false })).request('42')).status, 404);
  const failed = await routeSetup({ error: new Error('database failed') });
  assert.equal((await failed.request('42')).status, 500);
  assert.equal(failed.calls.length, 1);
});

test('migration moves only identifiable orphan rows and makes rejection and import transactional', async () => {
  const sql = await readFile(new URL('../supabase/rejected_calendar_events.sql', import.meta.url), 'utf8');
  assert.match(sql, /begin;[\s\S]*commit;/i);
  assert.match(sql, /where event_id is null and google_cal_id is not null and length\(btrim\(google_cal_id\)\) > 0/);
  assert.equal((sql.match(/pg_advisory_xact_lock\(hashtextextended\(calendar_id, 0\)\)/g) ?? []).length, 2);
  assert.match(sql, /insert into public\."Events"[\s\S]*insert into public\.pending_events/);
  assert.match(sql, /revoke all on function public\.import_google_calendar_event/);
  assert.match(sql, /drop function if exists public\.import_google_calendar_event\(jsonb, bigint\[\], boolean\)/);
  assert.doesNotMatch(sql, /p_restore|delete from public\.rejected_calendar_events/i);
});
