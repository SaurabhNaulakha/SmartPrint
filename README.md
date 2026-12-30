# SmartPrint
## Setup (Node 20+)
1. `cd server && npm install`, `cd ../client && npm install`
2. `cp .env.example server/.env` and fill it in.
3. MongoDB Atlas: create a free cluster and database user, allow your IP, copy the connection string to MONGODB_URI.
4. Cloudinary: copy cloud name, API key and secret from the dashboard.
5. Razorpay: switch the dashboard to Test Mode, create API keys, and set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_MODE=test. Turn on automatic payment capture, otherwise orders stay pending. For live use, set live keys and RAZORPAY_MODE=live.
   Webhook: add `https://YOUR-API/api/webhook/razorpay` with events `payment.captured`, `order.paid`, `payment.failed`, and put the same secret in RAZORPAY_WEBHOOK_SECRET (required to start; locally use any value, or an HTTPS tunnel to port 5000).
6. Admin account: in `server`, run
   `node -e "console.log(require('bcryptjs').hashSync(process.argv[1],12))" 'YourPassword'`
   and put the output in ADMIN_PASSWORD_HASH. The username is ADMIN_USER.
7. Start: `npm start` in server, `npm run dev` in client. Admin is at /admin.

## Test the workflow
Upload a PDF, choose options, pay using Razorpay's test UPI ID `success@razorpay` (`failure@razorpay` to fail; also close the checkout once to test cancelling), note the order ID. Log in at /admin, download the file, change status, send the WhatsApp message. `npm test` in server checks pricing, signatures and confirmation logic.

## Deploying
Serve `client/dist` over HTTPS with `/api` proxied to the server and unknown paths falling back to index.html. Set PUBLIC_URL to that address (the QR code uses it). Behind a proxy, set Express `trust proxy` so rate limits see real IPs.

## Limits of this first version
Unpaid payments are rechecked every minute for 3 days. There is no automatic cleanup of unpaid uploads, no refunds from the app. One admin set in env (no Admin model), payment data is stored on the order (no Payment model), and order details open inline rather than on a separate page.
