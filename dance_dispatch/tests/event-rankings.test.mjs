import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import ts from 'typescript';

async function load(file, modules, globals = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require: (id) => modules[id], ...globals });
  return exports;
}

const { rankEvents } = await load('../lib/event-rankings.ts', {});

function elements(node, predicate) {
  if (!React.isValidElement(node)) return [];
  return [...(predicate(node) ? [node] : []), ...React.Children.toArray(node.props.children).flatMap((child) => elements(child, predicate))];
}

const vote = (winner, loser) => ({
  eventAId: winner,
  eventBId: loser,
  winnerId: winner,
});

test('known transitive preferences need no redundant matchup', () => {
  const result = rankEvents(['a', 'b', 'c'], [vote('a', 'b'), vote('b', 'c')]);
  assert.equal(result.nextMatchup, null);
  assert.deepEqual(Array.from(result.rankings, (item) => item.eventId), ['a', 'b', 'c']);
});

test('skipped matchups are tied and are not requested again', () => {
  const result = rankEvents(['a', 'b', 'c'], [], ['a', 'b', 'c'], [['a', 'b']]);
  const tiedRanks = result.rankings
    .filter((item) => item.eventId === 'a' || item.eventId === 'b')
    .map((item) => item.rank);

  assert.equal(tiedRanks[0], tiedRanks[1]);
  assert.equal(result.hasConflicts, true);
  assert.notDeepEqual(Array.from(result.nextMatchup ?? []).sort(), ['a', 'b']);
});

test('adaptive matchups sort all-time events without comparing every pair', () => {
  for (const order of [
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
    ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'],
    ['d', 'a', 'h', 'c', 'g', 'b', 'f', 'e'],
  ]) {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const comparisons = [];
    const pairs = new Set();
    let result = rankEvents(ids, comparisons);
    while (result.nextMatchup) {
      const [a, b] = result.nextMatchup;
      const key = [a, b].sort().join(':');
      assert.equal(pairs.has(key), false);
      pairs.add(key);
      comparisons.push(order.indexOf(a) < order.indexOf(b) ? vote(a, b) : vote(b, a));
      assert.ok(comparisons.length <= 17, 'binary insertion should not require all 28 pairs');
      result = rankEvents(ids, comparisons);
    }
    assert.deepEqual(Array.from(result.rankings, (item) => item.eventId), order);
  }
});

test('existing cycles share a rank and do not produce repeated pairings', () => {
  const comparisons = [vote('a', 'b'), vote('b', 'c'), vote('c', 'a')];
  const result = rankEvents(['a', 'b', 'c', 'd'], comparisons);
  assert.equal(result.hasConflicts, true);
  assert.ok(result.nextMatchup.includes('d'));
  const tied = result.rankings.filter((item) => item.eventId !== 'd');
  assert.equal(new Set(tied.map((item) => item.rank)).size, 1);
  const [a, b] = result.nextMatchup;
  const final = rankEvents(['a', 'b', 'c', 'd'], [...comparisons, vote(a, b)]);
  assert.equal(final.nextMatchup, null);
});

test('missing events and invalid votes do not affect ordering or scores', () => {
  const result = rankEvents(['a', 'b'], [
    vote('a', 'missing'),
    { eventAId: 'a', eventBId: 'b', winnerId: 'missing' },
  ]);
  assert.ok(result.nextMatchup);
  assert.equal(result.rankings[0].wins + result.rankings[0].losses, 0);
});

test('comparison history is paginated, scoped to the user, and errors are surfaced', async () => {
  const calls = [];
  let fail = false;
  const supabase = {
    from(table) {
      calls.push(['from', table]);
      return {
        select() { return this; },
        eq(...args) { calls.push(['eq', ...args]); return this; },
        order(...args) { calls.push(['order', ...args]); return this; },
        async range(from, to) {
          calls.push(['range', from, to]);
          if (fail) return { error: { message: 'query failed' } };
          const count = from === 0 ? 1000 : 1;
          return {
            data: Array.from({ length: count }, (_, i) => ({
              id: from + i, event_a_id: 1, event_b_id: 2, winner_is_a: false,
            })),
            error: null,
          };
        },
      };
    },
  };
  const { getAllEventComparisons } = await load('../lib/event-comparisons-server.ts', {
    'server-only': {},
    '@/lib/supabase/server': { createClient: async () => supabase },
  });
  const result = await getAllEventComparisons('user');
  assert.equal(result.length, 1001);
  assert.equal(result[1000].winnerId, '2');
  assert.ok(calls.some((call) => call[0] === 'eq' && call[1] === 'user_id' && call[2] === 'user'));
  assert.ok(calls.some((call) => call[0] === 'range' && call[1] === 1000 && call[2] === 1999));
  fail = true;
  await assert.rejects(getAllEventComparisons('user'), /query failed/);
});

test('skipping a matchup persists one canonical user-scoped pair', async () => {
  const calls = [];
  const supabase = {
    from(table) {
      calls.push(['from', table]);
      return {
        async upsert(row, options) {
          calls.push(['upsert', row, options]);
          return { error: null };
        },
      };
    },
  };
  const { skipEventComparison } = await load('../lib/saveEventComparisons.ts', {
    'next/headers': { cookies: async () => ({}) },
    'next/cache': { revalidatePath() {} },
    '@/lib/supabase/server': { createClient: async () => supabase },
    './auth-helpers': { requireAuth: async () => ({ id: 'user' }) },
  });

  const result = await skipEventComparison('9', '3');
  const upsert = calls.find((call) => call[0] === 'upsert');

  assert.equal(result.success, true);
  assert.equal(calls[0][1], 'event_comparison_skips');
  assert.equal(upsert[1].user_id, 'user');
  assert.equal(upsert[1].event_a_id, 3);
  assert.equal(upsert[1].event_b_id, 9);
  assert.equal(upsert[2].onConflict, 'user_id,event_a_id,event_b_id');
  assert.equal(upsert[2].ignoreDuplicates, true);
});

test('skipped matchups load for the current user', async () => {
  const calls = [];
  const supabase = {
    from(table) {
      calls.push(['from', table]);
      return {
        select() { return this; },
        eq(...args) { calls.push(['eq', ...args]); return this; },
        order() { return this; },
        async range() {
          return {
            data: [{ event_a_id: 3, event_b_id: 9 }],
            error: null,
          };
        },
      };
    },
  };
  const { getAllSkippedEventComparisons } = await load('../lib/event-comparisons-server.ts', {
    'server-only': {},
    '@/lib/supabase/server': { createClient: async () => supabase },
  });

  const result = await getAllSkippedEventComparisons('user');

  assert.equal(result.length, 1);
  assert.equal(result[0][0], '3');
  assert.equal(result[0][1], '9');
  assert.equal(calls[0][1], 'event_comparison_skips');
  assert.ok(calls.some((call) => call[0] === 'eq' && call[1] === 'user_id' && call[2] === 'user'));
});

test('landing matchups include two old attended events and their historical vote', async () => {
  const attended = ['1', '2'].map((id) => ({
    id, title: `Party ${id}`, location: 'Venue', startdate: '2020-01-01',
  }));
  const { EventRankingModalTrigger } = await load('../app/components/EventRankings/EventRankingModalTrigger.tsx', {
    'react/jsx-runtime': jsxRuntime,
    '@/lib/utils_supabase_server': { getCachedEvents: async () => attended },
    '@/lib/auth-helpers': { getCurrentUser: async () => ({ id: 'user' }) },
    '@/lib/event-comparisons-server': {
      getAllEventComparisons: async () => [{ id: 'vote', eventAId: '1', eventBId: '2', winnerId: '2' }],
      getAllSkippedEventComparisons: async () => [['1', '3']],
    },
    '@/lib/server_utils': { getSavedEventsForUserServer: async () => attended },
    './EventRankingModal': { EventRankingModal: () => null },
  }, { Date });
  const result = await EventRankingModalTrigger();
  assert.equal(result.props.attendedEvents.length, 2);
  assert.equal(result.props.comparisons.length, 1);
  assert.equal(result.props.comparisons[0].winnerId, '2');
  assert.deepEqual(result.props.skippedPairs, [['1', '3']]);
});

test('matchup modal advances after a vote and updates the next adaptive pair', async () => {
  const slots = [];
  let index = 0;
  let refreshes = 0;
  const votes = [];
  const hooks = {
    useState(initial) {
      const current = index++;
      if (!(current in slots)) slots[current] = initial;
      return [slots[current], (value) => { slots[current] = typeof value === 'function' ? value(slots[current]) : value; }];
    },
    useMemo(fn) { return fn(); },
    useCallback(fn) { return fn; },
    useEffect() {},
  };
  const { EventRankingModal } = await load('../app/components/EventRankings/EventRankingModal.tsx', {
    react: hooks,
    'react/jsx-runtime': jsxRuntime,
    'next/image': { default: () => null },
    'next/link': { default: () => null },
    'next/navigation': { useRouter: () => ({ refresh() { refreshes++; } }) },
    'lucide-react': {},
    '@/lib/event-rankings': { rankEvents },
    '@/lib/saveEventComparisons': {
      async saveEventComparison(...args) { votes.push(args); return { success: true, comparisonId: 'vote-1' }; },
    },
  }, { sessionStorage: { setItem() {} }, Date });
  const attendedEvents = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, title: id, subtitle: 'Venue', date: '2020-01-01' }));
  const props = {
    autoOpen: false,
    comparisons: [],
    skippedPairs: [],
    reviewableEvents: attendedEvents,
    attendedEvents,
  };
  const render = () => { index = 0; return EventRankingModal(props); };
  const findText = (tree, text) => elements(tree, (element) => element.props.children === text)[0];
  render().props.onClick();
  let tree = render();
  const firstPair = rankEvents(['a', 'b', 'c', 'd', 'e'], [], ['a', 'b', 'c', 'd', 'e']).nextMatchup;
  const firstCard = elements(tree, (element) => element.type === 'button' && elements(element, (child) => child.props.children === firstPair[0]).length > 0)[0];
  await firstCard.props.onClick();
  assert.equal(votes.length, 1);
  assert.deepEqual(votes[0], [firstPair[0], firstPair[1], firstPair[0]]);
  assert.equal(refreshes, 1);
  tree = render();
  assert.ok(findText(tree, 'Vote recorded'));
  elements(tree, (element) => element.type === 'button' && React.Children.toArray(element.props.children).includes('Next Matchup'))[0].props.onClick();
  tree = render();
  const nextPair = rankEvents(['a', 'b', 'c', 'd', 'e'], [vote(firstPair[0], firstPair[1])], ['a', 'b', 'c', 'd', 'e']).nextMatchup;
  assert.ok(findText(tree, nextPair[0]));
  assert.ok(findText(tree, nextPair[1]));
});

test('recent events need not all be compared once the ranking is clear', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const result = rankEvents(ids, [vote('a', 'b'), vote('b', 'c')], ids);
  assert.equal(result.nextMatchup, null);
  assert.equal(result.rankings.slice(0, 3).map((r) => r.eventId).join(), 'a,b,c');
  assert.ok(rankEvents(ids, [], ids).nextMatchup);
});

