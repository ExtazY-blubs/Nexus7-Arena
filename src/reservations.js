'use strict';
// THE single conflict mechanism. Online, admin/manual, recurring, tournament and maintenance
// reservations all go through reserve(), which must run inside db.immediate().
//
// Two reservations conflict when they share a unit and their times overlap
// (start-inclusive, end-exclusive: a.start < b.end AND b.start < a.end).
// Units have a capacity (1 for turf halves and pool tables, N swimmers for the pool);
// the peak concurrent load on a unit plus the new quantity must not exceed capacity.

const db = require('./db');
const time = require('./time');
const settings = require('./settings');
const { HttpError } = require('./util');

const unitsByKind = (kind) => db.get().prepare('SELECT * FROM resources WHERE kind = ? AND bookable = 1 AND active = 1 ORDER BY sort, id').all(kind);
const unitByCode = (code) => db.get().prepare('SELECT * FROM resources WHERE code = ?').get(code);
const unitById = (id) => db.get().prepare('SELECT * FROM resources WHERE id = ?').get(id);

/** Expand a resource code to bookable units (the full turf becomes its two halves). */
function expandUnit(code) {
  const r = unitByCode(code);
  if (!r) return [];
  if (r.bookable) return [r];
  return db.get().prepare('SELECT * FROM resources WHERE parent_id = ? AND bookable = 1 AND active = 1 ORDER BY sort').all(r.id);
}

function overlapping(unitIds, startAt, endAt, excludeReservationId = 0) {
  if (!unitIds.length) return [];
  const q = `SELECT ru.unit_id, ru.start_at, ru.end_at, ru.quantity, ru.reservation_id, r.kind, r.booking_id
    FROM reservation_units ru JOIN reservations r ON r.id = ru.reservation_id
    WHERE ru.active = 1 AND ru.unit_id IN (${unitIds.map(() => '?').join(',')})
      AND ru.start_at < ? AND ru.end_at > ? AND ru.reservation_id <> ?`;
  return db.get().prepare(q).all(...unitIds, endAt, startAt, excludeReservationId);
}

/** Peak concurrent quantity on one unit inside [startAt, endAt) from the given rows. */
function peakLoad(rows, startAt, endAt) {
  const ev = [];
  for (const r of rows) {
    ev.push([Math.max(r.start_at, startAt), r.quantity]);
    ev.push([Math.min(r.end_at, endAt), -r.quantity]);
  }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // ends before starts at the same instant
  let cur = 0, peak = 0;
  for (const [, q] of ev) { cur += q; if (cur > peak) peak = cur; }
  return peak;
}

function freeCapacity(unit, startAt, endAt, excludeReservationId = 0) {
  const rows = overlapping([unit.id], startAt, endAt, excludeReservationId);
  return unit.capacity - peakLoad(rows, startAt, endAt);
}

/**
 * Atomically check and insert. MUST be called inside db.immediate().
 * units: [{ unit_id, quantity }]
 */
function reserve({ kind, bookingId = null, activity = null, startAt, endAt, units, note = null, createdBy = null, excludeReservationId = 0 }) {
  const d = db.get();
  if (!d.inTransaction) throw new Error('reserve() must run inside db.immediate()');
  if (!(endAt > startAt)) throw new HttpError(400, 'bad_interval', 'End time must be after start time.');
  if (!units.length) throw new HttpError(409, 'no_units', 'No bookable unit is available.');
  for (const u of units) {
    const unit = unitById(u.unit_id);
    if (!unit || !unit.active || !unit.bookable) throw new HttpError(409, 'unit_unavailable', 'That area is not available.');
    if (freeCapacity(unit, startAt, endAt, excludeReservationId) < u.quantity) {
      throw new HttpError(409, 'slot_taken', `${unit.name_en} is no longer free for that time. Please pick another slot.`, { unit: unit.code });
    }
  }
  const t = db.now();
  const rid = d.prepare(`INSERT INTO reservations(kind, booking_id, activity, start_at, end_at, status, note, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`).run(kind, bookingId, activity, startAt, endAt, note, createdBy, t).lastInsertRowid;
  const ins = d.prepare('INSERT INTO reservation_units(reservation_id, unit_id, start_at, end_at, quantity, active) VALUES (?, ?, ?, ?, ?, 1)');
  for (const u of units) ins.run(rid, u.unit_id, startAt, endAt, u.quantity);
  require('./slotRev').bump(); // v8.28 open pages re-read the slots within seconds
  return Number(rid);
}

function release(reservationId) {
  const d = db.get();
  d.prepare(`UPDATE reservations SET status = 'released', released_at = ? WHERE id = ? AND status = 'active'`).run(db.now(), reservationId);
  d.prepare('UPDATE reservation_units SET active = 0 WHERE reservation_id = ?').run(reservationId);
  require('./slotRev').bump();
}

function activeReservationForBooking(bookingId) {
  return db.get().prepare(`SELECT * FROM reservations WHERE booking_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1`).get(bookingId);
}

function releaseForBooking(bookingId) {
  const r = activeReservationForBooking(bookingId);
  if (r) release(r.id);
}

function unitsOfReservation(reservationId) {
  return db.get().prepare(`SELECT ru.unit_id, ru.quantity, res.code, res.name_en, res.name_bn FROM reservation_units ru
    JOIN resources res ON res.id = ru.unit_id WHERE ru.reservation_id = ? ORDER BY res.sort`).all(reservationId);
}

/** Quantity a booking takes from each unit (swimming: hire = whole pool, per_person = swimmers). */
function quantityFor(activity, unit, requested) {
  if (activity.unit_mode !== 'capacity') return 1;
  if (settings.get('swimming_mode') === 'per_person') return Math.max(1, requested || 1);
  return unit.capacity;
}

/**
 * Pick the units an activity needs for an interval.
 * full_turf  -> both halves
 * one_unit   -> the requested unit, or the first free one in sort order (Half A before Half B)
 * capacity   -> the single pool unit with the needed quantity
 */
function chooseUnits(activity, startAt, endAt, { unitCode = null, quantity = 1, excludeReservationId = 0 } = {}) {
  const all = unitsByKind(activity.unit_kind);
  if (!all.length) throw new HttpError(409, 'no_units', 'This activity has no active units.');
  if (activity.unit_mode === 'full_turf') return all.map((u) => ({ unit_id: u.id, quantity: 1, unit: u }));
  if (activity.unit_mode === 'capacity') {
    const u = all[0];
    return [{ unit_id: u.id, quantity: quantityFor(activity, u, quantity), unit: u }];
  }
  if (unitCode) {
    const u = all.find((x) => x.code === unitCode);
    if (!u) throw new HttpError(400, 'bad_unit', 'Unknown area.');
    return [{ unit_id: u.id, quantity: 1, unit: u }];
  }
  for (const u of all) {
    if (freeCapacity(u, startAt, endAt, excludeReservationId) >= 1) return [{ unit_id: u.id, quantity: 1, unit: u }];
  }
  throw new HttpError(409, 'slot_taken', 'Every area is taken for that time. Please pick another slot.');
}

/**
 * Hour grid for one activity and day. Read-only; the real check happens in reserve().
 */
function availability(activity, dateStr, { nowSec = db.now(), quote } = {}) {
  const units = unitsByKind(activity.unit_kind);
  const dayStart = time.toEpoch(dateStr, activity.open_minute);
  const dayEnd = time.toEpoch(dateStr, activity.close_minute);
  const rows = overlapping(units.map((u) => u.id), dayStart, dayEnd);
  const swimMode = settings.get('swimming_mode');
  const slots = [];
  for (let m = activity.open_minute; m + activity.slot_minutes <= activity.close_minute; m += activity.slot_minutes) {
    const s = time.toEpoch(dateStr, m);
    const e = s + activity.slot_minutes * 60;
    const perUnit = units.map((u) => {
      const ur = rows.filter((r) => r.unit_id === u.id && r.start_at < e && r.end_at > s);
      return { code: u.code, name_en: u.name_en, name_bn: u.name_bn, capacity: u.capacity, free: u.capacity - peakLoad(ur, s, e), maintenance: ur.some((r) => r.kind === 'maintenance' || r.kind === 'closure') };
    });
    let state = 'open';
    let freeUnits = perUnit.filter((u) => u.free >= 1).length;
    let freeCap = null;
    if (activity.unit_mode === 'full_turf') {
      if (perUnit.some((u) => u.free < 1)) state = perUnit.some((u) => u.maintenance) ? 'maintenance' : 'booked';
    } else if (activity.unit_mode === 'one_unit') {
      if (freeUnits === 0) state = perUnit.every((u) => u.maintenance) ? 'maintenance' : 'booked';
    } else {
      const u = perUnit[0];
      freeCap = u.free;
      const need = swimMode === 'per_person' ? 1 : u.capacity;
      if (u.free < need) state = u.maintenance ? 'maintenance' : 'booked';
    }
    if (e <= nowSec || s < nowSec) state = state === 'open' ? 'past' : state;
    const lp = time.parts(s);
    const slot = {
      minute: m, start_at: s, end_at: e, label: time.fmtTime(s), state,
      floodlit: lp.minute >= 18 * 60 || lp.minute < 6 * 60,
      units: perUnit.map(({ code, name_en, name_bn, free, maintenance }) => ({ code, name_en, name_bn, free: free >= 1, maintenance })),
      free_units: freeUnits, total_units: units.length, free_capacity: freeCap,
    };
    if (quote) {
      // v8.26.2 priced for the court(s) a booking of this slot would get (as bookings.quoteUnitIds): one court of its
      // own rate shows that rate; "any free" = the first free court; full turf = both halves; swimming = the pool.
      const free1 = perUnit.findIndex((u) => u.free >= 1);
      const ids = activity.unit_mode === 'one_unit' ? (free1 >= 0 ? [units[free1].id] : []) : activity.unit_mode === 'capacity' ? units.slice(0, 1).map((u) => u.id) : units.map((u) => u.id);
      const q = quote(s, e, ids);
      slot.price = q.price_set ? q.total : null;
      slot.peak = q.price_set ? q.segments.some((x) => x.label === 'peak' || x.label === 'holiday') : false;
    }
    slots.push(slot);
  }
  return { activity: activity.code, date: dateStr, slots };
}

module.exports = {
  unitsByKind, unitByCode, unitById, expandUnit, overlapping, peakLoad, freeCapacity,
  reserve, release, releaseForBooking, activeReservationForBooking, unitsOfReservation, chooseUnits, availability, quantityFor,
};
