// Phase 11 client helpers: node --test client/src/utils/staff.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mins, hm, istIso, ymdOf, monthOf, shiftMonth, monthLabel, intervalsText } from './staff.js';

test('mins formats minutes as hours and minutes; blanks stay blank', () => {
  assert.equal(mins(485), '8h 05m'); assert.equal(mins(0), '0h 00m'); assert.equal(mins(null), '—'); assert.equal(mins(''), '—');
});
test('istIso builds an exact hotel-time instant; next-day moves past midnight (overnight shifts)', () => {
  assert.equal(istIso('2026-12-04', '22:05'), '2026-12-04T22:05:00+05:30');
  assert.equal(istIso('2026-12-04', '06:10', true), '2026-12-05T06:10:00+05:30');
  assert.equal(istIso('2026-12-31', '01:00', true), '2027-01-01T01:00:00+05:30', 'rolls the year');
  assert.equal(istIso('2026-12-04', ''), undefined);
  const worked = (new Date(istIso('2026-12-04', '06:10', true)) - new Date(istIso('2026-12-04', '22:05'))) / 60000; assert.equal(worked, 485);
});
test('hm shows the hotel (IST) wall-clock time of an instant, whatever the viewer time zone', () => {
  assert.equal(hm('2026-12-03T18:30:00Z'), '00:00'); assert.equal(hm('2026-12-04T03:35:00Z'), '09:05'); assert.equal(hm(null), '—');
});
test('ymdOf uses the hotel calendar day (IST), not the UTC day', () => {
  assert.equal(ymdOf(new Date('2026-12-03T18:30:00Z')), '2026-12-04'); assert.equal(ymdOf(new Date('2026-12-03T18:29:00Z')), '2026-12-03');
});
test('month helpers', () => {
  assert.equal(monthOf('2026-12-08'), '2026-12'); assert.equal(shiftMonth('2026-12', 1), '2027-01'); assert.equal(shiftMonth('2026-01', -1), '2025-12'); assert.equal(monthLabel('2026-12'), 'December 2026');
});
test('intervalsText marks overnight intervals', () => {
  assert.equal(intervalsText([{ start: '22:00', end: '06:00', nextDay: true }]), '22:00–06:00 (+1)'); assert.equal(intervalsText([{ start: '07:00', end: '11:00' }, { start: '16:00', end: '20:00' }]), '07:00–11:00, 16:00–20:00'); assert.equal(intervalsText(null), '');
});
