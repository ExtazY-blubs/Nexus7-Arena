/* Booking detail (owner or OTP-verified guest): status timeline, 15-minute hold countdown, advance payment by
   TrxID (always "pending verification" until staff/SMS match verify it), payments, refunds, cancel (72-hour rule), voucher. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, $$, api, svg, money, pick, actIcon, fmtDateTime, digits, qs, badge, toast, confetti } = NX7;
  const ref = qs('ref') || '';
  const main = $('#main');
  main.innerHTML = `<section class="band tight"><div class="wrap mid" id="box">${NX7.skeleton(2)}</div></section>`;
  const r = await NX7.shell({ active: '/book.html' });
  let tick = null, sig = '';
  NX7.page.onLeave(() => clearInterval(tick));
  // v8.26 back on this tab (or from another browser tab): the server's latest status, payments and refunds are shown
  // without a manual reload; what the visitor was typing (TrxID, amount) stays.
  const sigOf = (d) => JSON.stringify(d, (k, v) => (k === 'server_now' ? undefined : v)); // anything the server changed
  NX7.page.bus('resume', async () => {
    if (!ref) return;
    let d; try { d = await api.get('/api/bookings/' + encodeURIComponent(ref)); } catch { return; }
    if (sigOf(d) !== sig) await NX7.keepInputs($('#box'), () => paint(d));
  });
  // v8.26.2 the page's own heading (h1) also when the booking is not found, and no request without a booking ID
  const notFound = () => NX7.emptyState({ icon: 'search', level: 1, title: t('booking_not_found'), text: t('booking_not_found_d'), action: `<div class="row" style="justify-content:center"><a class="btn btn-primary" href="/track.html${ref ? '?ref=' + encodeURIComponent(ref) : ''}">${h(t('track_guest'))}</a><a class="btn btn-glass" href="/login.html?next=${encodeURIComponent(location.pathname + location.search)}">${h(t('login'))}</a></div>` });
  async function load() {
    if (!ref) { $('#box').innerHTML = notFound(); return; }
    let d;
    try { d = await api.get('/api/bookings/' + encodeURIComponent(ref)); }
    catch (e) {
      $('#box').innerHTML = e.status === 404 ? notFound() : '';
      if (e.status !== 404) NX7.errorState($('#box'), e, load);
      return;
    }
    paint(d);
  }
  // v7.0: this slot belongs to a multi-slot request — show all of its slots, its status and (if needed) the agent to call.
  const GST = { open: 'grp_open', pending_agent: 'grp_pending_agent', advance_confirmed: 'grp_advance_confirmed', approved: 'grp_approved', rejected: 'grp_rejected', cancelled: 'grp_cancelled', expired: 'grp_expired' };
  function groupCard(b, owner) {
    const g = b.group; if (!g || !owner) return '';
    const waiting = g.needs_agent && ['pending_agent', 'advance_confirmed'].includes(g.status);
    return `<div class="card stack" id="grpCard"><div class="row between"><h2 style="font-size:var(--fs-h3);margin:0">${svg('list')} ${h(t('your_request'))} <span class="num small muted">${h(g.code)}</span></h2><span class="badge ${g.status === 'approved' ? 'ok' : ['rejected', 'expired', 'cancelled'].includes(g.status) ? 'bad' : 'warn'}">${h(t(GST[g.status] || g.status))}</span></div>
      ${g.needs_agent ? `<p class="small muted" style="margin:0">${h(g.agent_reason || '')}</p>` : ''}
      ${waiting ? NX7.agentCard(g.contact, { threshold: g.threshold }) + (g.hold_until ? `<p class="small muted" style="margin:0">${svg('clock')} ${h(t('slots_held_until', { t: NX7.fmtDateTime(g.hold_until) }))}</p>` : '') : ''}
      ${g.status === 'rejected' && g.decision_reason ? `<p class="note bad">${svg('info')} ${h(g.decision_reason)}</p>` : ''}
      <div class="grp-list">${g.bookings.map((x) => `<a class="cart-item" href="/booking.html?ref=${encodeURIComponent(x.reference)}" ${x.reference === b.reference ? 'aria-current="page"' : ''}><span class="ico-circle">${actIcon(x.activity)}</span>
        <div><b>${h(pick(x, 'activity_name'))}</b><div class="small muted">${h(x.date_label)} · <span class="num">${h(x.time_label)}</span></div><div class="small num muted">${h(x.reference)}</div></div><div style="text-align:right">${badge(x.display_status)}<div class="num small">${money(x.total)}</div></div></a>`).join('')}</div>
      <div class="sum-row total"><span>${h(t('all_slots_total', { n: digits(g.bookings.length) }))}</span><b class="num">${money(g.total)}</b></div>
      <div class="sum-row"><span>${h(t('advance_required'))}</span><span class="num">${money(g.advance)}</span></div><div class="sum-row"><span>${h(t('paid_verified'))}</span><span class="num">${money(g.paid || 0)}</span></div></div>`;
  }
  function paint(d) {
    sig = sigOf(d);
    const b = d.booking, ds = b.display_status;
    // v8.20 "What happens next": one line per real backend state (display_status) with the booking ID and one action.
    const nextCard = (bk, openAmt, pendAmt) => {
      const k = bk.voucher && bk.voucher.status === 'approved' && ['approved', 'completed'].includes(bk.booking_status) ? 'voucher_ready' : bk.display_status;
      if (!['temporary_hold', 'pending_payment', 'pending_verification', 'pending_approval', 'voucher_ready', 'approved', 'expired'].includes(k)) return '';
      const tone = k === 'expired' ? 'bad' : ['voucher_ready', 'approved'].includes(k) ? 'ok' : 'warn';
      const due = Math.max(0, bk.advance - bk.paid - pendAmt);
      const act = k === 'temporary_hold' || k === 'pending_payment' ? (openAmt > 0 ? `<a class="btn btn-primary" href="#payCard">${svg('wallet')} ${h(t('pay_advance_amt', { a: money(due || bk.advance) }))}</a>` : '')
        : k === 'voucher_ready' ? `<a class="btn btn-primary" href="/voucher.html?ref=${encodeURIComponent(bk.reference)}">${svg('ticket')} ${h(t('view_voucher'))}</a>`
        : k === 'expired' ? `<a class="btn btn-primary" href="/book.html?activity=${encodeURIComponent(bk.activity)}">${svg('plus')} ${h(t('book_again'))}</a>` : '';
      return `<div class="card stack-sm next-card ${tone}" role="status"><div class="row between"><b>${h(t('nx_' + k))}</b><span class="small muted num">${h(t('booking_id'))}: <b class="ref">${h(bk.reference)}</b></span></div>
        <p class="small" style="margin:0">${h(t('nx_' + k + (['voucher_ready', 'approved'].includes(k) && !(bk.due > 0) ? '_paid_d' : '_d'), { a: money(due || bk.advance), n: digits(r.info?.settings?.pending_hold_minutes || 15) }))}</p>${act ? `<div class="row">${act}</div>` : ''}
        ${r.me.customer ? '' : `<p class="small muted" style="margin:0">${svg('search')} ${h(t('track_later'))} <a href="/track.html">${h(t('nav_track'))}</a></p>`}</div>`;
    };
    const isNew = qs('new') === '1';
    const stages = [['created', true], ['payment', ['pending_verification', 'pending_approval', 'approved', 'completed'].includes(ds) || b.paid > 0], ['verified', b.paid > 0 || b.payment_status === 'covered_by_series'], ['approved', ['approved', 'completed'].includes(b.booking_status)], ['voucher', !!b.voucher]];
    // v8.4 side-by-side method cards: Cash at Counter + bKash first, then Rocket, Nagad and Card. A method the Admin
    // switched off (or a wallet without a receiving number) stays visible, locked, with "Currently unavailable".
    const ORDER = ['cash', 'bkash', 'rocket', 'nagad', 'card'];
    const grid = ORDER.map((c) => d.payment_methods.find((m) => m.code === c)).filter(Boolean)
      .concat(d.payment_methods.filter((m) => !ORDER.includes(m.code) && m.usable));
    const methods = d.payment_methods.filter((m) => m.available && m.kind === 'wallet');
    // Counter methods (cash / card): pay the advance at the counter; staff record it (then a verified payment + receipt).
    const counterOk = b.booking_status === 'pending' && !b.recurring_code;
    const handCash = counterOk && grid.some((m) => m.kind === 'counter' && m.usable);
    const pend = d.payments.filter((p) => p.status === 'pending_verification').reduce((a, p) => a + p.amount, 0);
    const open = b.total - b.paid - pend;
    const owner = d.is_owner !== false; // friends in the match team see the booking, never payments or cancelling
    // v8.25 a closed (or cancel-requested) booking keeps its original total as history; what is still owed is the
    // collectible due (৳0 once closed) and refunds are shown in their own states (requested / approved / refunded).
    function moneyBlock(x) {
      const mo = x.money || {};
      const closing = !!mo.closed || !!(x.cancellation && x.cancellation.status === 'requested');
      const kpi = (l, v) => `<div class="kpi card solid"><span class="k-lbl">${h(t(l))}</span><span class="k-val">${money(v)}</span></div>`;
      const line = (l, v) => (v ? `<div class="sum-row"><span>${h(t(l))}</span><span class="num">${money(v)}</span></div>` : '');
      if (!closing) return `<div class="sum-row total"><span>${h(t('total'))}</span><b class="num">${money(x.total)}</b></div>
        <div class="grid g3">${kpi('advance_required', x.advance)}${kpi('paid_verified', x.paid)}${kpi('due', x.due)}</div>
        ${line('overpaid_amt', mo.overpaid)}${line('refund_requested_amt', mo.refund_requested)}${line('refund_approved_amt', mo.refund_approved)}${line('refunded_amt', mo.refunded)}`;
      const refund = (mo.refund_to_confirm || 0) + (mo.refund_requested || 0) + (mo.refund_approved || 0) + (mo.refunded || 0);
      return `<div class="sum-row total"><span>${h(t('original_total'))}</span><b class="num">${money(mo.original_total ?? x.total)}</b></div>
        <div class="grid g3">${kpi('paid_verified', mo.verified_paid ?? x.paid)}${kpi('refund_total', refund)}${kpi('due_now', x.due)}</div>
        ${line('refund_to_confirm', mo.refund_to_confirm)}${line('refund_requested_amt', mo.refund_requested)}${line('refund_approved_amt', mo.refund_approved)}${line('refunded_amt', mo.refunded)}${line('kept_policy', mo.kept_under_policy)}
        ${x.due === 0 ? `<p class="small muted" style="margin:0">${h(t('nothing_to_collect'))}</p>` : ''}`;
    }
    const canPay = owner && ['pending', 'on_hold', 'approved'].includes(b.booking_status) && !b.recurring_code && open > 0;
    $('#box').innerHTML = `${isNew ? `<div class="success"><svg class="check-anim" viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40"/><path d="M30 50l12 12 24-26"/></svg><h1 style="font-size:var(--fs-h2)">${h(t('booking_created'))}</h1><p class="lead">${h(t('booking_created_d', { n: digits(r.info?.settings?.pending_hold_minutes || 15) }))}</p></div>` : ''}
      ${b.session && b.session.status ? `<div class="card acc-live sess-card ${b.session.status}"><span class="acc-live-dot" aria-hidden="true"></span><div><small>${h(t(b.session.status === 'running' ? 'session_live' : b.session.status === 'completed' ? 'session_completed' : 'session_ended'))}</small><b>${h(t('checked_in_at', { t: NX7.fmtTime(b.session.checked_in_at || b.session.started_at) }))}</b><small>${h(t('ends_at', { t: NX7.fmtTime(b.session.status === 'running' ? b.session.ends_at : b.session.ended_at) }))}</small></div>${b.session.status === 'running' ? `<b class="num acc-live-t" data-left-until="${b.session.ends_at}"></b>` : ''}</div>` : ''}
      ${owner ? nextCard(b, open, pend) : ''}
      ${groupCard(b, owner)}
      <div class="card stack"><div class="row between"><div class="row nowrap"><span class="ico-circle">${actIcon(b.activity)}</span><div><h1 style="font-size:var(--fs-h3);margin:0">${h(pick(b, 'activity_name'))}</h1><div class="muted small num">${h(b.reference)} ${NX7.sampleTag(b.is_sample)}</div></div></div>
        <div class="row">${badge(ds)} ${badge(b.payment_status)}</div></div>
        ${owner && b.hold_expires_at ? `<div class="note warn"><svg class="ring" viewBox="0 0 44 44" aria-hidden="true"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg" cx="22" cy="22" r="18" stroke-dasharray="113" id="ringFg"/></svg><div><b class="timer" id="timer" aria-hidden="true"></b><span class="sr-only" id="timerSr" aria-live="polite"></span><div>${h(t('hold_explain'))}</div></div></div>` : ''}
        ${b.status_reason && ['rejected', 'cancelled', 'on_hold', 'no_show'].includes(b.booking_status) ? `<p class="note bad">${svg('info')} ${h(b.status_reason)}</p>` : ''}
        ${owner && b.cancellation && b.cancellation.status !== 'cancelled' ? `<div class="note ${b.cancellation.status === 'refunded' ? 'ok' : 'warn'} cx-state">${svg(b.cancellation.status === 'refunded' ? 'check' : 'clock')}<div><b>${h(t(b.cancellation.status === 'requested' ? 'cx_requested' : b.cancellation.status === 'refund_pending' ? 'cx_refund_pending' : 'cx_refunded'))}</b><div>${h(t(b.cancellation.status === 'refunded' ? 'cx_refunded_d' : 'cx_policy'))}</div></div></div>` : ''}
        ${['cancelled', 'rejected', 'expired', 'no_show'].includes(b.booking_status) ? '' : `<ol class="steps" aria-label="${h(t('progress'))}">${stages.map(([k, done], i) => `<li class="${done ? 'done' : (stages.findIndex((x) => !x[1]) === i ? 'on' : '')}">${h(t('stage_' + k))}</li>`).join('')}</ol>`}
        <dl class="kv"><dt>${h(t('date'))}</dt><dd>${h(b.date_label)}</dd><dt>${h(t('time'))}</dt><dd class="num">${h(b.time_label)}</dd><dt>${h(t('resource'))}</dt><dd>${h(b.units.map((u) => pick(u, 'name')).join(', ') || b.unit_labels)}</dd>
          ${b.quantity > 1 ? `<dt>${h(t('swimmers'))}</dt><dd>${h(digits(b.quantity))}</dd>` : ''}${b.recurring_code ? `<dt>${h(t('recurring_booking'))}</dt><dd><a href="/account/#/recurring/${h(b.recurring_code)}">${h(b.recurring_code)}</a></dd>` : ''}</dl>
        <div class="divider"></div>
        ${b.segments.map((g) => `<div class="sum-row"><span>${h(t('seg_' + g.label))} ${h(g.from)}–${h(g.to)}</span><span class="num">${money(g.amount)}</span></div>`).join('')}
        ${(b.discount_lines || []).map((l) => `<div class="sum-row" style="color:var(--ok)"><span>${h(l.name)}</span><span class="num">−${money(l.amount)}</span></div>`).join('')}
        ${moneyBlock(b)}
        <div class="stack-sm venue-line"><p class="small" style="margin:0"><b>${h(t('address'))}:</b> ${NX7.venueAddress(NX7.settingsNow())}</p><div class="row">${NX7.mapButtons()}</div></div>
        <div class="row">${owner && b.voucher && b.voucher.status === 'approved' ? `<a class="btn btn-primary" href="/voucher.html?ref=${encodeURIComponent(b.reference)}">${svg('ticket')} ${h(t('view_voucher'))}</a>` : ''}
          ${owner && b.can_cancel ? `<button class="btn btn-danger" type="button" id="cancelBtn">${svg('ban')} ${h(t('cancel_booking'))}</button>` : ''}<a class="btn btn-glass" href="${r.me.customer ? (owner ? '/account/#/bookings' : '/account/') : '/track.html'}">${h(t('back'))}</a></div></div>
      ${teamCard(d, owner)}
      ${canPay ? `<div class="card stack" id="payCard"><h2 style="font-size:var(--fs-h3)">${svg('wallet')} ${h(t('pay_advance'))}</h2><p class="muted">${h(t('pay_how'))}</p>
        <div class="pm-grid" id="mSeg" role="radiogroup" aria-label="${h(t('method'))}">${grid.map((m) => { const on = m.usable && (m.kind !== 'counter' || counterOk); return `<button type="button" class="pm-card pm-${h(m.code)}" role="radio" aria-checked="false" data-m="${h(m.code)}" ${on ? '' : 'disabled aria-disabled="true"'}>
          <span class="pm-logo" aria-hidden="true">${svg(m.kind === 'counter' ? (m.code === 'card' ? 'card' : 'cash') : 'wallet')}</span><b>${h(pick(m, 'name'))}</b>
          ${on ? `<small>${h(t(m.kind === 'counter' ? 'pm_pay_counter' : 'pm_pay_trx'))}</small>` : `<span class="pm-lock">${svg('lock')} ${h(t('pm_unavailable'))}</span>`}</button>`; }).join('')}</div><div id="mInfo"></div>
        ${methods.length ? `
        <form id="payForm" class="form-grid" novalidate hidden><input type="hidden" name="method"><div class="field"><label for="amt">${h(t('amount_sent'))}</label><input id="amt" name="amount" type="number" inputmode="numeric" min="1" value="${Math.min(open, Math.max(0, b.advance - b.paid - pend)) || open}"><span class="hint">${h(t('advance_hint', { a: money(Math.max(0, b.advance - b.paid - pend)), f: money(open) }))}</span></div>
          <div class="field"><label for="trx">${h(t('trx_id'))}</label>${NX7.trxInput('trx')}</div>
          <div class="field"><label for="snd">${h(t('contact_number'))}</label>${NX7.contactInput('snd')}</div>
          <div class="full"><p class="note">${svg('shield')} ${h(t('trx_note'))}</p><button class="btn btn-primary btn-lg" type="submit">${svg('check')} ${h(t('submit_payment'))}</button><p class="form-err" hidden></p></div></form>`
          : ''}
        ${!methods.length && !handCash ? `<p class="note warn">${svg('info')} ${h(t('no_online_methods'))}</p>` : ''}</div>` : ''}
      ${d.payments.length ? `<div class="card"><h2 style="font-size:var(--fs-h3)">${h(t('payments'))}</h2><div class="table-wrap"><table class="table cards"><thead><tr><th>${h(t('method'))}</th><th>${h(t('amount'))}</th><th>TrxID</th><th>${h(t('status'))}</th><th>${h(t('receipt'))}</th></tr></thead><tbody>
        ${d.payments.map((p) => `<tr><td data-label="${h(t('method'))}">${h(p.method)}</td><td data-label="${h(t('amount'))}" class="num">${money(p.amount)}</td><td data-label="TrxID" class="num">${h(p.trx_id || '—')}</td><td data-label="${h(t('status'))}">${NX7.payStatus(p)}</td><td data-label="${h(t('receipt'))}" class="num">${h(p.receipt_no || '—')}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
      ${refundCard(d, owner)}`;
    wireTeam(d, owner);
    wireRefund(d);
    if (d.booking.session && d.booking.session.status === 'running') NX7.sessionTicker($('#box'), d.booking.session.server_now, () => load());
    const payRes = qs('pay');
    if (payRes && ['paid', 'cancelled', 'failed', 'pending'].includes(payRes)) {
      toast(t('pay_' + payRes), payRes === 'paid' ? undefined : 'err');
      if (payRes === 'paid') confetti();
      history.replaceState(null, '', location.pathname + '?ref=' + encodeURIComponent(ref));
    }
    if (isNew) { confetti(); history.replaceState(history.state, '', location.pathname + '?ref=' + encodeURIComponent(ref)); }
    // hold countdown
    clearInterval(tick);
    if (owner && b.hold_expires_at) {
      const total = (r.info?.settings?.pending_hold_minutes || 15) * 60;
      const skew = d.server_now ? d.server_now - Math.floor(Date.now() / 1000) : 0; let lastSay = -1;
      const upd = () => {
        const left = b.hold_expires_at - (Math.floor(Date.now() / 1000) + skew);
        // screen readers hear the time left once a minute (and in the last minute), never every second
        const say = left > 60 ? Math.ceil(left / 60) : 0; if (say !== lastSay) { lastSay = say; const sr = $('#timerSr'); if (sr) sr.textContent = t('hold_left', { t: say ? t('n_minutes', { n: digits(say) }) : t('under_a_minute') }); }
        if (left <= 0) { clearInterval(tick); $('#timer').textContent = t('hold_expired'); setTimeout(load, 3000); return; }
        $('#timer').textContent = t('hold_left', { t: digits(`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`) });
        $('#ringFg').style.strokeDashoffset = String(113 * (1 - left / total));
      };
      upd(); tick = setInterval(upd, 1000);
    }
    // payment form
    if (canPay && grid.length) {
      const due = Math.max(0, b.advance - b.paid - pend) || open;
      const setM = (code) => {
        const m = grid.find((x) => x.code === code);
        if (!m) return;
        $$('#mSeg .pm-card').forEach((bt) => { bt.setAttribute('aria-checked', String(bt.dataset.m === code)); bt.classList.toggle('on', bt.dataset.m === code); });
        const form = $('#payForm');
        if (m.kind === 'counter') { // no TrxID / screenshot: counter instructions and one tap to continue
          if (form) form.hidden = true;
          $('#mInfo').innerHTML = `<div class="card solid pad-sm stack-sm hand-cash"><div class="row nowrap">${svg(m.code === 'card' ? 'card' : 'cash')}<div><b>${h(pick(m, 'name'))}</b><div class="small muted">${h(t(b.hand_cash ? 'hand_cash_chosen' : 'pm_counter_d', { a: money(due), t: b.hold_expires_at ? NX7.fmtTime(b.hold_expires_at) : '' }))}</div></div></div>
            <p class="small muted" style="margin:0">${h(pick(m, 'instructions'))}</p>
            ${b.hand_cash ? '' : `<button class="btn btn-primary" type="button" id="handCash" data-method="${h(m.code)}">${svg('check')} ${h(t('pm_counter_btn'))}</button>`}</div>`;
          $('#handCash')?.addEventListener('click', counterGo);
          return;
        }
        if (form) form.hidden = false;
        $('#payForm [name="method"]').value = code;
        form?.dispatchEvent(new CustomEvent('nx7:method'));
        const merchantOnly = m.accept_send_money === false;
        $('#mInfo').innerHTML = `${m.checkout ? `<div class="card solid pad-sm stack-sm"><button class="btn btn-primary btn-lg" type="button" id="bkPay">${svg('wallet')} ${h(t('pay_with_bkash'))}</button><p class="small muted" style="margin:0">${h(t('pay_with_bkash_d'))}</p></div><p class="label" style="margin:12px 0 6px">${h(t('or_pay_manual'))}</p>` : ''}<div class="card solid pad-sm row between"><div><div class="label">${h(t(merchantOnly ? 'merchant_no' : 'send_to'))}</div><b class="num" style="font-size:1.4rem">${h(m.receiving_number)}</b>${m.account_name ? `<div class="small muted">${h(m.account_name)}</div>` : ''}</div><button class="btn btn-sm btn-glass" type="button" id="copyNum">${svg('copy')} ${h(t('copy'))}</button></div>${merchantOnly ? `<p class="note warn" style="margin-top:8px">${svg('info')} <span><b>${h(t('payment_only'))}.</b> ${h(t('payment_only_note'))}</span></p>` : ''}<dl class="kv pm-facts"><dt>${h(t('pm_account_type'))}</dt><dd>${h(t('acct_' + (m.account_type || 'personal')))}</dd><dt>${h(t('pm_payable'))}</dt><dd class="num"><b>${money(due)}</b></dd></dl><p class="small muted" style="margin-top:8px">${h(pick(m, 'instructions'))}</p>`;
        $('#bkPay')?.addEventListener('click', async (e) => {
          const bt = e.currentTarget; bt.disabled = true;
          try { const out = await api.post(`/api/bookings/${encodeURIComponent(ref)}/bkash`, { amount: +$('#amt').value }); location.href = out.url; }
          catch (err) { toast(err.message, 'err'); bt.disabled = false; }
        });
        $('#copyNum').addEventListener('click', async () => { try { await navigator.clipboard.writeText(m.receiving_number); toast(t('copied')); } catch { toast(m.receiving_number); } });
      };
      $('#mSeg').addEventListener('click', (e) => { const bt = e.target.closest('[data-m]'); if (bt && !bt.disabled) setM(bt.dataset.m); });
      const first = grid.find((m) => m.usable && (m.kind !== 'counter' || counterOk) && (b.hand_cash ? m.kind === 'counter' : m.code === 'bkash')) || grid.find((m) => m.usable && (m.kind !== 'counter' || counterOk));
      if (first) setM(first.code);
      const shot = $('#payForm') ? NX7.shotWire($('#payForm')) : null;
      if ($('#payForm')) NX7.bindForm($('#payForm'), async (f) => {
        await NX7.paySubmit(`/api/bookings/${encodeURIComponent(ref)}/payments`, $('#payForm'), shot, { amount: +f.amount });
        toast(t('payment_submitted')); await load();
      });
    }
    async function counterGo(e) {
      const bt = e.currentTarget; bt.disabled = true;
      try { await api.post(`/api/bookings/${encodeURIComponent(ref)}/hand-cash`, { method: bt.dataset.method || 'cash' }); toast(t('hand_cash_ok')); await load(); } catch (err) { toast(err.message, 'err'); bt.disabled = false; }
    }
    $('#cancelBtn')?.addEventListener('click', async () => {
      const eligible = b.refund_eligible_if_cancelled && b.paid > 0;
      const reason = await NX7.askReason(t('cancel_booking'), { text: b.paid > 0 ? (eligible ? `${t('cancel_refund_yes', { h: digits(d.cancellation_policy.hours) })} ${t('cx_policy')}` : t('cancel_refund_no', { h: digits(d.cancellation_policy.hours) })) : t('cancel_nothing_paid'), okLabel: t('cancel_booking'), cls: 'btn-danger', optional: true });
      if (reason == null) return;
      try { const out = await api.post(`/api/bookings/${encodeURIComponent(ref)}/cancel`, { reason }); toast(out.requested ? t('cx_request_sent') : t('cancelled')); load(); } catch (e) { toast(e.message, 'err'); }
    });
  }
  // ---------------------------------------------------------------- v8.1.1 refunds: status in plain words + "Get your money back"
  const RF_STEP = { requested: 'rf_requested', approved: 'rf_approved', paid: 'rf_paid', rejected: 'rf_rejected' };
  function refundCard(d, owner) {
    const rq = d.refund_request || {};
    const list = d.refunds.map((x) => `<div class="rf-item"><div class="row between nowrap"><span>${badge(x.status === 'paid' ? 'refunded' : x.status)}</span><b class="num">${money(x.amount)}</b></div>
      <p class="small" style="margin:6px 0 0">${h(t(RF_STEP[x.status] || 'rf_requested'))}</p><p class="small muted" style="margin:2px 0 0">${h(NX7.fmtDateTime(x.paid_at || x.decided_at || x.created_at))}</p></div>`).join('');
    const ask = owner && rq.can ? `<div class="rf-ask"><p style="margin:0">${h(t('rf_ask_d', { a: money(rq.amount) }))}</p><button class="btn btn-primary" type="button" id="rfAsk">${svg('wallet')} ${h(t('rf_ask'))}</button></div>` : '';
    const late = owner && rq.why === 'late_cancel' && !d.refunds.length ? `<p class="note warn" style="margin:0">${svg('info')} ${h(t('rf_late', { h: digits(d.cancellation_policy?.hours || 72) }))}</p>` : '';
    if (!list && !ask && !late) return '';
    return `<div class="card stack" id="refundCard"><h2 style="font-size:var(--fs-h3);margin:0">${svg('wallet')} ${h(t(ask ? 'rf_title' : 'refunds'))}</h2>${list}${ask}${late}</div>`;
  }
  function wireRefund(d) {
    $('#rfAsk')?.addEventListener('click', () => {
      const ms = (d.payment_methods || []).filter((m) => ['bkash', 'nagad', 'rocket', 'cash'].includes(m.code));
      const opts = (ms.length ? ms : [{ code: 'cash', name_en: 'Cash at venue', name_bn: 'ভেন্যুতে নগদ' }]);
      const paidWith = ((d.payments || []).filter((p) => p.status === 'verified').pop() || {}).method;
      NX7.modal({ title: t('rf_ask'), sheet: true,
        body: `<p class="muted" style="margin-top:0">${h(t('rf_how', { a: money(d.refund_request.amount) }))}</p>
          <div class="field"><label for="rfM">${h(t('rf_method'))}</label><select id="rfM" name="method" class="input">${opts.map((m) => `<option value="${h(m.code)}"${m.code === paidWith ? ' selected' : ''}>${h(pick(m, 'name'))}</option>`).join('')}</select></div>
          <div class="field" id="rfToF"><label for="rfTo">${h(t('rf_to'))}</label><input id="rfTo" name="to_number" class="input num" inputmode="tel" autocomplete="tel" placeholder="01XXXXXXXXX" value="${h(r.me.customer?.mobile || '')}"></div>
          <div class="field"><label for="rfNote">${h(t('rf_note'))}</label><textarea id="rfNote" name="note" class="input" maxlength="200"></textarea></div>
          <p class="note small" style="margin:0">${svg('shield')} ${h(t('rf_staff_check'))}</p>`,
        onOpen: (m) => { const sync = () => { $('#rfToF', m).hidden = $('#rfM', m).value === 'cash'; }; $('#rfM', m).addEventListener('change', sync); sync(); },
        actions: [{ label: t('cancel'), value: null }, { label: t('rf_send'), cls: 'btn-primary', handler: async (m) => {
          await api.post(`/api/bookings/${encodeURIComponent(ref)}/refund-request`, { method: $('#rfM', m).value, to_number: $('#rfTo', m).value, note: $('#rfNote', m).value });
          return true;
        } }] }).then((ok) => { if (ok) { NX7.notify.slide(t('rf_sent')); load(); } });
    });
  }
  // ---------------------------------------------------------------- match team (v6.0)
  function teamCard(d, owner) {
    const tm = d.team_members || [];
    if (!r.me.customer || (!tm.length && !owner)) return '';
    const live = ['pending', 'on_hold', 'approved'].includes(d.booking.booking_status);
    return `<div class="card stack" id="teamCard"><div class="row between"><h2 style="font-size:var(--fs-h3);margin:0">${svg('users')} ${h(t('team_members'))}</h2>${owner && live ? `<button class="btn btn-sm btn-glass" type="button" id="teamAdd">${svg('userplus')} ${h(t('add_team'))}</button>` : ''}</div>
      ${owner ? '' : `<p class="note">${svg('info')} ${h(t('team_view_only', { n: d.owner || '' }))}</p>`}
      ${tm.length ? `<ul class="list">${tm.map((m) => `<li><span class="avatar">${m.photo ? `<img src="${h(m.photo)}" alt="">` : h(m.name[0])}</span><b style="flex:1">${h(m.name)}${m.id === r.me.customer.id ? ` (${h(t('you'))})` : ''}</b>
        ${owner && live ? `<button class="btn btn-sm btn-glass" type="button" data-unteam="${m.id}" aria-label="${h(t('remove_friend'))}: ${h(m.name)}">${svg('x')}</button>` : ''}${!owner && m.id === r.me.customer.id ? `<button class="btn btn-sm btn-glass" type="button" data-unteam="${m.id}">${h(t('leave_team'))}</button>` : ''}</li>`).join('')}</ul>`
        : `<p class="muted small" style="margin:0">${h(t('match_team_hint'))}</p>`}</div>`;
  }
  function wireTeam(d, owner) {
    const card = $('#teamCard'); if (!card) return;
    card.addEventListener('click', async (e) => {
      const rm = e.target.closest('[data-unteam]');
      if (rm) {
        rm.disabled = true;
        try { await api.del(`/api/me/bookings/${encodeURIComponent(ref)}/team/${rm.dataset.unteam}`); if (!owner) { toast(t('team_left')); location.href = '/account/'; return; } toast(t('team_saved')); load(); }
        catch (err) { toast(err.message, 'err'); rm.disabled = false; }
        return;
      }
      if (!e.target.closest('#teamAdd')) return;
      let fr; try { fr = await api.get('/api/me/friends'); } catch (err) { toast(err.message, 'err'); return; }
      const have = new Set((d.team_members || []).map((m) => m.id));
      const choices = fr.friends.filter((f) => !have.has(f.id));
      const pick = new Set();
      await NX7.modal({ title: t('add_team'), body: choices.length ? `<p class="muted">${h(t('match_team_hint'))}</p><div class="team-pick" id="tp">${choices.map((f) => `<button type="button" class="chip" data-p="${f.id}" aria-pressed="false"><span class="avatar sm">${f.photo ? `<img src="${h(f.photo)}" alt="">` : h(f.name[0])}</span>${h(f.name)}</button>`).join('')}</div>`
          : `${NX7.emptyState({ icon: 'users', title: t('no_friends'), text: t('no_friends_d'), action: `<a class="btn btn-primary" href="/community.html#find">${h(t('tab_find'))}</a>` })}`,
        onOpen: (m) => $('#tp', m)?.addEventListener('click', (ev) => { const b = ev.target.closest('[data-p]'); if (!b) return; const id = +b.dataset.p; if (pick.has(id)) pick.delete(id); else pick.add(id); b.classList.toggle('on', pick.has(id)); b.setAttribute('aria-pressed', String(pick.has(id))); }),
        actions: choices.length ? [{ label: t('cancel'), value: null }, { label: t('add_team'), cls: 'btn-primary', handler: async () => { if (!pick.size) return false; await api.post(`/api/me/bookings/${encodeURIComponent(ref)}/team`, { team_member_ids: [...pick] }); toast(t('team_saved')); load(); } }] : [{ label: t('close'), value: null }] });
    });
  }
  load();
})();
