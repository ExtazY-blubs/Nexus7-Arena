/* Admin modules M–P: Staff & Roles, Notifications, Reports & Analytics, Security & Settings (general, brand, media,
   security, audit logs, backup & recovery, SMS inbox & auto-match), and the signed-in staff member's own account. */
(function () {
  'use strict';
  const { h, $, $$, api, svg, money, toast } = NX7;
  const A = window.ADM;

  // =============================================================== M. Staff & roles
  A.page('staff', { title: 'Staff', perm: 'staff.view', async render(v) {
    const d = await api.get('/api/admin/staff');
    const can = A.can('staff.edit');
    const roles = d.roles.filter((r) => r.code !== 'super_admin' || A.me.role === 'super_admin').map((r) => [r.code, r.name]);
    v.innerHTML = A.head('Staff management', 'Each staff member has one role; permissions are enforced on the server.', can ? `<button class="btn btn-glass" type="button" id="inv">${svg('mail')} Invite</button><button class="btn btn-primary" type="button" id="add">${svg('plus')} Add staff</button>` : '') +
      `<div class="card pad-sm">${A.table([['Name', (s) => `<b>${h(s.full_name)}</b> ${A.sample(s.is_sample)}<div class="small muted">@${h(s.username)} ${s.email ? '· ' + h(s.email) : ''}</div>`], ['Role', (s) => h(s.role_label)], ['Status', (s) => A.badge(s.status)], ['E-mail', (s) => (s.email_verified ? A.badge('verified', s.verified_via_default ? 'Confirmed (default Gmail)' : 'Confirmed') : s.verify_pending ? A.badge('pending', 'Link sent') : A.badge('needs_review', 'Not confirmed'))],
        ['2FA', (s) => (s.totp_enabled ? A.badge('verified', 'On') : A.badge('pending', 'Off'))], ['Last login', (s) => A.dt(s.last_login_at)],
        ...(A.can('staff.salary') ? [['Salary', (s) => (d.salaries[s.id] ? money(d.salaries[s.id].amount) : '—')]] : []),
        ['', (s) => can ? `${!s.email_verified && s.status === 'active' && (s.role !== 'super_admin' || A.me.role === 'super_admin') ? `<button class="btn btn-sm btn-glass" type="button" data-vf="${s.id}" title="Send the e-mail confirmation link">${svg('mail')} Send link</button> ` : ''}${A.can('roles.manage') && s.role !== 'super_admin' && s.id !== A.me.id ? `<button class="btn btn-sm btn-glass" type="button" data-acc="${s.id}" title="Choose exactly what this person can do">${svg('shield')} Access</button> ` : ''}<button class="btn btn-sm btn-glass" type="button" data-e="${s.id}">Edit</button> <button class="btn btn-sm btn-glass" type="button" data-rl="${s.id}">${svg('key')}</button>${A.can('staff.salary') ? ` <button class="btn btn-sm btn-glass" type="button" data-sal="${s.id}">${svg('cash')}</button>` : ''}${A.can('security.manage') && s.totp_enabled ? ` <button class="btn btn-sm btn-glass" type="button" data-2fa="${s.id}">Reset 2FA</button>` : ''}` : '', { cls: 'actions' }]], d.staff)}</div>
      ${d.invites.length ? `<div class="card" style="margin-top:16px"><h3>Invitations</h3>${A.table([['Name', (i) => h(i.full_name)], ['Role', (i) => h(A.label(i.role))], ['Created', (i) => A.dt(i.created_at)], ['Status', (i) => (i.used_at ? A.badge('completed', 'Accepted') : i.expires_at < Date.now() / 1000 ? A.badge('expired') : A.badge('pending', 'Waiting'))], ['', (i) => (!i.used_at && i.expires_at > Date.now() / 1000 && can ? `<button class="btn btn-sm btn-danger" type="button" data-rv="${i.id}">Revoke</button>` : ''), { cls: 'actions' }]], d.invites)}</div>` : ''}`;
    $('#add')?.addEventListener('click', () => A.form({ title: 'Add staff', fields: [{ name: 'full_name', label: 'Full name', required: true }, { name: 'username', label: 'Username', required: true }, { name: 'email', label: `Their Gmail (for confirmation)${d.default_email_set ? ' — leave empty to use the default Gmail' : ''}`, type: 'email' }, { name: 'mobile', label: 'Mobile', type: 'tel' }, { name: 'role', label: 'Role', type: 'select', options: roles }, { name: 'password', label: 'Temporary password (they can change it in My account)', type: 'password', required: true }],
      submit: async (f) => { const out = await api.post('/api/admin/staff', f); const vs = out.verification || {}; toast(vs.status === 'queued' ? `Staff added — confirmation link sent${vs.uses_default ? ' to the default Gmail' : ''}` : vs.status === 'not_configured' ? 'Staff added — connect Gmail (Notifications → Automated messages) to send the confirmation link' : 'Staff added — ' + (vs.reason || 'no confirmation link sent')); A.reload(); } }));
    $('#inv')?.addEventListener('click', () => A.form({ title: 'Invite staff', intro: '<p class="muted">Creates a one-time link (valid 3 days). If email is connected it is also emailed; otherwise copy it and send it yourself.</p>', fields: [{ name: 'full_name', label: 'Full name', required: true }, { name: 'email', label: 'Email (optional)', type: 'email' }, { name: 'role', label: 'Role', type: 'select', options: roles }],
      submit: async (f) => { const out = await api.post('/api/admin/staff/invites', f); setTimeout(() => NX7.modal({ title: 'Invitation link', body: `<p><code class="k">${h(location.origin + out.link)}</code></p><p class="small muted">Email: ${h(A.label(out.email_status))}</p>`, actions: [{ label: 'Copy link', cls: 'btn-primary', handler: async () => { await navigator.clipboard?.writeText(location.origin + out.link); toast('Copied'); } }] }), 50); A.reload(); } }));
    $$('[data-e]', v).forEach((b) => b.addEventListener('click', () => { const s = d.staff.find((x) => x.id === +b.dataset.e); A.form({ title: 'Edit ' + s.full_name, fields: [{ name: 'full_name', label: 'Full name', value: s.full_name }, { name: 'email', label: 'Email', type: 'email', value: s.email || '' }, { name: 'mobile', label: 'Mobile', value: s.mobile || '' }, { name: 'role', label: 'Role', type: 'select', options: roles, value: s.role }, { name: 'status', label: 'Status', type: 'select', options: [['active', 'Active'], ['disabled', 'Disabled']], value: s.status }, { name: 'reason', label: 'Reason (audit)', full: true }], submit: async (f) => { await api.patch('/api/admin/staff/' + s.id, f); toast('Saved'); A.reload(); } }); }));
    $$('[data-acc]', v).forEach((b) => b.addEventListener('click', async () => {
      const d2 = await api.get(`/api/admin/staff/${b.dataset.acc}/access`);
      const eff = new Set(d2.effective), role = new Set(d2.role_perms);
      const NICE = { 'pos.sell': 'Take orders (counter)', 'orders.cancel': 'Cancel own orders (today)', 'sales.void': 'Cancel any sale', 'overview.view': 'See dashboard', 'gate_checker_access': 'Gate Checker Dashboard access' };
      const nice = (p) => NICE[p] || A.label(p.replace('.', '_')).replace(/_/g, ' ');
      const body = `<p class="muted" style="margin-top:0">Role: <b>${h(d2.staff.role_label)}</b>. Tick what <b>${h(d2.staff.full_name)}</b> may do. <span class="acc-mark">Role</span> marks what the role gives by default.</p>
        <div class="acc-quick row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px"><button type="button" class="btn btn-sm btn-glass" data-preset="counter">Counter orders only</button><button type="button" class="btn btn-sm btn-glass" data-preset="gate">Gate only</button><button type="button" class="btn btn-sm btn-glass" data-preset="role">Same as role</button><button type="button" class="btn btn-sm btn-glass" data-preset="none">Nothing</button></div>
        <form id="accF" class="acc-groups">${d2.groups.map(([g, ps]) => `<fieldset class="acc-group"><legend>${h(g)}</legend>${ps.map((p) => p === 'gate_checker_access'
          ? `<label class="acc-perm acc-switch"><input type="checkbox" role="switch" name="${h(p)}" ${eff.has(p) ? 'checked' : ''}><span class="acc-sw" aria-hidden="true"></span><span>${h(nice(p))}<small class="muted" style="display:block">Scanner, today's arrivals and check-in feed. Gate Checkers land on it.</small></span>${role.has(p) ? '<span class="acc-mark">Role</span>' : ''}</label>`
          : `<label class="acc-perm"><input type="checkbox" name="${h(p)}" ${eff.has(p) ? 'checked' : ''}><span>${h(nice(p))}</span>${role.has(p) ? '<span class="acc-mark">Role</span>' : ''}</label>`).join('')}</fieldset>`).join('')}</form>`;
      NX7.modal({ title: 'Access · ' + d2.staff.full_name, wide: true, body,
        onOpen: (m) => m.querySelectorAll('[data-preset]').forEach((x) => x.addEventListener('click', () => {
          const pick = x.dataset.preset === 'counter' ? new Set(['pos.sell', 'orders.cancel']) : x.dataset.preset === 'gate' ? new Set(['gate_checker_access', 'vouchers.checkin']) : x.dataset.preset === 'role' ? role : new Set();
          m.querySelectorAll('#accF input').forEach((i) => (i.checked = pick.has(i.name)));
        })),
        actions: [{ label: 'Cancel', value: null }, { label: 'Save access', cls: 'btn-primary', handler: async (m) => {
          const list = [...m.querySelectorAll('#accF input:checked')].map((i) => i.name);
          await api.put(`/api/admin/staff/${b.dataset.acc}/access`, { perms: list }); toast('Access saved'); A.reload();
        } }] });
    }));
    $$('[data-vf]', v).forEach((b) => b.addEventListener('click', () => A.act$(async () => { const r = await api.post(`/api/admin/staff/${b.dataset.vf}/verify-email`); if (r.status === 'not_configured') toast('Gmail is not connected yet — the link is saved in the outbox but not delivered', 'err'); return r; }, 'Confirmation link sent')));
    $$('[data-rl]', v).forEach((b) => b.addEventListener('click', async () => { const out = await api.post(`/api/admin/staff/${b.dataset.rl}/reset-link`); NX7.modal({ title: 'Password reset link', body: `<p>Valid ${out.expires_in_hours} h, one use. Give it to the staff member.</p><p><code class="k">${h(location.origin + out.link)}</code></p>`, actions: [{ label: 'Copy', cls: 'btn-primary', handler: async () => { await navigator.clipboard?.writeText(location.origin + out.link); toast('Copied'); } }] }); }));
    $$('[data-sal]', v).forEach((b) => b.addEventListener('click', () => A.form({ title: 'Set salary', fields: [{ name: 'amount', label: 'Monthly salary (৳)', type: 'money', required: true }, { name: 'effective_from', label: 'Effective from', type: 'date', value: A.today() }], submit: async (f) => { await api.post(`/api/admin/staff/${b.dataset.sal}/salary`, f); toast('Saved'); A.reload(); } })));
    $$('[data-2fa]', v).forEach((b) => b.addEventListener('click', async () => { const r = await A.reason('Reset two-factor', { text: 'They can log in with password only and must set 2FA up again.' }); if (r) A.act$(() => api.post(`/api/admin/staff/${b.dataset['2fa']}/reset-2fa`, { reason: r }), '2FA reset'); }));
    $$('[data-rv]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.del('/api/admin/staff/invites/' + b.dataset.rv), 'Invitation revoked')));
  } });
  A.page('roles', { title: 'Roles & permissions', perm: 'staff.view', async render(v, p, q) {
    const d = await api.get('/api/admin/roles');
    const cur = q.get('role') || d.roles.find((r) => r.code !== 'super_admin').code;
    const role = d.roles.find((r) => r.code === cur);
    const editable = d.can_edit && cur !== 'super_admin';
    v.innerHTML = A.head('Roles & permissions', 'Suggested roles from the blueprint. Only the Super Admin can change permissions; the Super Admin always has everything.', d.can_edit ? `<button class="btn btn-glass" type="button" id="newR">${svg('plus')} New role</button>` : '') +
      `<div class="row" style="margin-bottom:12px">${d.roles.map((r) => `<a class="chip ${r.code === cur ? 'on' : ''}" href="#/roles?role=${r.code}">${h(r.name)} <span class="small">(${r.staff_count})</span></a>`).join('')}</div>
      <form class="card stack" id="pf"><div class="row between"><div><h2 style="font-size:var(--fs-h3);margin:0">${h(role.name)}</h2><p class="muted" style="margin:0">${h(role.description || '')}</p></div>${editable && !role.system ? `<button class="btn btn-sm btn-danger" type="button" id="delR">Delete role</button>` : ''}</div>
        <div class="grid g3">${d.groups.map(([g, ps]) => `<div class="card solid pad-sm"><b>${h(g)}</b><div class="perm-grid">${ps.map((pm) => `<label><input type="checkbox" value="${pm}" ${role.perms.includes(pm) ? 'checked' : ''} ${editable ? '' : 'disabled'}> ${h(pm)}</label>`).join('')}</div></div>`).join('')}</div>
        ${editable ? `<div class="field"><label for="why">Reason (audit)</label><input id="why" class="input"></div><button class="btn btn-primary" type="submit">Save permissions</button>` : `<p class="note">${svg('lock')} ${cur === 'super_admin' ? 'Super Admin always has every permission.' : 'Only the Super Admin can change permissions.'}</p>`}</form>`;
    if (editable) $('#pf').addEventListener('submit', (e) => { e.preventDefault(); A.act$(() => api.put(`/api/admin/roles/${cur}/permissions`, { perms: $$('#pf input[type=checkbox]:checked').map((x) => x.value), reason: $('#why').value }), 'Permissions saved'); });
    $('#newR')?.addEventListener('click', () => A.form({ title: 'New role', fields: [{ name: 'name', label: 'Role name', required: true }, { name: 'code', label: 'Short code (e.g. front_desk)', required: true }, { name: 'description', label: 'Description', full: true }], submit: async (f) => { const out = await api.post('/api/admin/roles', f); toast('Role created'); A.go('#/roles?role=' + out.code); } }));
    $('#delR')?.addEventListener('click', async () => { if (await A.confirm('Delete role?', 'Only roles with no staff can be deleted.', 'Delete', 'btn-danger')) { await A.act$(() => api.del('/api/admin/roles/' + cur), 'Role deleted'); A.go('#/roles'); } });
  } });
  A.page('staff/activity', { title: 'Staff activity', perm: 'staff.view', async render(v, p, q) {
    const d = await api.get('/api/admin/staff/activity' + (q.get('staff_id') ? '?staff_id=' + q.get('staff_id') : ''));
    v.innerHTML = A.head('Staff activity', 'From the append-only audit log.') + `<div class="split"><div class="card pad-sm">${A.table([['When', (x) => A.dt(x.created_at)], ['Staff', (x) => h(x.full_name)], ['Action', (x) => `<code class="k">${h(x.action)}</code>`], ['On', (x) => `${h(x.entity)} ${h(x.entity_id || '')}`], ['Reason', (x) => h(x.reason || '')]], d.activity, { empty: A.empty('log', 'No activity') })}</div>
      <div class="card"><h3>Last 7 days</h3><ul class="list">${d.summary.map((s) => `<li><a href="#/staff/activity?staff_id=${s.id}" style="flex:1"><b>${h(s.full_name)}</b></a><span class="chip">${s.actions_7d} actions</span></li>`).join('')}</ul></div></div>`;
  } });

  // =============================================================== N. Notifications
  A.page('notifications', { title: 'Notifications', perm: 'notifications.view', async render(v) {
    const d = await api.get('/api/admin/notifications');
    v.innerHTML = A.head('Notifications', 'New bookings, guest bookings, payments to verify, cancellations, refunds, low stock, sales, tournament registrations and system alerts.', `<button class="btn btn-glass" type="button" id="rd">${svg('check')} Mark all read</button>`) +
      `<div class="card">${d.notifications.length ? `<ul class="list">${d.notifications.map((n) => `<li style="${n.my_read_at ? 'opacity:.65' : ''}"><span class="ico-circle">${svg(n.event.includes('payment') ? 'wallet' : n.event.includes('stock') ? 'warn' : n.event.includes('sale') ? 'receipt' : n.event.includes('tournament') ? 'trophy' : 'bell')}</span><div style="flex:1"><b>${h(n.title_en)}</b> ${n.my_read_at ? '' : '<span class="live-dot"></span>'}<div class="small muted">${h(n.body_en || '')} · ${A.dt(n.created_at)}</div></div>${n.link ? `<a class="btn btn-sm btn-glass" href="${h(n.link.replace('/admin/', ''))}">Open</a>` : ''}</li>`).join('')}</ul>` : A.empty('bell', 'No notifications')}</div>`;
    $('#rd').addEventListener('click', () => A.act$(() => api.post('/api/admin/notifications/read'), 'All read'));
  } });
  A.page('notifications/broadcast', { title: 'Send to customers', perm: 'notifications.manage', async render(v) {
    const f = [{ name: 'target', label: 'Send to', type: 'select', options: [['all', 'All active customers'], ['upcoming', 'Customers with upcoming bookings'], ['due', 'Customers with money due']] }, { name: 'link', label: 'Link (optional, e.g. /tournaments.html)' },
      { name: 'title_en', label: 'Title (English)', required: true }, { name: 'title_bn', label: 'Title (Bangla)' }, { name: 'body_en', label: 'Message (English)', type: 'textarea', full: true, required: true }, { name: 'body_bn', label: 'Message (Bangla)', type: 'textarea', full: true }];
    v.innerHTML = A.head('Send a notification', 'Appears in each customer\'s in-app notifications. (SMS/email broadcasts need a connected provider.)') + `<form class="card stack" id="bf" novalidate>${A.fields(f)}<button class="btn btn-primary" type="submit">${svg('bell')} Send</button><p class="form-err" hidden></p></form>`;
    NX7.bindForm($('#bf'), async () => { const out = await api.post('/api/admin/notifications/broadcast', A.read($('#bf'), f)); toast(`Sent to ${out.recipients} customer(s)`); $('#bf').reset(); });
  } });
  A.page('messaging', { title: 'Messages & providers', perm: 'notifications.view', async render(v, p, q) {
    const d = await api.get('/api/admin/messaging');
    const tab = q.get('tab') || 'providers';
    const P = d.providers, c = d.config, can = d.can_manage;
    const st = (x) => (x.tested_ok ? A.badge('verified', 'Connected & tested') : x.configured ? A.badge('pending', 'Configured, not tested') : A.badge('not_configured', 'Not connected'));
    v.innerHTML = A.head('Notification settings', 'In-app notifications always work. SMS and email are only sent after you connect a provider and a test succeeds — until then every message is stored as "not configured" so nothing is claimed as sent.') +
      A.tabs('m', [['#/messaging?tab=providers', 'Providers'], ['#/messaging?tab=events', 'Events & automated messages'], ['#/messaging?tab=outbox', 'Outbox']], '#/messaging?tab=' + tab) + '<div id="mp"></div>';
    const mp = $('#mp');
    if (tab === 'providers') {
      mp.innerHTML = `<div class="grid g2"><form class="card stack" id="emF" novalidate><div class="row between"><h3 style="margin:0">${svg('mail')} Gmail codes &amp; e-mail <small class="muted">(main · free)</small></h3>${st(P.email)}</div>${P.email.last_test ? `<p class="small">Last test ${A.dt(P.email.last_test.at)}: ${h(P.email.last_test.detail)}</p>` : ''}
        <p class="small" style="margin:0">One-time codes (guest booking, forgot password) and booking messages go out by Gmail for free.</p><p class="small muted" style="margin:0"><b>Set up once:</b> turn on 2-Step Verification on the Super Admin's Google account, create an <b>App Password</b> (Google Account → Security → App passwords), then paste that 16-letter code below — not the normal Gmail password.</p>
        ${A.fields([{ name: 'email_provider', label: 'Provider', type: 'select', options: [['none', 'None (not connected)'], ['smtp', 'Gmail (recommended)'], ['http', 'HTTP API (JSON POST)']], value: c.email_provider },
          { name: 'email_smtp_user', label: 'Sending Gmail address', type: 'email', value: c.email_smtp_user || '', placeholder: 'yourvenue@gmail.com' },
          { name: 'email_smtp_pass', label: c.email_smtp_pass_set ? 'Gmail App Password (saved — leave empty to keep)' : 'Gmail App Password (16 letters)', type: 'password' },
          { name: 'email_from_name', label: 'Sender name', value: c.email_from_name || 'Nexus7 Arena' },
          { name: 'email_smtp_host', label: 'Mail server', value: c.email_smtp_host || 'smtp.gmail.com' }, { name: 'email_smtp_port', label: 'Port', type: 'select', options: [['465', '465 (TLS)'], ['587', '587 (STARTTLS)']], value: String(c.email_smtp_port || 465) },
          { name: 'email_http_url', label: 'HTTP API endpoint (only for "HTTP API")', full: true, value: c.email_http_url, hint: 'Receives {"to","from","subject","text"} with Bearer API key.' }, { name: 'email_from', label: 'From address (HTTP API)', value: c.email_from }, { name: 'email_api_key', label: c.email_api_key_set ? 'API key (saved — leave empty to keep)' : 'API key (HTTP API)', type: 'password' }])}
        ${can ? `<div class="row"><button class="btn btn-primary" type="submit">Save</button><input class="input" id="emTo" placeholder="test@example.com" style="max-width:200px" aria-label="Test email"><button class="btn btn-glass" type="button" id="emTest">Send test</button></div>` : ''}<p class="form-err" hidden></p></form>
      <div class="card stack" id="simCard"><div class="row between"><h3 style="margin:0">${svg('phone')} SIM SMS</h3>${d.config.sms_module_enabled ? st(P.sms) : A.badge('not_configured', 'Switched off')}</div>
        <label class="switch"><input type="checkbox" id="simSw" ${d.config.sms_module_enabled ? 'checked' : ''} ${can ? '' : 'disabled'}><span class="track"></span>Use SIM SMS &amp; SMS auto-match</label>
        <p class="small muted" style="margin:0">Off: everything uses Gmail only, and the SMS inbox / SMS auto-match screens are hidden. Switch on when your SMS gateway or Android SMS forwarder is ready — nothing is deleted while it is off.</p>
        ${d.config.sms_module_enabled ? `<form class="card stack" id="smsF" novalidate><div class="row between"><h3 style="margin:0">${svg('phone')} SMS</h3>${st(P.sms)}</div>
        ${P.sms.last_test ? `<p class="small ${P.sms.last_test.ok ? '' : 'muted'}">Last test ${A.dt(P.sms.last_test.at)}: ${h(P.sms.last_test.detail)}</p>` : ''}
        ${A.fields([{ name: 'sms_provider', label: 'Provider', type: 'select', options: [['none', 'None (not connected)'], ['http', 'HTTP API (most Bangladeshi SMS gateways)']], value: c.sms_provider }, { name: 'sms_http_method', label: 'Method', type: 'select', options: [['GET', 'GET'], ['POST', 'POST (JSON)']], value: c.sms_http_method },
          { name: 'sms_http_url', label: 'URL template', full: true, value: c.sms_http_url, placeholder: 'https://gateway.example/api/send?api_key={key}&to={to}&msg={message}', hint: 'Placeholders: {to} {message} {key} {sender}' }, { name: 'sms_http_body', label: 'POST body template (JSON)', full: true, value: c.sms_http_body, placeholder: '{"to":"{to}","message":"{message}"}' },
          { name: 'sms_sender_id', label: 'Sender ID', value: c.sms_sender_id }, { name: 'sms_api_key', label: c.sms_api_key_set ? 'API key (saved — leave empty to keep)' : 'API key', type: 'password' }])}
        ${can ? `<div class="row"><button class="btn btn-primary" type="submit">Save</button><input class="input" id="smsTo" placeholder="Test number 01…" style="max-width:180px" aria-label="Test number"><button class="btn btn-glass" type="button" id="smsTest">Send test</button></div>` : ''}<p class="form-err" hidden></p></form>` : ''}</div>
      <div class="card"><h3>${svg('wa')} WhatsApp</h3>${A.badge('not_configured', 'Not connected')}<p class="muted small">WhatsApp Business API needs an approved account and templates. The floating WhatsApp button (General settings → WhatsApp number) works without it.</p></div></div>`;
      const save = (form) => NX7.bindForm(form, async (f) => { for (const k of ['sms_api_key', 'email_api_key', 'email_smtp_pass']) if (f[k] === '') delete f[k]; await api.patch('/api/admin/messaging', f); toast('Saved — run a test'); A.reload(); });
      if (can) { if ($('#smsF')) save($('#smsF')); save($('#emF')); } else $$('#mp input, #mp select').forEach((x) => (x.disabled = true));
      $('#simSw')?.addEventListener('change', async (e) => {
        const on = e.target.checked;
        if (on && !confirm('Switch on SIM SMS? The SMS inbox and SMS auto-match tabs appear, and codes/messages can also go by SMS once your SMS gateway is connected and tested.')) { e.target.checked = false; return; }
        try { await api.patch('/api/admin/messaging', { sms_module_enabled: on }); if (A.meta && A.meta.settings) A.meta.settings.sms_module_enabled = on; toast(on ? 'SIM SMS switched on' : 'SIM SMS switched off — Gmail only'); A.reload(); } catch (err) { e.target.checked = !on; toast(err.message, 'err'); }
      });
      $('#smsTest')?.addEventListener('click', async () => { try { const r = await api.post('/api/admin/messaging/test', { channel: 'sms', to: $('#smsTo').value }); toast(r.ok ? 'Provider accepted the test' : 'Test failed: ' + r.detail, r.ok ? '' : 'err'); A.reload(); } catch (e) { toast(e.message, 'err'); } });
      $('#emTest')?.addEventListener('click', async () => { try { const r = await api.post('/api/admin/messaging/test', { channel: 'email', to: $('#emTo').value }); toast(r.ok ? 'Provider accepted the test' : 'Test failed: ' + r.detail, r.ok ? '' : 'err'); A.reload(); } catch (e) { toast(e.message, 'err'); } });
    } else if (tab === 'events') {
      const on = (e) => d.notify_events[e] !== false;
      mp.innerHTML = `<form class="split even" id="evF"><div class="card stack-sm"><h3>Customer notifications</h3>${d.events.customer.map((e) => `<label class="switch"><input type="checkbox" name="${e}" ${on(e) ? 'checked' : ''} ${can ? '' : 'disabled'}><span class="track"></span>${A.label(e)}</label>`).join('')}</div>
        <div class="stack"><div class="card stack-sm"><h3>Admin notifications</h3>${d.events.staff.map((e) => `<label class="switch"><input type="checkbox" name="${e}" ${on(e) ? 'checked' : ''} ${can ? '' : 'disabled'}><span class="track"></span>${A.label(e.replace('staff_', ''))}</label>`).join('')}</div>
        <div class="card stack"><h3>Automated messages</h3><p class="muted small">Booking confirmation, a reminder before play, a thank-you after play and a due-payment reminder are created automatically (in-app + SMS when connected).</p><div class="field"><label for="rmb">Reminder before start (minutes)</label><input id="rmb" name="reminder_minutes_before" type="number" class="input" value="${c.reminder_minutes_before}" ${can ? '' : 'disabled'}></div></div>
        ${can ? '<button class="btn btn-primary" type="submit">Save</button>' : ''}</div></form>`;
      $('#evF').addEventListener('submit', (e) => { e.preventDefault(); const ev = {}; $$('#evF input[type=checkbox]').forEach((x) => { ev[x.name] = x.checked; }); A.act$(() => api.patch('/api/admin/messaging', { notify_events: ev, reminder_minutes_before: +$('#rmb').value }), 'Saved'); });
    } else {
      mp.innerHTML = `<p class="note" style="margin-bottom:12px">${svg('info')} Codes and reset links are masked for everyone except the Super Admin.</p><div class="card pad-sm">${A.table([['When', (m) => A.dt(m.created_at)], ['Channel', (m) => A.label(m.channel)], ['To', (m) => h(m.recipient)], ['Purpose', (m) => h(m.purpose || '')], ['Message', (m) => `<span class="small">${h(m.body)}</span>`], ['Status', (m) => `${A.badge(m.status)}<div class="small muted">${h(m.error || '')}</div>`]], d.outbox, { empty: A.empty('mail', 'Nothing in the outbox') })}</div>`;
    }
  } });

  // =============================================================== O. Reports & analytics
  const REPORTS = [['loyalty', 'Customer loyalty points', 'gift'], ['bookings', 'Booking report', 'cal'], ['revenue', 'Revenue (daily)', 'cash'], ['financial', 'Financial (P&L)', 'chart'], ['customers', 'Customer report', 'users'], ['facilities', 'Facility utilisation', 'grid'],
    ['payments', 'Payments', 'wallet'], ['refunds', 'Refunds', 'refresh'], ['expenses', 'Expenses', 'receipt'], ['recurring', 'Recurring', 'repeat'], ['tournaments', 'Tournaments', 'trophy'], ['stock', 'Current stock', 'box'],
    ['sales_daily', 'Daily sales', 'coffee'], ['sales_weekly', 'Weekly sales', 'coffee'], ['sales_monthly', 'Monthly sales', 'coffee'], ['sales_yearly', 'Yearly sales', 'coffee'], ['sales_products', 'Product-wise / best sellers', 'star'], ['sales_categories', 'Category-wise sales', 'grid'], ['sales_staff', 'Staff-wise sales', 'user'], ['sales_methods', 'Sales by payment method', 'wallet'], ['sales_discounts', 'Discount report', 'percent']];
  A.page('reports', { title: 'Reports', perm: 'reports.view', async render(v) {
    v.innerHTML = A.head('Reports & analytics', 'Open a report to see it with a chart, filter the dates and export CSV.') + `<div class="grid g4">${REPORTS.map(([k, l, ic]) => `<a class="card card-hover card-link stack-sm" href="#/reports/${k}"><span class="ico-circle">${svg(ic)}</span><b>${h(l)}</b></a>`).join('')}</div>`;
  } });
  A.page('reports/:id', { title: 'Report', perm: 'reports.view', async render(v, [type], q) {
    const r = await api.get(`/api/admin/reports/${type}?from=${q.get('from') || ''}&to=${q.get('to') || ''}`);
    const numCols = r.columns.filter((c) => r.rows.length && typeof r.rows[0][c] === 'number' && !['id', 'bookings', 'qty', 'invoices', 'teams', 'sessions', 'stock', 'low_level', 'cancelled', 'no_show'].includes(c));
    const key = numCols.find((c) => ['revenue', 'amount', 'booking', 'collected', 'spent', 'total', 'hours_booked'].includes(c)) || numCols[0];
    const label = r.columns[0];
    const td0 = A.today(), pre = [['All time', '2020-01-01', td0], ['Today', td0, td0], ['Last 7D', A.addDays(td0, -6), td0], ['Last 30D', A.addDays(td0, -29), td0]];
    v.innerHTML = A.head(r.title, `${r.from ? A.d(r.from) + ' → ' + A.d(r.to) + ' · ' : ''}${r.rows.length} row(s)`, `${A.csv(type, r.from, r.to)}<button class="btn btn-sm" type="button" id="prt">${svg('print')} Print / PDF</button><a class="btn btn-glass btn-sm" href="#/reports">${svg('back')} All reports</a>`) +
      `<div class="row" style="margin-bottom:10px">${pre.map(([l, f, t]) => `<a class="chip ${r.from === f && r.to === t ? 'on' : ''}" href="#/reports/${type}?from=${f}&to=${t}">${h(l)}</a>`).join('')}</div>` +
      `<form class="toolbar" id="flt"><input class="input" type="date" name="from" value="${r.from}" aria-label="From"><input class="input" type="date" name="to" value="${r.to}" aria-label="To"><button class="btn btn-glass" type="submit">${svg('filter')} Apply</button></form>
      ${key && r.rows.length > 1 ? `<div class="card" style="margin-bottom:16px">${(() => { const dc = r.columns.find((c) => /^(date|day|decided|created|month|week|paid_at|start)/i.test(c)) || null; const plain = /hours|pct|count|qty|players/.test(key);
        return `<h3 class="chart-title">${h(A.label(key))}${dc ? ` <small class="muted">by ${h(A.label(dc).toLowerCase())}</small>` : ''}</h3>` + NX7.barChart(r.rows.slice(0, 60).map((x) => ({ label: `${String(x[label])}${dc && dc !== label ? ' · ' + String(x[dc]).slice(0, 10) : ''}`, short: dc && x[dc] ? String(x[dc]).slice(5, 10).replace('-', '/') : '—', v: Math.max(0, x[key] || 0) })), { fmt: (n) => (plain ? NX7.num(n) : money(n)), money: !plain, aria: `${A.label(key)} chart` }); })()}<p class="small muted" hidden>Chart: ${A.label(key)}</p></div>` : ''}
      <div class="card pad-sm">${A.table(r.columns.map((c) => [A.label(c), (x) => (typeof x[c] === 'number' && /amount|revenue|cost|profit|total|paid|due|spent|collected|price|value|fee|prize|discount|advance|booking|sales|expenses/.test(c) ? money(x[c]) : h(x[c] ?? ''))]), r.rows, { empty: A.empty('chart', 'No data in this period') })}</div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go(`#/reports/${type}?` + new URLSearchParams(new FormData(e.target))); });
    $('#prt').addEventListener('click', () => window.print());
  } });

  // =============================================================== P. Settings (general)
  // Step-by-step for the free Google Client ID ("Continue with Google" on the customer sign-in / register page).
  const googleHelp = () => `<details class="help-steps"><summary>${svg('info')} How to get the Google Client ID (free, about 10 minutes)</summary><ol>
    <li>Open <b>console.cloud.google.com</b> with the venue's Google account and create a project (e.g. "Nexus7").</li>
    <li><b>APIs &amp; Services → OAuth consent screen</b>: choose <b>External</b>, app name "Nexus7 Arena", your support e-mail, then <b>Publish app</b>.</li>
    <li><b>Credentials → Create credentials → OAuth client ID → Web application</b>.</li>
    <li>Under <b>Authorized JavaScript origins</b> add every address customers use, e.g. <code class="k">https://nexus7arena.com</code>, <code class="k">https://www.nexus7arena.com</code> and, for testing on this computer, <code class="k">http://localhost:3000</code>.${location.protocol === 'https:' || location.hostname === 'localhost' ? ` This admin is open at <code class="k">${h(location.origin)}</code> — add it too.` : ''} (No redirect URI is needed.)</li>
    <li>Copy the <b>Client ID</b> (ends with <code class="k">.apps.googleusercontent.com</code>), paste it in the box above and press <b>Save settings</b>. The button appears on the sign-in and register pages.</li></ol>
    <p class="small muted" style="margin:0">Google allows the button only on <b>https://</b> addresses and on localhost. On a plain <code class="k">http://192.168…</code> Wi-Fi address it stays hidden — use the domain or the go-online link. The free temporary link changes every start, so for Google sign-in use your own domain.</p></details>`;
  A.page('settings', { title: 'General settings', perm: 'settings.view', async render(v) {
    const d = await api.get('/api/admin/settings');
    const s = d.settings, can = d.editable;
    const groups = [
      ['Business & contact', [['business_name', 'Business name'], ['tagline_en', 'Tagline (English)'], ['tagline_bn', 'Tagline (Bangla)'], ['business_phone', 'Phone'], ['business_email', 'Email'], ['whatsapp_number', 'WhatsApp number (01…)'], ['business_address_en', 'Address (English)', 'textarea'], ['business_address_bn', 'Address (Bangla)', 'textarea'], ['business_city_en', 'City (English)'], ['business_city_bn', 'City (Bangla)']]],
      ['Social links', [['social_facebook', 'Facebook URL'], ['social_instagram', 'Instagram URL'], ['social_youtube', 'YouTube URL'], ['social_tiktok', 'TikTok URL']]],
      ['Booking & payment', [['advance_type', 'Advance type', 'select', [['percent', 'Percent'], ['fixed', 'Fixed taka']]], ['advance_value', 'Advance value', 'number'], ['pending_hold_minutes', 'Temporary hold (minutes)', 'number'], ['agent_slot_threshold', 'Slots per day before a booking agent must approve', 'number'], ['agent_hold_minutes', 'Hold for agent requests (minutes)', 'number'], ['booking_window_days', 'Bookable days ahead', 'number'], ['allow_pay_at_venue', 'Allow "pay at venue" (no advance)', 'checkbox'], ['guest_booking_enabled', 'Guest booking (with OTP)', 'checkbox'], ['refund_window_hours', 'Refund window (hours before start)', 'number'], ['auto_complete_after_hours', 'Mark completed after end (hours)', 'number'], ['swimming_mode', 'Swimming pool charging', 'select', [['per_person', 'Per person (capacity)'], ['hire', 'Whole pool per slot']]], ['floodlights_included', 'Floodlights included', 'checkbox']]],
      ['Sign-in', [['google_client_id', 'Google OAuth Client ID for "Continue with Google" (…apps.googleusercontent.com — leave empty to hide the button)']]],
      ['Recurring', [['recurring_enabled', 'Recurring booking enabled', 'checkbox'], ['recurring_min_advance_slots', 'Minimum advance = price of N slots', 'number'], ['recurring_max_occurrences', 'Max sessions per series', 'number']]],
      ['Loyalty', [['loyalty_enabled', 'Loyalty points enabled', 'checkbox'], ['loyalty_points_per_100', 'Points per ৳100 paid', 'number'], ['loyalty_tier_silver_min', 'Silver Squad tier from (points)', 'number'], ['loyalty_tier_gold_min', 'Gold Captain tier from (points)', 'number'], ['loyalty_point_value', 'Taka value of 1 point', 'number'], ['loyalty_min_redeem', 'Minimum points to redeem', 'number'], ['loyalty_max_redeem_percent', 'Max % of a booking paid with points', 'number'], ['loyalty_expiry_days', 'Points expire after (days)', 'number']]],
      ['Shop & community', [['shop_public', 'Show shop on website', 'checkbox'], ['low_stock_alerts', 'Low stock alerts', 'checkbox'], ['online_ordering_enabled', 'Online ordering (future — not available yet)', 'checkbox'], ['player_ratings_enabled', 'Player rating & review (off in v1)', 'checkbox'], ['community_requires_approval', 'Approve player requests before they show', 'checkbox'], ['reviews_min_count', 'Show booking rating from N reviews', 'number'], ['show_staff_login', 'Show "Staff login" link at the bottom of the website', 'checkbox'], ['photos_are_stock', 'Show "Stock photo" / "AI image" tag on default pictures (off by default)', 'checkbox']]],
      ['Texts', [['cancellation_policy_en', 'Cancellation policy (English)', 'textarea'], ['cancellation_policy_bn', 'Cancellation policy (Bangla)', 'textarea'], ['taxes_note_en', 'Price note (English)', 'textarea'], ['taxes_note_bn', 'Price note (Bangla)', 'textarea'], ['voucher_terms_en', 'Voucher terms (English)', 'textarea'], ['voucher_terms_bn', 'Voucher terms (Bangla)', 'textarea']]],
    ];
    v.innerHTML = A.head('General settings', can ? 'Changes are audited. Go-live, security and brand are on their own pages (Super Admin).' : 'Read-only for your role.') + `<form id="sf" class="stack">${groups.map(([g, list]) => `<div class="card stack"><h2 style="font-size:var(--fs-h3)">${h(g)}</h2>${A.fields(list.map(([k, l, type, opts]) => ({ name: k, label: l, type: type || 'text', options: opts, value: s[k], full: type === 'textarea' })), s)}${g === 'Sign-in' ? googleHelp() : ''}</div>`).join('')}${can ? '<button class="btn btn-primary btn-lg" type="submit">Save settings</button>' : ''}<p class="form-err" hidden></p></form>`;
    if (!can) $$('#sf input, #sf select, #sf textarea').forEach((x) => (x.disabled = true));
    else NX7.bindForm($('#sf'), async (f) => {
      for (const [, list] of groups) for (const [k, , type] of list) if (type === 'number') f[k] = Number(f[k]);
      await api.patch('/api/admin/settings', f); toast('Settings saved'); A.reload();
    });
  } });

  // ---- Brand: logo, favicon, colours with live preview
  A.page('brand', { title: 'Brand', perm: 'settings.view', async render(v) {
    const d = await api.get('/api/admin/brand');
    const b = d.brand, can = d.can_edit;
    const c = { ...b.colors };
    v.innerHTML = A.head('Brand: logo, favicon & colours', 'Everything reads from /public/brand — website header, footer, vouchers, invoices, PWA icons and the share image update together.') +
      `${b.placeholder ? `<p class="note warn" style="margin-bottom:16px">${svg('info')} The logo is a temporary placeholder ("N7" + "Nexus7"). Upload your final logo below.</p>` : ''}
      ${b.variants.length ? `<div class="card stack" style="margin-bottom:16px"><div class="row between"><h2 style="margin:0;font-size:var(--fs-h3)">Logo style</h2><span class="small muted">${b.uploaded ? 'An uploaded logo is in use — pick a style to switch back.' : 'One click switches the whole site, vouchers and app icons.'}</span></div>
        <label class="switch"><input type="checkbox" id="logoTint" ${b.logo_tint !== 'original' ? 'checked' : ''} ${can ? '' : 'disabled'}><span class="track"></span><span>Logo uses the brand accent colour <span class="small muted">(off = original lime logo)</span></span></label>
        <div class="grid g4 logo-variants">${b.variants.map((x) => `<button type="button" class="card card-hover variant ${b.variant === x.code ? 'on' : ''}" data-variant="${x.code}" ${can ? '' : 'disabled'} aria-pressed="${b.variant === x.code}">
          <span class="vprev dark"><img src="${x.lockup_dark}?v=${b.version}" alt=""></span><span class="vprev light"><img src="${x.lockup_light}?v=${b.version}" alt=""></span>
          <span class="row between"><b>${h(x.label)}</b>${b.variant === x.code ? `<span class="chip accent">${svg('check')} In use</span>` : ''}</span></button>`).join('')}</div></div>` : ''}
      <div class="split"><div class="stack"><div class="grid g2">${[['mark', 'Logo mark (square)', b.files.mark], ['lockup_dark', 'Logo for dark backgrounds', b.files.lockup_dark], ['lockup_light', 'Logo for light backgrounds', b.files.lockup_light], ['favicon', 'Favicon (square)', b.files.favicon]].map(([k, l, src]) => `<div class="card stack-sm"><b>${h(l)}</b><div style="background:${k === 'lockup_light' ? '#F4F6F2' : '#101713'};border-radius:12px;padding:16px;display:grid;place-items:center;min-height:110px"><img src="${src}" alt="${h(l)}" style="max-height:80px;max-width:100%"></div>${can ? `<button class="btn btn-sm btn-glass" type="button" data-up="${k}">${svg('upload')} Upload</button>` : ''}</div>`).join('')}</div>
        <div class="card stack"><h3>Brand colours</h3><div class="grid g4">${[['primary', 'Forest (primary)'], ['accent', 'Lime (accent)'], ['dark', 'Midnight (dark)'], ['light', 'Ivory (light)']].map(([k, l]) => `<label class="field"><span class="label">${h(l)}</span><span class="row nowrap"><input type="color" class="swatch" data-c="${k}" value="${c[k]}" ${can ? '' : 'disabled'} aria-label="${h(l)}"><code class="k" data-cv="${k}">${c[k]}</code></span></label>`).join('')}</div>
          ${can ? `<div class="row"><button class="btn btn-primary" type="button" id="saveC">Save colours</button><button class="btn btn-ghost" type="button" id="defC">Reset to Nexus7 palette</button><button class="btn btn-danger" type="button" id="resetLogo">Reset to default Nexus7 logo</button></div>` : ''}</div>
        <div class="card"><h3>App icons & share image</h3><div class="row"><img src="${b.files.icon_192}" width="64" height="64" alt="App icon" style="border-radius:14px"><img src="${b.files.apple}" width="64" height="64" alt="Apple icon" style="border-radius:14px"><img src="${b.files.share}" alt="Share image" style="max-width:260px;border-radius:10px"></div></div></div>
      <aside class="stack"><div class="card"><h3>Live preview</h3><div class="brand-preview" id="pv"></div></div></aside></div>`;
    const preview = () => {
      $('#pv').style.background = c.dark; $('#pv').style.color = c.light;
      $('#pv').innerHTML = `<div class="row between"><img src="${b.files.lockup_dark}" alt="" style="height:34px"><span style="background:${c.accent};color:#0E1A08;border-radius:999px;padding:6px 14px;font-weight:800;font-size:13px">Book now</span></div>
        <div style="background:linear-gradient(135deg,${c.primary},${c.dark});border-radius:16px;padding:18px;border:1px solid ${c.accent}55"><div style="font:800 26px 'Outfit',sans-serif">Book. Play. <span style="color:${c.accent}">Compete.</span></div><p style="opacity:.8;margin:6px 0 0">Football · Cricket · Mini Bar</p></div>
        <div style="background:${c.light};color:${c.dark};border-radius:14px;padding:14px"><b>Light theme card</b><p style="margin:4px 0 0;color:${c.primary}">Accent text uses forest on light backgrounds.</p></div>`;
    };
    preview();
    $$('[data-c]', v).forEach((i) => i.addEventListener('input', () => { c[i.dataset.c] = i.value.toUpperCase(); $(`[data-cv="${i.dataset.c}"]`).textContent = c[i.dataset.c]; preview(); document.documentElement.style.setProperty('--brand-' + i.dataset.c, i.value); }));
    $('#saveC')?.addEventListener('click', () => A.act$(() => api.patch('/api/admin/brand/colors', c).then(() => location.reload()), 'Colours saved'));
    $('#defC')?.addEventListener('click', () => A.act$(() => api.patch('/api/admin/brand/colors', { primary: '#102D25', accent: '#B7F34A', dark: '#101713', light: '#F4F6F2' }).then(() => location.reload()), 'Palette reset'));
    $('#resetLogo')?.addEventListener('click', async () => { if (await A.confirm('Reset logo?', 'All brand files go back to the default Nexus7 logo (shield style). Uploaded logo files are replaced.', 'Reset', 'btn-danger')) A.act$(() => api.post('/api/admin/brand/reset').then(() => location.reload()), 'Default logo restored'); });
    $('#logoTint')?.addEventListener('change', (e) => A.act$(() => api.patch('/api/admin/brand/colors', { logo_tint: e.target.checked ? 'accent' : 'original' }), e.target.checked ? 'Logo now follows the accent colour' : 'Original logo colours restored'));
    $$('[data-variant]', v).forEach((bt) => bt.addEventListener('click', () => { if (bt.classList.contains('on')) return; A.act$(() => api.post('/api/admin/brand/variant/' + bt.dataset.variant).then(() => setTimeout(() => location.reload(), 300)), 'Logo style changed'); }));
    $$('[data-up]', v).forEach((bt) => bt.addEventListener('click', () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,image/svg+xml';
      inp.onchange = async () => { const f = inp.files[0]; if (!f) return; try { await api.upload('/api/admin/brand/upload/' + bt.dataset.up, f); toast('Logo uploaded — refreshing'); setTimeout(() => location.reload(), 600); } catch (e) { toast(e.message, 'err'); } };
      inp.click();
    }));
  } });

  // ---- Media: every image on the site, replaceable without code
  A.page('media', { title: 'Media', perm: 'settings.view', async render(v, p, q) {
    const d = await api.get('/api/admin/media');
    const can = d.can_edit;
    const groups = [...new Set(d.slots.map((s) => s.group))];
    const g = q.get('group') || groups[0];
    const ph = d.slots.filter((s) => s.placeholder).length;
    v.innerHTML = A.head('Media', `Every photo on the website. ${ph} of ${d.slots.length} are still stock placeholders (not your venue).`, '') +
      `<p class="note warn" style="margin-bottom:12px">${svg('image')}<span>Stock photos are placeholders. <b>Upload &amp; replace</b> = pick a file and it is live at once (auto-cropped). <b>Crop &amp; replace</b> lets you choose the visible part. Tip: while signed in here, the public website shows an <b>Edit photos</b> button so you can change any photo right where it appears. Photos are saved as WebP in ${d.widths.join(' / ')} px widths for fast loading.</span></p>
      <div class="row" style="margin-bottom:12px">${groups.map((x) => `<a class="chip ${x === g ? 'on' : ''}" href="#/media?group=${encodeURIComponent(x)}">${h(x)}</a>`).join('')}</div>
      <div class="grid g3">${d.slots.filter((s) => s.group === g).map((s) => `<div class="card stack-sm media-slot"><div class="media ${s.aspect === '16:9' ? 'wide' : s.aspect === '21:9' ? 'ultra' : s.aspect === '4:5' ? 'tall' : ''}">${s.image ? `<img src="${s.image.src}?v=${s.image.v}" alt="${h(s.alt_en || '')}" loading="lazy">` : NX7.art('football')}${s.placeholder ? '<span class="photo-tag">Placeholder</span>' : ''}</div>
        <div class="row between"><b>${h(s.label)}</b>${s.placeholder ? A.badge('pending', s.image ? 'Stock' : 'Illustration') : A.badge('verified', 'Your photo')}</div><p class="small muted" style="margin:0">${h(s.usage)} · shape ${h(s.aspect)}${s.image ? ` · ${s.image.width}×${s.image.height}` : ''}</p><p class="small muted" style="margin:0">${h(s.credit || '')}</p>
        ${can ? `<div class="row"><button class="btn btn-sm btn-primary" type="button" data-qr="${s.slot}" title="Pick a file — it is cropped to fit and goes live at once">${svg('upload')} Upload &amp; replace</button><button class="btn btn-sm btn-glass" type="button" data-up="${s.slot}" data-a="${s.aspect}">${svg('edit')} Crop &amp; replace</button><button class="btn btn-sm btn-glass" type="button" data-alt="${s.slot}">Alt text</button>${!s.placeholder && s.has_default ? `<button class="btn btn-sm btn-ghost" type="button" data-rs="${s.slot}">Restore stock</button>` : ''}${s.image ? `<button class="btn btn-sm btn-ghost" type="button" data-cl="${s.slot}">Use illustration</button>` : ''}</div>` : ''}</div>`).join('')}</div>`;
    $$('[data-up]', v).forEach((b) => b.addEventListener('click', async () => {
      const s = d.slots.find((x) => x.slot === b.dataset.up);
      const out = await A.pickImage({ title: 'Replace · ' + s.label, aspect: b.dataset.a, url: '/api/admin/media/' + s.slot, note: `Shape ${s.aspect}. Used on: ${s.usage}.`, headers: { 'X-Alt-En': encodeURIComponent(s.alt_en || ''), 'X-Alt-Bn': encodeURIComponent(s.alt_bn || '') } });
      if (out) { toast('Photo replaced'); A.reload(); }
    }));
    // One click: choose a file -> auto-cropped to the slot's shape on the server -> live on the website immediately.
    $$('[data-qr]', v).forEach((b) => b.addEventListener('click', () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/jpeg,image/png,image/webp,image/avif';
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        b.classList.add('is-loading'); b.disabled = true;
        try { await api.upload('/api/admin/media/' + b.dataset.qr, f, { 'X-Filename': encodeURIComponent(f.name) }); toast('Photo replaced — live on the website'); NX7.confetti(); A.reload(); }
        catch (e) { toast(e.message, 'err'); b.classList.remove('is-loading'); b.disabled = false; }
      };
      inp.click();
    }));
    $$('[data-alt]', v).forEach((b) => b.addEventListener('click', () => { const s = d.slots.find((x) => x.slot === b.dataset.alt); A.form({ title: 'Alt text · ' + s.label, intro: '<p class="muted">Describes the photo for screen readers and when it cannot load.</p>', fields: [{ name: 'alt_en', label: 'English', value: s.alt_en || '', full: true }, { name: 'alt_bn', label: 'Bangla', value: s.alt_bn || '', full: true }], submit: async (f) => { await api.patch('/api/admin/media/' + s.slot, f); toast('Saved'); A.reload(); } }); }));
    $$('[data-rs]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.post(`/api/admin/media/${b.dataset.rs}/restore`), 'Stock photo restored')));
    $$('[data-cl]', v).forEach((b) => b.addEventListener('click', async () => { if (await A.confirm('Remove the photo?', 'The page shows the built-in pitch-line illustration instead.')) A.act$(() => api.post(`/api/admin/media/${b.dataset.cl}/clear`), 'Using illustration'); }));
  } });

  // ---- Live facility snapshots (home page, beside the Arena Gallery) — v8.18
  A.page('live-photos', { title: 'Live snapshots', perm: 'settings.view', async render(v) {
    const d = await api.get('/api/admin/live-photos');
    const can = d.can_edit;
    const tags = [['general', 'General / whole venue'], ...d.activities.map((a) => [a.code, `${a.name_en} · ${a.name_bn}`])];
    const tagName = (c) => (tags.find((x) => x[0] === c) || [c, c])[1];
    v.innerHTML = A.head('Live snapshots', `Real-time facility photos shown on the home page (newest first). ${d.photos.length} photo${d.photos.length === 1 ? '' : 's'}.`, '') +
      (can ? `<form class="card stack" id="lpF" style="margin-bottom:16px" novalidate><h2 style="margin:0;font-size:var(--fs-h3)">${svg('upload')} Upload a snapshot</h2>
        <p class="small muted" style="margin:0">JPG, JPEG, PNG or WEBP only (checked by file content). Saved as compressed WebP.</p>
        <div class="grid g3"><div class="field"><label for="lpFile">Photo</label><input id="lpFile" class="input" type="file" accept="image/jpeg,image/png,image/webp" required></div>
        <div class="field"><label for="lpTag">Facility</label><select id="lpTag" class="input">${tags.map(([c, l]) => `<option value="${h(c)}">${h(l)}</option>`).join('')}</select></div><div></div>
        <div class="field"><label for="lpEn">Caption (English)</label><input id="lpEn" class="input" maxlength="200"></div>
        <div class="field"><label for="lpBn">Caption (বাংলা)</label><input id="lpBn" class="input" maxlength="200" lang="bn"></div></div>
        <div class="row"><button class="btn btn-primary" type="submit">${svg('upload')} Upload</button></div></form>` : '') +
      (d.photos.length ? `<div class="grid g3">${d.photos.map((p, i) => `<div class="card stack-sm"><div class="media wide"><img src="${h(p.thumb_url)}" alt="${h(p.caption_en || tagName(p.facility_tag))}" loading="lazy"></div>
        <div class="row between"><b>${h(tagName(p.facility_tag))}</b>${p.is_active ? A.badge('active', 'Shown') : A.badge('pending', 'Hidden')}</div>
        <p class="small muted" style="margin:0">${h(p.caption_en || '—')} · <span lang="bn">${h(p.caption_bn || '—')}</span></p><p class="small muted num" style="margin:0">${h(p.date_label)}</p>
        ${can ? `<div class="row"><button class="btn btn-sm btn-glass" type="button" data-mv="up" data-id="${p.id}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button><button class="btn btn-sm btn-glass" type="button" data-mv="down" data-id="${p.id}" ${i === d.photos.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
          <button class="btn btn-sm btn-glass" type="button" data-ed="${p.id}">${svg('edit')} Edit</button><button class="btn btn-sm btn-ghost" type="button" data-tg="${p.id}">${p.is_active ? 'Hide' : 'Show'}</button><button class="btn btn-sm btn-ghost" type="button" data-del="${p.id}">Delete</button></div>` : ''}</div>`).join('')}</div>`
        : `<div class="card"><p class="muted" style="margin:0">No snapshots yet. The home page shows an empty state until you upload one.</p></div>`);
    const f = $('#lpF', v);
    if (f) f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = $('#lpFile', v).files[0]; if (!file) { toast('Choose a photo', 'err'); return; }
      const btn = f.querySelector('[type=submit]'); btn.disabled = true; btn.classList.add('is-loading');
      try { await api.upload('/api/admin/live-photos', file, { 'X-Facility-Tag': encodeURIComponent($('#lpTag', v).value), 'X-Caption-En': encodeURIComponent($('#lpEn', v).value), 'X-Caption-Bn': encodeURIComponent($('#lpBn', v).value) }); toast('Snapshot uploaded — live on the home page'); A.reload(); }
      catch (err) { toast(err.message, 'err'); btn.disabled = false; btn.classList.remove('is-loading'); }
    });
    const one = (id) => d.photos.find((x) => x.id === +id);
    $$('[data-mv]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.patch('/api/admin/live-photos/' + b.dataset.id, { move: b.dataset.mv }), 'Order saved')));
    $$('[data-tg]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.patch('/api/admin/live-photos/' + b.dataset.tg, { is_active: !one(b.dataset.tg).is_active }), 'Saved')));
    $$('[data-ed]', v).forEach((b) => b.addEventListener('click', () => { const p = one(b.dataset.ed); A.form({ title: 'Edit snapshot', fields: [{ name: 'facility_tag', label: 'Facility', type: 'select', options: tags, value: p.facility_tag, full: true }, { name: 'caption_en', label: 'Caption (English)', value: p.caption_en, full: true }, { name: 'caption_bn', label: 'Caption (বাংলা)', value: p.caption_bn, full: true }], submit: async (x) => { await api.patch('/api/admin/live-photos/' + p.id, x); toast('Saved'); A.reload(); } }); }));
    $$('[data-del]', v).forEach((b) => b.addEventListener('click', async () => { if (await A.confirm('Delete this snapshot?', 'The photo file is removed from the server for good.', 'Delete', 'btn-danger')) A.act$(() => api.del('/api/admin/live-photos/' + b.dataset.del), 'Snapshot deleted'); }));
  } });

  // ---- Security
    // Staff sign-in address (Security page): one address for every role, the Super Admin included.
  // Staff e-mail confirmation: default Gmail for staff without one, and the "must confirm before signing in" rule.
  const staffVerifyCard = (d) => { const sv = d.staff_verification || {}; const ep = (d.login_alert || {}).email_provider || {};
    return `<form class="card stack" style="margin-bottom:16px" id="svF" novalidate><div class="row between"><h2 style="margin:0;font-size:var(--fs-h3)">${svg('shield')} Staff e-mail confirmation</h2>${sv.required ? A.badge('active', 'Required') : A.badge('pending', 'Optional')}</div>
      <p class="small muted" style="margin:0">When you add staff, a confirmation link is e-mailed from the venue's Gmail to their Gmail. Staff who have no Gmail of their own can use the <b>default Gmail</b> below — the link then comes to you and you confirm them. ${sv.unverified ? `<b>${sv.unverified}</b> active staff not confirmed yet.` : 'All active staff are confirmed.'}</p>
      <div class="field"><label for="svE">Default Gmail (private)</label><input id="svE" name="staff_default_email" type="email" class="input" placeholder="owner@gmail.com" value="${h(sv.default_email || '')}"></div>
      <label class="switch"><input type="checkbox" name="staff_email_verification_required" ${sv.required ? 'checked' : ''} ${ep.tested_ok || sv.required ? '' : 'disabled'}><span class="track"></span>Staff must confirm their e-mail before they can sign in (Super Admins are never locked out)</label>
      ${ep.tested_ok ? '' : `<p class="note warn">${svg('info')} <span>Connect Gmail and send a successful test first in <a href="#/messaging"><b>Notifications → Automated messages</b></a> (card “Gmail codes &amp; e-mail”) — until then the rule cannot be switched on, so nobody gets locked out.</span></p>`}
      <div class="row"><button class="btn btn-primary btn-sm" type="submit">Save</button></div><p class="form-err" hidden></p></form>`; };
  // Staff sign-in alerts: a private Super Admin e-mail; every staff sign-in queues an alert to it.
  const loginAlertCard = (d) => {
    const la = d.login_alert || {}; const ep = la.email_provider || {};
    return `<form class="card stack" style="margin-bottom:16px" id="laF" novalidate><div class="row between"><h2 style="margin:0;font-size:var(--fs-h3)">${svg('mail')} Staff sign-in alerts</h2>${la.email || la.from_env ? A.badge('active', 'On') : A.badge('disabled', 'Off')}</div>
      <p class="small muted" style="margin:0">Every time a staff member signs in, an e-mail with their name, time, IP address and device goes to this <b>private</b> address. It is never shown on the website or to other staff.</p>
      <div class="field"><label for="laE">Send alerts to</label><input id="laE" name="login_alert_email" type="email" class="input" autocomplete="email" placeholder="${la.from_env ? 'Set in the server .env file' : 'owner@example.com'}" value="${h(la.email || '')}"></div>
      ${ep.configured ? (ep.tested_ok ? `<p class="note ok">${svg('check')} E-mail is connected and tested — alerts are delivered.</p>` : `<p class="note warn">${svg('info')} E-mail is set up but not tested yet (Notifications → Automated messages → Send test).</p>`)
        : `<p class="note warn">${svg('info')} <span>E-mail sending is <b>not connected yet</b>, so alerts are kept in the outbox but not delivered. Connect Gmail in <a href="#/messaging"><b>Notifications → Automated messages</b></a> (card “Gmail codes &amp; e-mail”).</span></p>`}
      ${(la.recent || []).length ? `<p class="small muted" style="margin:0">Last alerts: ${la.recent.map((x) => `${h(A.dt(x.created_at))} · ${h(String(x.status).replace(/_/g, ' '))}`).join(' — ')}</p>` : ''}
      <div class="row"><button class="btn btn-primary btn-sm" type="submit">Save</button></div><p class="form-err" hidden></p></form>`;
  };
  const adminAddressCard = (d) => `<div class="card stack" style="margin-bottom:16px" id="admAddr"><div class="row between"><h2 style="margin:0;font-size:var(--fs-h3)">${svg('lock')} Staff sign-in address</h2>${A.badge('active', 'Hidden panel')}</div>
    <p class="small muted" style="margin:0">Everyone signs in here — the Super Admin, admins, managers and staff. The admin panel stays invisible to the public: <code class="k">/admin</code> and the admin API answer "page not found" unless the browser has opened this address (or is already signed in). Password, two-step sign-in and permissions still apply to every account.</p>
    <div class="row nowrap"><input class="input" id="stfUrl" readonly value="${h(d.staff_url || '')}" aria-label="Staff sign-in address"><button class="btn btn-glass" type="button" id="stfCopy" data-copy="stfUrl">${svg('copy')} Copy</button></div>
    <p class="small muted" style="margin:0">${d.staff_path_from_env ? 'Fixed by <code class="k">STAFF_PATH</code> (.env / Cloudflare variable).' : 'This is the footer "Staff login" link. To use a private address instead, set <code class="k">STAFF_PATH</code> (e.g. /manage-…) in the .env file or the Cloudflare Worker variables.'}</p></div>`;
  document.addEventListener('click', async (e) => {
    const cp = e.target.closest('#stfCopy');
    if (cp) { const i = document.getElementById(cp.dataset.copy); i.select(); try { await navigator.clipboard.writeText(i.value); } catch { document.execCommand('copy'); } NX7.toast('Address copied'); }
  });
  A.page('security', { title: 'Security', perm: 'security.manage', async render(v) {
    const d = await api.get('/api/admin/security');
    const s = d.settings;
    const f = [{ name: 'go_live', label: 'GO LIVE (removes the test-mode banner; real money)', type: 'checkbox', value: s.go_live }, { name: 'otp_test_mode', label: 'Show one-time codes on screen while not live and no SMS provider', type: 'checkbox', value: s.otp_test_mode },
      { name: 'staff_2fa_required', label: 'Require two-factor for all staff', type: 'checkbox', value: s.staff_2fa_required }, { name: 'staff_session_hours', label: 'Staff session (hours)', type: 'number', value: s.staff_session_hours }, { name: 'customer_session_days', label: 'Customer session (days)', type: 'number', value: s.customer_session_days },
      { name: 'password_min_length', label: 'Minimum password length', type: 'number', value: s.password_min_length }, { name: 'login_attempts_limit', label: 'Failed logins before lock (15 min)', type: 'number', value: s.login_attempts_limit },
      { name: 'otp_per_hour_per_number', label: 'Codes per number per hour', type: 'number', value: s.otp_per_hour_per_number }, { name: 'otp_per_hour_per_ip', label: 'Codes per IP per hour', type: 'number', value: s.otp_per_hour_per_ip },
      { name: 'human_check', label: 'Bot check on code requests', type: 'select', options: [['builtin', 'Built-in question'], ['turnstile', 'Cloudflare Turnstile'], ['off', 'Off']], value: s.human_check }, { name: 'turnstile_site_key', label: 'Turnstile site key', value: s.turnstile_site_key }, { name: 'turnstile_secret', label: d.turnstile_secret_set ? 'Turnstile secret (saved — leave empty to keep)' : 'Turnstile secret', type: 'password' }, { name: 'reason', label: 'Reason (audit)', full: true }];
    v.innerHTML = A.head('Security settings', `${d.failed_24h} failed login(s) in 24 h`) + adminAddressCard(d) + staffVerifyCard(d) + loginAlertCard(d) + `<div class="split"><form class="card stack" id="secF" novalidate>${s.go_live ? `<p class="note ok">${svg('check')} Live mode.</p>` : `<p class="note warn">${svg('warn')} Test mode: the website shows a banner and one-time codes may be shown on screen.</p>`}${A.fields(f)}<button class="btn btn-primary" type="submit">Save security settings</button><p class="form-err" hidden></p></form>
      <div class="stack"><div class="card"><h3>Two-factor status</h3><ul class="list">${d.staff_2fa.map((x) => `<li><b style="flex:1">${h(x.full_name)}</b><span class="small muted">${h(A.label(x.role))}</span>${x.totp_enabled ? A.badge('verified', 'On') : A.badge('pending', 'Off')}</li>`).join('')}</ul></div></div></div>
      <div class="card" style="margin-top:16px"><h3>Active sessions</h3>${A.table([['Who', (x) => `${h(x.name || '')} <span class="small muted">${x.subject_type}</span>`], ['IP', (x) => h(x.ip || '')], ['Device', (x) => `<span class="small">${h((x.user_agent || '').slice(0, 60))}</span>`], ['Last seen', (x) => A.dt(x.last_seen_at)], ['', (x) => `<button class="btn btn-sm btn-danger" type="button" data-rv="${x.id_hash}">End</button>`, { cls: 'actions' }]], d.sessions)}</div>
      <div class="card" style="margin-top:16px"><h3>Login history</h3>${A.table([['When', (x) => A.dt(x.created_at)], ['Who', (x) => `${h(x.identifier)} <span class="small muted">${x.subject_type}</span>`], ['IP', (x) => h(x.ip || '')], ['Result', (x) => A.badge(x.success ? 'verified' : 'failed', x.success ? 'Success' : 'Failed')]], d.logins)}</div>`;
    NX7.bindForm($('#secF'), async () => {
      const body = A.read($('#secF'), f); if (!body.turnstile_secret) delete body.turnstile_secret;
      try { await api.patch('/api/admin/security', body); }
      catch (e) { if (e.code === 'sample_data' && (await A.confirm('Sample data present', e.message + ' Go live anyway?', 'Go live anyway', 'btn-danger'))) await api.patch('/api/admin/security', { ...body, confirm_sample: true }); else throw e; }
      toast('Security settings saved'); A.reload();
    });
    $$('[data-rv]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.post('/api/admin/security/sessions/revoke', { id: b.dataset.rv }), 'Session ended')));
    NX7.bindForm($('#svF'), async () => { const cb = $('#svF [name="staff_email_verification_required"]'); await api.patch('/api/admin/security', { staff_default_email: $('#svE').value.trim(), ...(cb.disabled ? {} : { staff_email_verification_required: cb.checked }) }); toast('Saved'); A.reload(); });
    NX7.bindForm($('#laF'), async () => { await api.patch('/api/admin/security', { login_alert_email: $('#laE').value.trim() }); toast('Sign-in alerts saved'); A.reload(); });
  } });
  A.page('audit', { title: 'Audit logs', perm: 'audit.view', async render(v, p, q) {
    const page = +(q.get('page') || 1);
    const d = await api.get(`/api/admin/audit?page=${page}&entity=${q.get('entity') || ''}&action=${encodeURIComponent(q.get('action') || '')}`);
    v.innerHTML = A.head('Audit logs', 'Append-only: entries cannot be edited or deleted (database triggers).') + `<form class="toolbar" id="flt"><input class="input" name="action" value="${h(q.get('action') || '')}" placeholder="Action contains… (e.g. payment)" aria-label="Action"><input class="input" name="entity" value="${h(q.get('entity') || '')}" placeholder="Entity (booking, payment…)" aria-label="Entity"><button class="btn btn-glass" type="submit">${svg('filter')}</button></form>
      <div class="card pad-sm">${A.table([['When', (x) => A.dt(x.created_at)], ['Actor', (x) => `${h(x.actor_name || x.actor_type)}`], ['Action', (x) => `<code class="k">${h(x.action)}</code>`], ['Entity', (x) => `${h(x.entity)} ${h(x.entity_id || '')}`], ['Change', (x) => `<span class="small" data-date-exempt>${h((x.old_values || '').slice(0, 80))}${x.old_values ? ' → ' : ''}${h((x.new_values || '').slice(0, 120))}</span>`], ['Reason', (x) => h(x.reason || '')], ['IP', (x) => `<span class="small">${h(x.ip || '')}</span>`]], d.logs)}</div>
      <div class="row between" style="margin-top:12px">${page > 1 ? `<a class="btn btn-sm btn-glass" href="#/audit?page=${page - 1}">Newer</a>` : '<span></span>'}${d.has_more ? `<a class="btn btn-sm btn-glass" href="#/audit?page=${page + 1}">Older</a>` : ''}</div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/audit?' + new URLSearchParams(new FormData(e.target))); });
  } });
  // v8.3.1 Software updates from GitHub: version, what is waiting, Update now (backup first), automatic updates every hour.
  async function updatesCard(v) {
    const host = document.createElement('div'); host.className = 'card stack upd-card'; host.style.marginBottom = '16px';
    host.innerHTML = `<h2 style="margin:0;font-size:var(--fs-h3)">${svg('download')} Software updates</h2><p class="small muted" style="margin:0">Checking GitHub…</p>`;
    const anchor = $('.split', v); if (anchor) anchor.before(host); else v.append(host);
    const paint = (s) => {
      const can = A.can('security.manage');
      const last = s.last ? `${s.last.ok ? '✅' : '⚠️'} ${A.dt(s.last.at)} · ${h(s.last.updated ? `updated ${s.last.from_version} → ${s.last.to_version}` : s.last.error || 'already up to date')}` : 'Never';
      host.innerHTML = `<div class="row between"><h2 style="margin:0;font-size:var(--fs-h3)">${svg('download')} Software updates</h2>${s.available ? A.badge('pending', 'Update available') : s.git && s.connected ? A.badge('verified', 'Up to date') : A.badge('draft', s.git ? 'Not connected' : 'Git not installed')}</div>
        <dl class="kv"><dt>This computer</dt><dd class="num">v${h(s.version || '?')}${s.commit ? ` <span class="small muted">(${h(s.commit.slice(0, 7))})</span>` : ''}</dd>
          <dt>Newest on GitHub</dt><dd class="num">${s.latest ? `${s.latest_version ? 'v' + h(s.latest_version) : ''} <span class="small muted">(${h(s.latest.slice(0, 7))})</span>` : h(s.error || '—')}</dd>
          <dt>Last update</dt><dd class="small">${last}</dd></dl>
        <p class="small muted" style="margin:0">Only program files change. Bookings, payments, photos and settings stay as they are, and a backup is made first. ${s.supervised ? 'The site restarts by itself after updating (about 10 seconds).' : '<b>Automatic updates cannot install in this copy</b>: it was started without the restart loop. Close the server window and start Nexus7 again with start-windows.bat, go-online-windows.bat or autostart-on-windows.bat (v8.4.1 or newer); from then on updates install by themselves.'}</p>
        ${!s.git ? `<p class="note warn small">${svg('info')} Install Git once from git-scm.com (default options) on the computer that runs the site, then reload this page.</p>` : ''}
        ${can ? `<div class="row"><button class="btn btn-primary btn-sm" type="button" id="updNow" ${!s.git || (!s.available && s.connected) || s.busy ? 'disabled' : ''}>${svg('download')} ${s.connected ? 'Update now' : 'Connect to GitHub and update'}</button>
          <label class="switch"><input type="checkbox" id="updAuto" ${s.auto ? 'checked' : ''} ${s.connected ? '' : 'disabled'}><span class="track"></span><span>Automatic updates (checks GitHub ${(s.every_hours || 1) === 1 ? "every hour" : `every ${s.every_hours} hours`})</span></label></div>` : '<p class="small muted">Only the Super Admin can update.</p>'}`;
      $('#updNow', host)?.addEventListener('click', async (e) => {
        if (!(await A.confirm('Update now?', 'A backup is made first. Program files are replaced with the newest version from GitHub; your data is not touched. The site restarts and is unavailable for about 10 seconds.', 'Update', 'btn-primary'))) return;
        const b = e.currentTarget; b.disabled = true; b.classList.add('is-loading');
        try {
          const out = await api.post('/api/admin/system/update', {});
          const r = out.result;
          toast(r.updated ? `Updated to v${r.to_version}${r.restart === 'now' ? ' — restarting…' : ' — restart the site to finish'}` : 'Already up to date');
          if (r.updated && r.restart === 'now') setTimeout(() => location.reload(), 12000); else load();
        } catch (err) { toast(err.message, 'err'); b.disabled = false; b.classList.remove('is-loading'); }
      });
      $('#updAuto', host)?.addEventListener('change', async (e) => {
        try { paint(await api.post('/api/admin/system/update', { auto: e.target.checked })); toast(e.target.checked ? 'Automatic updates on' : 'Automatic updates off'); } catch (err) { toast(err.message, 'err'); }
      });
    };
    const load = async () => { try { paint(await api.get('/api/admin/system/update')); } catch (err) { host.innerHTML = `<p class="small muted">${h(err.message)}</p>`; } };
    load();
  }
  A.page('backups', { title: 'Backup & recovery', perm: 'backup.manage', async render(v) {
    const d = await api.get('/api/admin/backups');
    v.innerHTML = A.head('Backup & recovery', `Backups are consistent copies of the database (safe while running). ${d.daily ? 'A daily backup runs automatically.' : 'Daily automatic backup is OFF (BACKUP_DAILY in .env).'} Keeping the last ${d.keep}.`, `<button class="btn btn-primary" type="button" id="mk">${svg('download')} Back up now</button>`) +
      `<div class="card stack" style="margin-bottom:16px"><div class="row between"><h2 style="margin:0;font-size:var(--fs-h3)">${svg('shield')} Nightly self-check (every night at ${h(d.nightly_at)})</h2>${d.nightly ? A.badge(d.nightly.ok ? 'verified' : 'rejected', d.nightly.ok ? 'All passed' : 'Problems found') : A.badge('pending', 'Not run yet')}</div>
        <p class="small muted" style="margin:0">Integrity check, verified backup, clean-up of expired sessions and codes, and a check that every logo, photo and page file is present. It never changes bookings or payments. ${d.nightly ? `Last run: ${A.dt(d.nightly.ran_at)} (${h(d.nightly.reason)}).` : ''}</p>
        ${d.nightly ? `<ul class="small" style="margin:0;padding-left:18px">${d.nightly.results.map((r) => `<li>${r.ok ? '✅' : '⚠️'} <b>${h(r.name)}</b>: ${h(r.detail)}</li>`).join('')}</ul>` : ''}
        <div><button class="btn btn-glass btn-sm" type="button" id="runCheck">${svg('refresh')} Run check now</button></div></div>` +
      `<div class="split"><div class="card pad-sm">${A.table([['File', (b) => `<code class="k">${h(b.file)}</code>`], ['Created', (b) => A.dt(b.created_at)], ['Size', (b) => `${(b.size / 1024 / 1024).toFixed(2)} MB`], ['', (b) => `<a class="btn btn-sm btn-glass" href="/api/admin/backups/${h(b.file)}">${svg('download')} Download</a>`, { cls: 'actions' }]], d.backups, { empty: A.empty('download', 'No backups yet') })}</div>
      <div class="card stack"><h3>How to restore</h3><p class="muted">Restoring replaces all data, so it is done on the computer running the server, not from the browser:</p><ol class="small"><li>Stop the server (close the window or press Ctrl+C).</li><li>Run <code class="k">npm run restore -- backups/&lt;file&gt;.db</code> (the current database is kept as a copy).</li><li>Start the server again (<code class="k">npm start</code>).</li></ol><p class="small muted">Folder: <code class="k">${h(d.dir)}</code>. Copy backups to another drive or cloud storage regularly.</p></div></div>`;
    $('#mk').addEventListener('click', () => A.act$(() => api.post('/api/admin/backups'), 'Backup written'));
    await driveCard(v);
    updatesCard(v);
    if (['super_admin', 'admin'].includes(A.me.role)) {
      $('#runCheck').insertAdjacentHTML('afterend', ` <a class="btn btn-glass btn-sm" href="/api/admin/export/database" download>${svg('download')} Export database (JSON)</a>`);
      if (A.me.role === 'super_admin') {
        $('#runCheck').closest('.card').insertAdjacentHTML('beforeend', `<div><button class="linkbtn small" type="button" id="moreTools" aria-expanded="false" aria-controls="toolsBox">More tools</button>
          <div id="toolsBox" hidden style="margin-top:8px"><a class="btn btn-glass btn-sm" href="/api/admin/export/codebase" download>${svg('log')} Download code (.md)</a> <span class="small muted">Super Admin only. Passwords and keys are never included.</span></div></div>`);
        $('#moreTools').addEventListener('click', (e) => { const box = $('#toolsBox'); box.hidden = !box.hidden; e.currentTarget.setAttribute('aria-expanded', String(!box.hidden)); });
      }
    }
    $('#runCheck').addEventListener('click', (e) => { e.currentTarget.classList.add('is-loading'); A.act$(() => api.post('/api/admin/system/nightly-check'), 'Check finished'); });
  } });

  // v8.29 Google Drive: automatic daily off-site backup, and restore on a new host (src/driveBackup.js)
  async function driveCard(v) {
    let d;
    try { d = await api.get('/api/admin/backups/drive'); } catch { return; }
    const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((n || 0) / 1024))} KB`);
    const last = d.last;
    const state = !d.connected ? A.badge('not_configured', 'Not connected') : !d.enabled ? A.badge('pending', 'Paused') : last && !last.ok ? A.badge('rejected', 'Last backup failed') : last ? A.badge('verified', 'On — backing up daily') : A.badge('pending', 'Connected — first backup soon');
    const steps = `<ol class="small stack-sm" style="margin:0;padding-left:18px">
      <li>Open <b>console.cloud.google.com</b> with the Google account that should keep the backups → create a project (any name) → <b>APIs &amp; Services → Library</b> → turn on <b>Google Drive API</b>.</li>
      <li><b>OAuth consent screen</b>: type External, app name "Nexus7 Arena", your e-mail; add yourself as a test user (or press Publish app). Then <b>Credentials → Create credentials → OAuth client ID</b> → Web application → under <b>Authorized JavaScript origins</b> add <code class="k">${h(location.origin)}</code> (after moving to a new host, add the new address too). Paste the Client ID and Client secret below.</li>
      <li>Press <b>Connect Google Drive</b> and allow access. The app can only see the files it creates itself, nothing else in that Drive.</li></ol>`;
    v.insertAdjacentHTML('beforeend', `<section class="card stack" id="gdrive" style="margin-top:16px" aria-labelledby="gdH">
      <div class="row between"><h2 id="gdH" style="margin:0;font-size:var(--fs-h3);display:flex;align-items:center;gap:8px">${svg('download')} Google Drive backup</h2>${state}</div>
      <p class="small muted" style="margin:0">Every day after ${h(d.run_at)} a full copy of the database goes to the folder <b>Nexus7 Arena backups</b> in your Google Drive (the newest ${h(d.keep)} are kept), and payment screenshots, chat files and uploaded photos are copied to its <b>files</b> folder. When you move to a new host, install Nexus7 there, connect the same Google account and press <b>Restore</b>: all bookings, customers, payments, staff and settings come back.</p>
      ${d.connected ? `<dl class="kv small"><dt>Google account</dt><dd>${h(d.email || '—')}</dd>
        <dt>Last backup</dt><dd>${last ? `${A.dt(last.at)} · ${last.ok ? `${kb(last.bytes)}, ${h(last.rows)} rows · files: ${h(last.files)} (${h(last.uploaded)} new, ${h(last.deleted)} removed)${last.pending ? ` · ${h(last.pending)} more files follow in the next minutes` : ''}` : `<span style="color:var(--bad)">${h(last.error)}</span> — tried again every 30 minutes`}` : 'Not yet'}</dd>
        <dt>Last successful</dt><dd>${d.last_ok_at ? A.dt(d.last_ok_at) : '—'}</dd></dl>
        <div class="row" style="gap:8px"><button class="btn btn-primary btn-sm" type="button" id="gdRun">${svg('upload')} Back up to Drive now</button>
          <button class="btn btn-glass btn-sm" type="button" id="gdPause">${d.enabled ? 'Pause daily backup' : 'Turn daily backup on'}</button>
          ${A.me.role === 'super_admin' ? `<button class="btn btn-glass btn-sm" type="button" id="gdRestore">${svg('refresh')} Restore from Drive</button>` : ''}
          <button class="btn btn-glass btn-sm" type="button" id="gdOff">Disconnect</button></div>`
      : `${steps}<form class="stack-sm" id="gdSetup" novalidate autocomplete="off">
          <div class="field"><label for="gdId">Client ID</label><input class="input" id="gdId" name="client_id" value="${h(d.client_id)}" placeholder="…apps.googleusercontent.com" spellcheck="false"></div>
          <div class="field"><label for="gdSec">Client secret ${d.client_secret_set ? '<span class="small muted">(saved — leave empty to keep it)</span>' : ''}</label><input class="input" id="gdSec" name="client_secret" type="password" autocomplete="new-password" spellcheck="false"></div>
          <div class="row" style="gap:8px"><button class="btn btn-glass btn-sm" type="submit">Save</button><button class="btn btn-primary btn-sm" type="button" id="gdConnect" ${d.client_id_set && d.client_secret_set ? '' : 'disabled'}>${svg('key')} Connect Google Drive</button></div>
          <p class="form-err" hidden></p></form>`}
      <p class="small muted" style="margin:0">Not on the admin screen? On a PC host the newest backup can also be restored offline: download it from Drive and run <code class="k">node scripts/restore-backup.js &lt;file&gt;.json.gz</code> (server stopped).</p></section>`);
    const busy = (b, on) => { if (b) { b.disabled = on; b.classList.toggle('is-loading', on); } };
    $('#gdSetup')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api.post('/api/admin/backups/drive/setup', { client_id: $('#gdId').value.trim(), client_secret: $('#gdSec').value.trim() }); toast('Saved'); A.reload(); }
      catch (err) { const p = $('#gdSetup .form-err'); p.textContent = err.message; p.hidden = false; }
    });
    $('#gdConnect')?.addEventListener('click', async (e) => {
      const b = e.currentTarget; busy(b, true);
      const start = () => {
        const client = google.accounts.oauth2.initCodeClient({ client_id: d.client_id, scope: d.scope, ux_mode: 'popup',
          callback: async (r) => {
            if (!r || !r.code) { busy(b, false); toast(r && r.error ? 'Google: ' + r.error : 'Cancelled', 'err'); return; }
            try { await api.post('/api/admin/backups/drive/connect', { code: r.code }); toast('Google Drive connected — the first backup starts within a minute'); A.reload(); }
            catch (err) { busy(b, false); toast(err.message, 'err'); }
          },
          error_callback: (er) => { busy(b, false); toast(er && er.type === 'popup_closed' ? 'The Google window was closed' : 'Google sign-in could not open (allow pop-ups for this site)', 'err'); } });
        client.requestCode();
      };
      if (window.google && google.accounts && google.accounts.oauth2) return start();
      const sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true; sc.onload = start;
      sc.onerror = () => { busy(b, false); toast('Could not load Google sign-in. Check the internet connection.', 'err'); };
      document.head.appendChild(sc);
    });
    $('#gdRun')?.addEventListener('click', async (e) => { busy(e.currentTarget, true); await A.act$(() => api.post('/api/admin/backups/drive/run', {}), 'Backed up to Google Drive'); });
    $('#gdPause')?.addEventListener('click', () => A.act$(() => api.patch('/api/admin/backups/drive', { enabled: !d.enabled }), d.enabled ? 'Daily backup paused' : 'Daily backup on'));
    $('#gdOff')?.addEventListener('click', async () => {
      if (!(await NX7.confirmBox('Disconnect Google Drive?', 'Daily backups stop. The backups already in Drive stay there.', 'Disconnect', 'btn-danger'))) return;
      A.act$(() => api.post('/api/admin/backups/drive/disconnect', {}), 'Disconnected');
    });
    $('#gdRestore')?.addEventListener('click', async () => {
      if (!d.can_restore) { NX7.modal({ title: 'Restore on the new host', body: '<p>This site runs on Cloudflare and its data is already here. Restoring is for a new host: install Nexus7 there, sign in as Super Admin, connect the same Google account on this page and press Restore.</p>', actions: [{ label: 'OK', value: null }] }); return; }
      let list;
      try { list = await api.get('/api/admin/backups/drive/list'); } catch (err) { toast(err.message, 'err'); return; }
      if (!list.backups.length) { toast('No backups in Google Drive yet', 'err'); return; }
      NX7.modal({ title: 'Restore from Google Drive', wide: true,
        body: `<p class="small">The chosen backup replaces <b>all</b> data on this installation. The current database is kept as a file in data/backups first. Everyone signs in again afterwards.</p>
          <div class="field"><label for="gdPick">Backup</label><select class="input" id="gdPick">${list.backups.map((x) => `<option value="${h(x.id)}">${h(x.name.replace(/^nexus7-database-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)\d\d\.json\.gz$/, (m0, y, mo, dd, hh, mi) => `${dd}/${mo}/${y.slice(2)} ${hh}:${mi}`))} · ${kb(x.size)}${x.rows ? ` · ${h(x.rows)} rows` : ''}${x.app ? ` · v${h(x.app)}` : ''}</option>`).join('')}</select></div>
          ${list.fresh ? '' : `<div class="field"><label for="gdConf">This installation already has real customers, bookings or payments. Type <b>REPLACE ALL DATA</b> to continue</label><input class="input" id="gdConf" autocomplete="off" spellcheck="false"></div>`}`,
        actions: [{ label: 'Cancel', value: null }, { label: 'Restore', cls: 'btn-danger', handler: async (m) => {
          try {
            const out = await api.post('/api/admin/backups/drive/restore', { file_id: $('#gdPick', m).value, confirm: list.fresh ? '' : ($('#gdConf', m).value || '').trim() });
            toast(`Restored ${out.rows} rows and ${out.files} files. Please sign in again.`);
            setTimeout(() => location.reload(), 1500);
          } catch (err) { toast(err.message, 'err'); return false; }
        } }] });
    });
  }

  // ---- SMS inbox & auto-match (step 9)
  A.page('sms', { title: 'SMS inbox', perm: 'sms.view', async render(v, p, q) {
    const st = q.get('status') || '';
    const d = await api.get(`/api/admin/sms?status=${st}&q=${encodeURIComponent(q.get('q') || '')}&page=${q.get('page') || 1}`);
    v.innerHTML = A.head('SMS inbox', 'Payment SMS forwarded from the business phone. A payment is auto-verified only when TrxID, provider and exact amount all match.', `<a class="btn btn-glass" href="#/sms/settings">${svg('settings')} Auto-match settings</a>`) +
      `<div class="tabs">${[['', 'All'], ['unmatched', `Unmatched (${d.counts.unmatched || 0})`], ['needs_review', `Needs review (${d.counts.needs_review || 0})`], ['matched', `Matched (${d.counts.matched || 0})`], ['ignored', 'Ignored']].map(([k, l]) => `<a href="#/sms${k ? '?status=' + k : ''}" ${k === st ? 'aria-selected="true" class="on"' : ''}>${h(l)}</a>`).join('')}</div>
      <form class="toolbar" id="flt"><input type="hidden" name="status" value="${st}"><input class="input" name="q" value="${h(q.get('q') || '')}" placeholder="TrxID or amount" aria-label="Search"><button class="btn btn-glass" type="submit">${svg('search')}</button></form>
      <div class="card pad-sm">${A.table([['Received', (x) => A.dt(x.received_at)], ['Provider', (x) => `${h(x.provider || '—')}<div class="small muted">${h(x.sender_id)}</div>`], ['TrxID', (x) => `<span class="num">${h(x.trx_id || '—')}</span>`], ['Amount', (x) => (x.amount != null ? money(x.amount) : '—')], ['From', (x) => h(x.sender_number || '—')], ['Status', (x) => `${A.badge(x.status)}<div class="small muted">${h(x.status_reason || '')}</div>`], ['Booking', (x) => (x.booking_id ? `<a href="#/bookings/${x.booking_id}" class="num">${h(x.booking_reference)}</a>` : '')], ['', (x) => `<button class="btn btn-sm btn-glass" type="button" data-o="${x.id}">Open</button>`, { cls: 'actions' }]], d.items, { empty: A.empty('mail', 'No SMS received', 'Set up the forwarder app (Auto-match settings).') })}</div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/sms?' + new URLSearchParams(new FormData(e.target))); });
    $$('[data-o]', v).forEach((b) => b.addEventListener('click', async () => {
      const s = await api.get('/api/admin/sms/' + b.dataset.o);
      const x = s.sms;
      NX7.modal({ title: `SMS #${x.id}`, wide: true, body: `<dl class="kv"><dt>Status</dt><dd>${A.badge(x.status)} ${h(x.status_reason || '')}</dd><dt>Provider</dt><dd>${h(x.provider || '—')} (${h(x.sender_id)})</dd><dt>TrxID</dt><dd class="num">${h(x.trx_id || '—')}</dd><dt>Amount</dt><dd>${x.amount != null ? money(x.amount) : '—'}</dd><dt>From</dt><dd>${h(x.sender_number || '—')}</dd><dt>Received</dt><dd>${A.dt(x.received_at)}</dd></dl>
        ${x.raw_sms !== undefined ? `<p class="label">Raw SMS</p><pre class="card solid pad-sm small" style="white-space:pre-wrap">${h(x.raw_sms)}</pre>` : '<p class="small muted">Raw text is only visible to roles with sms.raw.</p>'}
        ${s.candidates && s.candidates.length ? `<h3>Possible payments</h3>${A.table([['Booking', (c) => `<span class="num">${h(c.reference)}</span><div class="small muted">${h(c.customer_name)}</div>`], ['Submitted', (c) => `${money(c.amount)} · ${h(c.method)} · <span class="num">${h(c.trx_id || '')}</span>`], ['', (c) => `<button class="btn btn-sm btn-primary" type="button" data-mt="${c.id}">Match</button>`, { cls: 'actions' }]], s.candidates)}` : ''}
        <h3>History</h3><ul class="list">${s.history.map((hh) => `<li class="small">${h(hh.action)} · ${h(hh.actor_name || hh.actor_type)} · ${A.dt(hh.created_at)} ${h(hh.reason || '')}</li>`).join('') || '<li class="small muted">—</li>'}</ul>`,
      onOpen: (m, done) => {
        $$('[data-mt]', m).forEach((bt) => bt.addEventListener('click', async () => { const r = await A.reason('Manual match', { text: 'This verifies the payment. Give a reason (e.g. customer mistyped the TrxID).' }); if (r) { done(null); A.act$(() => api.post(`/api/admin/sms/${x.id}/match`, { payment_id: +bt.dataset.mt, reason: r }), 'Matched and verified'); } }));
      },
      actions: x.status !== 'matched' && x.status !== 'ignored' && A.can('sms.manage') ? [{ label: 'Close', value: null }, { label: 'Ignore SMS', cls: 'btn-danger', handler: async () => { const r = prompt('Reason for ignoring this SMS'); if (!r) return false; await api.post(`/api/admin/sms/${x.id}/ignore`, { reason: r }); toast('Ignored'); A.reload(); } }] : [{ label: 'Close', value: null }] });
    }));
  } });
  A.page('sms/settings', { title: 'SMS auto-match', perm: 'sms.view', async render(v) {
    const d = await api.get('/api/admin/sms-settings');
    const f = [{ name: 'enabled', label: 'Auto-match ON (only after testing with the real phone)', type: 'checkbox', value: d.enabled }, { name: 'auto_approve_after_verified', label: 'Approve booking automatically once the advance is verified', type: 'checkbox', value: d.auto_approve_after_verified },
      { name: 'auto_verify_limit', label: 'Never auto-verify above (৳)', type: 'money', value: d.auto_verify_limit }, { name: 'allowlist', label: 'Allowed SMS sender IDs (comma separated)', full: true, value: (d.allowlist || []).join(', ') }, { name: 'reason', label: 'Reason (audit)', full: true }];
    v.innerHTML = A.head('SMS auto-match settings', 'Forward payment SMS from the business phone (MacroDroid / Tasker / SMS Forwarder) to the webhook. See README section "SMS auto-match".') +
      `<div class="split"><form class="card stack" id="sf" novalidate>${d.editable ? A.fields(f) : '<p class="muted">Read-only for your role.</p>'}${d.editable ? '<button class="btn btn-primary" type="submit">Save</button>' : ''}<p class="form-err" hidden></p></form>
      <div class="stack"><div class="card stack-sm"><h3>Webhook</h3><p class="small">Public: <code class="k">${h(d.webhook_url)}</code></p>${d.lan_urls.map((u) => `<p class="small">Same Wi-Fi: <code class="k">${h(u)}</code></p>`).join('')}<p class="small">Header <code class="k">X-Nexus7-Token</code> · Token ${d.token.configured ? A.badge('verified', 'Set') : A.badge('not_configured', 'Not set')}</p>${d.editable ? `<button class="btn btn-sm btn-glass" type="button" id="rot">${svg('key')} New token</button>` : ''}<p class="small muted">Last SMS received: ${A.dt(d.last_received_at)}</p></div>
        <div class="card"><h3>Parsers</h3><p class="small muted">From <code class="k">${h(d.parser_file)}</code>. The bundled patterns are placeholders until real SMS samples are tested.</p><ul class="list">${(d.parsers || []).map((x) => `<li class="small"><b>${h(x.provider)}</b> · ${h(x.senders ? x.senders.join(', ') : '')} ${x.verified_with_real_samples ? A.badge('verified', 'Tested') : A.badge('pending', 'Placeholder')}</li>`).join('')}</ul>
        ${A.can('sms.raw') ? `<div class="field"><label for="ts">Test a pasted SMS</label><textarea id="ts" class="input" placeholder="Paste an SMS text"></textarea><input id="tsS" class="input" placeholder="Sender (e.g. bKash)" style="margin-top:6px"></div><button class="btn btn-sm btn-glass" type="button" id="tsB">Test parse</button><pre id="tsO" class="small" style="white-space:pre-wrap"></pre>` : ''}</div></div></div>`;
    if (d.editable) NX7.bindForm($('#sf'), async () => { await api.patch('/api/admin/sms-settings', A.read($('#sf'), f)); toast('Saved'); A.reload(); });
    $('#rot')?.addEventListener('click', async () => { const r = await A.reason('Create a new webhook token', { optional: true, text: 'The old token stops working immediately.' }); if (r == null) return; const out = await api.post('/api/admin/sms-settings/rotate-token', { reason: r }); NX7.modal({ title: 'New token — shown once', body: `<p><code class="k">${h(out.token)}</code></p><p class="small muted">${h(out.note)}</p>`, actions: [{ label: 'Copy', cls: 'btn-primary', handler: async () => { await navigator.clipboard?.writeText(out.token); toast('Copied'); } }] }); });
    $('#tsB')?.addEventListener('click', async () => { try { const out = await api.post('/api/admin/sms-settings/test-parse', { message: $('#ts').value, sender: $('#tsS').value }); $('#tsO').textContent = JSON.stringify(out, null, 2); } catch (e) { $('#tsO').textContent = e.message; } });
  } });

  // ---- My account: password & 2FA
  // v8.1 Staff profile: the same centred layout as the customer Profile. Own details only (least privilege): e-mail,
  // phone, department, branch; passes for Staff ID, role & permissions and counter / check-in access; own shift,
  // check-in and activity records. Password and two-factor stay below under "Account security".
  A.page('me', { title: 'My account', async render(v) {
    const [{ staff: me }, rec] = await Promise.all([api.get('/api/admin/auth/me'), api.get('/api/admin/me/records').catch(() => ({ shifts: [], checkins: [], activity: [] }))]);
    let s = me;
    const ROWS = [['email', 'mail', 'Email', 'email', 'Add email'], ['mobile', 'phone', 'Phone', 'tel', 'Add phone'], ['department', 'grid', 'Department', 'text', 'Add department'], ['branch', 'pin', 'Branch', 'text', 'Add branch']];
    const box = document.createElement('div'); box.className = 'pr staff-pr';
    const access = [A.can('pos.sell') ? 'Counter (POS)' : '', A.can('vouchers.checkin') ? 'Gate check-in' : ''].filter(Boolean);
    const paint = () => {
      box.innerHTML = `${s.must_setup_2fa ? `<p class="note warn" style="margin-bottom:16px">${svg('shield')} The Super Admin requires two-factor authentication. Set it up under Account security to use the admin.</p>` : ''}
        <header class="pr-top"><a class="pr-icon" href="#/" aria-label="Back to dashboard">${svg('back')}</a><h1>Profile</h1><a class="pr-icon" href="#/me" data-sec-go aria-label="Account security">${svg('settings')}</a></header>
        <div class="pr-cols"><div class="pr-left"><section class="pr-id"><div class="pr-av"><span class="avatar" id="stAv">${s.photo ? `<img src="${h(s.photo)}" alt="">` : h((s.full_name || '?')[0])}</span>
          <label class="pr-pen" for="stPh" title="Change photo"><span class="sr-only">Change photo</span>${svg('edit')}</label><input id="stPh" type="file" accept="image/*" hidden></div>
          <h2>${h(s.full_name)}</h2><div class="pr-badges"><span class="pr-tier">${svg('shield')} ${h(s.role_label)}</span>${s.photo ? `<button class="linkbtn small" type="button" id="stRm">Remove photo</button>` : ''}</div></section>
        <div class="pr-g pr-g-pass"><p class="pr-sec">Passes</p>
        <div class="pr-passes" role="group" aria-label="Passes">
          <div class="pr-pass dark"><small>Staff ID</small><b class="num">${h(s.staff_code)}</b><button type="button" class="pr-copy" data-copy="${h(s.staff_code)}">${svg('copy')} Copy</button></div>
          <div class="pr-pass"><small>Role & permissions</small><b>${h(s.role_label)}</b><span>${s.role === 'super_admin' ? 'Full access' : h(NX7.plural(s.permissions.length, 'permission'))}</span></div>
          <div class="pr-pass warm"><small>Counter / check-in access</small><b>${access.length ? h(access.join(' · ')) : 'None'}</b><span>${access.length ? 'Allowed for your role' : 'Ask the Super Admin'}</span></div>
        </div>
        </div></div>
        <div class="pr-right"><div class="pr-g pr-g-det"><p class="pr-sec">Personal details</p>
        <section class="pr-card" role="group" aria-label="Personal details">${ROWS.map(([k, ic, l, , add]) => `<button type="button" class="pr-row${s[k] ? '' : ' is-empty'}" data-edit="${k}"><span class="pr-ic">${svg(ic)}</span><span class="pr-tx"><small>${h(l)}</small>${s[k] ? `<b class="${k === 'mobile' ? 'num' : ''}">${h(s[k])}</b>` : `<b class="pr-add">${h(add)}</b>`}</span><span class="pr-end">${svg('chev')}</span></button>`).join('')}</section>
        <p class="pr-note">${svg('lock')} Only you and the Super Admin can see these.${s.email && !s.email_verified ? ' A new e-mail needs confirming again before password resets use it.' : ''}</p>
        </div><div class="pr-g pr-g-rec"><p class="pr-sec">Records</p>
        <nav class="pr-card" aria-label="Records">
          <button type="button" class="pr-row" data-rec="shifts"><span class="pr-ic">${svg('clock')}</span><span class="pr-tx"><b>Shift & check-in logs</b><small>${h(NX7.plural(rec.shifts.length, 'shift'))} · ${h(NX7.plural(rec.checkins.length, 'check-in'))}</small></span><span class="pr-end">${svg('chev')}</span></button>
          <button type="button" class="pr-row" data-rec="activity"><span class="pr-ic">${svg('log')}</span><span class="pr-tx"><b>Activity history</b><small>Your last ${h(NX7.plural(rec.activity.length, 'action'))}</small></span><span class="pr-end">${svg('chev')}</span></button>
          <a class="pr-row" href="#/me" data-sec-go><span class="pr-ic">${svg('shield')}</span><span class="pr-tx"><b>Account security / password</b><small>${s.totp_enabled ? 'Two-factor on' : 'Two-factor off'}</small></span><span class="pr-end">${svg('chev')}</span></a>
          <button type="button" class="pr-row out" data-logout><span class="pr-ic">${svg('logout')}</span><span class="pr-tx"><b>Log out</b></span></button>
        </nav></div></div></div>
        <p class="pr-sec pr-sec-anchor" id="meSecurity">Account security</p>
        <div class="stack" style="gap:14px"><div class="card stack pw-card"><div class="row between"><h2 style="font-size:var(--fs-h3);margin:0">Password</h2><button class="btn btn-glass" type="button" id="pwOpen" aria-expanded="false" aria-controls="pw">${svg('lock')} Change password</button></div>
          <form class="stack pw-form" id="pw" novalidate hidden>${A.fields([{ name: 'current_password', label: 'Current password', type: 'password' }, { name: 'new_password', label: 'New password', type: 'password' }])}<div class="row"><button class="btn btn-primary" type="submit">Save password</button><button class="btn btn-glass" type="button" id="pwCancel">Cancel</button><button class="linkbtn small" type="button" id="pwForgot">Forgot password?</button></div><p class="form-err" hidden></p></form></div>
        <div class="card stack" id="tf"><h2 style="font-size:var(--fs-h3)">Two-factor authentication</h2>${s.totp_enabled ? `<p class="note ok">${svg('check')} On. You need your authenticator app to log in.</p><button class="btn btn-danger" type="button" id="off">Turn off</button>` : `<p class="muted">Use Google Authenticator, Microsoft Authenticator, 2FAS or Aegis.</p><button class="btn btn-primary" type="button" id="on">${svg('shield')} Set up 2FA</button>`}<div id="tfs"></div></div></div>`;
      NX7.pwPanel($('#pwOpen', box), $('#pw', box), $('#pwCancel', box));
      NX7.bindForm($('#pw', box), async (f) => { await api.post('/api/admin/me/password', f); NX7.notify.progress('Password changed'); $('#pwCancel', box).click(); });
    };
    v.replaceChildren(box); paint();
    if (s.must_setup_2fa) $('#meSecurity', box).scrollIntoView();
    const FIELD = { email: { type: 'email', maxlength: 120, hint: 'Your Gmail — used for password resets after you confirm it.' }, mobile: { type: 'tel', maxlength: 20 }, department: { type: 'text', maxlength: 60, hint: 'For example: Front desk, Café, Maintenance.' }, branch: { type: 'text', maxlength: 60, hint: 'For example: Joydebpur.' } };
    const list = (rows, empty, line) => (rows.length ? `<ul class="rec-list">${rows.map((r) => `<li>${line(r)}</li>`).join('')}</ul>` : `<p class="muted">${h(empty)}</p>`);
    box.addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-edit]');
      if (ed) {
        const k = ed.dataset.edit, l = ROWS.find((r) => r[0] === k)[2];
        const val = await NX7.editSheet({ title: l, field: { name: k, label: l, value: s[k] || '', ...FIELD[k] }, save: async (x) => { const r = await api.patch('/api/admin/me/profile', { [k]: x }); s = { ...s, ...r.staff }; } });
        if (val === null) return;
        NX7.notify.progress('Saved'); paint(); $(`[data-edit="${k}"]`, box)?.focus(); return;
      }
      if (e.target.closest('[data-sec-go]')) { e.preventDefault(); $('#meSecurity', box).scrollIntoView({ behavior: NX7.reducedMotion() ? 'auto' : 'smooth' }); $('#pwOpen', box).focus({ preventScroll: true }); return; }
      const c = e.target.closest('.pr-copy'); if (c) { try { await navigator.clipboard.writeText(c.dataset.copy); NX7.notify.bubble('Copied'); } catch { toast(c.dataset.copy); } return; }
      const rc = e.target.closest('[data-rec]');
      if (rc && rc.dataset.rec === 'shifts') NX7.modal({ title: 'Shift & check-in logs', sheet: true, body: `<h3 class="rec-h">Counter shifts</h3>${list(rec.shifts, 'No counter shifts yet.', (r) => `<b class="num">${h(A.d(r.business_date))}</b><span>${h(A.dt(r.opened_at))} → ${r.closed_at ? h(A.dt(r.closed_at)) : 'open now'}</span>${r.difference != null ? `<small>Cash difference ${h(money(r.difference))}</small>` : ''}`)}
        <h3 class="rec-h">Gate check-ins</h3>${list(rec.checkins, 'No check-ins by you yet.', (r) => `<b class="num">${h(r.reference)}</b><span>${h(r.activity_name || '')}</span><small>${h(A.dt(r.at))}</small>`)}` });
      if (rc && rc.dataset.rec === 'activity') NX7.modal({ title: 'Activity history', sheet: true, body: list(rec.activity, 'Nothing recorded yet.', (r) => `<b>${h(A.label(r.action.replace(/\./g, ' · ')))}</b><span>${h(r.entity)}${r.entity_id ? ' #' + h(r.entity_id) : ''}</span><small>${h(A.dt(r.created_at))}</small>`) });
      if (e.target.closest('#stRm')) { await api.del('/api/admin/me/photo'); s = { ...s, photo: null }; NX7.notify.progress('Saved'); paint(); return; }
      if (e.target.closest('#pwForgot')) {
        const b = e.target.closest('#pwForgot'); if (b.disabled) return; b.disabled = true;
        try {
          const r = await api.post('/api/admin/me/forgot-password');
          if (r.sent) NX7.modal({ title: 'Check your Gmail', body: `<p>A reset link was sent to <b>${h(r.to_hint)}</b>. It works for 1 hour. Check Spam if you don't see it.</p>` });
          else NX7.modal({ title: 'Test mode — reset link', body: `<p class="small muted">E-mail is not connected yet, so the link is shown here (test mode only, before go-live).</p><p><a class="btn btn-primary" href="${h(r.test_link)}">Set a new password</a></p>` });
        } catch (err) { toast(err.message, 'err'); } finally { b.disabled = false; }
        return;
      }
      if (e.target.closest('#on')) {
        const r2 = await api.post('/api/admin/me/2fa/setup');
        $('#tfs', box).innerHTML = `<div class="stack-sm"><div style="background:#fff;padding:10px;border-radius:12px;max-width:200px">${r2.qr_svg}</div><p class="small">Or enter this key: <code class="k">${h(r2.secret)}</code></p><div class="field"><label for="c6">6-digit code</label><input id="c6" class="input" inputmode="numeric" maxlength="6"></div><button class="btn btn-primary" type="button" id="en">Enable</button><p class="form-err" hidden></p></div>`;
        return;
      }
      if (e.target.closest('#en')) { try { await api.post('/api/admin/me/2fa/enable', { code: $('#c6', box).value }); NX7.notify.achievement('Two-factor enabled', { title: 'Account security' }); setTimeout(() => location.reload(), 900); } catch (err) { NX7.showErr($('#tfs', box), err); } return; }
      if (e.target.closest('#off')) A.form({ title: 'Turn off 2FA', fields: [{ name: 'password', label: 'Your password', type: 'password', required: true }], submit: async (f) => { await api.post('/api/admin/me/2fa/disable', f); toast('2FA turned off'); A.reload(); } });
    });
    box.addEventListener('change', async (e) => {
      if (e.target.id !== 'stPh') return; const file = e.target.files[0]; if (!file) return;
      try { const out = await api.upload('/api/admin/me/photo', file); s = { ...s, photo: out.photo }; paint(); NX7.notify.confetti('Photo changed'); } catch (err) { toast(err.message, 'err'); }
    });
  } });
})();
