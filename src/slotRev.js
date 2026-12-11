'use strict';
// v8.28 One small "slots changed" counter. Every change to what the public can book — a reservation made or released
// (online, admin/walk-in, recurring, tournament, maintenance/closure), a booking status change (held -> booked, cancelled,
// expired) or a closed day — moves it on. Pages ask GET /api/public/slots-rev every few seconds (a few bytes) and re-read
// the slots only when it changed, so a cancellation or an admin booking shows everywhere within seconds without heavy
// polling. The value starts from the process start time, so a restart simply makes every open page refresh once.
const boot = Date.now().toString(36);
let n = 0;
module.exports = { bump() { n++; }, get() { return `${boot}.${n}`; } };
