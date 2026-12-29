import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../lib/duplicate-events.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
runInNewContext(code, { exports });

const event = { title: 'Party City', startdate: '2027-01-06', starttime: '22:00:00', locationid: '7', location: 'Good Room' };
const unrelated = { title: 'Souled in the Horn', startdate: '2027-01-06', starttime: '12:00', locationid: '1', venueName: '' };
const matches = (overrides) => exports.findPossibleDuplicates([event], { ...unrelated, ...overrides }).length === 1;

test('matches on venue, nearby start time or similar name on the same date', () => {
  assert.equal(matches({}), false);
  assert.equal(matches({ locationid: '7' }), true);
  assert.equal(matches({ locationid: undefined, venueName: ' good room ' }), true);
  assert.equal(matches({ starttime: '21:00' }), true);
  assert.equal(matches({ starttime: '20:59' }), false);
  assert.equal(matches({ title: 'PARTY CITY!' }), true);
  assert.equal(matches({ title: 'Party City: New Year Edition' }), true);
  assert.equal(matches({ title: 'Souled in the Horn' }), false);
});

test('never matches an event on a different date', () => {
  assert.equal(matches({ startdate: '2027-01-13', title: event.title, starttime: event.starttime, locationid: '7' }), false);
});

// A new venue with a slightly different name gets its own locationid.
const newVenue = (venueAddress, existingAddress, venueName = 'The Good Room BK') => exports.findPossibleDuplicates(
  [event],
  { ...unrelated, locationid: undefined, venueName, venueAddress },
  [{ id: '7', name: 'Good Room', address: existingAddress }],
).length === 1;

test('matches a differently named new venue at the same address', () => {
  const stored = '98 Meserole Ave, Brooklyn, NY 11222, USA';
  for (const typed of [
    stored,
    '98 Meserole Ave, Brooklyn, NY 11222',
    '98 meserole avenue, brooklyn',
    '98 Meserole Avenue Brooklyn, NY 11222',
    '98 Meserole Av.',
    '98 Meserole Ave, 2nd Floor, Brooklyn, NY, 11222',
    '98 Meserole Ave #2, Brooklyn',
  ]) {
    assert.equal(newVenue(typed, stored), true, typed);
  }
});

test('handles the ways stored addresses are written', () => {
  for (const [typed, stored] of [
    ['20 W 36 Street, New York', '20 West 36th St., New York, NY 10018'],
    ['52-19 Flushing Avenue, Queens, NY 11378', '52-19 Flushing Ave, Maspeth, NY 11378, USA'],
    ['75 Stewart Ave, Brooklyn, NY 11237', '75 Stewart Ave, Brooklyn, NY 11227'],
    ['339 E 10th St, New York', 'East Village, 339 E 10th St, New York, NY 10009, USA'],
    ['990 Broadway, Brooklyn', '990 Broadway, Brooklyn, NY 11221, USA'],
    ['Saint James Place, Brooklyn, NY', 'St James Pl, Brooklyn, NY, USA'],
  ]) {
    assert.equal(newVenue(typed, stored), true, typed);
  }
});

test('does not treat different or vague addresses as the same place', () => {
  for (const [typed, stored] of [
    ['99 Meserole Ave, Brooklyn', '98 Meserole Ave, Brooklyn'],
    ['98 Meserole St, Brooklyn', '98 Meserole Ave, Brooklyn'],
    ['48 W 21st St, New York', '48 E 21st St, New York'],
    ['12 Coles St, Newark, NJ 07102', '12 Coles St, Jersey City, NJ 07302'],
    ['Brooklyn, NY', 'Brooklyn, NY'],
    ['RSVP for Address', 'RSVP for Address'],
    ['', ''],
  ]) {
    assert.equal(newVenue(typed, stored, 'Basement'), false, typed);
  }
  // A similar venue name is enough on its own.
  assert.equal(newVenue('Brooklyn, NY', '98 Meserole Ave, Brooklyn'), true);
});

test('matches another existing venue record that shares the selected venue address', () => {
  const venues = [
    { id: '30', name: 'Evolute', address: '137-08 Northern Blvd 2nd Floor, Flushing, NY 11354, USA' },
    { id: '220', name: 'Evolute', address: '137-08 Northern Blvd 2nd Floor, Flushing, NY 11354' },
  ];
  const existing = { ...event, locationid: '30', location: 'Evolute' };
  const result = exports.findPossibleDuplicates([existing], { ...unrelated, locationid: '220' }, venues);
  assert.equal(result.length, 1);
});

const venues = [
  { id: '7', name: 'Good Room', address: '98 Meserole Ave, Brooklyn, NY 11222' },
  { id: '8', name: 'House of Yes', address: '2 Wyckoff Ave, Brooklyn, NY 11237' },
  { id: '9', name: 'TBA', address: 'Brooklyn, NY' },
];
const elsewhere = { ...event, id: 'far', locationid: '8', location: 'House of Yes' };
const tba = { ...event, id: 'tba', title: 'Warehouse Night', locationid: '9', location: 'TBA' };
const submitted = { title: 'Party City', startdate: event.startdate, starttime: event.starttime, locationid: '7' };
const ids = (events, overrides) =>
  Array.from(exports.findPossibleDuplicates(events, { ...submitted, ...overrides }, venues), (match) => match.id);

test('never matches a clearly different location, even with the same name and time', () => {
  assert.deepEqual(ids([elsewhere], {}), []);
  assert.deepEqual(ids([elsewhere], { locationid: undefined, venueName: 'Basement', venueAddress: '52-19 Flushing Ave' }), []);
});

test('unknown locations match on time only when there is no location match', () => {
  const here = { ...event, id: 'here', starttime: '12:00' };
  assert.deepEqual(ids([tba], {}), ['tba']);
  assert.deepEqual(ids([tba, elsewhere, here], {}), ['here']);
  assert.deepEqual(ids([{ ...tba, title: 'Party City' }, here], {}), ['tba', 'here']);
  assert.deepEqual(ids([{ ...tba, starttime: '12:00' }], { locationid: '9' }), []);
});

test('a matching address still requires the same date', () => {
  const result = exports.findPossibleDuplicates(
    [event],
    { ...unrelated, startdate: '2027-01-13', venueAddress: '98 Meserole Ave' },
    [{ id: '7', address: '98 Meserole Ave' }],
  );
  assert.equal(result.length, 0);
});
