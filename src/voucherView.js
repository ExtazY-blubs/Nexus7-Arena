'use strict';
const { VENUE } = require('../public/assets/js/venue.js'); // the one venue location (v8.18)
// Voucher (Blueprint §14) and POS invoice (§18.4) documents. Both use the logo from /public/brand.
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const PDFDocument = require('pdfkit');
const config = require('./config');
const db = require('./db');
const time = require('./time');
const settings = require('./settings');
const vouchers = require('./vouchers');
const bookings = require('./bookings');

const qrUrl = (v) => `${config.publicBaseUrl}/v/${v.qr_token}`;
const LOGO_PNG = path.join(config.root, 'public', 'brand', 'logo-mark.png');

function customerOf(b) {
  if (b.customer_id) {
    const c = db.get().prepare('SELECT customer_code, full_name, mobile FROM customers WHERE id = ?').get(b.customer_id);
    return { name: c.full_name, mobile: c.mobile, customer_code: c.customer_code };
  }
  return { name: b.guest_name, mobile: b.guest_mobile, customer_code: null };
}

/** Full voucher for the booking owner or staff. */
function data(b, v) {
  const view = bookings.publicView(b);
  const s = settings.getAll();
  const approver = b.approved_by ? db.get().prepare('SELECT full_name FROM staff WHERE id = ?').get(b.approved_by)?.full_name : null;
  return {
    voucher_no: v.voucher_no,
    voucher_status: vouchers.effectiveStatus(v, b),
    issued_at: v.issued_at,
    qr_url: qrUrl(v),
    customer: customerOf(b),
    booking: view,
    approval: { approved_at: b.approved_at, approved_by: approver ? approver : (b.approved_at ? 'System (auto-approval setting)' : null) },
    terms_en: s.voucher_terms_en, terms_bn: s.voucher_terms_bn,
    business: { name: s.business_name, phone: s.business_phone, address_en: s.business_address_en, tagline: s.tagline_en,
      plus_code: VENUE.plusCode, lat: VENUE.lat, lng: VENUE.lng, map_url: VENUE.google.place },
    brand: { mark: `/brand/logo-mark.svg?v=${s.brand_version || 1}`, primary: s.brand_primary, accent: s.brand_accent },
  };
}

const money = (n) => 'Tk ' + Number(n || 0).toLocaleString('en-IN');

function fonts(doc) {
  const fontDir = path.join(config.root, 'node_modules', '@fontsource', 'plus-jakarta-sans', 'files');
  try {
    doc.registerFont('M', path.join(fontDir, 'plus-jakarta-sans-latin-500-normal.woff'));
    doc.registerFont('MB', path.join(fontDir, 'plus-jakarta-sans-latin-800-normal.woff'));
  } catch { doc.registerFont('M', 'Helvetica'); doc.registerFont('MB', 'Helvetica-Bold'); }
}

function header(doc, title, number, s) {
  const W = doc.page.width, M = 36;
  const primary = s.brand_primary || '#102D25', accent = s.brand_accent || '#B7F34A';
  doc.rect(0, 0, W, 86).fill(primary);
  if (fs.existsSync(LOGO_PNG)) doc.image(LOGO_PNG, M, 19, { width: 48, height: 48 });
  doc.fillColor('#F4F6F2').font('MB').fontSize(20).text(s.business_name || 'Nexus7', M + 60, 24, { width: W - 2 * M - 230 });
  doc.fillColor(accent).font('M').fontSize(8.5).text(s.tagline_en || '', M + 60, 52, { width: W - 2 * M - 230 });
  doc.fillColor('#F4F6F2').font('MB').fontSize(10).text(title, W - M - 170, 28, { width: 170, align: 'right' });
  doc.font('M').fontSize(9.5).text(number, W - M - 170, 46, { width: 170, align: 'right' });
}

// v7.8 voucher PDF: one clean column like the web voucher (A4, one page). Every row is measured, so long IDs, names
// and facility names wrap inside their own row and never run into the next one. ৳ comes from Hind Siliguri (Bengali
// subset has the sign); if that font is missing the amount falls back to "Tk".
const TAKA_FONT = path.join(config.root, 'node_modules', '@fontsource', 'hind-siliguri', 'files', 'hind-siliguri-bengali-600-normal.woff');
const PILL = { approved: ['#E3F6EA', '#13703A'], paid: ['#E3F6EA', '#13703A'], fully_paid: ['#E3F6EA', '#13703A'], completed: ['#E3F6EA', '#13703A'], active: ['#E3F6EA', '#13703A'], valid: ['#E3F6EA', '#13703A'], checked_in: ['#E3F6EA', '#13703A'],
  partial: ['#E4EEFD', '#1B4FA8'], partially_paid: ['#E4EEFD', '#1B4FA8'], pending: ['#FFF3DC', '#8A5300'], pending_approval: ['#FFF3DC', '#8A5300'], unpaid: ['#FFF3DC', '#8A5300'],
  cancelled: ['#FDE6E8', '#A3162B'], rejected: ['#FDE6E8', '#A3162B'], expired: ['#FDE6E8', '#A3162B'], void: ['#FDE6E8', '#A3162B'], used: ['#ECEFF1', '#3B4A52'] };

async function pdf(res, b, v, { trace = null } = {}) {
  const d = data(b, v);
  const s = settings.getAll();
  const qrPng = await QRCode.toBuffer(d.qr_url, { margin: 1, width: 420, errorCorrectionLevel: 'M' });
  const doc = new PDFDocument({ size: 'A4', margins: { top: 0, bottom: 0, left: 0, right: 0 }, autoFirstPage: true, info: { Title: `${s.business_name} voucher ${d.voucher_no}`, Author: s.business_name } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${d.voucher_no}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  doc.pipe(res);
  fonts(doc);
  let taka = false;
  try { if (fs.existsSync(TAKA_FONT)) { doc.registerFont('T', TAKA_FONT); taka = true; } } catch { taka = false; }
  const W = doc.page.width, M = 48, CW = W - 2 * M;
  const ink = '#101713', muted = '#5B6B62', line = '#E3E8E5', dark = '#0E1714', accent = s.brand_accent || '#FF6A1A';

  // ---- header banner: logo + wordmark on the left, "BOOKING VOUCHER" over the number on the right
  doc.rect(0, 0, W, 108).fill(dark);
  if (fs.existsSync(LOGO_PNG)) doc.image(LOGO_PNG, M, 30, { width: 48, height: 48 });
  const nameW = CW - 60 - 230;
  doc.fillColor('#FFFFFF').font('MB').fontSize(22).text(String(s.business_name || 'Nexus7').toUpperCase(), M + 60, 34, { width: nameW, lineBreak: false, ellipsis: true });
  if (s.tagline_en) doc.fillColor(accent).font('M').fontSize(9).text(s.tagline_en, M + 60, 62, { width: nameW, lineBreak: false, ellipsis: true });
  doc.fillColor('#C9D3CE').font('MB').fontSize(9).text('BOOKING VOUCHER', W - M - 220, 36, { width: 220, align: 'right', characterSpacing: 1.6 });
  doc.fillColor('#FFFFFF').font('MB').fontSize(14).text(d.voucher_no, W - M - 220, 54, { width: 220, align: 'right', lineBreak: false });

  // ---- one column of rows, each as tall as its longest side
  let y = 132;
  const LW = 150, VX = M + LW + 12, VW = CW - LW - 12;
  const moneyW = (n, size) => { const num = Number(n || 0).toLocaleString('en-IN'); if (!taka) return doc.font('MB').fontSize(size).widthOfString('Tk ' + num); return doc.font('T').fontSize(size).widthOfString('৳') + 2 + doc.font('MB').fontSize(size).widthOfString(num); };
  const drawMoney = (n, x, yy, size, color) => {
    const num = Number(n || 0).toLocaleString('en-IN');
    if (!taka) { doc.fillColor(color).font('MB').fontSize(size).text('Tk ' + num, x, yy, { lineBreak: false }); return; }
    doc.fillColor(color).font('T').fontSize(size).text('৳', x, yy - size * 0.18, { lineBreak: false });
    const tw = doc.font('T').fontSize(size).widthOfString('৳') + 2;
    doc.font('MB').fontSize(size).text(num, x + tw, yy, { lineBreak: false });
  };
  const row = (label, value, { kind = 'text', bold = false } = {}) => {
    const size = 10.5;
    const lh = doc.font('M').fontSize(9.5).heightOfString(label, { width: LW });
    const vh = kind === 'text' ? doc.font(bold ? 'MB' : 'M').fontSize(size).heightOfString(String(value ?? '—'), { width: VW }) : 16;
    const h = Math.max(lh, vh, 14) + 12;
    doc.fillColor(muted).font('M').fontSize(9.5).text(label, M, y + 6, { width: LW });
    if (kind === 'money') drawMoney(value, VX, y + 6, size, ink);
    else if (kind === 'pill') {
      const key = String(value || '').toLowerCase().replace(/\s+/g, '_'); const [bg, fg] = PILL[key] || ['#ECEFF1', '#3B4A52'];
      const txt = String(value || '—').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
      const tw = doc.font('MB').fontSize(8.8).widthOfString(txt) + 18;
      doc.roundedRect(VX, y + 4, tw, 18, 9).fill(bg);
      doc.fillColor(fg).font('MB').fontSize(8.8).text(txt, VX + 9, y + 8.6, { lineBreak: false });
    } else doc.fillColor(ink).font(bold ? 'MB' : 'M').fontSize(size).text(String(value ?? '—'), VX, y + 6, { width: VW });
    if (trace) trace.push({ label, top: y, bottom: y + h });
    y += h;
    doc.moveTo(M, y).lineTo(W - M, y).lineWidth(0.6).strokeColor(line).stroke();
  };
  row('Voucher number', d.voucher_no, { bold: true });
  row('Booking ID', d.booking.reference, { bold: true });
  row('Customer', d.customer.name);
  row('Customer ID', d.customer.customer_code || 'Guest booking');
  row('Mobile number', d.customer.mobile);
  row('Facility', d.booking.activity_name_en, { bold: true });
  row('Resource', d.booking.unit_labels);
  row('Date', d.booking.date_label);
  row('Start - end', d.booking.time_label);
  row('Total', d.booking.total, { kind: 'money' });
  row('Advance paid', d.booking.paid, { kind: 'money' });
  row('Due', d.booking.due, { kind: 'money' });
  row('Payment status', d.booking.payment_status === 'covered_by_series' ? 'paid' : d.booking.payment_status, { kind: 'pill' });
  row('Booking status', d.booking.booking_status, { kind: 'pill' });
  row('Voucher status', d.voucher_status, { kind: 'pill' });
  row('Approved', d.approval.approved_at ? `${time.fmtDate(d.approval.approved_at)} ${time.fmtTime(d.approval.approved_at)} by ${d.approval.approved_by}` : 'Pending approval');

  // ---- QR in the middle, dashed divider, terms (all on this one page)
  const H = doc.page.height;
  const termsH = doc.font('M').fontSize(8.2).heightOfString('Terms: ' + (d.terms_en || ''), { width: CW });
  const room = H - 36 - termsH - 40 - (y + 18);
  const qs = Math.max(96, Math.min(150, room - 30));
  y += 18;
  doc.image(qrPng, (W - qs) / 2, y, { width: qs, height: qs });
  if (trace) trace.push({ label: 'qr', top: y, bottom: y + qs });
  y += qs + 6;
  doc.fillColor(ink).font('MB').fontSize(10).text('Show at the counter', M, y, { width: CW, align: 'center' });
  y += 22;
  doc.moveTo(M, y).lineTo(W - M, y).dash(4, { space: 4 }).lineWidth(1).strokeColor('#B8C2BD').stroke().undash();
  y += 12;
  doc.fillColor(muted).font('M').fontSize(8.2).text('Terms: ' + (d.terms_en || ''), M, y, { width: CW });
  if (trace) { trace.push({ label: 'terms', top: y, bottom: y + termsH }); trace.push({ label: 'footer', top: H - 30, bottom: H - 20 }); }
  doc.fillColor(muted).font('M').fontSize(7.6).text(`${[s.business_address_en, VENUE.plusCode].filter(Boolean).join(' · ')} · Issued ${time.fmtDate(v.issued_at)} · Times in Asia/Dhaka${s.business_phone ? ' · ' + s.business_phone : ''}`, M, H - 30, { width: CW, align: 'center', lineBreak: false });
  doc.end();
}

/** Minimal public validation: no names, phones, amounts or payment data. */
function validation(token) {
  let v = db.get().prepare('SELECT * FROM vouchers WHERE qr_token = ?').get(String(token || ''));
  if (!v) { const occ = require('./gate').seriesOccurrence(token); v = occ ? vouchers.byBooking(occ.id) : null; } // v8.2 master voucher
  if (!v) return { valid: false };
  const b = bookings.byId(v.booking_id);
  const status = vouchers.effectiveStatus(v, b);
  const act = bookings.getActivity(b.activity);
  return {
    valid: status === 'approved',
    voucher_status: status,
    voucher_no_tail: v.voucher_no.slice(-4),
    activity_en: act.name_en, activity_bn: act.name_bn,
    area: b.unit_labels,
    date_label: time.fmtDate(b.start_at),
    time_label: `${time.fmtTime(b.start_at)} – ${time.fmtTime(b.end_at)}`,
    _voucher_id: v.id,
  };
}

async function dataWithQr(b, v) {
  const d = data(b, v);
  d.qr_svg = await QRCode.toString(d.qr_url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#101713', light: '#FFFFFF' } });
  return d;
}

/** POS sales invoice PDF (80 mm receipt width friendly, A6). */
function invoicePdf(res, sale) {
  const s = settings.getAll();
  const doc = new PDFDocument({ size: 'A5', margin: 36, info: { Title: `Invoice ${sale.invoice_no}`, Author: s.business_name } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${sale.invoice_no}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  doc.pipe(res);
  fonts(doc);
  const W = doc.page.width, M = 36, ink = '#101713', muted = '#5B6B62';
  header(doc, sale.status === 'void' ? 'INVOICE (VOID)' : 'SALES INVOICE', sale.invoice_no, s);
  let y = 100;
  const kv = (k, v) => { doc.fillColor(muted).font('M').fontSize(8).text(k, M, y, { width: 100 }); doc.fillColor(ink).font('M').fontSize(9.5).text(v, M + 100, y - 1); y += 15; };
  kv('Sale date', `${time.fmtDate(sale.created_at)} ${time.fmtTime(sale.created_at)} (business day ${time.fmtYmd(sale.business_date)})`);
  kv('Staff', sale.staff_name);
  if (sale.customer_name || sale.customer_mobile) kv('Customer', [sale.customer_name, sale.customer_mobile].filter(Boolean).join(' · '));
  kv('Payment method', sale.method + (sale.trx_id ? ` · ${sale.trx_id}` : ''));
  y += 8;
  const cols = [M, M + 170, M + 215, M + 280, W - M - 70];
  doc.rect(M, y, W - 2 * M, 18).fill('#EEF3EF');
  doc.fillColor(ink).font('MB').fontSize(8.5);
  ['Product', 'Qty', 'Unit price', 'Discount', 'Total'].forEach((h, i) => doc.text(h, cols[i] + 4, y + 5, { width: i === 4 ? 66 : 90, align: i === 4 ? 'right' : 'left' }));
  y += 24;
  doc.font('M').fontSize(9);
  for (const it of sale.items) {
    doc.fillColor(ink).text(it.name, cols[0] + 4, y, { width: 160 });
    doc.text(String(it.qty), cols[1] + 4, y); doc.text(money(it.unit_price), cols[2] + 4, y); doc.text(it.discount ? money(it.discount) : '—', cols[3] + 4, y);
    doc.text(money(it.line_total), cols[4] + 4, y, { width: 66, align: 'right' });
    y += 18;
  }
  doc.moveTo(M, y).lineTo(W - M, y).lineWidth(0.5).stroke('#D9E2DC'); y += 8;
  const tot = (k, v, b) => { doc.fillColor(b ? ink : muted).font(b ? 'MB' : 'M').fontSize(b ? 11 : 9).text(k, W - M - 220, y, { width: 140, align: 'right' }); doc.text(v, W - M - 76, y, { width: 76, align: 'right' }); y += b ? 18 : 14; };
  const lineDisc = sale.items.reduce((a, i) => a + i.discount, 0);
  tot('Subtotal', money(sale.subtotal - lineDisc));
  if (sale.discount - lineDisc > 0) tot('Discount', '- ' + money(sale.discount - lineDisc));
  tot('Total amount', money(sale.total), true);
  if (sale.status === 'void') { y += 6; doc.fillColor('#B3203A').font('MB').fontSize(10).text(`VOID: ${sale.void_reason || ''}`, M, y); }
  doc.fillColor(muted).font('M').fontSize(7.5).text(`${s.business_name}${s.business_phone ? ' · ' + s.business_phone : ''} · Thank you!`, M, doc.page.height - 60, { width: W - 2 * M, align: 'center' });
  doc.end();
}


// ---------------------------------------------------------------- v8.2 master (combined) voucher for a recurring series
// One voucher for every date of the series: the QR carries only the series code; at the gate the server finds the date
// that is on today (each date still needs its own approval and payment — the gate decides).
const seriesQrUrl = (s) => `${config.publicBaseUrl}/v/${s.code}`;
function seriesData(s) {
  const recurring = require('./recurring');
  const view = recurring.view(s);
  const st = settings.getAll();
  const cust = db.get().prepare('SELECT customer_code, full_name, mobile FROM customers WHERE id = ?').get(s.customer_id) || {};
  const act = bookings.getActivity(s.activity) || {};
  const dates = view.sessions.map((b) => ({ reference: b.reference, date: b.date_label, time: b.time_label, status: b.booking_status, voucher_no: b.voucher ? b.voucher.voucher_no : null,
    voucher_status: b.voucher ? b.voucher.status : null, cancellation: b.cancellation ? b.cancellation.status : null, price: b.total }));
  const live = dates.filter((d) => !['cancelled', 'rejected', 'expired'].includes(d.status));
  return {
    code: s.code, qr_url: seriesQrUrl(s), status: s.status, payment_status: s.payment_status, is_sample: !!s.is_sample,
    customer: { name: cust.full_name, mobile: cust.mobile, customer_code: cust.customer_code },
    facility_en: act.name_en, facility_bn: act.name_bn, unit_code: s.unit_code, time_label: view.time_label,
    start_label: view.start_label, end_label: view.end_label, sessions: live.length, approved: live.filter((d) => ['approved', 'completed'].includes(d.status)).length,
    total: view.total, paid: view.paid, due: view.due, dates,
    terms_en: st.voucher_terms_en, terms_bn: st.voucher_terms_bn,
    business: { name: st.business_name, phone: st.business_phone },
  };
}
async function seriesDataWithQr(s) {
  const d = seriesData(s);
  d.qr_svg = await QRCode.toString(d.qr_url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#101713', light: '#FFFFFF' } });
  return d;
}
async function seriesPdf(res, s) {
  const d = seriesData(s);
  const st = settings.getAll();
  const qrPng = await QRCode.toBuffer(d.qr_url, { margin: 1, width: 360, errorCorrectionLevel: 'M' });
  const doc = new PDFDocument({ size: 'A4', margins: { top: 0, bottom: 0, left: 0, right: 0 }, info: { Title: `${st.business_name} master voucher ${d.code}`, Author: st.business_name } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${d.code}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  doc.pipe(res);
  fonts(doc);
  const W = doc.page.width, H = doc.page.height, M = 44, CW = W - 2 * M;
  const ink = '#101713', muted = '#5B6B62', line = '#E3E8E5', dark = '#0E1714', accent = st.brand_accent || '#FF6A1A';
  const head = (cont) => {
    doc.rect(0, 0, W, 96).fill(dark);
    if (fs.existsSync(LOGO_PNG)) doc.image(LOGO_PNG, M, 26, { width: 44, height: 44 });
    doc.fillColor('#FFFFFF').font('MB').fontSize(20).text(String(st.business_name || 'Nexus7').toUpperCase(), M + 56, 30, { width: CW - 290, lineBreak: false, ellipsis: true });
    doc.fillColor(accent).font('M').fontSize(9).text(cont ? 'Master voucher (continued)' : (st.tagline_en || ''), M + 56, 58, { width: CW - 290, lineBreak: false, ellipsis: true });
    doc.fillColor('#C9D3CE').font('MB').fontSize(9).text('MASTER VOUCHER', W - M - 230, 32, { width: 230, align: 'right', characterSpacing: 1.6 });
    doc.fillColor('#FFFFFF').font('MB').fontSize(13).text(d.code, W - M - 230, 50, { width: 230, align: 'right', lineBreak: false });
  };
  head(false);
  let y = 116;
  const kv = (k, v, x, w) => { doc.fillColor(muted).font('M').fontSize(8.5).text(k, x, y, { width: w }); doc.fillColor(ink).font('MB').fontSize(10.5).text(String(v ?? '—'), x, y + 12, { width: w }); };
  const qs = 120;
  doc.image(qrPng, W - M - qs, y, { width: qs, height: qs });
  const cw = (CW - qs - 16) / 2;
  kv('Customer', d.customer.name, M, cw); kv('Customer ID', d.customer.customer_code || '—', M + cw, cw); y += 36;
  kv('Facility', `${d.facility_en}${d.unit_code ? ' · ' + d.unit_code : ''}`, M, cw); kv('Time', d.time_label, M + cw, cw); y += 36;
  kv('Dates', `${d.start_label} – ${d.end_label} · ${d.sessions} sessions`, M, cw); kv('Total / paid / due', `Tk ${d.total} / Tk ${d.paid} / Tk ${d.due}`, M + cw, cw); y += 40;
  doc.fillColor(muted).font('M').fontSize(8).text('Show this QR at the gate on any date below. Each date is checked by the server (approval and payment).', M, y, { width: CW - qs - 16 });
  y = Math.max(y + 24, 116 + qs + 14);
  const cols = [['#', 24], ['Date', 70], ['Time', 130], ['Booking ID', 150], ['Voucher', 90], ['Status', CW - 464]];
  const th = () => { let x = M; doc.rect(M, y, CW, 18).fill('#F1F4F2'); for (const [t, w] of cols) { doc.fillColor(muted).font('MB').fontSize(8).text(t, x + 4, y + 5, { width: w - 6, lineBreak: false }); x += w; } y += 18; };
  th();
  d.dates.forEach((r, i) => {
    if (y > H - 70) { doc.addPage(); head(true); y = 116; th(); }
    let x = M;
    const status = r.cancellation === 'requested' ? 'cancel requested' : r.cancellation === 'refund_pending' ? 'cancelled (refund pending)' : r.cancellation === 'refunded' ? 'cancelled · refunded' : r.status.replace('_', ' ');
    const vals = [String(i + 1), r.date, r.time, r.reference, r.voucher_no ? r.voucher_no.slice(-8) : '—', status];
    cols.forEach(([, w], k) => { doc.fillColor(['cancelled', 'rejected', 'expired'].includes(r.status) ? '#9AA5A0' : ink).font(k === 1 ? 'MB' : 'M').fontSize(8.5).text(vals[k], x + 4, y + 4, { width: w - 6, lineBreak: false, ellipsis: true }); x += w; });
    y += 16; doc.moveTo(M, y).lineTo(W - M, y).lineWidth(0.5).strokeColor(line).stroke();
  });
  y += 12;
  if (y > H - 80) { doc.addPage(); head(true); y = 116; }
  doc.fillColor(muted).font('M').fontSize(7.8).text('Terms: ' + (d.terms_en || ''), M, y, { width: CW });
  doc.fillColor(muted).font('M').fontSize(7.4).text(`Printed ${time.fmtDate(db.now())} · dd/mm/yy · Times in Asia/Dhaka${d.is_sample ? ' · SAMPLE' : ''}`, M, H - 28, { width: CW, align: 'center', lineBreak: false });
  doc.end();
}

module.exports = { data, dataWithQr, pdf, validation, qrUrl, invoicePdf, seriesData, seriesDataWithQr, seriesPdf };
