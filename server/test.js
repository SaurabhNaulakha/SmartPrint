import test from 'node:test';
import assert from 'node:assert';
import { price, selectPages } from './lib.js';
test('pages and price', () => {
  assert.equal(selectPages('1-3,2,5', 6), 4);
  assert.throws(() => selectPages('0-2', 6));
  assert.equal(price({ color: 'bw', sides: 'double', copies: 2, range: '' }, 5, { bwDouble: 2 }).amount, 2000);
});
