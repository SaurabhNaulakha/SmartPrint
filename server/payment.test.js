import test from 'node:test';
import assert from 'node:assert';
import { createHmac } from 'crypto';
import { Order, validSignature, confirm } from './lib.js';

// Database and Razorpay replies are stand-ins; no real payment is made
const order = { _id: 'abcdef1234567890', razorpayOrderId: 'order_1', amount: 500, paymentStatus: 'PENDING' };
const paid = { id: 'pay_1', order_id: 'order_1', amount: 500, currency: 'INR', status: 'captured' };
test('signature: valid accepted, invalid rejected', () => {
  const sig = createHmac('sha256', 's').update('order_1|pay_1').digest('hex');
  assert.ok(validSignature('order_1|pay_1', sig, 's'));
  for (const bad of ['x', undefined, sig.replace(/.$/, 'z')]) assert.ok(!validSignature('order_1|pay_1', bad, 's'));
});
test('failed, uncaptured or mismatched payments do not confirm', async t => {
  const m = t.mock.method(Order, 'findOneAndUpdate', async () => assert.fail('must not write'));
  for (const change of [{ status: 'failed' }, { status: 'authorized' }, { amount: 100 }, { order_id: 'order_2' }])
    assert.equal(await confirm(order, { ...paid, ...change }), order);
  assert.equal(m.mock.callCount(), 0);
});
test('captured payment confirms once', async t => {
  const m = t.mock.method(Order, 'findOneAndUpdate', async (f, set) => ({ ...order, ...set }));
  const done = await confirm(order, paid);
  assert.equal(done.orderId, 'SP-34567890');
  assert.equal(done.paymentStatus, 'PAID');
  await confirm(done, paid);
  assert.equal(m.mock.callCount(), 1);
});
