import { createHmac, timingSafeEqual } from 'crypto';
import mongoose from 'mongoose';
const S = mongoose.Schema;
export const Order = mongoose.model('Order', new S({
  orderId: { type: String, unique: true, sparse: true },
  razorpayOrderId: { type: String, unique: true, sparse: true },
  razorpayPaymentId: { type: String, unique: true, sparse: true }, phone: { type: String, index: true },
  name: String, publicId: String, pages: Number, options: Object, amount: Number,
  paymentStatus: { type: String, enum: ['DRAFT','PENDING','PAID','FAILED'], default: 'DRAFT', index: true },
  status: { type: String, enum: ['NEW','PRINTING','READY','COMPLETED','CANCELLED'], default: 'NEW', index: true },
}, { timestamps: true }));
export const Settings = mongoose.model('ShopSettings', new S({
  bwSingle: { type: Number, default: 3 }, bwDouble: { type: Number, default: 2 },
  colorSingle: { type: Number, default: 10 }, colorDouble: { type: Number, default: 8 },
}));
export const settings = () => Settings.findOneAndUpdate({}, {}, { upsert: true, new: true, setDefaultsOnInsert: true });

export function selectPages(range, total) {
  if (!range?.trim()) return total;
  const set = new Set();
  for (const part of range.split(',')) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    const a = Number(m?.[1]), b = Number(m?.[2] ?? m?.[1]);
    if (!m || a < 1 || b < a || b > total) throw Object.assign(new Error(`Pages must be within 1-${total}, e.g. 1-3,5`), { status: 400 });
    for (let i = a; i <= b; i++) set.add(i);
  }
  return set.size;
}
// Rates are rupees per printed page (side). Result is in paise.
export function price(o, total, rates) {
  const copies = Number(o.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 100 || !['bw','color'].includes(o.color) || !['single','double'].includes(o.sides))
    throw Object.assign(new Error('Invalid print options'), { status: 400 });
  const pages = selectPages(o.range, total);
  const rate = rates[o.color + (o.sides === 'double' ? 'Double' : 'Single')];
  return { pages, copies, rate, amount: Math.round(rate * 100) * pages * copies };
}

export function validSignature(data, signature, secret) {
  const a = Buffer.from(createHmac('sha256', secret).update(data).digest('hex')), b = Buffer.from(String(signature));
  return a.length === b.length && timingSafeEqual(a, b);
}
export async function razorpay(path, body) {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const r = await fetch('https://api.razorpay.com/v1' + path, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + auth },
    body: body && JSON.stringify(body),
  });
  if (!r.ok) throw new Error('Razorpay request failed: ' + r.status);
  return r.json();
}
// Accepts only a payment that Razorpay itself reports as captured for this order and amount
export async function confirm(order, p) {
  if (order.paymentStatus === 'PAID' || p?.status !== 'captured' || p.order_id !== order.razorpayOrderId || p.amount !== order.amount || p.currency !== 'INR') return order;
  // Atomic: callback, webhook and rechecks cannot confirm twice
  return await Order.findOneAndUpdate({ _id: order._id, paymentStatus: { $ne: 'PAID' } },
    { paymentStatus: 'PAID', razorpayPaymentId: p.id, orderId: 'SP-' + order._id.toString().slice(-8).toUpperCase() }, { new: true })
    || Order.findById(order._id);
}
export async function verify(order) {
  if (order.paymentStatus === 'PAID' || !order.razorpayOrderId) return order;
  const { items } = await razorpay(`/orders/${order.razorpayOrderId}/payments`);
  return confirm(order, items.find(p => p.status === 'captured'));
}
