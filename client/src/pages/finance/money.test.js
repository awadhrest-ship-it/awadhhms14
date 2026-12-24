import test from 'node:test';
import assert from 'node:assert/strict';
import { paiseToRupees, inrText, rupeesToPaise, cashResult } from './money.js';

test('paise are formatted exactly, with Indian grouping', () => {
  assert.equal(paiseToRupees(12345), 123.45); assert.equal(paiseToRupees('x'), 0); assert.equal(paiseToRupees(null), 0);
  assert.match(inrText(12345678), /1,23,456\.78/); assert.match(inrText(5), /0\.05/); assert.match(inrText(-1050), /10\.50/);
});
test('rupee input becomes integer paise without float drift', () => {
  assert.equal(rupeesToPaise('1250.50'), 125050); assert.equal(rupeesToPaise('0.07'), 7); assert.equal(rupeesToPaise('1,000'), 100000); assert.equal(rupeesToPaise('19.99'), 1999); assert.equal(rupeesToPaise('1.1'), 110);
  for (const bad of ['', '-1', '1.234', 'abc', '1e3', '.5', null]) assert.equal(rupeesToPaise(bad), null, String(bad));
});
test('cash result follows the sign of counted - expected', () => { assert.equal(cashResult(-550), 'Shortage'); assert.equal(cashResult(1000), 'Excess'); assert.equal(cashResult(0), 'Balanced'); });
