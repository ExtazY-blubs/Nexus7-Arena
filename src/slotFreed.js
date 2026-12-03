'use strict';
// v8.2 Slot-freed broadcast. Whenever a booking that held a future slot is cancelled (by the customer, by staff, or a
// whole recurring series), every player hears about it at once: a high-priority Web Push to every subscribed device plus
// an in-app notification for every active customer (except the one who cancelled). Several dates cancelled together
// (a bulk / recurring cancellation, or "Confirm all" in the admin) are collected with batch() and sent as ONE message
// per facility, never one per date.
const db = require('./db');
const time = require('./time');
const settings = require('./settings');

let depth = 0;
let pending = [];
const sent = []; // what was broadcast (tests read this)

/** Run fn; every slot freed inside it is announced once, after it finishes. Nested batches join the outer one. */
function batch(fn) {
  depth++;
  let ok = false;
  try { const r = fn(); ok = true; return r; }
  finally { depth--; if (!depth) { const list = pending; pending = []; if (ok) flush(list); } }
}

/** Called by bookings.transition when a booking that held a future slot is cancelled. */
function freed(b, prevStatus) {
  if (!b || !['pending', 'on_hold', 'approved'].includes(prevStatus) || b.start_at <= db.now()) return;
  if (settings.get('slot_freed_broadcast') === false) return;
  pending.push(b);
  if (!depth) { const list = pending; pending = []; flush(list); }
}

function flush(list) {
  if (!list.length) return;
  const byAct = new Map();
  for (const b of list) { if (!byAct.has(b.activity)) byAct.set(b.activity, []); byAct.get(b.activity).push(b); }
  for (const [activity, rows] of byAct) announce(activity, rows.sort((a, c) => a.start_at - c.start_at));
}

function message(activity, rows) {
  const act = require('./bookings').getActivity(activity) || { name_en: activity, name_bn: activity };
  const dates = [...new Set(rows.map((b) => time.fmtDate(b.start_at)))];
  const times = [...new Set(rows.map((b) => `${time.fmtTime(b.start_at)} – ${time.fmtTime(b.end_at)}`))];
  const tLabel = times.length === 1 ? times[0] : `${times[0]} +${times.length - 1}`;
  const dLabel = dates.length <= 4 ? dates.join(', ') : `${dates.slice(0, 3).join(', ')} +${dates.length - 3}`;
  const bnDigits = (s) => String(s).replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[d]);
  const sample = rows.every((b) => b.is_sample) ? ' (SAMPLE)' : '';
  const link = `/book.html?activity=${encodeURIComponent(activity)}&date=${rows[0].booking_date}`;
  return {
    link,
    titleEn: `Slot available: ${act.name_en}${sample}`,
    titleBn: `স্লট খালি হয়েছে: ${act.name_bn || act.name_en}${sample}`,
    bodyEn: rows.length === 1 ? `${act.name_en} · ${dLabel} · ${tLabel} is free again. Book now before it goes.`
      : `${act.name_en} · ${rows.length} slots free again (${dLabel}) · ${tLabel}. Book now before they go.`,
    bodyBn: rows.length === 1 ? `${act.name_bn || act.name_en} · ${bnDigits(dLabel)} · ${bnDigits(tLabel)} আবার খালি। এখনই বুক করুন।`
      : `${act.name_bn || act.name_en} · ${bnDigits(rows.length)}টি স্লট আবার খালি (${bnDigits(dLabel)}) · ${bnDigits(tLabel)}। এখনই বুক করুন।`,
    dates, times,
  };
}

function announce(activity, rows) {
  const m = message(activity, rows);
  const owners = new Set(rows.map((b) => b.customer_id).filter(Boolean));
  const notify = require('./notify');
  const tag = `slot-freed-${activity}-${rows[0].booking_date}`;
  let inApp = 0, devices = 0;
  if (notify.enabled('slot_freed')) {
    // In-app alert for every active player; notify also sends each one's devices a high-priority push in their language.
    const push = require('./push');
    for (const c of db.get().prepare(`SELECT id FROM customers WHERE status = 'active'`).all()) {
      if (owners.has(c.id)) continue;
      notify.toCustomer(c.id, 'slot_freed', m.titleEn, m.titleBn, m.bodyEn, m.bodyBn, m.link, { tag }); inApp++;
      devices += push.count(c.id);
    }
  } else {
    // In-app alerts switched off: still push to every subscribed device (both languages in one message).
    devices = require('./push').broadcast({ title: `${m.titleEn} · ${m.titleBn}`, body: `${m.bodyEn}\n${m.bodyBn}`, url: m.link, tag }, { except: [...owners] });
  }
  sent.push({ activity, bookings: rows.map((b) => b.reference), ...m, in_app: inApp, devices });
}

module.exports = { batch, freed, sent, message };
