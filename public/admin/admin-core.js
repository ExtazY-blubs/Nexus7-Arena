/* Admin SPA core: session, permission-aware navigation (Blueprint §20.3 A–P), hash router, and shared helpers
   (tables, schema forms, filters, KPI tiles, CSV links, image upload with crop). Every action is checked again
   on the server; hiding a menu item is only convenience. */
(function () {
  'use strict';
  try { document.documentElement.dataset.theme = localStorage.getItem('nx7_admin_theme') || 'light'; } catch { document.documentElement.dataset.theme = 'light'; }
  const { h, $, $$, api, svg, money, num, toast, badge, emptyState } = NX7;
  const ADM = window.ADM = { pages: {}, me: null, meta: null };
  ADM.can = (p) => !!ADM.me && (ADM.me.role === 'super_admin' || ADM.me.permissions.includes(p));
  ADM.page = (key, def) => { ADM.pages[key] = def; };

  // ---------------------------------------------------------------- formatting
  const OFF = 6 * 3600;
  ADM.dt = (e) => (e ? NX7.fmtDateTime(e) : '—');
  ADM.d = (s) => (s ? NX7.fmtDay(s, { year: true }) : '—');
  ADM.today = () => (ADM.meta ? ADM.meta.today : new Date(Date.now() + OFF * 1000).toISOString().slice(0, 10));
  ADM.addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  ADM.money = money; ADM.num = num;
  ADM.act = (code) => (ADM.meta && ADM.meta.activities.find((a) => a.code === code)) || { code, name_en: code };
  ADM.label = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  ADM.badge = (s, l) => badge(s, l || ADM.label(s));
  ADM.sample = (on) => (on ? '<span class="sample-tag" title="Sample data for trying the system. Remove with npm run reset:clean.">Sample</span>' : '');

  // ---------------------------------------------------------------- page chrome
  ADM.head = (title, sub = '', actions = '') => `<div class="view-head"><div><h1>${h(title)}</h1>${sub ? `<p class="muted" style="margin:0">${sub}</p>` : ''}</div><div class="row">${actions}</div></div>`;
  ADM.kpi = (icon, value, label, { href = '', sub = '', isMoney = false } = {}) => `<${href ? `a href="${href}"` : 'div'} class="card kpi ${href ? 'card-hover' : ''}"><span class="k-icon">${svg(icon)}</span><span class="k-val" data-count="${value ?? 0}" ${isMoney ? 'data-money="1"' : ''}>0</span><span class="k-lbl">${h(label)}</span>${sub ? `<span class="k-sub">${h(sub)}</span>` : ''}</${href ? 'a' : 'div'}>`;
  ADM.empty = (icon, title, text = '', action = '') => emptyState({ icon, title, text, action });
  ADM.tabs = (key, list, cur) => `<div class="tabs" role="tablist" data-tabs="${key}">${list.map(([k, l]) => `<a role="tab" href="${k}" aria-selected="${k === cur}">${h(l)}</a>`).join('')}</div>`;
  ADM.csv = (type, from, to) => (ADM.can('reports.export') ? `<a class="btn btn-glass btn-sm" href="/api/admin/reports/${type}?format=csv${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}">${svg('download')} CSV</a>` : '');

  /** Table: cols = [[label, (row)=>html, {cls}]]; rows; onRow(row) returns href (optional). */
  ADM.table = (cols, rows, { empty = ADM.empty('list', 'Nothing here yet'), rowAttr } = {}) => {
    if (!rows.length) return empty;
    return `<div class="table-wrap"><table class="table cards"><thead><tr>${cols.map(([l]) => (l ? `<th>${h(l)}</th>` : '<th><span class="sr-only">Actions</span></th>')).join('')}</tr></thead><tbody>${rows.map((r) => `<tr ${rowAttr ? rowAttr(r) : ''}>${cols.map(([l, f, o = {}]) => `<td data-label="${h(l)}" class="${o.cls || ''}">${f(r) ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  };

  // ---------------------------------------------------------------- schema forms
  // field: { name, label, type: text|number|select|textarea|date|time|checkbox|email|tel|color|money|minute, options:[[v,l]], hint, full, required, min, max, step }
  const minuteOpts = (from = 0, to = 1680, step = 30) => { const o = []; for (let m = from; m <= to; m += step) o.push([m, NX7.fmtMinute(m) + (m >= 1440 ? ' (next day)' : '')]); return o; };
  ADM.minuteOpts = minuteOpts;
  ADM.fields = (fields, v = {}) => `<div class="form-grid">${fields.map((f) => {
    const id = 'f_' + f.name + '_' + Math.random().toString(36).slice(2, 6);
    const val = v[f.name] ?? f.value ?? '';
    const req = f.required ? 'required' : '';
    let input;
    if (f.type === 'select' || f.type === 'minute') {
      const opts = f.type === 'minute' ? minuteOpts(f.from, f.to, f.step) : f.options;
      input = `<select id="${id}" name="${f.name}" class="input" ${req}>${opts.map(([ov, ol]) => `<option value="${h(ov)}" ${String(ov) === String(val) ? 'selected' : ''}>${h(ol)}</option>`).join('')}</select>`;
    } else if (f.type === 'textarea') input = `<textarea id="${id}" name="${f.name}" class="input" maxlength="${f.max || 2000}" ${req}>${h(val)}</textarea>`;
    else if (f.type === 'checkbox') return `<label class="switch ${f.full ? 'full' : ''}"><input type="checkbox" name="${f.name}" ${val ? 'checked' : ''}><span class="track"></span>${h(f.label)}</label>`;
    else input = `<input id="${id}" name="${f.name}" class="input" type="${f.type === 'money' ? 'number' : f.type || 'text'}" value="${h(val)}" ${f.min != null ? `min="${f.min}"` : ''} ${f.max != null && f.type !== 'text' ? `max="${f.max}"` : ''} ${f.step ? `step="${f.step}"` : ''} ${f.type === 'money' || f.type === 'number' ? 'inputmode="numeric"' : ''} ${f.placeholder ? `placeholder="${h(f.placeholder)}"` : ''} ${req}>`;
    return `<div class="field ${f.full ? 'full' : ''}"><label for="${id}">${h(f.label)}${f.required ? ' *' : ''}</label>${input}${f.hint ? `<span class="hint">${h(f.hint)}</span>` : ''}</div>`;
  }).join('')}</div>`;
  ADM.read = (form, fields) => {
    const o = NX7.formData(form);
    for (const f of fields) {
      if (['number', 'money', 'minute'].includes(f.type) && o[f.name] !== '' && o[f.name] != null) o[f.name] = Number(o[f.name]);
      if (f.type === 'select' && f.numeric && o[f.name] !== '') o[f.name] = Number(o[f.name]);
    }
    return o;
  };
  /** Modal form. submit(values, modalEl) may throw (field errors are shown). Resolves submit's result or null. */
  // Payment screenshots attached by the customer (v8.2). Evidence only — the money must still be checked in the account.
  // v8.3: opens the payment details panel (screenshot viewer, expiry state, duplicates, history)
  ADM.shots = (p) => (p && (p.has_screenshot || p.screenshot_deleted_at || p.screenshots) ? `<button class="btn btn-sm btn-glass shot-btn" type="button" data-paydet="${p.id}">${svg('image')} ${p.screenshot_deleted_at ? 'Screenshot expired' : 'Screenshot'}</button>` : '');
  ADM.form = ({ title, fields, values = {}, submit, okLabel = 'Save', wide = false, intro = '' }) => NX7.modal({
    title, wide, body: `${intro}<form class="stack" novalidate data-f>${ADM.fields(fields, values)}<p class="form-err" hidden></p></form>`,
    onOpen: (m, done) => $('[data-f]', m).addEventListener('submit', (e) => { e.preventDefault(); $('[data-a="1"]', m)?.click(); }),
    actions: [{ label: 'Cancel', value: null }, { label: okLabel, cls: 'btn-primary', handler: async (m) => { const out = await submit(ADM.read($('[data-f]', m), fields), m); return out === undefined ? true : out; } }],
  });
  ADM.reason = (title, opts = {}) => NX7.askReason(title, opts);
  ADM.confirm = (title, text, ok = 'Confirm', cls = 'btn-primary') => NX7.confirmBox(title, text, ok, cls);

  /** Run an action with toast + reload. */
  ADM.act$ = async (fn, msg = 'Saved') => { try { const out = await fn(); toast(msg); ADM.reload(); return out; } catch (e) { toast(e.message, 'err'); return null; } }; // reload also refreshes the sidebar counts

  // ---------------------------------------------------------------- image upload with crop (Media, products, tournaments, brand)
  ADM.pickImage = ({ title = 'Upload image', aspect = null, url, headers = {}, note = '' }) => new Promise((resolve) => {
    let file = null, crop = null;
    const ratio = aspect ? aspect.split(':').map(Number).reduce((a, b) => a / b) : null;
    NX7.modal({ title, wide: true, body: `${note ? `<p class="muted">${h(note)}</p>` : ''}<div class="drop" id="drop" tabindex="0" role="button" aria-label="Choose an image">${svg('upload')}<p><b>Drop an image here</b> or tap to choose (JPG, PNG, WebP, max 15 MB)</p><input type="file" accept="image/*" id="fi" hidden></div>
        <div id="stage" style="margin-top:12px;text-align:center"></div><p class="small muted" id="cropHint" hidden>Drag the box to choose the visible part${ratio ? ` (shape ${h(aspect)})` : ''}; drag the corner to resize.</p><p class="form-err" hidden></p>`,
      onOpen: (m) => {
        const drop = $('#drop', m), fi = $('#fi', m);
        drop.addEventListener('click', () => fi.click()); drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') fi.click(); });
        drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); }); drop.addEventListener('dragleave', () => drop.classList.remove('over'));
        drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) use(e.dataTransfer.files[0]); });
        fi.addEventListener('change', () => fi.files[0] && use(fi.files[0]));
        function use(f) {
          if (!/^image\//.test(f.type)) return toast('Choose an image file.', 'err');
          file = f;
          const src = URL.createObjectURL(f);
          $('#stage', m).innerHTML = `<div class="crop-stage"><img src="${src}" alt="Preview" id="ci"><div class="crop-box" id="cb"><i></i></div></div>`;
          $('#cropHint', m).hidden = false;
          const img = $('#ci', m), box = $('#cb', m);
          img.onload = () => {
            const W = img.clientWidth, H = img.clientHeight;
            let w = W, hh = H; if (ratio) { if (W / H > ratio) w = H * ratio; else hh = W / ratio; }
            let b = { x: (W - w) / 2, y: (H - hh) / 2, w, h: hh };
            const paint = () => { Object.assign(box.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' }); crop = { x: b.x / W, y: b.y / H, w: b.w / W, h: b.h / H }; };
            paint();
            let mode = null, sx, sy, sb;
            box.addEventListener('pointerdown', (e) => { mode = e.target.tagName === 'I' ? 'size' : 'move'; sx = e.clientX; sy = e.clientY; sb = { ...b }; box.setPointerCapture(e.pointerId); e.preventDefault(); });
            box.addEventListener('pointermove', (e) => {
              if (!mode) return; const dx = e.clientX - sx, dy = e.clientY - sy;
              if (mode === 'move') { b.x = Math.max(0, Math.min(W - b.w, sb.x + dx)); b.y = Math.max(0, Math.min(H - b.h, sb.y + dy)); }
              else { let nw = Math.max(40, Math.min(W - b.x, sb.w + dx)); let nh = ratio ? nw / ratio : Math.max(40, Math.min(H - b.y, sb.h + dy)); if (b.y + nh > H) { nh = H - b.y; if (ratio) nw = nh * ratio; } b.w = nw; b.h = nh; }
              paint();
            });
            box.addEventListener('pointerup', () => { mode = null; });
          };
        }
      },
      actions: [{ label: 'Cancel', value: null }, { label: 'Upload', cls: 'btn-primary', handler: async () => {
        if (!file) throw new Error('Choose an image first.');
        const out = await api.upload(url, file, { 'X-Crop': JSON.stringify(crop || {}), 'X-Filename': encodeURIComponent(file.name), ...headers });
        resolve(out); return true;
      } }],
    }).then((v) => { if (v == null) resolve(null); });
  });

  // ---------------------------------------------------------------- navigation: 16 flat modules, sub-pages as tabs
  // Each module: [key, label, icon, badgeKey, tabs]. tabs: [hash, label, permission]. A module shows if any tab is allowed.
  const MODULES = [
    ['dashboard', 'Dashboard', 'grid', null, [['#/', 'Overview', 'overview.view']]],
    ['bookings', 'Booking Management', 'cal', 'bookings', [['#/bookings', 'All bookings', 'bookings.view'], ['#/approvals', 'Approvals', 'bookings.view'], ['#/agent-requests', 'Agent requests', 'bookings.view'], ['#/agents', 'Booking agents', 'bookings.view'], ['#/bookings/new', 'New booking', 'bookings.create'], ['#/calendar', 'Calendar', 'calendar.view'],
      ['#/bookings?status=history', 'History', 'bookings.view'], ['#/cancellations', 'Cancellations', 'bookings.view']]],
    ['facilities', 'Facility & Pricing', 'store', null, [['#/facilities', 'Facilities', 'facilities.view'], ['#/pricing', 'Pricing', 'pricing.view'], ['#/resources', 'Resources', 'facilities.view'], ['#/slots', 'Maintenance', 'facilities.view'], ['#/holidays', 'Holidays & events', 'facilities.view']]],
    ['customers', 'Customers', 'users', null, [['#/customers', 'All customers', 'customers.view'], ['#/customers/guests', 'Guests', 'customers.view']]],
    ['payments', 'Payments & Refunds', 'wallet', 'payments', [['#/payments/verify', 'Verification', 'payments.view'], ['#/payments', 'All payments', 'payments.view'], ['#/refunds', 'Refunds', 'payments.view'], ['#/dues', 'Dues', 'payments.view'],
      ['#/payment-methods', 'Payment accounts', 'payments.view'], ['#/reports/payments', 'Reports', 'reports.view']]],
    ['recurring', 'Recurring Schedules', 'repeat', null, [['#/recurring', 'Schedules', 'recurring.view'], ['#/recurring/new', 'New schedule', 'recurring.manage'], ['#/reports/recurring', 'Reports', 'reports.view']]],
    ['gate', 'Gate Checker', 'qr', null, [['#/gate', 'Gate dashboard', 'gate_checker_access'], ['#/checkin', 'Scanner only', 'vouchers.checkin']]],
    ['vouchers', 'Vouchers', 'ticket', null, [['#/vouchers', 'All vouchers', 'vouchers.view'], ['#/checkin', 'Gate check-in', 'vouchers.checkin']]],
    ['pos', 'Additional Items & POS', 'coffee', 'pos', [['#/orders', 'Counter orders', 'pos.sell'], ['#/pos', 'POS (full)', 'pos.sell'], ['#/items/products', 'Products & menu', 'products.view'], ['#/items/inventory', 'Inventory', 'products.view'], ['#/items/purchases', 'Purchases', 'products.view'],
      ['#/items/shifts', 'Cash shifts', 'pos.sell'], ['#/items/sales', 'Sales', 'sales.view'], ['#/items/categories', 'Categories', 'products.view'], ['#/items/suppliers', 'Suppliers', 'products.view'], ['#/reports/sales_daily', 'Reports', 'reports.view']]],
    ['tournaments', 'Tournaments', 'trophy', null, [['#/tournaments', 'All tournaments', 'tournaments.view'], ['#/tournaments/new', 'Create', 'tournaments.manage']]],
    ['community', 'Player Community', 'user', null, [['#/community', 'Requests', 'community.view'], ['#/community/posts', 'Posts', 'community.view'], ['#/community/reports', 'Reports', 'community.view'], ['#/community/comments', 'Comments', 'community.view'], ['#/community/profiles', 'Profiles', 'community.view'], ['#/community/ratings', 'Ratings', 'community.view'], ['#/reviews', 'Booking reviews', 'customers.view']]],
    ['discounts', 'Discounts & Loyalty', 'percent', null, [['#/discounts', 'Discounts', 'discounts.view'], ['#/discounts?tab=coupons', 'Coupons', 'discounts.view'], ['#/discounts?tab=loyalty', 'Loyalty', 'discounts.view'], ['#/discounts?tab=rewards', 'Rewards', 'discounts.view']]],
    ['finance', 'Revenue & Expenses', 'cash', null, [['#/finance', 'Revenue & profit', 'finance.view'], ['#/expenses', 'Expenses', 'expenses.view'], ['#/expenses?tab=revenue', 'Other revenue', 'expenses.view'], ['#/reports/financial', 'Statements', 'reports.view']]],
    ['staff', 'Staff & Roles', 'shield', null, [['#/staff', 'Staff', 'staff.view'], ['#/roles', 'Roles & permissions', 'staff.view'], ['#/staff/activity', 'Activity', 'staff.view']]],
    ['notifications', 'Notifications', 'bell', 'notifications', [['#/notifications', 'Inbox', 'notifications.view'], ['#/notifications/broadcast', 'Send to customers', 'notifications.manage'], ['#/messaging', 'Automated messages', 'notifications.view']]],
    ['reports', 'Reports & Analytics', 'chart', null, [['#/reports', 'All reports', 'reports.view']]],
    ['settings', 'Security & Settings', 'settings', null, [['#/settings', 'General', 'settings.view'], ['#/brand', 'Brand', 'settings.view'], ['#/media', 'Media', 'settings.view'], ['#/live-photos', 'Live snapshots', 'settings.view'], ['#/sms', 'SMS inbox', 'sms.view'], ['#/sms/settings', 'SMS auto-match', 'sms.view'],
      ['#/security', 'Security', 'security.manage'], ['#/audit', 'Audit log', 'audit.view'], ['#/backups', 'Backup & recovery', 'backup.manage'], ['#/me', 'My account', null]]],
  ];
  ADM.modules = MODULES;
  // SIM SMS (SMS inbox + auto-match) stays hidden until the owner switches it on in Notifications → Automated messages.
  const smsOn = () => !!(ADM.meta && ADM.meta.settings && ADM.meta.settings.sms_module_enabled);
  const tabOk = ([hsh, , p]) => (!p || ADM.can(p)) && (smsOn() || !/^#\/sms(\/|$)/.test(hsh));
  ADM.smsOn = smsOn;
  // Every navigable section (used by the module tabs and by the automated crawl).
  ADM.routes = () => [...new Set(MODULES.flatMap(([, , , , tabs]) => tabs.filter(tabOk).map(([hsh]) => hsh)))];
  const norm = (hsh) => (hsh || '#/').replace(/\/$/, '') || '#';
  // Which module + tab does the current address belong to? Exact match wins, then the longest path prefix.
  function locate(cur) {
    const c = norm(cur), cPath = c.split('?')[0];
    let best = null, bestScore = -1;
    for (const m of MODULES) for (const [hsh] of m[4]) {
      const t = norm(hsh), tPath = t.split('?')[0];
      let score = -1;
      if (t === c) score = 1000;
      else if (tPath === cPath && !t.includes('?')) score = 500 + tPath.length;
      else if (tPath.length > 2 && cPath.startsWith(tPath + '/')) score = tPath.length;
      if (score > bestScore) { bestScore = score; best = { mod: m, tab: hsh }; }
    }
    return best || { mod: MODULES[0], tab: '#/' };
  }
  let badges = {};
  const COUNTER_RAIL = [['#/orders', 'New order', 'plus'], ['#/orders?view=list', "Today's orders", 'receipt'], ['#/items/shifts', 'My shift', 'cash'], ['#/me', 'My account', 'user']];
  ADM.counterMode = () => !!ADM.me && ADM.me.role !== 'super_admin' && !ADM.can('overview.view') && ADM.can('pos.sell')
    && !['bookings.view', 'products.edit', 'customers.view', 'payments.view', 'staff.view', 'settings.view'].some((p) => ADM.can(p));
  function paintNav() {
    const cur = location.hash || '#/';
    if (ADM.counterMode()) {
      document.body.classList.add('adm-counter');
      setNav(COUNTER_RAIL.map(([hsh, l, ic]) => { const on = cur === hsh || (hsh === '#/orders' && cur === '#/orders') || (hsh !== '#/orders' && cur.startsWith(hsh));
        return `<a href="${hsh}" class="${on ? 'on' : ''}" ${on ? 'aria-current="page"' : ''} title="${h(l)}" aria-label="${h(l)}">${svg(ic)}<span>${h(l)}</span></a>`; }).join('')
        + `<a href="#" data-logout class="rail-out" title="Log out" aria-label="Log out">${svg('logout')}<span>Log out</span></a>`);
      $('#modTabs').hidden = true; $('#admTitle').textContent = 'Counter';
      return;
    }
    const { mod, tab } = locate(cur);
    setNav(MODULES.map((m) => {
      const [key, label, icon, bk, tabs] = m;
      const first = tabs.find(tabOk);
      if (!first) return '';
      const n = bk && badges[bk] ? badges[bk] : 0;
      return `<a href="${first[0]}" class="${m === mod ? 'on' : ''}" ${m === mod ? 'aria-current="page"' : ''} data-mod="${key}">${svg(icon)}<span>${h(label)}</span>${n ? `<b class="adm-badge ${bk === 'notifications' ? 'warn' : ''}">${n > 99 ? '99+' : n}</b>` : ''}</a>`;
    }).join(''));
    paintTabBar(mod);
    const vis = mod[4].filter(tabOk);
    const tabsEl = $('#modTabs');
    tabsEl.hidden = vis.length < 2;
    tabsEl.innerHTML = vis.map(([hsh, l]) => `<a href="${hsh}" ${hsh === tab ? 'aria-current="page"' : ''}>${h(l)}</a>`).join('');
    $('#admTitle').textContent = mod[1];
    // v8.27 only the tab strip scrolls sideways to show the current tab — scrollIntoView also moved the page a few pixels,
    // which made Back (list → booking → Back) give up restoring the list's place now and then
    const on = $('[aria-current="page"]', tabsEl);
    if (on) { const r = on.getBoundingClientRect(), p = tabsEl.getBoundingClientRect(); if (r.left < p.left || r.right > p.right) tabsEl.scrollLeft += (r.left - p.left) - (p.width - r.width) / 2; }
  }
  // v8.26 the sidebar is redrawn only when its content changed, and it stays where it was scrolled to (no jump to the top)
  function setNav(html) {
    const nav = $('#admNav'), aside = $('#aside');
    if (nav._html === html) return;
    const keep = [nav.scrollTop, aside ? aside.scrollTop : 0];
    nav.innerHTML = html; nav._html = html;
    if (nav.scrollTop !== keep[0]) nav.scrollTop = keep[0];
    if (aside && aside.scrollTop !== keep[1]) aside.scrollTop = keep[1];
  }
  // v7.6 phones: a bottom tab bar (like the owner's reference) for the most used sections; "More" opens the full menu.
  function paintTabBar(mod) {
    let bar = document.getElementById('admTabBar');
    if (!bar) {
      bar = document.createElement('nav'); bar.id = 'admTabBar'; bar.className = 'adm-tabbar'; bar.setAttribute('aria-label', 'Quick sections');
      document.body.appendChild(bar);
      bar.addEventListener('click', (e) => { if (e.target.closest('[data-more]')) { e.preventDefault(); $('#navBtn').click(); } });
    }
    const items = [['dashboard', '#/', 'Home', 'grid', 'overview.view'], ['bookings', '#/bookings', 'Bookings', 'cal', 'bookings.view'], ADM.can('gate_checker_access') ? ['gate', '#/gate', 'Gate', 'qr', 'gate_checker_access'] : ['vouchers', '#/checkin', 'Check-in', 'qr', 'vouchers.checkin'],
      ['payments', '#/payments/verify', 'Payments', 'wallet', 'payments.view']].filter(([, , , , p]) => ADM.can(p)).slice(0, 4);
    const n = (k) => (k === 'bookings' ? badges.bookings : k === 'payments' ? badges.payments : 0) || 0;
    bar.innerHTML = items.map(([key, hsh, l, ic]) => `<a href="${hsh}" class="${mod && mod[0] === key ? 'on' : ''}" ${mod && mod[0] === key ? 'aria-current="page"' : ''}>${svg(ic)}<span>${h(l)}</span>${n(key) ? `<b>${h(String(n(key)))}</b>` : ''}</a>`).join('')
      + (() => { const more = !items.some(([key]) => mod && mod[0] === key); return `<a href="#" data-more aria-haspopup="true" class="${more ? 'on' : ''}" ${more ? 'aria-current="page"' : ''}>${svg('menu')}<span>More</span></a>`; })(); // v7.8: "More" is lit on sections that live in the menu (Customers, …)
    bar.hidden = ADM.counterMode();
  }
  async function refreshBadges() {
    try { badges = await api.get('/api/admin/badges', { keep: true }); paintNav(); } catch { /* offline or signed out */ }
  }

  // ---------------------------------------------------------------- router
  let current = null;
  // v8.3 view lifecycle: pages register cleanups (timers, camera, listeners) that run before the next view renders.
  // v8.26 it is the shared page lifecycle (app.js): leaving a section also drops its data still on the way, so a slow
  // answer for an earlier section can never draw over the one the staff member opened last.
  ADM.onLeave = (fn) => NX7.page.onLeave(fn);
  ADM.every = (fn, ms) => NX7.page.every(fn, ms);
  // ---- v8.26 coming back to the same place (this browser tab only; wiped on sign-out and when permissions change)
  const MEMO_KEY = 'nx7_adm:';
  const memo = {
    get(k) { try { const v = JSON.parse(sessionStorage.getItem(MEMO_KEY + k) || 'null'); return v && Date.now() - v.at < 30 * 60e3 ? v : null; } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(MEMO_KEY + k, JSON.stringify({ ...v, at: Date.now() })); } catch { /* storage off */ } },
  };
  function wipePrivate() { try { Object.keys(sessionStorage).filter((k) => k.startsWith(MEMO_KEY) || /^nx7_(v:|draft)/.test(k)).forEach((k) => sessionStorage.removeItem(k)); } catch { /* storage off */ } }
  ADM.wipePrivate = wipePrivate;
  // lists whose filters, date range and page come back when the section is opened again from the menu
  const MEMO = /^(bookings|payments|payments\/verify|refunds|cancellations|customers|vouchers|recurring|dues|reports\/[\w-]+)$/;
  let navTap = false, pendingY = null;
  // each history entry keeps its scroll place (Back from a booking returns to the same row of the list)
  const saveY = () => { try { history.replaceState({ ...(history.state || {}), admY: Math.round(scrollY) }, ''); } catch { /* sandboxed */ } };
  async function route() {
    NX7.page.leave();
    const raw = location.hash.replace(/^#\/?/, '');
    const [path, query] = raw.split('?');
    const memoKey = path.replace(/\/$/, '');
    const here = locate(location.hash || '#/').mod;
    // from the menu / phone tab bar: the module opens on the tab and filters last used there; from the module tabs:
    // that list opens with its last filters. A list opened any other way (a link, Clear, a bookmark) is shown as asked.
    if (navTap && !query) {
      const mm = navTap === 'mod' ? memo.get('mod:' + here[0]) : null;
      const pm = MEMO.test(memoKey) ? memo.get(memoKey) : null;
      const go = mm && mm.h && norm(mm.h) !== norm(location.hash) ? mm : pm && pm.q ? { h: '#/' + memoKey + '?' + pm.q, y: pm.y } : null;
      if (go) { navTap = false; pendingY = go.y || 0; location.replace(go.h); return; }
    }
    navTap = false;
    if (MEMO.test(memoKey) || here[4].some(([hsh]) => norm(hsh) === norm('#/' + memoKey))) {
      const keepQ = new URLSearchParams(query || ''); keepQ.delete('open'); // a payment pop-up is not reopened later
      const at = '#/' + memoKey + (keepQ.toString() ? '?' + keepQ : '');
      NX7.page.onLeave(() => { const y = Math.round(scrollY); if (MEMO.test(memoKey)) memo.set(memoKey, { q: keepQ.toString(), y }); memo.set('mod:' + here[0], { h: at, y }); });
    }
    const backY = pendingY != null ? pendingY : history.state && history.state.admY != null ? history.state.admY : null; pendingY = null;
    const parts = path.split('/').filter(Boolean);
    // Longest matching page key, rest are params.
    let key = '', params = [];
    for (let i = parts.length; i >= 0; i--) {
      const k = parts.slice(0, i).join('/');
      if (ADM.pages[k]) { key = k; params = parts.slice(i); break; }
      const wild = parts.slice(0, i - 1).join('/') + (i > 1 ? '/' : '') + ':id';
      if (i > 0 && ADM.pages[wild]) { key = wild; params = parts.slice(i - 1); break; }
    }
    if (key === '' && ADM.me && ADM.me.role === 'gate_checker' && ADM.can('gate_checker_access')) { location.replace('#/gate'); return; } // v8.2 Gate Checkers land on their dashboard
    if (key === '' && !ADM.can('overview.view')) { const first = ADM.routes().find((r) => r !== '#/'); if (first) { location.replace(first); return; } }
    const page = ADM.pages[key] || ADM.pages[''];
    const q = new URLSearchParams(query || '');
    current = { page, params, q };
    paintNav();
    $('#aside').classList.remove('on'); $('#asideBack').hidden = true; $('#navBtn').setAttribute('aria-expanded', 'false');
    document.body.classList.remove('adm-nav-open');
    const view = $('#view');
    if (/^sms(\/|$)/.test(key) && !smsOn()) { view.innerHTML = ADM.empty('phone', 'SIM SMS is switched off', 'The SMS inbox and SMS auto-match are hidden while you use Gmail only. Switch SIM SMS on in Notifications → Automated messages when you are ready.') + `<p style="text-align:center"><a class="btn btn-primary" href="#/messaging">Open notification settings</a></p>`; return; }
    if (page.perm && !ADM.can(page.perm)) { view.innerHTML = ADM.empty('lock', 'No access', `Your role (${ADM.me.role_label}) does not include this module. Ask the Super Admin if you need it.`); return; }
    document.title = `${page.title || 'Admin'} · Nexus7 Arena Admin`;
    const silent = route.silent; route.silent = false;
    // v8.28 screens that show slots or bookings re-read quietly within seconds of any booking, cancellation or block
    // made anywhere (website, another staff member, an expired hold) — not while someone is typing or a dialog is open
    if (/^(|calendar|bookings|bookings\/:id|approvals|slots|agent-requests|cancellations)$/.test(key)) NX7.onSlots(() => { if (!ADM.quiet || ADM.quiet()) { route.silent = true; route(); } });
    const scrollY = window.scrollY;
    const body = async () => { await page.render(view, params, q); NX7.counters(view); view.querySelectorAll('.reveal').forEach((e) => e.classList.add('in')); bindTabs(view); };
    // a quiet refresh (Sync, coming back to the tab): the same place, nothing typed is lost
    if (silent) { await NX7.keepInputs(view, () => NX7.load(view, body, { skel: view.innerHTML })); if (Math.abs(window.scrollY - scrollY) > 2) window.scrollTo(0, scrollY); return; }
    if (backY == null && window.scrollY > 0) window.scrollTo(0, 0);
    if (!(await NX7.swap(view, body, { skel: `<div class="skel" style="height:60px;margin-bottom:16px"></div>${NX7.skeleton(3)}` }))) return;
    if (backY) NX7.restoreScroll(backY); else { if (backY === 0 && window.scrollY > 0) window.scrollTo(0, 0); saveY(); } // saveY marks the entry as visited
    view.focus({ preventScroll: true });
  }
  function bindTabs(view) { $$('[data-tabs]', view).forEach((el) => { const ind = document.createElement('span'); ind.className = 'ind'; el.appendChild(ind); requestAnimationFrame(() => NX7.slideTo(el, $('[aria-selected="true"]', el), ind)); }); }
  ADM.reload = () => { refreshBadges(); return route(); };
  ADM.go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

  // ---------------------------------------------------------------- boot
  async function boot() {
    let me;
    try { me = (await api.get('/api/admin/auth/me', { keep: true })).staff; } catch { me = null; }
    if (!me) { location.replace(window.NX7_ADMIN + 'login.html' + location.hash); return; }
    ADM.me = me;
    try { ADM.meta = await api.get('/api/admin/meta', { keep: true }); } catch (e) { if (e.code === 'setup_2fa') { ADM.meta = { activities: [], units: [], today: '' }; } }
    await NX7.info().catch(() => {});
    NX7.paintLogos();
    $('#navBtn').innerHTML = svg('menu'); $('#siteBtn').innerHTML = svg('home'); $('#userBtn').innerHTML = `<span class="adm-avatar">${h(me.full_name[0])}</span>`;
    $('#themeBtn').innerHTML = svg(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon');
    $('#syncBtn').innerHTML = `${svg('refresh')}<span>Sync</span>`;
    $('#admRole').textContent = me.role_label;
    $('#admMe').innerHTML = `<span class="adm-avatar">${h(me.full_name[0])}</span><div><b>${h(me.full_name)}</b><small>${h(me.role_label)}</small></div>`;
    if (['super_admin', 'admin'].includes(me.role) && ADM.can('backup.manage')) {
      $('#exportBtns').innerHTML = `<a class="adm-btn" href="/api/admin/export/database" download title="Download all data as JSON (secrets removed)">${svg('download')}<span>Backup DB</span></a>`;
    }
    // The admin keeps its own theme (light studio by default), separate from the public site's choice.
    $('#themeBtn').addEventListener('click', (ev) => { const th = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; NX7.themeWipe(ev, () => { document.documentElement.dataset.theme = th; try { localStorage.setItem('nx7_admin_theme', th); } catch {} $('#themeBtn').innerHTML = svg(th === 'dark' ? 'sun' : 'moon'); }); });
    const closeNav = () => { $('#aside').classList.remove('on'); $('#asideBack').hidden = true; $('#navBtn').setAttribute('aria-expanded', 'false'); };
    // v8.26 a section chosen from the menu, the phone tab bar or the module tabs: the list comes back as it was left;
    // any in-page link: the place on the current page is noted first (for Back)
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href^="#"]'); if (!a) return;
      saveY();
      if (a.closest('#admNav, #admTabBar')) { navTap = 'mod'; if (a.closest('#admNav')) closeNav(); } else if (a.closest('#modTabs')) navTap = 'tab';
    }, true);
    let syT = 0; addEventListener('scroll', () => { clearTimeout(syT); syT = setTimeout(saveY, 200); }, { passive: true });
    addEventListener('pagehide', saveY);
    // Back after signing out (or into another account) must not show the earlier staff page from the browser cache
    addEventListener('pageshow', (e) => { if (e.persisted) { document.documentElement.style.visibility = 'hidden'; location.reload(); } });
    // a second click while a save is still on its way is ignored (approve, verify, refund, cancel …)
    const busyGuard = (e) => {
      const b = e.target.closest && e.target.closest('button, [type="submit"]'); if (!b || !b.closest('#view, .modal-back, .modal')) return;
      if (NX7.writes.open > 0 || b.dataset.busy) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      const n0 = NX7.writes.started;
      setTimeout(() => { if (NX7.writes.started > n0 && NX7.writes.open) { b.dataset.busy = '1'; b.setAttribute('aria-busy', 'true'); NX7.writes.idle().then(() => { delete b.dataset.busy; b.removeAttribute('aria-busy'); }); } }, 0);
    };
    document.addEventListener('click', busyGuard, true);
    document.addEventListener('submit', (e) => { if (NX7.writes.open > 0 && e.target.closest('#view, .modal-back, .modal')) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    $('#navBtn').addEventListener('click', () => { const on = !$('#aside').classList.contains('on'); $('#aside').classList.toggle('on', on); $('#asideBack').hidden = !on; $('#navBtn').setAttribute('aria-expanded', String(on)); });
    $('#asideBack').addEventListener('click', closeNav);
    $('#userBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      let m = $('.adm-user-menu'); if (m) { m.remove(); return; }
      m = document.createElement('div'); m.className = 'adm-user-menu'; m.setAttribute('role', 'menu');
      m.innerHTML = `<div class="adm-um-head"><b>${h(me.full_name)}</b><small>${h(me.role_label)}</small></div><a href="#/me" role="menuitem">${svg('user')} My profile</a><a href="/" target="_blank" rel="noopener" role="menuitem">${svg('home')} Public website</a><button type="button" data-logout role="menuitem">${svg('logout')} Sign out</button>`;
      document.body.appendChild(m);
      setTimeout(() => document.addEventListener('click', () => m.remove(), { once: true }));
    });
    document.addEventListener('click', async (e) => { if (e.target.closest('[data-logout]')) { e.preventDefault(); NX7.page.leave(); wipePrivate(); $('#view').innerHTML = ''; await api.post('/api/admin/auth/logout').catch(() => {}); location.replace(window.NX7_ADMIN + 'login.html'); } });
    // v8.26 role or permissions changed (or signed out elsewhere): start clean, so no list the role may no longer see stays on screen
    const sigOf = (x) => (x ? [x.id, x.role, [...(x.permissions || [])].sort().join(',')].join('|') : '');
    const checkMe = async () => {
      let m; try { m = (await api.get('/api/admin/auth/me', { keep: true })).staff; } catch (e) { if (e.status !== 401) return true; m = null; }
      if (sigOf(m) === sigOf(ADM.me)) return true;
      NX7.page.leave(); wipePrivate(); document.documentElement.style.visibility = 'hidden';
      if (!m) location.replace(window.NX7_ADMIN + 'login.html'); else location.reload();
      return false;
    };
    // sections whose numbers change on the server while they are open (queues, payments, the dashboard)
    const LIVE = /^(|approvals|payments|payments\/verify|bookings|bookings\/\d+|refunds|dues|cancellations)$/;
    const QUEUES = /^(|approvals|payments\/verify)$/;
    const where = () => location.hash.replace(/^#\/?/, '').split('?')[0].replace(/\/$/, '');
    const quiet = () => !document.querySelector('.modal-back, .adm-user-menu') && !(document.activeElement && document.activeElement.closest('#view') && document.activeElement.matches('input, textarea, select'))
      && !String(window.getSelection ? window.getSelection() : '') && NX7.writes.open === 0;
    ADM.quiet = quiet;
    // Live Dhaka clock. v8.26.8 the same Arena Chrono as the public site header (owner): it is in the page itself
    // (index.html) and its script loads early, so it shows at once; here only the saved colour and Reduce animations apply.
    { const ck = $('#liveClock n7-arena-clock'); if (ck) { ck.setAttribute('accent', NX7.clockColor()); ck.toggleAttribute('reduced-motion', document.documentElement.dataset.motion === 'reduced'); } }
    // Sync: manual button + automatic every 30 s while the tab is visible (badges always; the dashboard re-reads its data).
    const sync = async (manual, list = QUEUES) => {
      const b = $('#syncBtn'); b.classList.add('spin');
      if (!(await checkMe())) return;
      await refreshBadges();
      if (manual || (list.test(where()) && quiet())) { route.silent = !manual; await route(); }
      setTimeout(() => b.classList.remove('spin'), 400);
      if (manual) toast('Data refreshed');
    };
    $('#syncBtn').addEventListener('click', () => sync(true));
    setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.modal-back')) sync(false); }, 30000);
    // back from another browser tab or app: counts, permissions and the open list are read again (quietly)
    let hiddenAt = 0;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { hiddenAt = Date.now(); saveY(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 2000) sync(false, LIVE);
    });
    refreshBadges();
    if (me.must_setup_2fa) location.hash = '#/me';
    addEventListener('hashchange', route);
    route();
  }
  // Page modules (admin-ops/biz/system.js) register after this file loads, so boot on the next tick.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 0)); else setTimeout(boot, 0);
})();
