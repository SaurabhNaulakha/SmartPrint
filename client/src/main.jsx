import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import axios from 'axios';
import Admin from './Admin.jsx';
import { msg, rupees } from './utils.js';
import './style.css';

function count(range, total) {
  if (!range.trim()) return total;
  const s = new Set();
  for (const p of range.split(',')) {
    const m = p.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) return 0;
    const a = Number(m[1]), b = Number(m[2] || m[1]);
    if (a < 1 || b < a || b > total) return 0;
    for (let i = a; i <= b; i++) s.add(i);
  }
  return s.size;
}

const loadCheckout = () => window.Razorpay ? Promise.resolve() : new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = 'https://checkout.razorpay.com/v1/checkout.js';
  s.onload = ok; s.onerror = () => { s.remove(); no(new Error('Checkout did not load')); };
  document.body.append(s);
});

function Result({ id }) {
  const [o, setO] = useState(), [error, setError] = useState('');
  const check = () => axios.get('/api/payment/' + encodeURIComponent(id)).then(r => { setO(r.data); setError(''); }).catch(e => setError(msg(e)));
  useEffect(() => { check(); }, []);
  return <section className="result-card">
    <div className="result-icon">{o?.paymentStatus === 'PAID' ? '✓' : '…'}</div>
    {!o ? <><h2>Checking your payment</h2><p>{error || 'Please wait while we confirm your order.'}</p></> : o.paymentStatus === 'PAID' ? <>
      <span className="eyebrow success-text">PAYMENT CONFIRMED</span><h2>Order confirmed!</h2><p className="order-number">{o.orderId}</p>
      <p>{o.name}, {o.options.copies} copies · {o.options.color === 'bw' ? 'Black & white' : 'Colour'} · {o.options.sides}-sided</p>
      <p className="result-total">Paid {rupees(o.amount)}</p><p className="muted">Please save your order ID and share it when collecting your prints.</p>
    </> : <><h2>{o.paymentStatus === 'FAILED' ? 'Payment failed' : 'Payment is pending'}</h2><p>{o.paymentStatus === 'FAILED' ? 'No order was placed.' : 'Do not pay again yet. Please check the status again.'}</p></>}
    {((o && o.paymentStatus !== 'PAID') || error) ? <button className="primary-btn" onClick={check}>Check payment again</button> : o?.paymentStatus === 'PAID' ? <a className="primary-btn link-btn" href="/">Place another order</a> : null}
  </section>;
}

function Home() {
  const [theme, setTheme] = useState(() => localStorage.getItem('smartprint-theme') || 'light');
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('smartprint-theme', theme); }, [theme]);
  const paymentId = new URLSearchParams(location.search).get('payment');
  const inputRef = useRef(null);
  const [rates, setRates] = useState(), [doc, setDoc] = useState(), [preview, setPreview] = useState();
  const [o, setO] = useState({ color: 'bw', sides: 'single', copies: 1, range: '' });
  const [phone, setPhone] = useState(''), [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [drag, setDrag] = useState(false);
  useEffect(() => { axios.get('/api/rates').then(r => setRates(r.data)).catch(e => setError(msg(e))); }, []);
  const run = async fn => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(msg(e)); } finally { setBusy(false); } };
  const pick = file => {
    if (!file) return;
    run(async () => {
      setDoc(); if (preview?.url) URL.revokeObjectURL(preview.url);
      const data = new FormData(); data.append('file', file);
      const uploaded = (await axios.post('/api/upload', data)).data;
      setDoc(uploaded); setPreview({ url: URL.createObjectURL(file), pdf: file.type === 'application/pdf' });
    });
  };
  const pay = () => run(async () => {
    const c = (await axios.post('/api/pay', { id: doc.id, options: o, phone, consent })).data;
    await loadCheckout();
    const done = () => { location.href = '/?payment=' + c.orderId; };
    const rzp = new window.Razorpay({
      key: c.key, order_id: c.orderId, amount: c.amount, currency: 'INR', name: 'SmartPrint', description: 'Document printing order',
      prefill: { contact: '+91' + phone },
      handler: r => axios.post('/api/payment/verify', r).finally(done),
      modal: { ondismiss: () => axios.get('/api/payment/' + c.orderId).then(r => r.data.paymentStatus === 'PAID' ? done() : setError('Checkout closed. No order is confirmed. If money left your account, wait and do not pay again.')).catch(e => setError(msg(e))) },
    });
    rzp.on('payment.failed', r => setError('Payment failed: ' + r.error.description)); rzp.open();
  });
  const rate = rates?.[o.color + (o.sides === 'double' ? 'Double' : 'Single')] || 0;
  const pages = doc ? count(o.range, doc.pages) : 0;
  const copies = Math.max(1, Math.min(100, Number(o.copies) || 1));
  const total = Math.round(rate * 100) * pages * copies;
  const set = k => e => setO({ ...o, [k]: e.target.value });
  return <div className="site-shell">
    <nav className="topbar"><a className="brand" href="/"><span className="brand-mark">S</span> SMART PRINT</a><div className="nav-links"><button className="theme-toggle" type="button" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}>{theme === 'light' ? '☾' : '☀'} <span>{theme === 'light' ? 'Dark' : 'Light'}</span></button><a className="admin-link" href="/admin">Admin ↗</a></div></nav>
    <main className="page-wrap">
      {paymentId ? <Result id={paymentId} /> : <>
        <section className="hero simple-hero"><div className="hero-copy"><h1>SMART PRINT</h1><p>Upload your documents, choose your printing preferences, and place your order easily. Pay online and collect your prints from our shop.</p></div></section>
        <section className="order-section" id="print-order">
          <div className="order-layout"><div className="order-main">
            <section className="panel"><div className="panel-heading"><span className="panel-icon">↥</span><div><h3>Upload your document</h3><p>Choose a file from your device</p></div><span className="required-label">REQUIRED</span></div>
              <div className={`upload-zone ${drag ? 'is-dragging' : ''} ${doc ? 'has-file' : ''}`} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }} onClick={() => !busy && inputRef.current?.click()} role="button" tabIndex="0" onKeyDown={e => e.key === 'Enter' && inputRef.current?.click()}>
                <input ref={inputRef} type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={busy} onChange={e => pick(e.target.files?.[0])}/>
                <div className="upload-icon">{doc ? '✓' : '↑'}</div><b>{doc ? doc.name : 'Drag & drop your file here'}</b><span>{doc ? `${doc.pages} page${doc.pages === 1 ? '' : 's'} · Uploaded successfully` : 'or click to browse files'}</span><small>PDF, JPG or PNG · Maximum file size 10 MB</small>
              </div>
              {doc && <div className="file-preview"><div className="file-type">{preview?.pdf ? 'PDF' : 'IMG'}</div><div className="file-info"><b>{doc.name}</b><small>{doc.pages} page{doc.pages === 1 ? '' : 's'} detected</small></div><button className="text-btn" onClick={() => { setDoc(); if (preview?.url) URL.revokeObjectURL(preview.url); setPreview(); if (inputRef.current) inputRef.current.value = ''; }}>Remove</button>{preview?.pdf ? <a className="text-btn" href={preview.url} target="_blank" rel="noreferrer">Preview</a> : <a href={preview?.url} target="_blank" rel="noreferrer" className="text-btn">Preview</a>}</div>}
            </section>
            {doc && <section className="panel"><div className="panel-heading"><span className="panel-icon">⚙</span><div><h3>Customize your prints</h3><p>Choose how you want your document printed</p></div></div>
              <div className="field-block"><label className="field-label">Print colour</label><div className="choice-grid"><button type="button" className={`choice-card ${o.color === 'bw' ? 'selected' : ''}`} onClick={() => setO({ ...o, color: 'bw' })}><span className="choice-symbol bw-symbol">◐</span><span><b>Black & white</b><small>Everyday documents</small></span><i>{o.color === 'bw' ? '✓' : ''}</i></button><button type="button" className={`choice-card ${o.color === 'color' ? 'selected' : ''}`} onClick={() => setO({ ...o, color: 'color' })}><span className="choice-symbol color-symbol">◉</span><span><b>Full colour</b><small>Vibrant, colourful prints</small></span><i>{o.color === 'color' ? '✓' : ''}</i></button></div></div>
              <div className="field-block"><label className="field-label">Print sides</label><div className="choice-grid"><button type="button" className={`choice-card ${o.sides === 'single' ? 'selected' : ''}`} onClick={() => setO({ ...o, sides: 'single' })}><span className="choice-symbol">▤</span><span><b>Single-sided</b><small>Print on one side</small></span><i>{o.sides === 'single' ? '✓' : ''}</i></button><button type="button" className={`choice-card ${o.sides === 'double' ? 'selected' : ''}`} onClick={() => setO({ ...o, sides: 'double' })}><span className="choice-symbol">▤<small>▤</small></span><span><b>Double-sided</b><small>Print on both sides</small></span><i>{o.sides === 'double' ? '✓' : ''}</i></button></div></div>
              <div className="form-grid"><label><span className="field-label">Paper size</span><div className="static-field">A4 <span>Standard paper</span></div></label><label><span className="field-label">Number of copies</span><input type="number" min="1" max="100" value={o.copies} onChange={set('copies')}/></label><label className="full-field"><span className="field-label">Pages to print <em>Optional</em></span><input placeholder={`All ${doc.pages} pages (or e.g. 1-3, 5)`} value={o.range} onChange={set('range')}/><small className="field-help">Leave blank to print all pages. Example: 1-3,5</small>{o.range && !pages && <small className="error-text">Enter a valid page range between 1 and {doc.pages}.</small>}</label></div>
            </section>}
            {doc && <section className="panel"><div className="panel-heading"><span className="panel-icon">☏</span><div><h3>Your contact details</h3><p>We’ll use this number for order updates</p></div></div><label className="field-label" htmlFor="phone">WhatsApp mobile number</label><div className="phone-field"><span>🇮🇳 +91</span><input id="phone" inputMode="numeric" maxLength="10" placeholder="10-digit mobile number" value={phone} onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}/></div><label className="consent-row"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}/><span>I agree to receive order updates on WhatsApp.</span></label></section>}
          </div>
          <aside className="summary-panel"><div className="summary-head"><span>ORDER SUMMARY</span><span className="summary-bag">▤</span></div>{doc ? <><div className="summary-file"><span className="summary-file-icon">PDF</span><span><b>{doc.name}</b><small>{doc.pages} pages · A4 paper</small></span></div><div className="summary-line"><span>Print type</span><b>{o.color === 'bw' ? 'Black & white' : 'Full colour'}</b></div><div className="summary-line"><span>Sides</span><b>{o.sides === 'single' ? 'Single-sided' : 'Double-sided'}</b></div><div className="summary-line"><span>Pages selected</span><b>{pages} of {doc.pages}</b></div><div className="summary-line"><span>Copies</span><b>{copies}</b></div><div className="summary-line"><span>Rate per page</span><b>₹{Number(rate).toFixed(2)}</b></div><div className="summary-total"><span>Total amount</span><strong>{rupees(total)}</strong></div><p className="summary-note">Final price is calculated using the shop’s current rates.</p><button className="primary-btn pay-btn" disabled={busy || !pages || total < 100 || !consent || phone.length !== 10} onClick={pay}>{busy ? 'Please wait…' : <>Continue to secure payment <span>→</span></>}</button>{(!consent || phone.length !== 10) && <small className="summary-hint">Enter your WhatsApp number and accept updates to continue.</small>}</> : <div className="summary-empty"><span>▤</span><b>Your order summary will appear here</b><p>Upload a document to see your print details and total price.</p></div>}<div className="secure-note">♧ &nbsp; Secure online payment powered by Razorpay</div></aside></div>
        </section>
        {busy && <div className="busy-note">Processing your request…</div>}{error && <div role="alert" className="error-banner">{error}</div>}
      </>}
    </main><footer className="footer"><span>© {new Date().getFullYear()} SmartPrint</span><span>Print smart. Pick up easy.</span></footer>
  </div>;
}

createRoot(document.getElementById('root')).render(<BrowserRouter><Routes><Route path="/admin" element={<Admin/>}/><Route path="*" element={<Home/>}/></Routes></BrowserRouter>);
