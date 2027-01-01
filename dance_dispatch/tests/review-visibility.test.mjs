import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const reviews = [
  { id: 1, user_id: 'ana', privacy_level: 'public' },
  { id: 2, user_id: 'ben', privacy_level: 'private' },
  { id: 3, user_id: 'cal', privacy_level: 'anonymous' },
].map((row, index) => ({
  ...row, event_id: 42, entity_type: 'event', rating: 4, comment: `review ${row.id}`,
  created_at: `2026-12-0${index + 1}T12:00:00Z`, ReviewMedia: [],
}));

async function setup(viewerId) {
  const query = (rows) => {
    const builder = {
      select: () => builder, order: () => builder, limit: () => builder, in: () => builder, not: () => builder,
      eq(column, value) { rows = column === 'event_id' ? rows.filter((row) => row.event_id === value) : rows; return builder; },
      neq(column, value) { rows = rows.filter((row) => row[column] !== value); return builder; },
      or(filter) {
        const [, level, author] = /^privacy_level\.neq\.(\w+),user_id\.eq\.(\w+)$/.exec(filter);
        rows = rows.filter((row) => row.privacy_level !== level || row.user_id === author);
        return builder;
      },
      single: async () => ({ data: null, error: null }),
      then: (resolve) => resolve({ data: rows, error: null }),
    };
    return builder;
  };
  const supabase = { from: (table) => query(table === 'Reviews' ? reviews : []) };
  const modules = {
    'next/cache': { unstable_cache: () => async () => ({ events: [], hosts: [], venues: [] }), revalidateTag() {} },
    '@/lib/auth-helpers': { getCurrentUserId: async () => viewerId },
    '@/lib/supabase/server': { createClient: async () => supabase },
    '@supabase/supabase-js': { createClient: () => supabase },
  };
  const source = await readFile(new URL('../lib/utils_supabase_server.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const exports = {};
  runInNewContext(code, {
    exports, require: (id) => modules[id] ?? {}, console, Date, Map, Set, URL,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'x', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'x' } },
  });
  const summary = (items) => Object.fromEntries(Array.from(items, (item) => [item.id, item.userId ?? null]));
  return {
    event: async () => summary(await exports.getEventReviews('42')),
    feed: async () => summary(await exports.getPublicReviewFeed(10)),
  };
}

test('visitors get neither private reviews nor the author of anonymous ones', async () => {
  const visitor = await setup(null);
  assert.deepEqual(await visitor.event(), { 1: 'ana', 3: null });
  assert.deepEqual(await visitor.feed(), { 1: 'ana', 3: null });
});

test('authors still get their own private and anonymous reviews', async () => {
  assert.deepEqual(await (await setup('ben')).event(), { 1: 'ana', 2: 'ben', 3: null });
  assert.deepEqual(await (await setup('cal')).event(), { 1: 'ana', 3: 'cal' });
});
