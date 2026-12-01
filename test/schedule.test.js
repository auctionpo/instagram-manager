import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSchedule, duePosts, zonedToUtc, ymdInTz } from '../schedule.js';

const TZ = 'America/New_York';
const base = (posts, iv = { time: '15:30', window: 10 }) => ({ settings: { timezone: TZ, interval: iv }, system: {}, posts });
const q = (id, extra = {}) => ({ id, status: 'queue', mode: 'interval', jitter: 0, media: [], ...extra });
const at = (ymd, hm) => zonedToUtc(ymd, hm, TZ);
const NOW = at('2026-12-31', '09:00');

test('time zone conversion incl. DST', () => {
  assert.equal(new Date(at('2027-01-01', '15:30')).toISOString(), '2027-01-01T20:30:00.000Z'); // EST
  assert.equal(new Date(at('2027-07-01', '15:30')).toISOString(), '2027-07-01T19:30:00.000Z'); // EDT
  assert.equal(ymdInTz(Date.parse('2027-01-01T03:00:00Z'), TZ), '2026-12-31');
});

test('daily posts go out one per day in list order', () => {
  const s = computeSchedule(base([q('a'), q('b'), q('c')]), NOW);
  assert.deepEqual([s.a.date, s.b.date, s.c.date], ['2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(s.a.at, at('2026-12-31', '15:30'));
});

test('exact post takes its day; daily posts skip it', () => {
  const s = computeSchedule(base([q('a'), { ...q('x'), mode: 'exact', exact: '2027-01-01T11:30' }, q('b')]), NOW);
  assert.equal(s.a.date, '2026-12-31');
  assert.equal(s.x.at, at('2027-01-01', '11:30'));
  assert.equal(s.b.date, '2027-01-02');
});

test('HOLD gives up its slot and the queue closes the gap', () => {
  const s = computeSchedule(base([q('a'), q('h', { status: 'hold' }), q('b')]), NOW);
  assert.equal(s.h, undefined);
  assert.deepEqual([s.a.date, s.b.date], ['2026-12-31', '2027-01-01']);
});

test('something already published today pushes the queue to tomorrow', () => {
  const live = { ...q('l'), status: 'live', publishedAt: new Date(at('2026-12-31', '08:00')).toISOString() };
  const s = computeSchedule(base([live, q('a')]), NOW);
  assert.equal(s.a.date, '2027-01-01');
});

test('long after today\'s slot, the queue starts tomorrow; shortly after, it still posts today', () => {
  assert.equal(computeSchedule(base([q('a')]), at('2026-12-31', '16:00')).a.date, '2026-12-31');
  assert.equal(computeSchedule(base([q('a')]), at('2026-12-31', '22:00')).a.date, '2027-01-01');
});

test('window: jitter stays inside ±window/2', () => {
  const s1 = computeSchedule(base([q('a', { jitter: 1 })], { time: '15:30', window: 10 }), NOW);
  const s2 = computeSchedule(base([q('a', { jitter: -1 })], { time: '15:30', window: 60 }), NOW);
  assert.equal(s1.a.at - at('2026-12-31', '15:30'), 5 * 60000);
  assert.equal(s2.a.at - at('2026-12-31', '15:30'), -30 * 60000);
});

test('reordering changes dates', () => {
  const s = computeSchedule(base([q('b'), q('a')]), NOW);
  assert.deepEqual([s.b.date, s.a.date], ['2026-12-31', '2027-01-01']);
});

test('due posts: time reached, or PUBLISH NOW', () => {
  const d = base([q('a'), q('b', { publishNow: true }), { ...q('x'), mode: 'exact', exact: '2027-03-01T10:00' }]);
  assert.deepEqual(duePosts(d, NOW).map((p) => p.id), ['b']);
  assert.deepEqual(duePosts(d, at('2026-12-31', '15:31')).map((p) => p.id), ['b', 'a']);
  const d2 = base([{ ...q('h'), status: 'hold' }]);
  assert.deepEqual(duePosts(d2, at('2026-12-31', '15:31')), []);
});
