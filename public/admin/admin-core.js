/* Admin SPA core: session, permission-aware navigation (Blueprint §20.3 A–P), hash router, and shared helpers
   (tables, schema forms, filters, KPI tiles, CSV links, image upload with crop). Every action is checked again
   on the server; hiding a menu item is only convenience. */
(function () {
  'use strict';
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
  ADM.form = ({ title, fields, values = {}, submit, okLabel = 'Save', wide = false, intro = '' }) => NX7.modal({
    title, wide, body: `${intro}<form class="stack" novalidate data-f>${ADM.fields(fields, values)}<p class="form-err" hidden></p></form>`,
    onOpen: (m, done) => $('[data-f]', m).addEventListener('submit', (e) => { e.preventDefault(); $('[data-a="1"]', m)?.click(); }),
    actions: [{ label: 'Cancel', value: null }, { label: okLabel, cls: 'btn-primary', handler: async (m) => { const out = await submit(ADM.read($('[data-f]', m), fields), m); return out === undefined ? true : out; } }],
  });
  ADM.reason = (title, opts = {}) => NX7.askReason(title, opts);
  ADM.confirm = (title, text, ok = 'Confirm', cls = 'btn-primary') => NX7.confirmBox(title, text, ok, cls);

  /** Run an action with toast + reload. */
  ADM.act$ = async (fn, msg = 'Saved') => { try { const out = await fn(); toast(msg); ADM.reload(); return out; } catch (e) { toast(e.message, 'err'); return null; } };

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

  // ---------------------------------------------------------------- navigation (Blueprint §20.3)
  const NAV = [
    ['A. Dashboard', 'chart', [['#/', 'Overview', 'overview.view']]],
    ['B. Booking Management', 'cal', [['#/bookings', 'All bookings', 'bookings.view'], ['#/bookings/new', 'New booking', 'bookings.create'], ['#/calendar', 'Booking calendar', 'calendar.view'],
      ['#/slots', 'Slot management', 'maintenance.manage'], ['#/approvals', 'Booking approval', 'bookings.view'], ['#/bookings?status=history', 'Booking history', 'bookings.view'], ['#/cancellations', 'Cancellations', 'bookings.view']]],
    ['C. Facility Management', 'grid', [['#/facilities', 'Facilities', 'facilities.view'], ['#/resources', 'Resource management', 'facilities.view'], ['#/slots', 'Maintenance schedule', 'facilities.view'], ['#/holidays', 'Holidays & events', 'facilities.view'], ['#/pricing', 'Pricing', 'pricing.view']]],
    ['D. Customer Management', 'users', [['#/customers', 'All customers', 'customers.view'], ['#/customers/guests', 'Guest customers', 'customers.view']]],
    ['E. Payment Management', 'wallet', [['#/payments', 'All payments', 'payments.view'], ['#/payments/verify', 'Payment verification', 'payments.view'], ['#/dues', 'Due payments', 'payments.view'], ['#/refunds', 'Refund management', 'payments.view'], ['#/payment-methods', 'Payment methods', 'payments.view'], ['#/reports/payments', 'Payment reports', 'reports.view']]],
    ['F. Recurring Booking', 'repeat', [['#/recurring', 'Recurring bookings', 'recurring.view'], ['#/recurring/new', 'New recurring', 'recurring.manage'], ['#/reports/recurring', 'Recurring reports', 'reports.view']]],
    ['G. Voucher & Receipt', 'ticket', [['#/vouchers', 'All vouchers', 'vouchers.view'], ['#/approvals', 'Voucher approval', 'bookings.view'], ['#/checkin', 'QR check-in', 'vouchers.checkin']]],
    ['H. Additional Items', 'coffee', [['#/pos', 'POS / sales entry', 'pos.sell'], ['#/items/products', 'Products', 'products.view'], ['#/items/categories', 'Categories', 'products.view'], ['#/items/sales', 'Sales history', 'sales.view'],
      ['#/items/inventory', 'Inventory', 'products.view'], ['#/items/purchases', 'Purchases', 'products.view'], ['#/items/suppliers', 'Suppliers', 'products.view'], ['#/items/shifts', 'Shifts & cash drawer', 'pos.sell'], ['#/reports/sales_daily', 'Sales reports', 'reports.view'], ['#/finance', 'Profit & loss', 'finance.view']]],
    ['I. Tournaments', 'trophy', [['#/tournaments', 'All tournaments', 'tournaments.view'], ['#/tournaments/new', 'Create tournament', 'tournaments.manage']]],
    ['J. Player Community', 'users', [['#/community', 'Player requests', 'community.view'], ['#/community/profiles', 'Player profiles', 'community.view'], ['#/community/ratings', 'Rating & review', 'community.view'], ['#/reviews', 'Booking reviews', 'customers.view']]],
    ['K. Discount & Loyalty', 'percent', [['#/discounts', 'Discounts', 'discounts.view'], ['#/discounts?tab=coupons', 'Coupons', 'discounts.view'], ['#/discounts?tab=loyalty', 'Loyalty points', 'discounts.view'], ['#/discounts?tab=rewards', 'Rewards', 'discounts.view']]],
    ['L. Financial Management', 'cash', [['#/finance', 'Revenue & profit', 'finance.view'], ['#/expenses', 'Expenses', 'expenses.view'], ['#/expenses?tab=revenue', 'Other revenue', 'expenses.view'], ['#/reports/financial', 'Financial reports', 'reports.view']]],
    ['M. Staff & Roles', 'shield', [['#/staff', 'Staff', 'staff.view'], ['#/roles', 'Roles & permissions', 'staff.view'], ['#/staff/activity', 'Staff activity', 'staff.view']]],
    ['N. Notifications', 'bell', [['#/notifications', 'Inbox', 'notifications.view'], ['#/notifications/broadcast', 'Send to customers', 'notifications.manage'], ['#/messaging', 'Automated messages & providers', 'notifications.view']]],
    ['O. Reports & Analytics', 'chart', [['#/reports', 'All reports', 'reports.view']]],
    ['P. Security & Settings', 'settings', [['#/settings', 'General settings', 'settings.view'], ['#/brand', 'Brand (logo & colours)', 'settings.view'], ['#/media', 'Media (all images)', 'settings.view'], ['#/payment-methods', 'Payment settings', 'payments.view'],
      ['#/messaging', 'Notification settings', 'notifications.view'], ['#/sms', 'SMS inbox', 'sms.view'], ['#/sms/settings', 'SMS auto-match', 'sms.view'], ['#/security', 'Security', 'security.manage'], ['#/audit', 'Audit logs', 'audit.view'], ['#/backups', 'Backup & recovery', 'backup.manage']]],
  ];
  function paintNav() {
    const cur = location.hash || '#/';
    $('#aside').innerHTML = `<div class="row nowrap" style="padding:6px 8px 12px"><span class="avatar">${h(ADM.me.full_name[0])}</span><div><b>${h(ADM.me.full_name)}</b><div class="small muted">${h(ADM.me.role_label)}</div></div></div>` +
      NAV.map(([g, ic, items]) => {
        const vis = items.filter(([, , p]) => ADM.can(p));
        if (!vis.length) return '';
        const open = vis.some(([href]) => href === cur || (href !== '#/' && cur.startsWith(href.split('?')[0]) && href.split('?')[0].length > 2));
        return `<details ${open || g.startsWith('A.') ? 'open' : ''}><summary>${svg(ic)} ${h(g)}</summary>${vis.map(([href, l]) => `<a href="${href}" ${href === cur ? 'aria-current="page"' : ''}>${h(l)}</a>`).join('')}</details>`;
      }).join('') + `<details><summary>${svg('user')} My account</summary><a href="#/me">Password & 2FA</a><a href="/" target="_blank">Open website</a><a href="#" data-logout>Log out</a></details>`;
  }

  // ---------------------------------------------------------------- router
  let current = null;
  async function route() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [path, query] = raw.split('?');
    const parts = path.split('/').filter(Boolean);
    // Longest matching page key, rest are params.
    let key = '', params = [];
    for (let i = parts.length; i >= 0; i--) {
      const k = parts.slice(0, i).join('/');
      if (ADM.pages[k]) { key = k; params = parts.slice(i); break; }
      const wild = parts.slice(0, i - 1).join('/') + (i > 1 ? '/' : '') + ':id';
      if (i > 0 && ADM.pages[wild]) { key = wild; params = parts.slice(i - 1); break; }
    }
    const page = ADM.pages[key] || ADM.pages[''];
    const q = new URLSearchParams(query || '');
    current = { page, params, q };
    paintNav();
    $('#aside').classList.remove('on'); $('#asideBack').hidden = true; $('#navBtn').setAttribute('aria-expanded', 'false');
    const view = $('#view');
    if (page.perm && !ADM.can(page.perm)) { view.innerHTML = ADM.empty('lock', 'No access', `Your role (${ADM.me.role_label}) does not include this module. Ask the Super Admin if you need it.`); return; }
    document.title = `${page.title || 'Admin'} · Nexus7 Arena Admin`;
    view.className = 'view'; void view.offsetWidth;
    await NX7.load(view, async () => { await page.render(view, params, q); NX7.counters(view); NX7.reveal(view); bindTabs(view); }, { skel: `<div class="skel" style="height:60px;margin-bottom:16px"></div>${NX7.skeleton(3)}` });
    view.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function bindTabs(view) { $$('[data-tabs]', view).forEach((el) => { const ind = document.createElement('span'); ind.className = 'ind'; el.appendChild(ind); requestAnimationFrame(() => NX7.slideTo(el, $('[aria-selected="true"]', el), ind)); }); }
  ADM.reload = () => route();
  ADM.go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

  // ---------------------------------------------------------------- boot
  async function boot() {
    let me;
    try { me = (await api.get('/api/admin/auth/me')).staff; } catch { me = null; }
    if (!me) { location.replace('/admin/login.html' + location.hash); return; }
    ADM.me = me;
    try { ADM.meta = await api.get('/api/admin/meta'); } catch (e) { if (e.code === 'setup_2fa') { ADM.meta = { activities: [], units: [], today: '' }; } }
    await NX7.info().catch(() => {});
    NX7.paintLogos();
    $('#navBtn').innerHTML = svg('menu'); $('#bell').innerHTML = svg('bell'); $('#themeBtn').innerHTML = svg(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon');
    $('#userBtn').innerHTML = `${svg('user')} <span>${h(me.full_name.split(' ')[0])}</span>`;
    $('#themeBtn').addEventListener('click', NX7.toggleTheme);
    $('#navBtn').addEventListener('click', () => { const on = !$('#aside').classList.contains('on'); $('#aside').classList.toggle('on', on); $('#asideBack').hidden = !on; $('#asideBack').classList.toggle('on', on); $('#navBtn').setAttribute('aria-expanded', String(on)); });
    $('#asideBack').addEventListener('click', () => { $('#aside').classList.remove('on'); $('#asideBack').hidden = true; });
    $('#userBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      let m = $('.adm-user-menu'); if (m) { m.remove(); return; }
      m = document.createElement('div'); m.className = 'card adm-user-menu'; m.setAttribute('role', 'menu');
      m.innerHTML = `<div class="small muted" style="padding:8px 12px">${h(me.full_name)} · ${h(me.role_label)}</div><a href="#/me" role="menuitem">${svg('key')} Password & 2FA</a><a href="/" target="_blank" role="menuitem">${svg('home')} Website</a><button type="button" data-logout role="menuitem">${svg('logout')} Log out</button>`;
      document.body.appendChild(m);
      setTimeout(() => document.addEventListener('click', () => m.remove(), { once: true }));
    });
    document.addEventListener('click', async (e) => { if (e.target.closest('[data-logout]')) { e.preventDefault(); await api.post('/api/admin/auth/logout'); location.href = '/admin/login.html'; } });
    const clock = () => { const d = new Date(Date.now() + OFF * 1000); $('#liveClock').textContent = `Dhaka ${d.toISOString().slice(11, 16)}`; };
    clock(); setInterval(clock, 30000);
    const bell = async () => { try { const n = await api.get('/api/admin/notifications'); $('#bell').innerHTML = svg('bell') + (n.unread ? `<span class="dot">${n.unread > 99 ? '99+' : n.unread}</span>` : ''); } catch { /* ignore */ } };
    if (ADM.can('notifications.view')) { bell(); setInterval(bell, 60000); }
    if (me.must_setup_2fa) location.hash = '#/me';
    addEventListener('hashchange', route);
    route();
  }
  // Page modules (admin-ops/biz/system.js) register after this file loads, so boot on the next tick.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 0)); else setTimeout(boot, 0);
})();
