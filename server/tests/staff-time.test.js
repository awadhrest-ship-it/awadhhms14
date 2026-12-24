// Phase 11 time engine - pure unit tests (no database needed): node --test tests/staff-time.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../utils/staffTime');

test('overnight shift: 22:00-06:00 is 8 hours and ends on the next calendar day', () => {
  const iv = T.normaliseIntervals([{ start: '22:00', end: '06:00' }]);
  assert.deepEqual(iv, [{ startMin: 1320, endMin: 1800 }]);
  assert.equal(T.scheduledMinutes(iv), 480); assert.ok(T.crossesMidnight(iv));
  const [p] = T.periodsOn('2026-12-04', iv);
  assert.equal(T.hotelYmd(p.start), '2026-12-04'); assert.equal(T.hotelYmd(p.end), '2026-12-05');
  assert.equal((p.end - p.start) / 60000, 480);
});
test('a day shift does not cross midnight; zero-length and >24h patterns are rejected', () => {
  assert.equal(T.crossesMidnight(T.normaliseIntervals([{ start: '09:00', end: '17:30' }])), false);
  assert.throws(() => T.normaliseIntervals([{ start: '09:00', end: '09:00' }]), /different/);
  assert.throws(() => T.normaliseIntervals([{ start: '25:00', end: '09:00' }]), /HH:MM/);
  assert.throws(() => T.normaliseIntervals([]), /At least one/);
  assert.throws(() => T.normaliseIntervals([{ start: '06:00', end: '12:00' }, { start: '11:00', end: '14:00' }]), /overlap/);
  assert.throws(() => T.normaliseIntervals([{ start: '06:00', end: '10:00' }, { start: '08:00', end: '09:00' }, { start: '22:00', end: '07:00' }]), /overlap|24 hours/);
});
test('split shift: two intervals, total of the working parts only', () => {
  const iv = T.normaliseIntervals([{ start: '16:00', end: '21:00' }, { start: '07:00', end: '11:00' }]);   // order does not matter
  assert.equal(iv[0].startMin, 420); assert.equal(T.scheduledMinutes(iv), 4 * 60 + 5 * 60);
});
test('instants use the fixed +05:30 hotel offset', () => {
  assert.equal(T.instant('2026-12-04', 0).toISOString(), '2026-12-03T18:30:00.000Z');
  assert.equal(T.hotelYmd(new Date('2026-12-03T18:30:00Z')), '2026-12-04'); assert.equal(T.hotelYmd(new Date('2026-12-03T18:29:00Z')), '2026-12-03');
  assert.equal(T.hotelMinutes(new Date('2026-12-03T18:30:00Z')), 0);
});
test('overlap detection: back-to-back is not an overlap; overnight spill into next day is', () => {
  const a = T.periodsOn('2026-12-04', T.normaliseIntervals([{ start: '22:00', end: '06:00' }]))[0];
  const b = T.periodsOn('2026-12-05', T.normaliseIntervals([{ start: '05:00', end: '13:00' }]))[0];
  const c = T.periodsOn('2026-12-05', T.normaliseIntervals([{ start: '06:00', end: '14:00' }]))[0];
  assert.ok(T.overlaps(a, b)); assert.equal(T.overlaps(a, c), false);
});
test('rotating shift cycles through steps (incl. an off step) from the anchor date', () => {
  const m = { type: 'Morning', name: 'M' }; const n = { type: 'Night', name: 'N' };
  const rot = { type: 'Rotating', rotation: [{ shift: m, days: 2 }, { shift: n, days: 2 }, { shift: null, days: 1 }] };
  const a = { shift: rot, fromDate: '2026-12-01', toDate: '2026-12-31', anchorDate: '2026-12-01' };
  const seq = ['01', '02', '03', '04', '05', '06', '07'].map((d) => T.templateOn(a, `2026-12-${d}`)?.name || 'off');
  assert.deepEqual(seq, ['M', 'M', 'N', 'N', 'off', 'M', 'M']);
  assert.equal(T.templateOn(a, '2026-11-30'), null); assert.equal(T.templateOn(a, '2027-01-01'), null);
});
test('worked minutes sum completed sessions; overnight session counts fully; open sessions ignored', () => {
  const s = [{ in: T.instant('2026-12-04', 1320), out: T.instant('2026-12-05', 360) }, { in: T.instant('2026-12-06', 600), out: null }];
  assert.equal(T.workedMinutes(s), 480);
  assert.equal(T.workedMinutes([{ in: new Date('2026-12-04T10:00Z'), out: new Date('2026-12-04T09:00Z') }]), 0);
});
test('late / early only when a grace is configured (null = not configured = nothing flagged)', () => {
  const periods = T.periodsOn('2026-12-04', T.normaliseIntervals([{ start: '09:00', end: '17:00' }]));
  const firstIn = T.instant('2026-12-04', 9 * 60 + 20); const lastOut = T.instant('2026-12-04', 16 * 60 + 30);
  assert.deepEqual(T.lateEarly({ firstIn, lastOut, periods, lateGrace: null, earlyGrace: null }), { lateMinutes: 0, earlyMinutes: 0, late: false, early: false });
  const r = T.lateEarly({ firstIn, lastOut, periods, lateGrace: 10, earlyGrace: 15 });
  assert.equal(r.late, true); assert.equal(r.lateMinutes, 20); assert.equal(r.early, true); assert.equal(r.earlyMinutes, 30);
  assert.equal(T.lateEarly({ firstIn, lastOut, periods, lateGrace: 20, earlyGrace: 30 }).late, false);   // exactly at grace is on time
});
test('overtime is worked minus scheduled, never negative, with an optional threshold', () => {
  assert.equal(T.overtimeMinutes(540, 480), 60); assert.equal(T.overtimeMinutes(400, 480), 0);
  assert.equal(T.overtimeMinutes(500, 480, 30), 0); assert.equal(T.overtimeMinutes(520, 480, 30), 40); assert.equal(T.overtimeMinutes(60, 0), 60);
});
