
import 'dotenv/config';
import dns from 'dns';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import { rateLimit } from 'express-rate-limit';
import { v2 as cloud } from 'cloudinary';
import { PDFDocument } from 'pdf-lib';
import { randomUUID } from 'crypto';

import {
  Order,
  Settings,
  settings,
  price,
  razorpay,
  validSignature,
  confirm,
  verify
} from './lib.js';

// Google DNS: MongoDB SRV lookup fix
dns.setServers(['8.8.8.8', '8.8.4.4']);

const env = process.env;

// Required environment variables
const requiredEnv = [
  'MONGODB_URI',
  'JWT_SECRET',
  'ADMIN_USER',
  'ADMIN_PASSWORD_HASH',
  'PUBLIC_URL',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET'
];

for (const k of requiredEnv) {
  if (!env[k]) {
    throw new Error('Missing env: ' + k);
  }
}

// Razorpay is optional during local development
const razorpayConfigured = Boolean(
  env.RAZORPAY_KEY_ID &&
  env.RAZORPAY_KEY_SECRET
);

const webhookConfigured = Boolean(
  razorpayConfigured &&
  env.RAZORPAY_WEBHOOK_SECRET
);

if (
  razorpayConfigured &&
  !env.RAZORPAY_KEY_ID.startsWith(
    env.RAZORPAY_MODE === 'live' ? 'rzp_live_' : 'rzp_test_'
  )
) {
  throw new Error('RAZORPAY_KEY_ID does not match RAZORPAY_MODE');
}

cloud.config({
  cloud_name: env.CLOUDINARY_CLOUD_NAME,
  api_key: env.CLOUDINARY_API_KEY,
  api_secret: env.CLOUDINARY_API_SECRET
});

const app = express();

// Render proxy configuration
app.set('trust proxy', 1);

const paymentUnavailable = res =>
  res.status(503).json({
    error: 'Razorpay is not configured yet. Payment is unavailable.'
  });

// Razorpay webhook
app.post(
  '/api/webhook/razorpay',
  express.raw({ type: 'application/json', limit: '200kb' }),
  async (req, res) => {
    if (!webhookConfigured) {
      return paymentUnavailable(res);
    }

    if (
      !Buffer.isBuffer(req.body) ||
      !validSignature(
        req.body,
        req.get('x-razorpay-signature'),
        env.RAZORPAY_WEBHOOK_SECRET
      )
    ) {
      return res.status(400).json({ error: 'Invalid signature' });
    }

    const { event, payload } = JSON.parse(req.body);
    const p = payload?.payment?.entity;

    const o = p?.order_id
      ? await Order.findOne({ razorpayOrderId: p.order_id })
      : null;

    if (o && ['payment.captured', 'order.paid'].includes(event)) {
      await confirm(o, p);
    }

    if (o && event === 'payment.failed') {
      await Order.updateOne(
        { _id: o._id, paymentStatus: 'PENDING' },
        { paymentStatus: 'FAILED' }
      );
    }

    res.json({ ok: true });
  }
);

// CORS and JSON middleware
app.use(
  cors({
    origin: env.PUBLIC_URL
  })
);

app.use(express.json({ limit: '20kb' }));

// Rate limiter
const limit = max =>
  rateLimit({
    windowMs: 15 * 60000,
    limit: max
  });

const fail = (res, msg, code = 400) =>
  res.status(code).json({ error: msg });

// File upload configuration
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1
  }
});

const asset = {
  resource_type: 'raw',
  type: 'authenticated'
};

const types = {
  pdf: ['application/pdf', '25504446'],
  jpg: ['image/jpeg', 'ffd8ff'],
  jpeg: ['image/jpeg', 'ffd8ff'],
  png: ['image/png', '89504e47']
};

// Get printing rates
app.get('/api/rates', async (req, res) => {
  res.json(await settings());
});

// Upload document
app.post('/api/upload', limit(30), upload.single('file'), async (req, res) => {
  const f = req.file;

  if (!f) {
    return fail(res, 'Please select a document');
  }

  const ext = f.originalname.split('.').pop().toLowerCase();
  const t = types[ext];

  if (
    !t ||
    f.mimetype !== t[0] ||
    !f.buffer.toString('hex', 0, 4).startsWith(t[1])
  ) {
    return fail(res, 'Upload a valid PDF, JPG or PNG');
  }

  let pages = 1;

  if (ext === 'pdf') {
    try {
      pages = (await PDFDocument.load(f.buffer)).getPageCount();
    } catch {
      return fail(res, 'This PDF is damaged or password protected');
    }
  }

  const up = await new Promise((ok, no) => {
    cloud.uploader.upload_stream(
      {
        ...asset,
        public_id: `smartprint/${randomUUID()}.${ext}`
      },
      (e, r) => e ? no(e) : ok(r)
    ).end(f.buffer);
  });

  const o = await Order.create({
    name: f.originalname.slice(0, 150),
    publicId: up.public_id,
    pages
  });

  res.json({
    id: o.id,
    name: o.name,
    pages
  });
});

// Create Razorpay payment
app.post('/api/pay', limit(30), async (req, res) => {
  if (!razorpayConfigured) {
    return paymentUnavailable(res);
  }

  const { id, options = {}, phone, consent } = req.body;

  if (!/^[6-9]\d{9}$/.test(phone) || consent !== true) {
    return fail(res, 'Enter a 10-digit WhatsApp number and accept updates');
  }

  if (!mongoose.isValidObjectId(id)) {
    return fail(res, 'Upload the file again');
  }

  const draft = await Order.findById(id);

  if (!draft?.publicId) {
    return fail(res, 'Upload the file again');
  }

  const q = price(options, draft.pages, await settings());

  if (q.amount < 100) {
    return fail(res, 'Minimum payment is ₹1');
  }

  const { color, sides, copies, range } = options;

  const print = {
    color,
    sides,
    copies: Number(copies),
    range,
    paper: 'A4'
  };

  if (draft.paymentStatus === 'PAID') {
    return fail(
      res,
      'This order is already paid. Upload again for a new order.',
      409
    );
  }

  const checkout = o => res.json({
    key: env.RAZORPAY_KEY_ID,
    orderId: o.razorpayOrderId,
    amount: o.amount
  });

  const same =
    draft.razorpayOrderId &&
    draft.phone === phone &&
    draft.amount === q.amount &&
    ['color', 'sides', 'copies', 'range'].every(
      k => draft.options[k] === print[k]
    );

  if (same) {
    return checkout(draft);
  }

  const r = await razorpay('/orders', {
    amount: q.amount,
    currency: 'INR',
    receipt: randomUUID()
  });

  const set = {
    razorpayOrderId: r.id,
    phone,
    amount: q.amount,
    options: print,
    paymentStatus: 'PENDING'
  };

  const o = draft.razorpayOrderId
    ? await Order.create({
        name: draft.name,
        publicId: draft.publicId,
        pages: draft.pages,
        ...set
      })
    : await Order.findOneAndUpdate(
        { _id: id, razorpayOrderId: null },
        set,
        { new: true }
      );

  if (!o) {
    return fail(res, 'Payment is already starting. Please try again.', 409);
  }

  checkout(o);
});

// Verify payment
app.post('/api/payment/verify', limit(60), async (req, res) => {
  if (!razorpayConfigured) {
    return paymentUnavailable(res);
  }

  const {
    razorpay_order_id: oid,
    razorpay_payment_id: pid,
    razorpay_signature: sig
  } = req.body;

  if (
    ![oid, pid, sig].every(
      v => typeof v === 'string' && /^\w+$/.test(v)
    ) ||
    !validSignature(
      `${oid}|${pid}`,
      sig,
      env.RAZORPAY_KEY_SECRET
    )
  ) {
    return fail(res, 'Payment verification failed');
  }

  const o = await Order.findOne({ razorpayOrderId: oid });

  if (!o) {
    return fail(res, 'Payment not found', 404);
  }

  const done = o.paymentStatus === 'PAID'
    ? o
    : await confirm(o, await razorpay('/payments/' + pid));

  res.json({
    paymentStatus: done.paymentStatus,
    orderId: done.orderId
  });
});

// Check payment status
app.get('/api/payment/:rid', limit(100), async (req, res) => {
  if (!razorpayConfigured) {
    return paymentUnavailable(res);
  }

  let o = await Order.findOne({
    razorpayOrderId: req.params.rid
  });

  if (!o) {
    return fail(res, 'Payment not found', 404);
  }

  o = await verify(o);

  const {
    paymentStatus,
    orderId,
    amount,
    name,
    options
  } = o;

  res.json({
    paymentStatus,
    orderId,
    amount,
    name,
    options
  });
});

// Admin login
app.post('/api/admin/login', limit(10), async (req, res) => {
  const ok = await bcrypt.compare(
    String(req.body.password),
    env.ADMIN_PASSWORD_HASH
  );

  if (!ok || req.body.user !== env.ADMIN_USER) {
    return fail(res, 'Wrong username or password', 401);
  }

  res.json({
    token: jwt.sign(
      { admin: true },
      env.JWT_SECRET,
      { expiresIn: '8h' }
    )
  });
});

// Admin routes
const admin = express.Router();

admin.use((req, res, next) => {
  try {
    jwt.verify(
      req.headers.authorization?.slice(7),
      env.JWT_SECRET,
      { algorithms: ['HS256'] }
    );
    next();
  } catch {
    fail(res, 'Please log in', 401);
  }
});

// Dashboard data
admin.get('/data', async (req, res) => {
  const q = String(req.query.q || '').replace(/[^\w-]/g, '');

  const filter = { paymentStatus: 'PAID' };

  if (req.query.status) {
    filter.status = String(req.query.status);
  }

  if (q) {
    filter.$or = [
      { orderId: new RegExp(q, 'i') },
      { phone: new RegExp(q) }
    ];
  }

  const [orders, stats, rates, qr] = await Promise.all([
    Order.find(filter).sort('-createdAt').limit(200),

    Order.aggregate([
      { $match: { paymentStatus: 'PAID' } },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          total: { $sum: '$amount' }
        }
      }
    ]),

    settings(),

    QRCode.toDataURL(env.PUBLIC_URL, { width: 600 })
  ]);

  res.json({ orders, stats, rates, qr, url: env.PUBLIC_URL });
});

// Update printing rates
admin.put('/rates', async (req, res) => {
  const set = {};

  for (const k of [
    'bwSingle',
    'bwDouble',
    'colorSingle',
    'colorDouble'
  ]) {
    const n = Number(req.body[k]);

    if (!(n > 0 && n <= 1000)) {
      return fail(res, 'Rates must be between 0 and 1000');
    }

    set[k] = n;
  }

  await settings();
  await Settings.updateOne({}, set);

  res.json(set);
});

// Update order status
admin.patch('/orders/:id', async (req, res) => {
  const allowed = ['NEW', 'PRINTING', 'READY', 'COMPLETED', 'CANCELLED'];

  if (!allowed.includes(req.body.status)) {
    return fail(res, 'Invalid order status');
  }

  const o = await Order.findOneAndUpdate(
    {
      _id: req.params.id,
      paymentStatus: 'PAID'
    },
    { status: req.body.status },
    { new: true, runValidators: true }
  );

  o ? res.json(o) : fail(res, 'Order not found', 404);
});

// Download document
admin.get('/orders/:id/file', async (req, res) => {
  const o = await Order.findById(req.params.id);

  if (!o?.publicId) {
    return fail(res, 'File not available', 404);
  }

  res.json({
    url: cloud.utils.private_download_url(
      o.publicId,
      '',
      {
        ...asset,
        attachment: true,
        expires_at: Math.floor(Date.now() / 1000) + 300
      }
    )
  });
});

// Delete document
admin.delete('/orders/:id/file', async (req, res) => {
  const o = await Order.findOne({
    _id: req.params.id,
    status: { $in: ['COMPLETED', 'CANCELLED'] }
  });

  if (!o?.publicId) {
    return fail(
      res,
      'Only completed or cancelled orders can have files deleted'
    );
  }

  if (
    !await Order.exists({
      _id: { $ne: o._id },
      publicId: o.publicId,
      paymentStatus: 'PAID'
    })
  ) {
    await cloud.uploader.destroy(
      o.publicId,
      { ...asset, invalidate: true }
    );
  }

  await o.updateOne({
    $unset: { publicId: 1 }
  });

  res.json({ ok: true });
});

app.use('/api/admin', admin);

// Error handling
app.use((e, req, res, next) => {
  console.error(e.message);

  const code =
    e.status ||
    (e.code === 'LIMIT_FILE_SIZE' ? 400 : 500);

  fail(
    res,
    code < 500
      ? e.message
      : 'Something went wrong. Please try again.',
    code
  );
});

// Connect MongoDB
await mongoose.connect(env.MONGODB_URI);

// Background payment verification
if (razorpayConfigured) {
  setInterval(async () => {
    const orders = await Order.find({
      paymentStatus: { $in: ['PENDING', 'FAILED'] },
      razorpayOrderId: { $ne: null },
      createdAt: {
        $gt: new Date(Date.now() - 3 * 86400000)
      }
    })
      .sort('updatedAt')
      .limit(20)
      .catch(() => []);

    for (const o of orders) {
      await verify(o)
        .then(() =>
          Order.updateOne(
            { _id: o._id },
            { updatedAt: new Date() }
          )
        )
        .catch(e => console.error(e.message));
    }
  }, 60000);
}

app.listen(env.PORT || 5000, () => {
  console.log('SmartPrint API running');

  if (!razorpayConfigured) {
    console.log('Razorpay payment is disabled: API keys not configured.');
  }
});
