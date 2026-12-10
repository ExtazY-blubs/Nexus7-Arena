'use strict';
// Tournament management (Blueprint §16): create, team & player registration, fees (manual payment flow),
// fixture generator (league / knockout / group + knockout), match scheduling through the ONE reservation
// mechanism, results, points table, leaderboard, winner announcement and notifications.
const db = require('./db');
const time = require('./time');
const R = require('./reservations');
const bookings = require('./bookings');
const audit = require('./audit');
const notify = require('./notify');
const { fail, int, str, normMobile, makeId } = require('./util');

const byId = (id) => db.get().prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
const byCode = (c) => db.get().prepare('SELECT * FROM tournaments WHERE code = ?').get(String(c || '').toUpperCase());
const teamById = (id) => db.get().prepare('SELECT * FROM tournament_teams WHERE id = ?').get(id);

// v8.4 ONE registration rule for creation, listing, detail and registration (the "Booking closed" fix):
// - every open status name is accepted (registration / open / published / upcoming / active),
// - a date-only deadline lasts until 23:59:59 Asia/Dhaka of that day; dd/mm/yy or dd/mm/yyyy is converted, never new Date(),
// - an empty / 0 / null team or player limit means unlimited, never "full".
const OPEN_STATUSES = ['registration', 'open', 'published', 'upcoming', 'active'];
const isOpenStatus = (s) => OPEN_STATUSES.includes(String(s || '').toLowerCase());
/** 'YYYY-MM-DD', 'dd/mm/yy' or 'dd/mm/yyyy' (also '-' or '.') -> 'YYYY-MM-DD' or null. Never uses new Date(string). */
function isoDate(s) {
  const v = String(s ?? '').trim();
  if (!v) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return time.isValidDate(`${m[1]}-${m[2]}-${m[3]}`) ? `${m[1]}-${m[2]}-${m[3]}` : null;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(v);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const iso = `${y}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  return time.isValidDate(iso) ? iso : null;
}
/** True once the deadline day is over in Dhaka (23:59:59 +06:00). */
function deadlinePassed(deadline, nowSec = Math.floor(Date.now() / 1000)) {
  const iso = isoDate(deadline);
  if (!iso) return false; // no (or unreadable) deadline never closes registration on its own
  return nowSec > time.toEpoch(iso, 24 * 60) - 1;
}
/** null / '' / 0 = unlimited. */
const flag = (x) => (x === true || x === 1 || x === '1' || x === 'true' || x === 'on' ? 1 : 0);
const limit = (n) => { const v = int(n); return v && v > 0 ? v : null; };
const STAGES = { r16: 'Round of 16', qf: 'Quarter-final', sf: 'Semi-final', final: 'Final', third: 'Third place', group: 'Group', league: 'League' };

function validate(b, existing = {}) {
  const v = {
    name_en: str(b.name_en ?? existing.name_en, 120), name_bn: str(b.name_bn ?? existing.name_bn, 120) || null,
    sport: str(b.sport ?? existing.sport, 40), format: str(b.format ?? existing.format, 20),
    start_date: str(b.start_date ?? existing.start_date, 10), end_date: str(b.end_date ?? existing.end_date, 10),
    registration_deadline: isoDate(b.registration_deadline ?? existing.registration_deadline),
    registration_fee: int(b.registration_fee ?? existing.registration_fee) ?? 0, prize_money: int(b.prize_money ?? existing.prize_money) ?? 0,
    prize_note: str(b.prize_note ?? existing.prize_note, 300) || null,
    max_teams: b.max_teams === '' || b.max_teams === null ? 0 : int(b.max_teams ?? existing.max_teams) ?? 8, team_size_min: int(b.team_size_min ?? existing.team_size_min) ?? 5,
    team_size_max: b.team_size_max === '' || b.team_size_max === null ? 0 : int(b.team_size_max ?? existing.team_size_max) ?? 10, groups_count: int(b.groups_count ?? existing.groups_count) ?? 2,
    match_minutes: int(b.match_minutes ?? existing.match_minutes) ?? 60,
    description_en: str(b.description_en ?? existing.description_en, 2000) || null, description_bn: str(b.description_bn ?? existing.description_bn, 2000) || null,
    rules_en: str(b.rules_en ?? existing.rules_en, 3000) || null, image: str(b.image ?? existing.image, 300) || null,
    registration_closed: flag(b.registration_closed ?? existing.registration_closed), hide_public: flag(b.hide_public ?? existing.hide_public),
  };
  const errors = {};
  if (v.name_en.length < 3) errors.name_en = 'Enter a tournament name.';
  if (!bookings.getActivity(v.sport) && v.sport !== 'other') errors.sport = 'Choose a sport.';
  if (!['league', 'knockout', 'group_knockout'].includes(v.format)) errors.format = 'Choose a format.';
  if (!time.isValidDate(v.start_date)) errors.start_date = 'Choose a start date.';
  if (!time.isValidDate(v.end_date) || v.end_date < v.start_date) errors.end_date = 'End date must be on or after the start.';
  if (v.registration_fee < 0 || v.prize_money < 0) errors.registration_fee = 'Amounts cannot be negative.';
  const rawDl = b.registration_deadline ?? existing.registration_deadline;
  if (rawDl && String(rawDl).trim() && !v.registration_deadline) errors.registration_deadline = 'Choose a valid date.';
  if (v.max_teams !== 0 && (v.max_teams < 2 || v.max_teams > 64)) errors.max_teams = 'Between 2 and 64 teams (leave empty for no limit).';
  if (v.team_size_min < 1 || (v.team_size_max !== 0 && (v.team_size_max < v.team_size_min || v.team_size_max > 40))) errors.team_size_max = 'Check the team size.';
  if (v.groups_count < 1 || v.groups_count > 8) errors.groups_count = 'Between 1 and 8 groups.';
  if (v.match_minutes < 15 || v.match_minutes > 300 || v.match_minutes % 15) errors.match_minutes = 'Match length in 15-minute steps.';
  if (Object.keys(errors).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: errors });
  return v;
}

function create(b, { staff, ip, isSample = false }) {
  const v = validate(b);
  return db.immediate(() => {
    const code = makeId('TUR', v.start_date);
    const t = db.now();
    const id = Number(db.get().prepare(`INSERT INTO tournaments(code, name_en, name_bn, sport, format, start_date, end_date, registration_deadline, registration_fee, prize_money, prize_note,
      max_teams, team_size_min, team_size_max, groups_count, match_minutes, description_en, description_bn, rules_en, image, registration_closed, hide_public, status, is_sample, created_by, created_at, updated_at)
      VALUES (@code, @name_en, @name_bn, @sport, @format, @start_date, @end_date, @registration_deadline, @registration_fee, @prize_money, @prize_note,
      @max_teams, @team_size_min, @team_size_max, @groups_count, @match_minutes, @description_en, @description_bn, @rules_en, @image, @registration_closed, @hide_public, @status, @is_sample, @by, @t, @t)`) // v8.26.7 hide / close ticked on create were not saved
      .run({ ...v, code, status: isOpenStatus(b.status) ? 'registration' : 'draft', is_sample: isSample ? 1 : 0, by: staff ? staff.id : null, t }).lastInsertRowid);
    audit.log(staff ? { type: 'staff', id: staff.id } : { type: 'system' }, 'tournament.create', 'tournament', id, null, { code, name: v.name_en }, null, ip);
    return byId(id);
  });
}

function update(id, b, { staff, ip }) {
  const t0 = byId(id);
  if (!t0) fail(404, 'not_found', 'Tournament not found.');
  const v = validate(b, t0);
  db.get().prepare(`UPDATE tournaments SET name_en=@name_en, name_bn=@name_bn, sport=@sport, format=@format, start_date=@start_date, end_date=@end_date,
    registration_deadline=@registration_deadline, registration_fee=@registration_fee, prize_money=@prize_money, prize_note=@prize_note, max_teams=@max_teams,
    team_size_min=@team_size_min, team_size_max=@team_size_max, groups_count=@groups_count, match_minutes=@match_minutes, description_en=@description_en,
    description_bn=@description_bn, rules_en=@rules_en, image=@image, registration_closed=@registration_closed, hide_public=@hide_public, updated_at=@t WHERE id=@id`).run({ ...v, t: db.now(), id });
  audit.log({ type: 'staff', id: staff.id }, 'tournament.update', 'tournament', id, null, v, null, ip);
  return byId(id);
}

// v8.4.1 an "ongoing" tournament can go back to registration as long as no match has a result yet (a tournament that
// was started by mistake before its dates closed registration and could not be reopened).
const STATUS_FLOW = { draft: ['registration', 'cancelled'], registration: ['ongoing', 'draft', 'cancelled'], ongoing: ['completed', 'cancelled', 'registration'], completed: [], cancelled: [] };
function setStatus(id, to, { staff, reason, ip }) {
  if (isOpenStatus(to)) to = 'registration'; // open / published / upcoming / active are the same state
  const t0 = byId(id);
  if (!t0) fail(404, 'not_found', 'Tournament not found.');
  if (!(STATUS_FLOW[isOpenStatus(t0.status) ? 'registration' : t0.status] || []).includes(to)) fail(409, 'bad_transition', `A ${t0.status} tournament cannot become ${to}.`);
  if (to === 'cancelled' && !reason) fail(400, 'reason_required', 'Please give a reason.');
  // v8.25 "Start tournament" before the first day made a 16–24 Dec event show Ongoing on 9 Dec. Closing registration
  // is a separate switch (registration_closed) and never changes the event's state.
  if (to === 'ongoing' && t0.start_date && time.today() < t0.start_date) {
    fail(409, 'not_started', `It starts on ${t0.start_date.split('-').reverse().join('/')} — it can be started from that day. To stop new teams now, use Close registration.`);
  }
  if (t0.status === 'ongoing' && to === 'registration'
    && db.get().prepare('SELECT 1 FROM tournament_matches WHERE tournament_id = ? AND (home_score IS NOT NULL OR away_score IS NOT NULL) LIMIT 1').get(id)) {
    fail(409, 'results_recorded', 'Match results are already recorded, so registration cannot be reopened.');
  }
  return db.immediate(() => {
    if (to === 'cancelled') for (const m of matches(id)) if (m.reservation_id) R.release(m.reservation_id);
    db.get().prepare('UPDATE tournaments SET status = ?, updated_at = ? WHERE id = ?').run(to, db.now(), id);
    audit.log({ type: 'staff', id: staff.id }, `tournament.${to}`, 'tournament', id, { status: t0.status }, { status: to }, reason, ip);
    broadcast(id, `${t0.name_en}: ${{ registration: t0.status === 'ongoing' ? 'registration is open again' : 'registration is open', ongoing: 'the tournament has started', completed: 'the tournament is complete', cancelled: 'the tournament was cancelled', draft: 'registration paused' }[to]}.`);
    return byId(id);
  });
}

function teams(tid) {
  return db.get().prepare(`SELECT t.*, (SELECT COUNT(*) FROM tournament_players p WHERE p.team_id = t.id) AS players FROM tournament_teams t WHERE tournament_id = ? ORDER BY t.group_name, t.name`).all(tid);
}
function players(teamId) { return db.get().prepare('SELECT * FROM tournament_players WHERE team_id = ? ORDER BY id').all(teamId); }
function matches(tid) { return db.get().prepare('SELECT * FROM tournament_matches WHERE tournament_id = ? ORDER BY CASE stage WHEN \'league\' THEN 0 WHEN \'group\' THEN 1 WHEN \'r16\' THEN 2 WHEN \'qf\' THEN 3 WHEN \'sf\' THEN 4 WHEN \'third\' THEN 5 ELSE 6 END, round, match_no').all(tid); }

/** Customer (or staff) registers a team with its players. Fee is paid through the normal payment flow. */
/** 'N7-CUS-20261203-0001' (any case, spaces), or a numeric customer id -> active customer row. */
function findCustomer(userId) {
  const v = String(userId ?? '').trim().replace(/\s+/g, '');
  if (!v) return null;
  const d = db.get();
  if (/^\d+$/.test(v)) return d.prepare(`SELECT * FROM customers WHERE id = ? AND status = 'active'`).get(Number(v)) || null;
  return d.prepare(`SELECT * FROM customers WHERE customer_code = ? COLLATE NOCASE AND status = 'active'`).get(v.toUpperCase()) || null;
}
function registerTeam(tid, b, { customer = null, staff = null, ip }) {
  const t0 = byId(tid);
  if (!t0) fail(404, 'not_found', 'Tournament not found.');
  if (!staff) { // v8.25 the same rule the homepage, list, detail and Register tab show (regState)
    if (t0.hide_public) fail(409, 'closed', 'Registration is not open.');
    const rs = regState(t0);
    if (rs.reg === 'closed') fail(409, 'closed', REG_REASON_TEXT[rs.reg_reason] || 'Registration is not open.', { reg_reason: rs.reg_reason });
  }
  // v8.4 the captain may be given by User ID (N7-CUS-… code or numeric id, any case / spaces). A customer can only use their own.
  if (b.user_id != null && String(b.user_id).trim()) {
    const who = findCustomer(b.user_id);
    if (!who) fail(400, 'validation', 'No account has that User ID.', { fields: { user_id: 'Check the User ID.' } });
    if (customer && who.id !== customer.id) fail(403, 'not_yours', 'That User ID belongs to another account.', { fields: { user_id: 'Use your own User ID.' } });
    if (!customer) customer = who; // staff registering a team for a customer
  }
  const name = str(b.team_name, 60);
  const captain = str(b.captain_name || customer?.full_name, 80);
  const mobile = normMobile(b.captain_mobile || customer?.mobile || '');
  const list = (Array.isArray(b.players) ? b.players : []).map((p) => ({ name: str(p.name, 80), mobile: normMobile(p.mobile || '') || null, position: str(p.position, 30) || null })).filter((p) => p.name.length >= 2);
  const errors = {};
  if (name.length < 2) errors.team_name = 'Enter a team name.';
  if (captain.length < 2) errors.captain_name = 'Enter the captain\'s name.';
  if (!mobile) errors.captain_mobile = 'Enter a valid mobile number.';
  const maxP = limit(t0.team_size_max);
  if (list.length < t0.team_size_min || (maxP && list.length > maxP)) errors.players = maxP ? `Add between ${t0.team_size_min} and ${maxP} players.` : `Add at least ${t0.team_size_min} players.`;
  if (Object.keys(errors).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: errors });
  return db.immediate(() => {
    const live = db.get().prepare(`SELECT COUNT(*) n FROM tournament_teams WHERE tournament_id = ? AND status IN ('pending','approved')`).get(tid).n;
    if (limit(t0.max_teams) && live >= limit(t0.max_teams)) fail(409, 'full', 'This tournament is full.');
    if (db.get().prepare('SELECT 1 FROM tournament_teams WHERE tournament_id = ? AND name = ? COLLATE NOCASE').get(tid, name)) fail(409, 'validation', 'That team name is taken.', { fields: { team_name: 'Already registered.' } });
    const t = db.now();
    const id = Number(db.get().prepare(`INSERT INTO tournament_teams(tournament_id, name, captain_customer_id, captain_name, captain_mobile, status, fee_amount, payment_status, is_sample, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`).run(tid, name, customer ? customer.id : null, captain, mobile, t0.registration_fee, t0.registration_fee > 0 ? 'unpaid' : 'paid', b.is_sample ? 1 : 0, t, t).lastInsertRowid);
    const ins = db.get().prepare('INSERT INTO tournament_players(team_id, name, mobile, customer_id, position, jersey_no, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    list.forEach((p, i) => ins.run(id, p.name, p.mobile, null, p.position, i + 1, t));
    audit.log(staff ? { type: 'staff', id: staff.id } : { type: 'customer', id: customer.id }, 'tournament.team_register', 'tournament_team', id, null, { tournament: t0.code, name, players: list.length }, null, ip);
    notify.staffAlert('tournament_registration', 'Tournament registration', `${name} registered for ${t0.name_en}.`, `/admin/#/tournaments/${tid}`);
    return teamById(id);
  });
}

function decideTeam(teamId, to, { staff, reason, ip }) {
  const tm = teamById(teamId);
  if (!tm) fail(404, 'not_found', 'Team not found.');
  const ok = { approved: ['pending'], rejected: ['pending'], withdrawn: ['pending', 'approved'] }[to];
  if (!ok || !ok.includes(tm.status)) fail(409, 'bad_transition', `A ${tm.status} team cannot become ${to}.`);
  if (to !== 'approved' && !reason) fail(400, 'reason_required', 'Please give a reason.');
  db.get().prepare('UPDATE tournament_teams SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?').run(to, reason || null, db.now(), teamId);
  audit.log({ type: 'staff', id: staff.id }, `tournament.team_${to}`, 'tournament_team', teamId, { status: tm.status }, { status: to }, reason, ip);
  if (tm.captain_customer_id) notify.toCustomer(tm.captain_customer_id, 'tournament_update', `Team ${to}`, null, `${tm.name} was ${to}.${reason ? ' ' + reason : ''}`, null, '/account/#/tournaments');
  return teamById(teamId);
}

function recalcTeam(teamId) {
  const d = db.get();
  const tm = teamById(teamId);
  const v = d.prepare(`SELECT COALESCE(SUM(CASE WHEN status='verified' THEN amount END),0) v, COALESCE(SUM(CASE WHEN status='pending_verification' THEN amount END),0) p FROM payments WHERE team_id = ?`).get(teamId);
  const r = d.prepare(`SELECT COALESCE(SUM(amount),0) s FROM refunds WHERE team_id = ? AND status IN ('approved','paid')`).get(teamId).s;
  const paid = v.v - r;
  const status = r > 0 ? (paid <= 0 ? 'refunded' : 'partially_refunded') : v.p > 0 ? 'pending_verification' : (tm.fee_amount === 0 || paid >= tm.fee_amount) ? 'paid' : paid > 0 ? 'partially_paid' : 'unpaid';
  d.prepare('UPDATE tournament_teams SET paid_amount = ?, payment_status = ?, updated_at = ? WHERE id = ?').run(paid, status, db.now(), teamId);
  return teamById(teamId);
}

function setPlayerGoals(playerId, goals, { staff, ip }) {
  const g = int(goals);
  if (g == null || g < 0 || g > 999) fail(400, 'bad_goals', 'Enter a valid number.');
  const r = db.get().prepare('UPDATE tournament_players SET goals = ? WHERE id = ?').run(g, playerId);
  if (!r.changes) fail(404, 'not_found', 'Player not found.');
  audit.log({ type: 'staff', id: staff.id }, 'tournament.player_goals', 'tournament_player', playerId, null, { goals: g }, null, ip);
}

// ------------------------------------------------------------ fixtures
function roundRobin(ids) {
  const list = ids.slice();
  if (list.length % 2) list.push(null);
  const n = list.length, rounds = [];
  for (let r = 0; r < n - 1; r++) {
    const pairs = [];
    for (let i = 0; i < n / 2; i++) {
      const a = list[i], b = list[n - 1 - i];
      if (a != null && b != null) pairs.push(r % 2 ? [b, a] : [a, b]);
    }
    rounds.push(pairs);
    list.splice(1, 0, list.pop());
  }
  return rounds;
}
function koStages(n) { return n > 8 ? ['r16', 'qf', 'sf', 'final'] : n > 4 ? ['qf', 'sf', 'final'] : n > 2 ? ['sf', 'final'] : ['final']; }

/** Build the whole fixture list from approved teams. Replaces unplayed fixtures; refuses once results exist. */
function generateFixtures(tid, { staff, ip, shuffle = true }) {
  const t0 = byId(tid);
  if (!t0) fail(404, 'not_found', 'Tournament not found.');
  const approved = teams(tid).filter((x) => x.status === 'approved');
  if (approved.length < 2) fail(409, 'not_enough_teams', 'Approve at least two teams first.');
  if (db.get().prepare(`SELECT 1 FROM tournament_matches WHERE tournament_id = ? AND status = 'completed'`).get(tid)) fail(409, 'results_exist', 'Results are already recorded; fixtures cannot be regenerated.');
  return db.immediate(() => {
    for (const m of matches(tid)) if (m.reservation_id) R.release(m.reservation_id);
    db.get().prepare('DELETE FROM tournament_matches WHERE tournament_id = ?').run(tid);
    const ids = approved.map((x) => x.id);
    if (shuffle) for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    const t = db.now();
    let no = 1;
    const ins = db.get().prepare(`INSERT INTO tournament_matches(tournament_id, stage, group_name, round, match_no, home_team_id, away_team_id, home_source, away_source, status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`);
    db.get().prepare('UPDATE tournament_teams SET group_name = NULL WHERE tournament_id = ?').run(tid);
    if (t0.format === 'league') {
      roundRobin(ids).forEach((pairs, r) => pairs.forEach(([a, b]) => ins.run(tid, 'league', null, r + 1, no++, a, b, null, null, t)));
    } else if (t0.format === 'group_knockout') {
      const g = Math.max(1, Math.min(t0.groups_count, Math.floor(ids.length / 2)));
      const groups = Array.from({ length: g }, () => []);
      ids.forEach((id, i) => groups[i % g].push(id));
      groups.forEach((gids, gi) => {
        const gname = String.fromCharCode(65 + gi);
        for (const id of gids) db.get().prepare('UPDATE tournament_teams SET group_name = ? WHERE id = ?').run(gname, id);
        roundRobin(gids).forEach((pairs, r) => pairs.forEach(([a, b]) => ins.run(tid, 'group', gname, r + 1, no++, a, b, null, null, t)));
      });
      // Top two of each group advance (single group: top 2 play the final; else cross-over).
      const seeds = [];
      if (g === 1) seeds.push(['Group A #1', 'Group A #2']);
      else for (let i = 0; i < g; i += 2) {
        const a = String.fromCharCode(65 + i), b = String.fromCharCode(65 + Math.min(i + 1, g - 1));
        seeds.push([`Group ${a} #1`, `Group ${b} #2`]);
        if (a !== b) seeds.push([`Group ${b} #1`, `Group ${a} #2`]);
      }
      buildKnockout(ins, tid, seeds.map(([h, a]) => [null, null, h, a]), () => no++, t);
    } else {
      const firstPairs = [];
      for (let i = 0; i < ids.length; i += 2) firstPairs.push([ids[i], ids[i + 1] ?? null, null, ids[i + 1] ? null : 'Bye']);
      buildKnockout(ins, tid, firstPairs, () => no++, t);
      // Byes: the lone team advances immediately.
      for (const m of matches(tid).filter((x) => x.away_source === 'Bye')) recordResult(m.id, { home_score: 0, away_score: 0, bye: true }, { staff, ip, internal: true });
    }
    audit.log({ type: 'staff', id: staff.id }, 'tournament.fixtures', 'tournament', tid, null, { matches: no - 1, teams: ids.length }, null, ip);
    broadcast(tid, `${t0.name_en}: fixtures are out.`);
    return matches(tid);
  });
}

function buildKnockout(ins, tid, firstPairs, nextNo, t) {
  const stages = koStages(firstPairs.length * 2);
  let prev = firstPairs.map(([h, a, hs, as]) => Number(ins.run(tid, stages[0], null, 1, nextNo(), h, a, hs, as, t).lastInsertRowid));
  for (let s = 1; s < stages.length; s++) {
    const cur = [];
    for (let i = 0; i < prev.length; i += 2) {
      const mA = db.get().prepare('SELECT match_no FROM tournament_matches WHERE id = ?').get(prev[i]).match_no;
      const mB = prev[i + 1] ? db.get().prepare('SELECT match_no FROM tournament_matches WHERE id = ?').get(prev[i + 1]).match_no : null;
      cur.push(Number(ins.run(tid, stages[s], null, s + 1, nextNo(), null, null, `Winner M${mA}`, mB ? `Winner M${mB}` : 'Bye', t).lastInsertRowid));
    }
    prev = cur;
  }
}

/** Schedule a match on the facility. Takes the turf/unit through reserve() so bookings cannot overlap it. */
function scheduleMatch(matchId, { date, start_minute, unit_code }, { staff, ip }) {
  const m = db.get().prepare('SELECT * FROM tournament_matches WHERE id = ?').get(matchId);
  if (!m) fail(404, 'not_found', 'Match not found.');
  const t0 = byId(m.tournament_id);
  return db.immediate(() => {
    const activity = bookings.getActivity(t0.sport);
    if (m.reservation_id) R.release(m.reservation_id);
    let rid = null, s = null, e = null;
    if (date) {
      if (!time.isValidDate(date)) fail(400, 'bad_date', 'Choose a valid date.');
      const sm = int(start_minute);
      if (sm == null || sm < 0 || sm > 1620) fail(400, 'bad_time', 'Choose a start time.');
      s = time.toEpoch(date, sm); e = s + t0.match_minutes * 60;
      if (activity) {
        const units = R.chooseUnits(activity, s, e, { unitCode: unit_code || null, quantity: 1 });
        rid = R.reserve({ kind: 'tournament_match', activity: activity.code, startAt: s, endAt: e, units: units.map((u) => ({ unit_id: u.unit_id, quantity: u.quantity })), note: `${t0.code} M${m.match_no}`, createdBy: staff.id });
      }
    }
    db.get().prepare('UPDATE tournament_matches SET start_at = ?, end_at = ?, reservation_id = ?, updated_at = ? WHERE id = ?').run(s, e, rid, db.now(), matchId);
    audit.log({ type: 'staff', id: staff.id }, 'tournament.match_schedule', 'tournament_match', matchId, { start_at: m.start_at }, { start_at: s, reservation_id: rid }, null, ip);
    return db.get().prepare('SELECT * FROM tournament_matches WHERE id = ?').get(matchId);
  });
}

/** Record a result. Knockout winners move into the next match automatically. */
function recordResult(matchId, { home_score, away_score, winner_team_id, note, bye = false }, { staff, ip, internal = false }) {
  const m = db.get().prepare('SELECT * FROM tournament_matches WHERE id = ?').get(matchId);
  if (!m) fail(404, 'not_found', 'Match not found.');
  if (!m.home_team_id || (!m.away_team_id && !bye)) fail(409, 'teams_unknown', 'Both teams must be known before a result is recorded.');
  const hs = int(home_score), as = int(away_score);
  if (hs == null || as == null || hs < 0 || as < 0) fail(400, 'bad_score', 'Enter both scores.');
  const ko = !['league', 'group'].includes(m.stage);
  let winner = bye ? m.home_team_id : hs > as ? m.home_team_id : as > hs ? m.away_team_id : null;
  if (ko && !winner) {
    winner = int(winner_team_id);
    if (![m.home_team_id, m.away_team_id].includes(winner)) fail(400, 'winner_required', 'Knockout matches need a winner (e.g. after penalties).');
  }
  const run = () => {
    db.get().prepare(`UPDATE tournament_matches SET home_score = ?, away_score = ?, winner_team_id = ?, status = 'completed', note = ?, updated_at = ? WHERE id = ?`)
      .run(hs, as, winner, str(note, 200) || (bye ? 'Bye' : null), db.now(), matchId);
    if (ko && winner) {
      const tag = `Winner M${m.match_no}`;
      db.get().prepare('UPDATE tournament_matches SET home_team_id = ? WHERE tournament_id = ? AND home_source = ?').run(winner, m.tournament_id, tag);
      db.get().prepare('UPDATE tournament_matches SET away_team_id = ? WHERE tournament_id = ? AND away_source = ?').run(winner, m.tournament_id, tag);
      for (const nx of db.get().prepare(`SELECT * FROM tournament_matches WHERE tournament_id = ? AND (home_source = ? OR away_source = ?) AND away_source = 'Bye' AND status = 'scheduled'`).all(m.tournament_id, tag, tag)) {
        recordResult(nx.id, { home_score: 0, away_score: 0, bye: true }, { staff, ip, internal: true });
      }
    }
    if (m.stage === 'group') fillGroupSeeds(m.tournament_id);
    if (!internal) audit.log({ type: 'staff', id: staff.id }, 'tournament.result', 'tournament_match', matchId, null, { home_score: hs, away_score: as, winner }, null, ip);
  };
  db.immediate(run);
  return db.get().prepare('SELECT * FROM tournament_matches WHERE id = ?').get(matchId);
}

/** When every match of a group is played, put the group's top two into the knockout placeholders. */
function fillGroupSeeds(tid) {
  const table = standings(tid);
  for (const [g, rows] of Object.entries(table)) {
    const left = db.get().prepare(`SELECT COUNT(*) n FROM tournament_matches WHERE tournament_id = ? AND stage = 'group' AND group_name = ? AND status <> 'completed'`).get(tid, g).n;
    if (left || rows.length < 2) continue;
    rows.slice(0, 2).forEach((r, i) => {
      const tag = `Group ${g} #${i + 1}`;
      db.get().prepare('UPDATE tournament_matches SET home_team_id = ? WHERE tournament_id = ? AND home_source = ?').run(r.team_id, tid, tag);
      db.get().prepare('UPDATE tournament_matches SET away_team_id = ? WHERE tournament_id = ? AND away_source = ?').run(r.team_id, tid, tag);
    });
  }
}

/** Points table per group (league = one table named "League"): W=3, D=1, L=0; sort by points, GD, GF, name. */
function standings(tid) {
  const tms = teams(tid).filter((x) => x.status === 'approved');
  const out = {};
  const row = (tm) => ({ team_id: tm.id, team: tm.name, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, gd: 0, pts: 0 });
  const map = {};
  for (const tm of tms) { const g = tm.group_name || 'League'; (out[g] ||= []).push(map[tm.id] = row(tm)); }
  for (const m of matches(tid).filter((x) => ['league', 'group'].includes(x.stage) && x.status === 'completed')) {
    const h = map[m.home_team_id], a = map[m.away_team_id];
    if (!h || !a) continue;
    h.p++; a.p++; h.gf += m.home_score; h.ga += m.away_score; a.gf += m.away_score; a.ga += m.home_score;
    if (m.home_score > m.away_score) { h.w++; a.l++; h.pts += 3; } else if (m.home_score < m.away_score) { a.w++; h.l++; a.pts += 3; } else { h.d++; a.d++; h.pts++; a.pts++; }
  }
  for (const g of Object.keys(out)) {
    for (const r of out[g]) r.gd = r.gf - r.ga;
    out[g].sort((x, y) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || x.team.localeCompare(y.team));
  }
  return out;
}

function leaderboard(tid) {
  return db.get().prepare(`SELECT p.id, p.name, p.goals, t.name AS team FROM tournament_players p JOIN tournament_teams t ON t.id = p.team_id
    WHERE t.tournament_id = ? AND t.status = 'approved' AND p.goals > 0 ORDER BY p.goals DESC, p.name LIMIT 20`).all(tid);
}

function announceWinner(tid, teamId, note, { staff, ip }) {
  const t0 = byId(tid);
  const tm = teamById(int(teamId));
  if (!t0 || !tm || tm.tournament_id !== tid || tm.status !== 'approved') fail(400, 'bad_team', 'Choose an approved team of this tournament.');
  db.get().prepare(`UPDATE tournaments SET winner_team_id = ?, winner_note = ?, status = 'completed', updated_at = ? WHERE id = ?`).run(tm.id, str(note, 300) || null, db.now(), tid);
  audit.log({ type: 'staff', id: staff.id }, 'tournament.winner', 'tournament', tid, null, { winner: tm.name }, note, ip);
  broadcast(tid, `🏆 ${tm.name} won ${t0.name_en}!`);
  return byId(tid);
}

function broadcast(tid, msg) {
  const caps = db.get().prepare(`SELECT DISTINCT captain_customer_id c FROM tournament_teams WHERE tournament_id = ? AND captain_customer_id IS NOT NULL AND status IN ('pending','approved')`).all(tid);
  for (const { c } of caps) notify.toCustomer(c, 'tournament_update', 'Tournament update', 'টুর্নামেন্ট আপডেট', msg, msg, '/account/#/tournaments', { tournamentId: tid });
}

function teamName(id, cache) { if (!id) return null; if (!cache[id]) cache[id] = teamById(id)?.name; return cache[id]; }

/** Public detail: no mobile numbers, no payment details. */
function publicView(t0, { staff = false } = {}) {
  const cache = {};
  const tms = teams(t0.id).filter((x) => staff || x.status === 'approved');
  const live = teams(t0.id).filter((x) => ['pending', 'approved'].includes(x.status)).length;
  return {
    ...(staff ? t0 : { code: t0.code, name_en: t0.name_en, name_bn: t0.name_bn, sport: t0.sport, format: t0.format, start_date: t0.start_date, end_date: t0.end_date,
      registration_deadline: t0.registration_deadline, registration_fee: t0.registration_fee, prize_money: t0.prize_money, prize_note: t0.prize_note,
      max_teams: limit(t0.max_teams), team_size_min: t0.team_size_min, team_size_max: limit(t0.team_size_max), description_en: t0.description_en, description_bn: t0.description_bn,
      rules_en: t0.rules_en, image: t0.image, status: isOpenStatus(t0.status) ? 'registration' : t0.status, is_sample: !!t0.is_sample }),
    id: t0.id, spots_left: limit(t0.max_teams) ? Math.max(0, limit(t0.max_teams) - live) : null,
    winner: t0.winner_team_id ? { name: teamName(t0.winner_team_id, cache), note: t0.winner_note } : null,
    teams: tms.map((x) => staff ? { ...x, roster: players(x.id) } : { id: x.id, name: x.name, group_name: x.group_name, players: x.players }),
    matches: matches(t0.id).map((m) => ({
      id: m.id, stage: m.stage, stage_label: STAGES[m.stage] + (m.group_name ? ' ' + m.group_name : ''), round: m.round, match_no: m.match_no,
      home: teamName(m.home_team_id, cache) || m.home_source || 'TBD', away: teamName(m.away_team_id, cache) || m.away_source || 'TBD',
      home_team_id: m.home_team_id, away_team_id: m.away_team_id, start_at: m.start_at,
      when: m.start_at ? `${time.fmtDate(m.start_at)} · ${time.fmtTime(m.start_at)}` : null,
      home_score: m.home_score, away_score: m.away_score, status: m.status, winner: teamName(m.winner_team_id, cache), note: m.note,
    })),
    standings: standings(t0.id),
    leaderboard: leaderboard(t0.id),
  };
}

/**
 * v8.25 Registration availability — ONE rule for the homepage, list, detail, Register tab and registerTeam(); it never
 * changes the event's state (eventState). Checked in this order, each with its own reason:
 *   cancelled / completed / not_open (draft) — from the event state
 *   closed_by_venue — staff switched registration off, or started the tournament early (stored 'ongoing' before day 1)
 *   started — the event's first day has come (venue time)
 *   deadline_passed — the deadline day is over (23:59:59 Asia/Dhaka)
 *   full — no spots left (no limit = never full)
 */
const REG_REASON_TEXT = {
  cancelled: 'The tournament was cancelled.', completed: 'The tournament is over.', not_open: 'Registration has not opened yet.',
  closed_by_venue: 'The venue has closed registration.', started: 'The tournament has started.', deadline_passed: 'The registration deadline has passed.', full: 'This tournament is full.',
};
function regState(t0, customerId = null, nowSec = Math.floor(Date.now() / 1000)) {
  const d = db.get();
  const live = d.prepare(`SELECT COUNT(*) n FROM tournament_teams WHERE tournament_id = ? AND status IN ('pending','approved')`).get(t0.id).n;
  const registered = !!(customerId && d.prepare(`SELECT 1 FROM tournament_teams WHERE tournament_id = ? AND captain_customer_id = ? AND status IN ('pending','approved')`).get(t0.id, customerId));
  const cap = limit(t0.max_teams);
  const ev = eventState(t0, nowSec);
  let reason = null;
  if (ev === 'cancelled' || ev === 'completed') reason = ev;
  else if (ev === 'draft') reason = 'not_open';
  else if (t0.registration_closed || !isOpenStatus(t0.status)) reason = 'closed_by_venue'; // stored 'ongoing' = staff closed it
  else if (ev === 'ongoing') reason = 'started';
  else if (deadlinePassed(t0.registration_deadline, nowSec)) reason = 'deadline_passed';
  else if (cap && live >= cap) reason = 'full';
  return { reg: !reason ? 'open' : reason === 'full' ? 'full' : 'closed', reg_reason: reason, deadline: isoDate(t0.registration_deadline), registered, spots_left: cap ? Math.max(0, cap - live) : null };
}

/**
 * v8.25 The event's own state, from its dates in venue time (Asia/Dhaka calendar days), kept apart from registration:
 *   cancelled, draft — as set by staff (cancelled always wins; a draft is never public)
 *   completed — marked completed by staff, or the last day is over
 *   upcoming — before the first day, even if staff closed registration or pressed "Start tournament" early
 *   ongoing — from the first day to the last day
 * Owner's live case: Test Tournament 01 (16–24 Dec) showed Ongoing on 9 Dec because "Start tournament" had stored
 * 'ongoing' and the old rule returned the stored status as the event state.
 */
function eventState(t0, nowSec = Math.floor(Date.now() / 1000)) {
  const s = isOpenStatus(t0.status) ? 'registration' : t0.status;
  if (s === 'cancelled' || s === 'draft' || s === 'completed') return s;
  const today = time.today(nowSec);
  if (!t0.start_date || today < t0.start_date) return 'upcoming';
  return today <= (t0.end_date || t0.start_date) ? 'ongoing' : 'completed';
}
const EVENT_ORDER = { ongoing: 0, upcoming: 1, draft: 2, completed: 3, cancelled: 4 };

function list({ includeDraft = false, customerId = null, nowSec } = {}) {
  return db.get().prepare(`SELECT * FROM tournaments ${includeDraft ? '' : "WHERE status <> 'draft' AND hide_public = 0"} ORDER BY start_date`).all()
    .sort((a, b) => (EVENT_ORDER[eventState(a, nowSec)] ?? 5) - (EVENT_ORDER[eventState(b, nowSec)] ?? 5)) // stable: by start date inside each state
    .map((t0) => ({ id: t0.id, code: t0.code, name_en: t0.name_en, name_bn: t0.name_bn, sport: t0.sport, format: t0.format, start_date: t0.start_date, end_date: t0.end_date,
      registration_fee: t0.registration_fee, prize_money: t0.prize_money, status: isOpenStatus(t0.status) ? 'registration' : t0.status, image: t0.image, max_teams: limit(t0.max_teams), is_sample: !!t0.is_sample,
      teams: db.get().prepare(`SELECT COUNT(*) n FROM tournament_teams WHERE tournament_id = ? AND status IN ('pending','approved')`).get(t0.id).n,
      winner: t0.winner_team_id ? teamById(t0.winner_team_id)?.name : null, event_state: eventState(t0, nowSec), registration_closed: !!t0.registration_closed, hide_public: !!t0.hide_public, ...regState(t0, customerId, nowSec) }));
}

module.exports = { byId, byCode, teamById, create, update, setStatus, teams, players, matches, registerTeam, decideTeam, recalcTeam, setPlayerGoals,
  generateFixtures, scheduleMatch, recordResult, standings, leaderboard, announceWinner, publicView, list, regState, eventState, REG_REASON_TEXT, STAGES,
  OPEN_STATUSES, isOpenStatus, isoDate, deadlinePassed, findCustomer };
