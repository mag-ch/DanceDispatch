import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { easternInstant, easternToday, isBeforeEventStart, isUpcoming } from '../lib/date-utils.ts';
import { groupTrendingEvents, localDay } from '../lib/trending-event-dates.ts';
import * as dateUtils from '../lib/date-utils.ts';

const winter = { id: '1', title: 'Party', locationid: '9', startdate: '2026-12-24', starttime: '22:00:00', enddate: '2026-12-25', endtime: '04:00:00' };
const summer = { ...winter, startdate: '2026-07-03', enddate: '2026-07-04' };

// Node applies a changed process.env.TZ to later Date calls.
function inEachZone(name, run) {
  for (const zone of ['UTC', 'America/New_York', 'Asia/Tokyo']) {
    test(`${name} (machine in ${zone})`, async () => {
      const before = process.env.TZ;
      process.env.TZ = zone;
      try { await run(); } finally {
        if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
      }
    });
  }
}

inEachZone('a party stays listed until its New York end time', () => {
  assert.equal(isUpcoming(winter, new Date('2026-12-24T23:30:00-05:00')), true);
  assert.equal(isUpcoming(winter, new Date('2026-12-25T04:00:00-05:00')), true);
  assert.equal(isUpcoming(winter, new Date('2026-12-25T04:00:01-05:00')), false);
  assert.equal(isUpcoming(summer, new Date('2026-07-04T04:00:00-04:00')), true);
  assert.equal(isUpcoming(summer, new Date('2026-07-04T04:00:01-04:00')), false);
});

inEachZone('clock changes do not close a party early', () => {
  // Nov 1 2026: 1:30 AM happens twice, first in EDT and then in EST.
  assert.equal(easternInstant('2026-11-01', '01:30', 'start').toISOString(), '2026-11-01T05:30:00.000Z');
  assert.equal(easternInstant('2026-11-01', '01:30', 'end').toISOString(), '2026-11-01T06:30:00.000Z');
  assert.equal(easternInstant('2026-11-01', '04:00', 'end').toISOString(), '2026-11-01T09:00:00.000Z');
  // Mar 8 2026: 2:30 AM does not exist.
  assert.equal(easternInstant('2026-03-08', '02:30', 'end').toISOString(), '2026-03-08T07:30:00.000Z');
  assert.equal(easternInstant('2026-03-08', '04:00', 'end').toISOString(), '2026-03-08T08:00:00.000Z');
});

inEachZone('a party running past midnight stays under Today on the home page', () => {
  const sections = (instant) => groupTrendingEvents([{ event: winter }], localDay(easternToday(new Date(instant))));
  assert.equal(sections('2026-12-24T20:00:00-05:00').today.length, 1);
  assert.equal(sections('2026-12-25T01:00:00-05:00').today.length, 1);
});

inEachZone('posts count as pre-event until the New York start time', () => {
  assert.equal(isBeforeEventStart(winter, '2026-12-24T21:59:00-05:00'), true);
  assert.equal(isBeforeEventStart(winter, '2026-12-24T22:01:00-05:00'), false);
});

async function checkIn(instant) {
  const source = await readFile(new URL('../lib/location-confirmation.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const table = {
    select() { return this; },
    eq: async () => ({ data: [{ event_id: 1 }], error: null }),
    in: async () => ({ data: [], error: null }),
    insert: async () => ({ error: null }),
  };
  // The table answers both the RSVP lookup (.eq) and the existing check-in lookup (.eq().in()).
  const confirmations = { ...table, eq() { return this; } };
  const from = (name) => (name === 'SavedEvents' ? table : confirmations);
  const modules = {
    'server-only': {},
    '@supabase/supabase-js': { createClient: () => ({ from }) },
    '@/lib/supabase/server': { createClient: async () => ({ from }) },
    '@/lib/utils_supabase_server': { getCachedEvents: async () => [winter], getCachedVenues: async () => [{ id: '9', address: 'x' }] },
    '@/lib/venue-geo': { getVenueCoordinates: async () => ({ lat: 40.7, lng: -73.9 }) },
    '@/lib/push-notifications': { sendPushToUser: async () => {} },
    '@/lib/date-utils': dateUtils,
  };
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [instant])); }
  }
  const exports = {};
  runInNewContext(code, {
    exports, require: (id) => modules[id], console, Date: FixedDate,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x' } },
  });
  return (await exports.confirmUserLocationForActiveEvents('user', 40.7, -73.9)).length;
}

inEachZone('check-in is open from 15 minutes before the start to 15 minutes after the end', async () => {
  assert.equal(await checkIn('2026-12-24T21:44:00-05:00'), 0);
  assert.equal(await checkIn('2026-12-24T21:46:00-05:00'), 1);
  assert.equal(await checkIn('2026-12-25T03:30:00-05:00'), 1);
  assert.equal(await checkIn('2026-12-25T04:14:00-05:00'), 1);
  assert.equal(await checkIn('2026-12-25T04:16:00-05:00'), 0);
});
