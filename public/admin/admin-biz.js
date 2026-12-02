/* Admin modules H–L: Additional Items (POS, products, categories, sales, inventory, purchases, suppliers, shifts),
   Tournaments, Player Community, Discount & Loyalty, Financial Management. */
(function () {
  'use strict';
  const { h, $, $$, api, svg, money, num, toast, actIcon } = NX7;
  const A = window.ADM;
  const ICON = { coffee: 'coffee', juice: 'juice', drink: 'drink', snack: 'snack', food: 'food', box: 'box' };

  // =============================================================== H. POS / sales entry
  // Counter orders (v5.9): big photo tiles in two sections, a clear order list, "Take order" and today's orders with
  // "Cancel". Made for the Counter Staff role, which can do nothing else.
  A.page('orders', { title: 'Counter orders', perm: 'pos.sell', async render(v) {
    const [d, o] = await Promise.all([api.get('/api/admin/pos'), api.get('/api/admin/orders')]);
    if (!d.shift) {
      v.innerHTML = A.head('Counter orders', 'Start your shift to take orders.') + `<form class="card stack co-start" id="os" novalidate><span class="co-start-ic">${svg('coffee')}</span><h2 style="margin:0">Start my shift</h2>
        <p class="muted" style="margin:0">Count the cash in the drawer (0 if empty), then start.</p><div class="field"><label for="oc">Cash in drawer now (৳)</label><input id="oc" name="opening_cash" type="number" min="0" value="0" inputmode="numeric"></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">${svg('bolt')} Start shift</button><p class="form-err" hidden></p></form>`;
      NX7.bindForm($('#os'), async (f) => { await api.post('/api/admin/pos/shift/open', { opening_cash: +f.opening_cash || 0 }); toast('Shift started'); A.reload(); });
      return;
    }
    const cart = new Map();
    const secOf = (p) => (d.categories.find((c) => c.id === p.category_id)?.section === 'gear' ? 'gear' : 'food');
    let sec = sessionStorage.getItem('nx7_co_sec') === 'gear' ? 'gear' : 'food';
    const open = o.orders.filter((x) => x.status !== 'void');
    const hr = new Date().getHours(), hello = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    const done = o.orders.filter((x) => x.status !== 'void'), cancelled = o.orders.length - done.length, todayTotal = done.reduce((a, x) => a + x.total, 0);
    const cash = done.filter((x) => x.method === 'cash').reduce((a, x) => a + x.total, 0);
    v.innerHTML = `<header class="co-hello"><h1>${hello}, ${h(A.me.full_name.replace(/^SAMPLE\s+/i, '').split(' ')[0])}</h1><p class="muted">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} · Shift #${d.shift.id} open since ${A.dt(d.shift.opened_at).split(' ').slice(-2).join(' ')}</p></header>
      <section class="co-sum" aria-label="Today at the counter"><div class="co-sum-main"><small>Today's sales</small><b class="num" data-count="${todayTotal}" data-money="1">${money(todayTotal)}</b>
        <div class="co-sum-stats"><span><b class="num">${done.length}</b> order${done.length === 1 ? "" : "s"}</span><span><b class="num">${money(cash)}</b> cash</span><span><b class="num">${cancelled}</b> cancelled</span></div></div>
        <div class="co-sum-acts"><button type="button" class="co-act" data-go="menu"><span>${svg('plus')}</span>New order</button><button type="button" class="co-act" data-go="list"><span>${svg('receipt')}</span>Orders</button><a class="co-act" href="#/items/shifts"><span>${svg('lock')}</span>Close shift</a></div></section>
      <div class="co" id="coMenu"><section class="co-menu"><div class="co-tabs" role="tablist" aria-label="Menu">${[['food', 'coffee', 'Food & Drinks'], ['gear', 'trophy', 'Sports Gear']].map(([k, ic, l]) => `<button type="button" role="tab" data-sec="${k}" aria-selected="${k === sec}" class="${k === sec ? 'on' : ''}">${svg(ic)} ${l}</button>`).join('')}</div>
        <input class="input" id="coq" type="search" placeholder="Search item" aria-label="Search item"><div class="co-grid" id="cog"></div></section>
        <aside class="co-cart card" id="coc" aria-label="Current order"></aside></div>
      <section class="co-today" id="coToday"><div class="row between"><h2 style="font-size:var(--fs-h3);margin:0">Today's orders</h2><button class="btn btn-sm btn-glass" type="button" id="coRef">${svg('refresh')} Refresh</button></div><div class="co-list" id="col"></div></section>`;
    let q = '';
    const paintGrid = () => {
      const list = d.products.filter((p) => secOf(p) === sec && (!q || p.name_en.toLowerCase().includes(q)));
      $('#cog').innerHTML = list.length ? list.map((p) => { const out = (p.track_stock && p.stock_qty <= 0) || p.status === 'unavailable' || !p.selling_price; const n = cart.get(p.id)?.qty || 0;
        return `<button type="button" class="co-item" data-p="${p.id}" ${out ? 'disabled' : ''}>${p.image ? `<img src="${h(p.image)}" alt="" loading="lazy">` : `<span class="co-art">${svg('box')}</span>`}
          ${n ? `<span class="co-n">${n}</span>` : ''}<span class="co-tx"><b>${h(p.name_en)}</b><span class="num">${money(p.selling_price)}</span>${!p.selling_price ? '<small>Set price in Products</small>' : out ? '<small>Sold out</small>' : ''}</span></button>`; }).join('') : A.empty('search', 'No items here');
    };
    const paintCart = () => {
      const lines = [...cart.values()], total = lines.reduce((a, l) => a + l.p.selling_price * l.qty, 0);
      $('#coc').innerHTML = `<h2 class="co-cart-h">${svg('receipt')} New order</h2>${lines.length ? `<div class="co-lines">${lines.map((l) => `<div class="co-line"><div><b>${h(l.p.name_en)}</b><div class="small muted num">${money(l.p.selling_price)} each</div></div>
          <div class="stepper"><button type="button" data-m="${l.p.id}" aria-label="One less">−</button><output>${l.qty}</output><button type="button" data-pl="${l.p.id}" aria-label="One more">+</button></div></div>`).join('')}</div>` : '<p class="muted co-empty">Tap items on the left to add them.</p>'}
        <div class="field"><label for="con">Name or table (optional)</label><input id="con" class="input" placeholder="e.g. Table 3, Rahim"></div>
        <div class="field"><label for="com">Paid by</label><div class="co-pay" id="com">${d.methods.map((m, i) => `<button type="button" data-pm="${m.code}" class="${i === 0 ? 'on' : ''}" aria-pressed="${i === 0}">${h(m.name_en)}</button>`).join('')}</div></div>
        <div class="field" id="cotF" hidden><label for="cot">TrxID</label><input id="cot" class="input" autocomplete="off"></div>
        <div class="co-total"><span>Total</span><b class="num">${money(total)}</b></div>
        <button class="btn btn-primary btn-lg btn-block" type="button" id="coTake" ${lines.length ? '' : 'disabled'}>${svg('check')} Take order</button>${lines.length ? '<button class="btn btn-glass btn-block" type="button" id="coClr">Clear</button>' : ''}`;
    };
    const paintList = (orders) => {
      $('#col').innerHTML = orders.length ? orders.map((x) => `<article class="co-order card ${x.status === 'void' ? 'void' : ''}"><div class="row between"><b class="num">${h(x.invoice_no)}</b>${x.status === 'void' ? A.badge('cancelled', 'Cancelled') : A.badge('completed', 'Done')}</div>
        <p class="small muted" style="margin:4px 0">${A.dt(x.created_at)}${x.customer_name ? ' · ' + h(x.customer_name) : ''} · ${h(A.label(x.method))}</p>
        <p style="margin:0">${x.items.map((i) => `${h(i.name)} × ${i.qty}`).join(', ')}</p>${x.void_reason ? `<p class="small muted" style="margin:4px 0 0">Reason: ${h(x.void_reason)}</p>` : ''}
        <div class="row between" style="margin-top:8px"><b class="num">${money(x.total)}</b>${x.can_cancel ? `<button class="btn btn-sm btn-danger" type="button" data-cx="${x.id}">${svg('x')} Cancel order</button>` : ''}</div></article>`).join('')
        : A.empty('receipt', 'No orders yet today');
    };
    const method = () => $('#com .on')?.dataset.pm || 'cash';
    $('#coc').addEventListener('click', async (e) => {
      const m = e.target.closest('[data-m]'), pl = e.target.closest('[data-pl]'), pm = e.target.closest('[data-pm]');
      if (pm) { $$('#com [data-pm]').forEach((b) => { b.classList.toggle('on', b === pm); b.setAttribute('aria-pressed', String(b === pm)); }); $('#cotF').hidden = pm.dataset.pm === 'cash'; return; }
      if (m || pl) { const l = cart.get(+(m || pl).dataset[m ? 'm' : 'pl']); if (pl && l.p.track_stock && l.qty >= l.p.stock_qty) return toast('Not enough stock', 'err'); l.qty += m ? -1 : 1; if (l.qty <= 0) cart.delete(l.p.id); paintCart(); paintGrid(); return; }
      if (e.target.closest('#coClr')) { cart.clear(); paintCart(); paintGrid(); return; }
      const take = e.target.closest('#coTake'); if (!take) return;
      take.classList.add('is-loading'); take.disabled = true;
      try {
        const out = await api.post('/api/admin/pos/sell', { items: [...cart.values()].map((l) => ({ product_id: l.p.id, qty: l.qty })), method: method(), trx_id: $('#cot')?.value || '', customer_name: $('#con').value });
        toast(`Order ${out.sale.invoice_no} taken · ${money(out.sale.total)}`); NX7.confetti(); cart.clear(); A.reload();
      } catch (err) { toast(err.message, 'err'); take.classList.remove('is-loading'); take.disabled = false; }
    });
    $('#cog').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (!b) return; const p = d.products.find((x) => x.id === +b.dataset.p); const l = cart.get(p.id) || { p, qty: 0 }; if (p.track_stock && l.qty >= p.stock_qty) return toast('Not enough stock', 'err'); l.qty++; cart.set(p.id, l); paintCart(); paintGrid(); });
    $$('[data-sec]', v).forEach((b) => b.addEventListener('click', () => { sec = b.dataset.sec; try { sessionStorage.setItem('nx7_co_sec', sec); } catch { /* private mode */ } $$('[data-sec]', v).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', String(x === b)); }); paintGrid(); }));
    $('#coq').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); paintGrid(); });
    $('#col').addEventListener('click', async (e) => { const b = e.target.closest('[data-cx]'); if (!b) return; const r = await A.reason('Cancel this order?', { text: 'Write why (e.g. customer changed mind). The items go back to stock.', cls: 'btn-danger' }); if (r) A.act$(() => api.post(`/api/admin/orders/${b.dataset.cx}/cancel`, { reason: r }), 'Order cancelled'); });
    $('#coRef').addEventListener('click', () => A.reload());
    $$('[data-go]', v).forEach((b) => b.addEventListener('click', () => { const el = b.dataset.go === 'list' ? $('.co-today') : $('#coMenu'); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); if (b.dataset.go === 'menu') $('#coq').focus({ preventScroll: true }); }));
    if (new URLSearchParams(location.hash.split('?')[1] || '').get('view') === 'list') requestAnimationFrame(() => $('.co-today').scrollIntoView({ block: 'start' }));
    paintGrid(); paintCart(); paintList(o.orders);
  } });
  A.page('pos', { title: 'POS', perm: 'pos.sell', async render(v) {
    const d = await api.get('/api/admin/pos');
    const cart = new Map();
    const posState = { member: null, mobile: '' };
    let cat = 0, q = '';
    if (!d.shift) {
      v.innerHTML = A.head('POS · sales entry', 'Open your shift first: count the cash in the drawer.') + `<form class="card stack" id="os" style="max-width:480px" novalidate><div class="ico-circle" style="width:60px;height:60px">${svg('cash')}</div><h2 style="font-size:var(--fs-h3);margin:0">Open shift</h2>
        <div class="field"><label for="oc">Opening cash in drawer (৳)</label><input id="oc" name="opening_cash" type="number" min="0" value="0" required></div><button class="btn btn-primary btn-lg" type="submit">${svg('bolt')} Open shift</button><p class="form-err" hidden></p></form>`;
      NX7.bindForm($('#os'), async (f) => { await api.post('/api/admin/pos/shift/open', { opening_cash: +f.opening_cash }); toast('Shift opened'); A.reload(); });
      return;
    }
    const sh = d.shift;
    v.innerHTML = A.head('POS · sales entry', `Shift #${sh.id} opened ${A.dt(sh.opened_at)} · ${sh.sales_count} sale(s) · expected cash ${money(sh.expected)}`, `<button class="btn btn-glass" type="button" id="closeSh">${svg('lock')} Close shift</button><a class="btn btn-glass" href="#/items/sales">${svg('receipt')} Sales</a>`) +
      `<div class="pos"><div class="stack"><div class="toolbar"><input class="input" id="pq" type="search" placeholder="Search products" aria-label="Search products"></div><div class="row" id="pc"></div><div class="pos-grid" id="pg"></div></div>
      <aside class="card summary stack-sm" id="cart"></aside></div>`;
    const paintCats = () => { $('#pc').innerHTML = [[0, 'All'], ...d.categories.map((c) => [c.id, c.name_en])].map(([id, n]) => `<button type="button" class="chip ${id === cat ? 'on' : ''}" data-c="${id}">${h(n)}</button>`).join(''); };
    const paintGrid = () => {
      const list = d.products.filter((p) => (!cat || p.category_id === cat) && (!q || p.name_en.toLowerCase().includes(q)));
      $('#pg').innerHTML = list.map((p) => { const out = (p.track_stock && p.stock_qty <= 0) || !p.selling_price; const cid = d.categories.find((c) => c.id === p.category_id);
        return `<button type="button" class="pos-item" data-p="${p.id}" ${out || p.status === 'unavailable' ? 'disabled' : ''}>${p.image ? `<img src="${h(p.image)}" alt="">` : `<span class="pi-art">${svg(ICON[cid && cid.icon] || 'box')}</span>`}<b>${h(p.name_en)}</b><span class="row between"><span class="num">${money(p.selling_price)}</span><small class="muted">${p.track_stock ? `${p.stock_qty} ${h(p.unit)}` : '∞'}</small></span></button>`; }).join('') || A.empty('coffee', 'No products', 'Add products first.', A.can('products.edit') ? '<a class="btn btn-primary" href="#/items/products">Products</a>' : '');
    };
    const paintCart = () => {
      const lines = [...cart.values()];
      const sub = lines.reduce((a, l) => a + l.p.selling_price * l.qty, 0);
      $('#cart').innerHTML = `<h2 class="cart-h">${svg('receipt')} Cart</h2>${lines.length ? lines.map((l) => `<div class="cart-line"><div><b>${h(l.p.name_en)}</b><div class="small muted">${money(l.p.selling_price)} × ${l.qty}</div></div><div class="stepper"><button type="button" data-m="${l.p.id}">−</button><output>${l.qty}</output><button type="button" data-pl="${l.p.id}">+</button></div><b class="num">${money(l.p.selling_price * l.qty)}</b></div>`).join('') : '<p class="muted">Tap products to add them.</p>'}
        <div class="sum-row"><span>Subtotal</span><span class="num">${money(sub)}</span></div><div class="field"><label for="dc">Discount (৳)</label><input id="dc" type="number" min="0" value="0"></div>
        <div class="field"><label for="pm">Payment method</label><select id="pm" class="input">${d.methods.map((m) => `<option value="${m.code}">${h(m.name_en)}</option>`).join('')}</select></div><div class="field" id="trxF" hidden><label for="tx">TrxID</label><input id="tx" class="input"></div>
        <div class="field"><label for="cmb">Member mobile (optional — earns / redeems points)</label><div class="row nowrap"><input id="cmb" class="input" inputmode="tel" placeholder="01XXXXXXXXX" value="${h(posState.mobile || '')}"><button class="btn btn-sm" type="button" id="findM">Find</button></div><div class="small muted" id="mInfo">${posState.member ? `${h(posState.member.full_name)} · ${h(posState.member.tier)} · <b class="num">${num(posState.member.points)}</b> pts` : ''}</div></div>
        <div class="field" id="rdF" ${posState.member && posState.member.points > 0 ? '' : 'hidden'}><label for="rdp">Redeem points (1 pt = ৳${posState.member ? posState.member.point_value : 1})</label><input id="rdp" type="number" min="0" max="${posState.member ? posState.member.points : 0}" value="0" class="input"></div>
        <div class="field"><label for="cn">Walk-in name (optional)</label><input id="cn" class="input" value="${h(posState.member ? posState.member.full_name : '')}"></div>
        <div class="sum-row total"><span>Total</span><b id="tot" class="num">${money(sub)}</b></div>
        <div class="field" id="tdF"><label for="td">Cash tendered (৳)</label><input id="td" type="number" min="0" class="input" placeholder="Optional"><div class="small" id="chg"></div></div><button class="btn btn-primary btn-lg btn-block" type="button" id="sell" ${lines.length ? '' : 'disabled'}>${svg('check')} Complete sale</button>${lines.length ? '<button class="btn btn-ghost btn-block" type="button" id="clr">Clear</button>' : ''}`;
      const pv = () => (posState.member ? posState.member.point_value : 1);
      const totalNow = () => { const afterDisc = Math.max(0, sub - (+$('#dc').value || 0)); const rd = Math.min(+($('#rdp') || {}).value || 0, posState.member ? posState.member.points : 0, Math.floor(afterDisc / pv())); return afterDisc - rd * pv(); };
      const upd = () => {
        const t = totalNow(); $('#tot').textContent = money(t); $('#trxF').hidden = $('#pm').value === 'cash'; $('#tdF').hidden = $('#pm').value !== 'cash';
        const td = +$('#td').value || 0; $('#chg').innerHTML = td ? (td >= t ? `Change: <b class="num">${money(td - t)}</b>` : `<span style="color:var(--bad)">Short by ${money(t - td)}</span>`) : '';
      };
      ['#dc', '#td', '#rdp'].forEach((sel) => $(sel)?.addEventListener('input', upd)); $('#pm').addEventListener('change', upd); upd();
      $('#findM').addEventListener('click', async () => {
        posState.mobile = $('#cmb').value.trim();
        try { const r = await api.get('/api/admin/pos/member?mobile=' + encodeURIComponent(posState.mobile)); posState.member = r.member; if (!r.member) toast('No registered member with that mobile', 'err'); paintCart(); } catch (err) { toast(err.message, 'err'); }
      });
      $('#clr')?.addEventListener('click', () => { cart.clear(); paintCart(); });
      $('#sell')?.addEventListener('click', async (e) => {
        const b = e.currentTarget; b.classList.add('is-loading'); b.disabled = true;
        try {
          const out = await api.post('/api/admin/pos/sell', { items: lines.map((l) => ({ product_id: l.p.id, qty: l.qty })), discount: +$('#dc').value || 0, method: $('#pm').value, trx_id: $('#tx').value, customer_name: $('#cn').value, customer_mobile: $('#cmb').value, redeem_points: +($('#rdp') || {}).value || 0, cash_tendered: $('#pm').value === 'cash' && $('#td').value ? +$('#td').value : undefined });
          const change = out.sale.cash_tendered != null ? out.sale.cash_tendered - out.sale.total : null;
          posState.member = null; posState.mobile = '';
          NX7.confetti(); toast(`Sale ${out.sale.invoice_no} saved`);
          NX7.modal({ title: 'Sale complete', body: `<p>Invoice <b class="num">${h(out.sale.invoice_no)}</b> · ${money(out.sale.total)}</p>${change != null ? `<p>Change to give: <b class="num">${money(change)}</b></p>` : ''}${out.sale.loyalty_points_earned ? `<p class="small muted">Member earned ${out.sale.loyalty_points_earned} pts${out.sale.loyalty_points_used ? ` and used ${out.sale.loyalty_points_used} pts` : ''}.</p>` : ''}`, actions: [{ label: 'Close', value: null }, { label: 'Print invoice', cls: 'btn-primary', handler: () => { window.open(`/api/admin/items/sales/${out.sale.id}/invoice`, '_blank'); } }] });
          A.reload();
        } catch (err) { toast(err.message, 'err'); b.classList.remove('is-loading'); b.disabled = false; }
      });
    };
    $('#pc').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) { cat = +b.dataset.c; paintCats(); paintGrid(); } });
    $('#pq').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); paintGrid(); });
    $('#pg').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (!b) return; const p = d.products.find((x) => x.id === +b.dataset.p); const l = cart.get(p.id) || { p, qty: 0 }; if (p.track_stock && l.qty >= p.stock_qty) return toast('Not enough stock', 'err'); l.qty++; cart.set(p.id, l); paintCart(); });
    $('#cart').addEventListener('click', (e) => { const m = e.target.closest('[data-m]'), pl = e.target.closest('[data-pl]'); if (m) { const l = cart.get(+m.dataset.m); l.qty--; if (l.qty <= 0) cart.delete(l.p.id); paintCart(); } if (pl) { const l = cart.get(+pl.dataset.pl); if (l.p.track_stock && l.qty >= l.p.stock_qty) return toast('Not enough stock', 'err'); l.qty++; paintCart(); } });
    $('#closeSh').addEventListener('click', () => A.form({ title: 'Close shift & hand over', intro: `<p class="note">${svg('info')} Expected cash: opening ${money(sh.opening_cash)} + cash sales ${money(sh.cash_sales)} + cash booking payments ${money(sh.cash_payments)} = <b>${money(sh.expected)}</b>.</p>`,
      fields: [{ name: 'counted_cash', label: 'Cash counted in drawer (৳)', type: 'money', required: true }, { name: 'handed_to', label: 'Handed over to' }, { name: 'note', label: 'Note', full: true }],
      submit: async (f) => { const out = await api.post('/api/admin/pos/shift/close', f); toast(out.shift.difference ? `Closed · difference ${money(out.shift.difference)}` : 'Shift closed · drawer matches'); A.reload(); } }));
    paintCats(); paintGrid(); paintCart();
  } });

  // ---- Products
  A.page('items/products', { title: 'Products', perm: 'products.view', async render(v, p, q) {
    const [d, c] = await Promise.all([api.get('/api/admin/items/products?' + new URLSearchParams({ q: q.get('q') || '', category_id: q.get('category_id') || '', status: q.get('status') || '' })), api.get('/api/admin/items/categories')]);
    const can = A.can('products.edit');
    v.innerHTML = A.head('Menu & products', 'Everything here appears on the website Shop page and in the POS. Add new items any time; edit names, prices, photos and descriptions.', `${A.csv('stock')}${can && d.products.some((x) => x.is_sample) ? `<button class="btn btn-glass" type="button" id="rmSample">${svg('x')} Remove SAMPLE items</button>` : ''}${can ? `<button class="btn btn-primary" type="button" id="add">${svg('plus')} Add menu item</button>` : ''}`) +
      `<form class="toolbar" id="flt"><input class="input" name="q" value="${h(q.get('q') || '')}" placeholder="Search" aria-label="Search"><select class="input" name="category_id" aria-label="Category"><option value="">All categories</option>${c.categories.map((x) => `<option value="${x.id}" ${+q.get('category_id') === x.id ? 'selected' : ''}>${h(x.name_en)}</option>`).join('')}</select><select class="input" name="status" aria-label="Status"><option value="">Any</option>${['available', 'unavailable', 'hidden', 'low'].map((s) => `<option value="${s}" ${q.get('status') === s ? 'selected' : ''}>${A.label(s === 'low' ? 'low / sold out' : s)}</option>`).join('')}</select><button class="btn btn-glass" type="submit">${svg('filter')}</button></form>
      <div class="card pad-sm">${A.table([['Product', (x) => `<div class="row nowrap">${x.image ? `<img src="${h(x.image)}" alt="" width="44" height="44" style="border-radius:10px;object-fit:cover">` : `<span class="ico-circle">${svg('box')}</span>`}<div><b>${h(x.name_en)}</b> ${A.sample(x.is_sample)}<div class="small muted">${h(x.name_bn || '')} ${x.sku ? '· ' + h(x.sku) : ''}</div><div class="prod-desc small">${x.description_en ? h(x.description_en) : '<span class="muted">No description yet</span>'}${can ? ` <button class="link-btn" type="button" data-desc="${x.id}">${svg('edit')} Edit description</button>` : ''}</div></div></div>`], ['Category', (x) => h(x.category_en || '—')], ['Buy / sell', (x) => `${money(x.purchase_price)} / <b>${money(x.selling_price)}</b><div class="small muted">margin ${money(x.margin)}</div>`],
        ['Stock', (x) => (x.track_stock ? `<b>${x.stock_qty}</b> ${h(x.unit)}` : 'Not tracked')], ['Website', (x) => `${A.badge(x.availability)} ${x.status !== 'available' ? A.badge(x.status) : ''} ${x.featured ? A.badge('active', 'Featured') : ''}`],
        ['', (x) => (A.can('inventory.manage') && x.track_stock ? `<button class="btn btn-sm" type="button" data-stk="${x.id}" data-q="10" title="Restock +10">+10</button> <button class="btn btn-sm" type="button" data-stk="${x.id}" data-q="-1" title="Write off 1 damaged">−1</button> ` : '')
          + (can ? `<button class="btn btn-sm" type="button" data-vis="${x.id}" title="${x.status === 'hidden' ? 'Show on website' : 'Hide from website'}">${svg(x.status === 'hidden' ? 'eye' : 'eyeoff')}</button> ` : '') + (can ? `<button class="btn btn-sm btn-glass" type="button" data-e="${x.id}">Edit</button> <button class="btn btn-sm btn-glass" type="button" data-img="${x.id}">${svg('image')}</button> <button class="btn btn-sm btn-danger" type="button" data-del="${x.id}">${svg('trash')}</button>` : ''), { cls: 'actions' }]], d.products, { empty: A.empty('box', 'No products', 'Add coffee, juice, drinks, snacks…') })}</div>`;
    const fields = (x = {}) => [{ name: 'name_en', label: 'Product name (English)', value: x.name_en, required: true }, { name: 'name_bn', label: 'Name (Bangla)', value: x.name_bn }, { name: 'sku', label: 'SKU (optional)', value: x.sku },
      { name: 'category_id', label: 'Category', type: 'select', options: [['', '—'], ...c.categories.map((k) => [k.id, k.name_en])], value: x.category_id || '' }, { name: 'purchase_price', label: 'Purchase price (৳)', type: 'money', value: x.purchase_price ?? 0 }, { name: 'selling_price', label: 'Selling price (৳)', type: 'money', value: x.selling_price ?? '', required: true },
      { name: 'unit', label: 'Unit', value: x.unit || 'pcs' }, { name: 'low_stock_level', label: 'Low stock alert at', type: 'number', value: x.low_stock_level ?? 5 }, ...(x.id ? [] : [{ name: 'opening_stock', label: 'Opening stock', type: 'number', value: 0 }]),
      { name: 'status', label: 'Status', type: 'select', options: [['available', 'Available'], ['unavailable', 'Temporarily unavailable'], ['hidden', 'Hidden from website']], value: x.status || 'available' },
      { name: 'track_stock', label: 'Track stock', type: 'checkbox', value: x.track_stock ?? true }, { name: 'featured', label: 'Featured on home page', type: 'checkbox', value: !!x.featured },
      { name: 'description_en', label: 'Description (English)', type: 'textarea', full: true, value: x.description_en }, { name: 'description_bn', label: 'Description (Bangla)', type: 'textarea', full: true, value: x.description_bn }];
    const save = (x) => A.form({ title: x ? 'Edit menu item' : 'Add menu item', wide: true, fields: fields(x || {}), submit: async (f) => {
      if (x) { await api.patch('/api/admin/items/products/' + x.id, { ...f, category_id: f.category_id || null, image: x.image }); toast('Saved'); return A.reload(); }
      const r = await api.post('/api/admin/items/products', { ...f, category_id: f.category_id || null });
      toast('Item added');
      // New item: offer the photo straight away (can be skipped and added later with the image button).
      const id = r.product?.id;
      if (id) setTimeout(async () => { await A.pickImage({ title: `Photo for ${f.name_en}`, aspect: '1:1', url: `/api/admin/items/products/${id}/image` }); A.reload(); }, 50);
      else A.reload();
    } });
    // Description only: quick edit from the list (English + Bangla), shown on the website Shop page.
    $$('[data-desc]', v).forEach((b) => b.addEventListener('click', () => {
      const x = d.products.find((y) => y.id === +b.dataset.desc);
      A.form({ title: `Description · ${x.name_en}`, intro: '<p class="small muted">Shown under the item on the website Shop page. Keep it short: one or two lines.</p>',
        fields: [{ name: 'description_en', label: 'Description (English)', type: 'textarea', full: true, value: x.description_en }, { name: 'description_bn', label: 'Description (Bangla)', type: 'textarea', full: true, value: x.description_bn }],
        submit: async (f) => { await api.patch('/api/admin/items/products/' + x.id, { ...x, category_id: x.category_id || null, ...f }); toast('Description saved'); A.reload(); } });
    }));
    $('#rmSample')?.addEventListener('click', async () => { if (await A.confirm('Remove all SAMPLE items?', 'The demo items marked SAMPLE disappear from the shop and the POS. Your own items stay. Past sales keep their history.', 'Remove', 'btn-danger')) A.act$(() => api.post('/api/admin/items/products/remove-sample'), 'SAMPLE items removed'); });
    $('#add')?.addEventListener('click', () => save(null));
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/items/products?' + new URLSearchParams(new FormData(e.target))); });
    $$('[data-e]', v).forEach((b) => b.addEventListener('click', () => save(d.products.find((x) => x.id === +b.dataset.e))));
    $$('[data-img]', v).forEach((b) => b.addEventListener('click', async () => { const out = await A.pickImage({ title: 'Product image', aspect: '1:1', url: `/api/admin/items/products/${b.dataset.img}/image` }); if (out) { toast('Image saved'); A.reload(); } }));
    $$('[data-del]', v).forEach((b) => b.addEventListener('click', async () => { if (await A.confirm('Delete product?', 'It disappears from the shop and POS. Sales history is kept.', 'Delete', 'btn-danger')) A.act$(() => api.del('/api/admin/items/products/' + b.dataset.del), 'Deleted'); }));
    // Quick stock & visibility (AI Studio admin).
    $$('[data-stk]', v).forEach((b) => b.addEventListener('click', () => {
      const q10 = +b.dataset.q;
      A.act$(() => api.post('/api/admin/items/inventory/adjust', q10 > 0 ? { product_id: +b.dataset.stk, kind: 'adjust', qty: q10, note: 'Quick restock +10' } : { product_id: +b.dataset.stk, kind: 'damage', qty: 1, note: 'Damaged / written off' }), q10 > 0 ? 'Restocked +10' : 'Written off 1');
    }));
    $$('[data-vis]', v).forEach((b) => b.addEventListener('click', () => {
      const x = d.products.find((y) => y.id === +b.dataset.vis);
      A.act$(() => api.patch('/api/admin/items/products/' + x.id, { ...x, category_id: x.category_id || '', status: x.status === 'hidden' ? 'available' : 'hidden' }), x.status === 'hidden' ? 'Shown on website' : 'Hidden from website');
    }));
  } });

  A.page('items/categories', { title: 'Categories', perm: 'products.view', async render(v) {
    const d = await api.get('/api/admin/items/categories');
    const can = A.can('products.edit');
    const fields = (x = {}) => [{ name: 'name_en', label: 'Name (English)', value: x.name_en, required: true }, { name: 'name_bn', label: 'Name (Bangla)', value: x.name_bn }, { name: 'section', label: 'Shop section', type: 'select', options: [['food', 'Food & Drinks'], ['gear', 'Sports Gear']], value: x.section || 'food' }, { name: 'icon', label: 'Icon', type: 'select', options: Object.keys(ICON).map((k) => [k, A.label(k)]), value: x.icon || 'box' }, { name: 'sort', label: 'Order', type: 'number', value: x.sort ?? 0 }, { name: 'active', label: 'Active', type: 'checkbox', value: x.active ?? true }];
    v.innerHTML = A.head('Category management', 'Each category belongs to a shop section: Food & Drinks or Sports Gear. Add your own.', can ? `<button class="btn btn-primary" type="button" id="add">${svg('plus')} Add category</button>` : '') + `<div class="grid g3">${d.categories.map((c) => `<div class="card stack-sm"><div class="row between"><span class="row nowrap"><span class="ico-circle">${svg(ICON[c.icon] || 'box')}</span><b>${h(c.name_en)}</b></span>${A.badge(c.active ? 'active' : 'disabled')}</div><p class="small muted" style="margin:0">${h(c.name_bn || '')} · ${c.section === 'gear' ? 'Sports Gear' : 'Food & Drinks'} · ${c.products} product(s)</p>${can ? `<div class="row"><button class="btn btn-sm btn-glass" type="button" data-e="${c.id}">Edit</button><button class="btn btn-sm btn-danger" type="button" data-del="${c.id}">Delete</button></div>` : ''}</div>`).join('')}</div>`;
    $('#add')?.addEventListener('click', () => A.form({ title: 'Add category', fields: fields(), submit: async (f) => { await api.post('/api/admin/items/categories', f); toast('Saved'); A.reload(); } }));
    $$('[data-e]', v).forEach((b) => b.addEventListener('click', () => { const c = d.categories.find((x) => x.id === +b.dataset.e); A.form({ title: 'Edit category', fields: fields(c), submit: async (f) => { await api.patch('/api/admin/items/categories/' + c.id, f); toast('Saved'); A.reload(); } }); }));
    $$('[data-del]', v).forEach((b) => b.addEventListener('click', async () => { if (await A.confirm('Delete category?', 'Only empty categories can be deleted.', 'Delete', 'btn-danger')) A.act$(() => api.del('/api/admin/items/categories/' + b.dataset.del), 'Deleted'); }));
  } });

  A.page('items/sales', { title: 'Sales history', perm: 'sales.view', async render(v, p, q) {
    const from = q.get('from') || A.addDays(A.today(), -6), to = q.get('to') || A.today();
    const d = await api.get(`/api/admin/items/sales?from=${from}&to=${to}&status=${q.get('status') || ''}`);
    const done = d.sales.filter((s) => s.status === 'completed');
    v.innerHTML = A.head('Sales history', 'Every POS sale with its invoice. Voiding returns the stock and is audited; sales are never deleted.', A.csv('sales_daily', from, to)) +
      `<form class="toolbar" id="flt"><input class="input" type="date" name="from" value="${from}" aria-label="From"><input class="input" type="date" name="to" value="${to}" aria-label="To"><select class="input" name="status" aria-label="Status"><option value="">All</option><option value="completed" ${q.get('status') === 'completed' ? 'selected' : ''}>Completed</option><option value="void" ${q.get('status') === 'void' ? 'selected' : ''}>Void</option></select><button class="btn btn-glass" type="submit">${svg('filter')}</button></form>
      <div class="grid g-kpi" style="margin-bottom:16px">${A.kpi('receipt', done.length, 'Sales')}${A.kpi('cash', done.reduce((a, s) => a + s.total, 0), 'Revenue', { isMoney: true })}${A.kpi('chart', done.reduce((a, s) => a + s.total - s.cost_total, 0), 'Gross profit', { isMoney: true })}</div>
      <div class="card pad-sm">${A.table([['Invoice', (s) => `<b class="num">${h(s.invoice_no)}</b> ${A.sample(s.is_sample)}<div class="small muted">${A.dt(s.created_at)}</div>`], ['Items', (s) => s.items], ['Customer', (s) => h(s.customer_name || '—')], ['Method', (s) => h(s.method)], ['Total', (s) => `<b>${money(s.total)}</b>${s.discount ? `<div class="small muted">−${money(s.discount)}</div>` : ''}`], ['Staff', (s) => h(s.staff_name)], ['Status', (s) => `${A.badge(s.status === 'void' ? 'void' : 'completed', A.label(s.status))}<div class="small muted">${h(s.void_reason || '')}</div>`],
        ['', (s) => `<a class="btn btn-sm btn-glass" href="/api/admin/items/sales/${s.id}/invoice" target="_blank" rel="noopener">${svg('print')} Invoice</a>${A.can('sales.void') && s.status === 'completed' ? ` <button class="btn btn-sm btn-danger" type="button" data-void="${s.id}">Void</button>` : ''}`, { cls: 'actions' }]], d.sales, { empty: A.empty('receipt', 'No sales in this period') })}</div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/items/sales?' + new URLSearchParams(new FormData(e.target))); });
    $$('[data-void]', v).forEach((b) => b.addEventListener('click', async () => { const r = await A.reason('Void sale', { cls: 'btn-danger', text: 'Stock is returned; the invoice stays in history marked VOID.' }); if (r) A.act$(() => api.post(`/api/admin/items/sales/${b.dataset.void}/void`, { reason: r }), 'Sale voided'); }));
  } });

  A.page('items/inventory', { title: 'Inventory', perm: 'products.view', async render(v, p, q) {
    const d = await api.get('/api/admin/items/inventory?status=' + (q.get('status') || ''));
    const can = A.can('inventory.manage');
    const low = d.products.filter((x) => ['low_stock', 'sold_out'].includes(x.availability));
    v.innerHTML = A.head('Inventory management', 'Stock entry, adjustment, reduction, damaged products. Every movement is kept (append-only).', `${A.csv('stock')}${can ? `<button class="btn btn-primary" type="button" id="adj">${svg('plus')} Stock adjustment</button>` : ''}<a class="btn btn-glass" href="#/items/purchases">${svg('store')} Stock entry (purchase)</a>`) +
      `${low.length ? `<p class="note warn" style="margin-bottom:16px">${svg('warn')} Low stock: ${low.map((x) => `${h(x.name_en)} (${x.stock_qty})`).join(', ')}</p>` : ''}
      <div class="split"><div class="card pad-sm"><h3>Current stock</h3>${A.table([['Product', (x) => `<b>${h(x.name_en)}</b>`], ['Stock', (x) => (x.track_stock ? `<b>${x.stock_qty}</b> ${h(x.unit)}` : '—')], ['Alert at', (x) => x.low_stock_level], ['Value', (x) => money(x.stock_qty * x.purchase_price)], ['', (x) => A.badge(x.availability)]], d.products)}</div>
      <div class="card pad-sm"><h3>Stock history</h3>${A.table([['When', (m) => A.dt(m.created_at)], ['Product', (m) => h(m.name_en)], ['Movement', (m) => `${A.label(m.kind)} <b style="color:${m.qty > 0 ? 'var(--ok)' : 'var(--bad)'}">${m.qty > 0 ? '+' : ''}${m.qty}</b>`], ['Balance', (m) => m.balance], ['Ref / note', (m) => `<span class="small">${h(m.ref || '')} ${h(m.note || '')}</span><div class="small muted">${h(m.staff_name || '')}</div>`]], d.movements, { empty: '<p class="muted">No movements yet.</p>' })}</div></div>`;
    $('#adj')?.addEventListener('click', () => A.form({ title: 'Stock adjustment', fields: [{ name: 'product_id', label: 'Product', type: 'select', options: d.products.map((x) => [x.id, `${x.name_en} (${x.stock_qty})`]) }, { name: 'kind', label: 'Type', type: 'select', options: [['adjust', 'Adjustment (+/−, e.g. stock count)'], ['damage', 'Damaged / expired (reduces)'], ['return', 'Returned to stock (adds)']] }, { name: 'qty', label: 'Quantity (use − for reduction when adjusting)', type: 'number', required: true }, { name: 'note', label: 'Reason', required: true, full: true }],
      submit: async (f) => { await api.post('/api/admin/items/inventory/adjust', { ...f, product_id: +f.product_id }); toast('Stock updated'); A.reload(); } }));
  } });

  A.page('items/purchases', { title: 'Purchases', perm: 'products.view', async render(v) {
    const [d, prods, sup] = await Promise.all([api.get('/api/admin/items/purchases'), api.get('/api/admin/items/products'), api.get('/api/admin/items/suppliers')]);
    const can = A.can('purchases.manage');
    v.innerHTML = A.head('Purchase management', 'Stock coming in from suppliers. Stock and purchase price update automatically.', can ? `<button class="btn btn-primary" type="button" id="add">${svg('plus')} New purchase</button>` : '') +
      `<div class="card pad-sm">${A.table([['Purchase', (x) => `<b class="num">${h(x.code)}</b> ${A.sample(x.is_sample)}<div class="small muted">${A.d(x.purchase_date)}</div>`], ['Supplier', (x) => h(x.supplier_name || '—')], ['Lines', (x) => x.lines], ['Total cost', (x) => `<b>${money(x.total_cost)}</b>`], ['Paid', (x) => `${money(x.paid_amount)} ${A.badge(x.payment_status === 'paid' ? 'paid' : x.payment_status === 'partial' ? 'partially_paid' : 'unpaid', A.label(x.payment_status))}`],
        ['', (x) => `<button class="btn btn-sm btn-glass" type="button" data-v="${x.id}">View</button>${can && x.payment_status !== 'paid' ? ` <button class="btn btn-sm btn-glass" type="button" data-pay="${x.id}" data-due="${x.total_cost - x.paid_amount}">Pay</button>` : ''}`, { cls: 'actions' }]], d.purchases, { empty: A.empty('store', 'No purchases yet') })}</div>`;
    $('#add')?.addEventListener('click', () => NX7.modal({ title: 'New purchase', wide: true, body: `<form class="stack" id="pf" novalidate><div class="form-grid"><div class="field"><label for="ps">Supplier</label><select id="ps" name="supplier_id" class="input"><option value="">—</option>${sup.suppliers.map((s) => `<option value="${s.id}">${h(s.name)}</option>`).join('')}</select></div><div class="field"><label for="pd">Date</label><input id="pd" name="purchase_date" type="date" class="input" value="${A.today()}"></div><div class="field"><label for="pp">Amount paid now (৳, empty = all)</label><input id="pp" name="paid_amount" type="number" min="0"></div><div class="field"><label for="pn">Note</label><input id="pn" name="note" class="input"></div></div>
      <div id="lines" class="stack-sm"></div><button class="btn btn-sm btn-glass" type="button" id="addL">${svg('plus')} Add line</button><div class="sum-row total"><span>Total</span><b id="pt">৳0</b></div><p class="form-err" hidden></p></form>`,
      onOpen: (m) => {
        const add = () => { $('#lines', m).insertAdjacentHTML('beforeend', `<div class="row nowrap"><select class="input" data-pr>${prods.products.map((x) => `<option value="${x.id}" data-c="${x.purchase_price}">${h(x.name_en)}</option>`).join('')}</select><input class="input" data-q type="number" min="1" value="1" style="max-width:90px" aria-label="Qty"><input class="input" data-c type="number" min="0" placeholder="Unit cost" style="max-width:120px" aria-label="Unit cost"><button class="icon-btn" type="button" data-rm aria-label="Remove">${svg('x')}</button></div>`); const row = $('#lines', m).lastElementChild; $('[data-c]', row).value = $('[data-pr]', row).selectedOptions[0]?.dataset.c || 0; tot(); };
        const tot = () => { let s = 0; $$('#lines .row', m).forEach((r) => { s += (+$('[data-q]', r).value || 0) * (+$('[data-c]', r).value || 0); }); $('#pt', m).textContent = money(s); };
        $('#addL', m).addEventListener('click', add); $('#lines', m).addEventListener('input', tot);
        $('#lines', m).addEventListener('change', (e) => { if (e.target.matches('[data-pr]')) { $('[data-c]', e.target.closest('.row')).value = e.target.selectedOptions[0].dataset.c; tot(); } });
        $('#lines', m).addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) { e.target.closest('.row').remove(); tot(); } });
        add();
      },
      actions: [{ label: 'Cancel', value: null }, { label: 'Save purchase', cls: 'btn-primary', handler: async (m) => { const f = NX7.formData($('#pf', m)); const items = $$('#lines .row', m).map((r) => ({ product_id: +$('[data-pr]', r).value, qty: +$('[data-q]', r).value, unit_cost: +$('[data-c]', r).value })); await api.post('/api/admin/items/purchases', { ...f, supplier_id: f.supplier_id || null, paid_amount: f.paid_amount === '' ? undefined : +f.paid_amount, items }); toast('Purchase saved — stock updated'); A.reload(); } }] }));
    $$('[data-v]', v).forEach((b) => b.addEventListener('click', async () => { const p0 = (await api.get('/api/admin/items/purchases/' + b.dataset.v)).purchase; NX7.modal({ title: p0.code, body: `<p>${h(p0.supplier_name || 'No supplier')} · ${A.d(p0.purchase_date)} · by ${h(p0.staff_name || '')}</p>${A.table([['Product', (i) => h(i.name_en)], ['Qty', (i) => i.qty], ['Unit cost', (i) => money(i.unit_cost)], ['Line', (i) => money(i.qty * i.unit_cost)]], p0.items)}<div class="sum-row total"><span>Total</span><b>${money(p0.total_cost)}</b></div>` }); }));
    $$('[data-pay]', v).forEach((b) => b.addEventListener('click', () => A.form({ title: 'Record supplier payment', fields: [{ name: 'amount', label: 'Amount (৳)', type: 'money', value: +b.dataset.due, required: true }], submit: async (f) => { await api.post(`/api/admin/items/purchases/${b.dataset.pay}/pay`, f); toast('Saved'); A.reload(); } })));
  } });

  A.page('items/suppliers', { title: 'Suppliers', perm: 'products.view', async render(v) {
    const d = await api.get('/api/admin/items/suppliers');
    const can = A.can('purchases.manage');
    const fields = (x = {}) => [{ name: 'name', label: 'Supplier name', value: x.name, required: true }, { name: 'phone', label: 'Phone', value: x.phone }, { name: 'address', label: 'Address', full: true, value: x.address }, { name: 'note', label: 'Note', full: true, value: x.note }, { name: 'active', label: 'Active', type: 'checkbox', value: x.active ?? true }];
    v.innerHTML = A.head('Suppliers', 'Supplier information for purchases.', can ? `<button class="btn btn-primary" type="button" id="add">${svg('plus')} Add supplier</button>` : '') + `<div class="card pad-sm">${A.table([['Supplier', (s) => `<b>${h(s.name)}</b><div class="small muted">${h(s.address || '')}</div>`], ['Phone', (s) => h(s.phone || '—')], ['Purchases', (s) => s.purchases], ['Status', (s) => A.badge(s.active ? 'active' : 'disabled')], ['', (s) => can ? `<button class="btn btn-sm btn-glass" type="button" data-e="${s.id}">Edit</button>` : '', { cls: 'actions' }]], d.suppliers, { empty: A.empty('store', 'No suppliers yet') })}</div>`;
    $('#add')?.addEventListener('click', () => A.form({ title: 'Add supplier', fields: fields(), submit: async (f) => { await api.post('/api/admin/items/suppliers', f); toast('Saved'); A.reload(); } }));
    $$('[data-e]', v).forEach((b) => b.addEventListener('click', () => { const s = d.suppliers.find((x) => x.id === +b.dataset.e); A.form({ title: 'Edit supplier', fields: fields(s), submit: async (f) => { await api.patch('/api/admin/items/suppliers/' + s.id, f); toast('Saved'); A.reload(); } }); }));
  } });

  A.page('items/shifts', { title: 'Shifts', perm: 'pos.sell', async render(v) {
    const d = await api.get('/api/admin/pos/shifts');
    v.innerHTML = A.head('Shifts & cash drawer', 'Opening cash vs closing cash for every shift (handover & reconciliation).', `<a class="btn btn-primary" href="#/pos">${svg('cash')} POS</a>`) + `<div class="card pad-sm">${A.table([['Shift', (s) => `<b>#${s.id}</b><div class="small muted">${A.d(s.business_date)}</div>`], ['Staff', (s) => h(s.staff_name)], ['Opened', (s) => A.dt(s.opened_at)], ['Closed', (s) => A.dt(s.closed_at)], ['Opening', (s) => money(s.opening_cash)], ['Sales', (s) => `${s.sales_count} · ${money(s.sales_total)}`], ['Expected', (s) => money(s.expected_cash ?? s.expected)], ['Counted', (s) => (s.counted_cash != null ? money(s.counted_cash) : '—')],
      ['Difference', (s) => (s.difference == null ? A.badge('open', 'Open') : s.difference === 0 ? A.badge('ok', 'Matches') : `<b style="color:${s.difference < 0 ? 'var(--bad)' : 'var(--warn)'}">${s.difference > 0 ? '+' : ''}${money(s.difference)}</b>`)], ['Handed to', (s) => h(s.handed_to || '')]], d.shifts, { empty: A.empty('cash', 'No shifts yet') })}</div>`;
  } });

  // =============================================================== I. Tournaments
  A.page('tournaments', { title: 'Tournaments', perm: 'tournaments.view', async render(v) {
    const d = await api.get('/api/admin/tournaments');
    v.innerHTML = A.head('Tournament management', 'Create, register teams, generate fixtures (league / group / knockout), record results and announce winners.', `${A.csv('tournaments')}${A.can('tournaments.manage') ? `<a class="btn btn-primary" href="#/tournaments/new">${svg('plus')} Create tournament</a>` : ''}`) +
      `<div class="grid g2">${d.tournaments.map((x) => `<a class="card card-hover card-link stack-sm" href="#/tournaments/${x.id}"><div class="row between"><span class="row nowrap"><span class="ico-circle">${actIcon(x.sport)}</span><b>${h(x.name_en)}</b></span><span>${A.badge(x.status)} ${A.sample(x.is_sample)}</span></div><div class="row"><span class="chip">${A.d(x.start_date)} → ${A.d(x.end_date)}</span><span class="chip">${x.teams}/${x.max_teams} teams</span><span class="chip">${A.label(x.format)}</span>${x.winner ? `<span class="chip accent">${svg('crown')} ${h(x.winner)}</span>` : ''}</div><span class="small muted num">${h(x.code)}</span></a>`).join('') || A.empty('trophy', 'No tournaments', 'Create the first one.')}</div>`;
  } });
  const tourFields = (t = {}) => [{ name: 'name_en', label: 'Tournament name (English)', value: t.name_en, required: true }, { name: 'name_bn', label: 'Name (Bangla)', value: t.name_bn },
    { name: 'sport', label: 'Sport category', type: 'select', options: [...A.meta.activities.map((a) => [a.code, a.name_en]), ['other', 'Other']], value: t.sport }, { name: 'format', label: 'Format', type: 'select', options: [['group_knockout', 'Group stage + knockout'], ['league', 'League (round robin)'], ['knockout', 'Knockout']], value: t.format },
    { name: 'start_date', label: 'Start date', type: 'date', value: t.start_date || A.today(), required: true }, { name: 'end_date', label: 'End date', type: 'date', value: t.end_date || A.addDays(A.today(), 7), required: true }, { name: 'registration_deadline', label: 'Registration deadline', type: 'date', value: t.registration_deadline || '' },
    { name: 'registration_fee', label: 'Registration fee (৳)', type: 'money', value: t.registration_fee ?? 0 }, { name: 'prize_money', label: 'Prize money (৳)', type: 'money', value: t.prize_money ?? 0 }, { name: 'prize_note', label: 'Prize note', value: t.prize_note },
    { name: 'max_teams', label: 'Max teams', type: 'number', value: t.max_teams ?? 8 }, { name: 'team_size_min', label: 'Min players per team', type: 'number', value: t.team_size_min ?? 5 }, { name: 'team_size_max', label: 'Max players per team', type: 'number', value: t.team_size_max ?? 10 },
    { name: 'groups_count', label: 'Groups (group stage)', type: 'number', value: t.groups_count ?? 2 }, { name: 'match_minutes', label: 'Match length (min)', type: 'number', value: t.match_minutes ?? 60, step: 15 },
    { name: 'description_en', label: 'Description (English)', type: 'textarea', full: true, value: t.description_en }, { name: 'description_bn', label: 'Description (Bangla)', type: 'textarea', full: true, value: t.description_bn }, { name: 'rules_en', label: 'Rules', type: 'textarea', full: true, value: t.rules_en }];
  A.page('tournaments/new', { title: 'Create tournament', perm: 'tournaments.manage', async render(v) {
    const f = tourFields();
    v.innerHTML = A.head('Create tournament', 'Starts as a draft; open registration when ready.') + `<form class="card stack" id="tf" novalidate>${A.fields(f)}<label class="switch"><input type="checkbox" name="open"><span class="track"></span>Open registration now</label><button class="btn btn-primary" type="submit">Create</button><p class="form-err" hidden></p></form>`;
    NX7.bindForm($('#tf'), async () => { const b = A.read($('#tf'), f); const out = await api.post('/api/admin/tournaments', { ...b, status: $('[name="open"]').checked ? 'registration' : 'draft' }); toast('Tournament created'); A.go('#/tournaments/' + out.tournament.id); });
  } });
  A.page('tournaments/:id', { title: 'Tournament', perm: 'tournaments.view', async render(v, [id], q) {
    const t0 = (await api.get('/api/admin/tournaments/' + id)).tournament;
    const can = A.can('tournaments.manage');
    const tab = q.get('tab') || 'teams';
    const next = { draft: [['registration', 'Open registration']], registration: [['ongoing', 'Start tournament'], ['draft', 'Back to draft']], ongoing: [['completed', 'Mark completed']] }[t0.status] || [];
    const teamById = Object.fromEntries(t0.teams.map((x) => [x.id, x]));
    v.innerHTML = A.head(t0.name_en, `<span class="num">${h(t0.code)}</span> · ${A.label(t0.format)} · ${A.d(t0.start_date)} → ${A.d(t0.end_date)} ${A.sample(t0.is_sample)}`, `<a class="btn btn-glass" href="/tournament.html?code=${h(t0.code)}" target="_blank">${svg('eye')} Public page</a>${can ? `<button class="btn btn-glass" type="button" id="edit">${svg('edit')} Edit</button><button class="btn btn-glass" type="button" id="img">${svg('image')} Banner</button>` : ''}`) +
      `<div class="card row between" style="margin-bottom:16px"><div class="row">${A.badge(t0.status)} <span class="chip">${t0.teams.filter((x) => x.status === 'approved').length} approved / ${t0.max_teams}</span><span class="chip">Fee ${money(t0.registration_fee)}</span><span class="chip">Prize ${money(t0.prize_money)}</span>${t0.winner ? `<span class="chip accent">${svg('crown')} ${h(t0.winner.name)}</span>` : ''}</div>
        <div class="row">${can ? next.map(([s, l]) => `<button class="btn btn-sm btn-primary" type="button" data-st="${s}">${h(l)}</button>`).join('') + (['draft', 'registration', 'ongoing'].includes(t0.status) ? `<button class="btn btn-sm btn-danger" type="button" data-st="cancelled">Cancel</button>` : '') : ''}</div></div>
      ${A.tabs('t', [['#/tournaments/' + id + '?tab=teams', 'Teams & players'], ['#/tournaments/' + id + '?tab=fixtures', 'Fixtures & results'], ['#/tournaments/' + id + '?tab=table', 'Points table'], ['#/tournaments/' + id + '?tab=winner', 'Leaderboard & winner']], '#/tournaments/' + id + '?tab=' + tab)}<div id="tp"></div>`;
    const tp = $('#tp');
    if (tab === 'teams') {
      tp.innerHTML = `${can ? `<button class="btn btn-primary" type="button" id="addT" style="margin-bottom:12px">${svg('plus')} Register team</button>` : ''}<div class="grid g2">${t0.teams.map((x) => `<div class="card stack-sm"><div class="row between"><b>${h(x.name)}</b><span>${A.badge(x.status)} ${A.badge(x.payment_status)}</span></div><div class="small muted">Captain ${h(x.captain_name)} · ${h(x.captain_mobile)}${x.group_name ? ' · Group ' + h(x.group_name) : ''}</div>
        <div class="small">${x.roster.map((p) => `${h(p.name)}${p.goals ? ` (${p.goals}⚽)` : ''}${can ? ` <button class="linkbtn small" type="button" data-goal="${p.id}" data-g="${p.goals}">goals</button>` : ''}`).join(' · ')}</div>
        <div class="sum-row"><span>Fee paid</span><b>${money(x.paid_amount)} / ${money(x.fee_amount)}</b></div>${(x.payments || []).filter((p) => p.status === 'pending_verification').map((p) => `<div class="row between small"><span>${h(p.method)} ${money(p.amount)} <span class="num">${h(p.trx_id || '')}</span></span>${A.can('payments.verify') ? `<span><button class="btn btn-sm btn-ok" type="button" data-pv="${p.id}" data-d="verified">Verify</button> <button class="btn btn-sm btn-danger" type="button" data-pv="${p.id}" data-d="rejected">Reject</button></span>` : ''}</div>`).join('')}
        <div class="row">${can && x.status === 'pending' ? `<button class="btn btn-sm btn-ok" type="button" data-ts="${x.id}" data-to="approved">Approve</button><button class="btn btn-sm btn-danger" type="button" data-ts="${x.id}" data-to="rejected">Reject</button>` : ''}${can && ['pending', 'approved'].includes(x.status) ? `<button class="btn btn-sm btn-glass" type="button" data-ts="${x.id}" data-to="withdrawn">Withdraw</button>` : ''}
          ${A.can('payments.record') && x.paid_amount < x.fee_amount ? `<button class="btn btn-sm btn-glass" type="button" data-fee="${x.id}" data-due="${x.fee_amount - x.paid_amount}">Record fee</button>` : ''}${A.can('refunds.request') && x.paid_amount > 0 ? `<button class="btn btn-sm btn-glass" type="button" data-rf="${x.id}" data-amt="${x.paid_amount}">Refund</button>` : ''}</div></div>`).join('') || A.empty('users', 'No teams yet')}</div>`;
      $('#addT')?.addEventListener('click', () => A.form({ title: 'Register team', fields: [{ name: 'team_name', label: 'Team name', required: true }, { name: 'captain_name', label: 'Captain', required: true }, { name: 'captain_mobile', label: 'Captain mobile', required: true }, { name: 'players', label: `Players, one per line (${t0.team_size_min}–${t0.team_size_max})`, type: 'textarea', full: true, required: true }],
        submit: async (f) => { await api.post(`/api/admin/tournaments/${id}/teams`, { ...f, players: f.players.split('\n').map((n) => ({ name: n.trim() })).filter((p) => p.name) }); toast('Team registered'); A.reload(); } }));
      $$('[data-ts]', tp).forEach((b) => b.addEventListener('click', async () => { const to = b.dataset.to; let reason = null; if (to !== 'approved') { reason = await A.reason(A.label(to) + ' team', { cls: 'btn-danger' }); if (!reason) return; } A.act$(() => api.post(`/api/admin/tournaments/teams/${b.dataset.ts}/status`, { status: to, reason }), 'Team updated'); }));
      $$('[data-pv]', tp).forEach((b) => b.addEventListener('click', () => A.decidePayment(+b.dataset.pv, b.dataset.d)));
      $$('[data-fee]', tp).forEach((b) => b.addEventListener('click', () => A.recordPayment(`/api/admin/tournaments/teams/${b.dataset.fee}/payments`, +b.dataset.due)));
      $$('[data-rf]', tp).forEach((b) => b.addEventListener('click', () => A.form({ title: 'Refund team fee', fields: [{ name: 'amount', label: 'Amount', type: 'money', value: +b.dataset.amt }, { name: 'method', label: 'Method', type: 'select', options: A.meta.payment_methods.map((m) => [m.code, m.name_en]) }, { name: 'reason', label: 'Reason', required: true, full: true }], submit: async (f) => { await api.post(`/api/admin/tournaments/teams/${b.dataset.rf}/refund`, f); toast('Refund saved'); A.reload(); } })));
      $$('[data-goal]', tp).forEach((b) => b.addEventListener('click', () => A.form({ title: 'Goals scored', fields: [{ name: 'goals', label: 'Goals', type: 'number', value: +b.dataset.g, min: 0 }], submit: async (f) => { await api.post(`/api/admin/tournaments/players/${b.dataset.goal}/goals`, f); toast('Saved'); A.reload(); } })));
    } else if (tab === 'fixtures') {
      tp.innerHTML = `${can ? `<div class="row" style="margin-bottom:12px"><button class="btn btn-primary" type="button" id="gen">${svg('spark')} ${t0.matches.length ? 'Regenerate fixtures' : 'Generate fixtures'}</button><span class="small muted">Uses approved teams. Not possible once results exist.</span></div>` : ''}
        ${A.table([['Match', (m) => `<b>M${m.match_no}</b><div class="small muted">${h(m.stage_label)}</div>`], ['Home', (m) => `${h(m.home)}${m.winner === m.home ? ' 🏆' : ''}`], ['Score', (m) => (m.status === 'completed' ? `<b class="num">${m.home_score} – ${m.away_score}</b>` : '—')], ['Away', (m) => `${h(m.away)}${m.winner === m.away ? ' 🏆' : ''}`], ['When', (m) => h(m.when || 'Not scheduled')], ['Status', (m) => A.badge(m.status === 'completed' ? 'completed' : 'pending', A.label(m.status))],
          ['', (m) => can ? `<button class="btn btn-sm btn-glass" type="button" data-sch="${m.id}">${svg('cal')} Schedule</button>${m.home_team_id && m.away_team_id ? ` <button class="btn btn-sm btn-primary" type="button" data-res="${m.id}">Result</button>` : ''}` : '', { cls: 'actions' }]], t0.matches, { empty: A.empty('cal', 'No fixtures yet', 'Approve teams, then generate fixtures.') })}`;
      $('#gen')?.addEventListener('click', async () => { if (await A.confirm('Generate fixtures?', 'Existing unplayed fixtures and their reserved times are replaced.')) A.act$(() => api.post(`/api/admin/tournaments/${id}/fixtures`, { shuffle: true }), 'Fixtures generated'); });
      $$('[data-sch]', tp).forEach((b) => b.addEventListener('click', () => { const a = A.act(t0.sport); A.form({ title: 'Schedule match', intro: '<p class="muted">Reserves the facility with the same conflict check as bookings.</p>', fields: [{ name: 'date', label: 'Business date', type: 'date', value: t0.start_date }, { name: 'start_minute', label: 'Start', type: 'minute', from: a.open_minute || 360, to: (a.close_minute || 1620) - t0.match_minutes, step: 30, value: 1080 }, ...(a.unit_mode === 'one_unit' ? [{ name: 'unit_code', label: 'Resource', type: 'select', options: [['', 'Any free'], ...a.units.map((u) => [u.code, u.name_en])] }] : [])], submit: async (f) => { await api.post(`/api/admin/tournaments/matches/${b.dataset.sch}/schedule`, { ...f, start_minute: +f.start_minute }); toast('Match scheduled'); A.reload(); } }); }));
      $$('[data-res]', tp).forEach((b) => b.addEventListener('click', () => { const m = t0.matches.find((x) => x.id === +b.dataset.res); const ko = !['league', 'group'].includes(m.stage); A.form({ title: `Result · M${m.match_no}`, fields: [{ name: 'home_score', label: m.home, type: 'number', value: m.home_score ?? 0, min: 0 }, { name: 'away_score', label: m.away, type: 'number', value: m.away_score ?? 0, min: 0 }, ...(ko ? [{ name: 'winner_team_id', label: 'Winner if level (penalties)', type: 'select', options: [[m.home_team_id, m.home], [m.away_team_id, m.away]] }] : []), { name: 'note', label: 'Note', full: true }], submit: async (f) => { await api.post(`/api/admin/tournaments/matches/${m.id}/result`, { ...f, winner_team_id: f.winner_team_id ? +f.winner_team_id : null }); toast('Result saved'); A.reload(); } }); }));
    } else if (tab === 'table') {
      const groups = Object.entries(t0.standings);
      tp.innerHTML = groups.length ? groups.map(([g, rows]) => `<div class="card" style="margin-bottom:16px"><h3>${g === 'League' ? 'League' : 'Group ' + h(g)}</h3>${A.table([['#', (r) => rows.indexOf(r) + 1], ['Team', (r) => `<b>${h(r.team)}</b>`], ['P', (r) => r.p], ['W', (r) => r.w], ['D', (r) => r.d], ['L', (r) => r.l], ['GF', (r) => r.gf], ['GA', (r) => r.ga], ['GD', (r) => r.gd], ['Pts', (r) => `<b>${r.pts}</b>`]], rows)}</div>`).join('') : A.empty('chart', 'No table yet');
    } else {
      tp.innerHTML = `<div class="split"><div class="card"><h3>Leaderboard (goals)</h3>${A.table([['Player', (p) => `<b>${h(p.name)}</b>`], ['Team', (p) => h(p.team)], ['Goals', (p) => p.goals]], t0.leaderboard, { empty: '<p class="muted">Record goals on the Teams tab.</p>' })}</div>
        <div class="card stack"><h3>Winner announcement</h3>${t0.winner ? `<p class="note ok">${svg('crown')} ${h(t0.winner.name)} ${h(t0.winner.note || '')}</p>` : ''}${can ? `<form id="wf" class="stack" novalidate>${A.fields([{ name: 'team_id', label: 'Winning team', type: 'select', options: t0.teams.filter((x) => x.status === 'approved').map((x) => [x.id, x.name]) }, { name: 'note', label: 'Note (e.g. final score)', full: true }])}<button class="btn btn-primary" type="submit">${svg('trophy')} Announce winner</button><p class="form-err" hidden></p></form>` : ''}</div></div>`;
      if ($('#wf')) NX7.bindForm($('#wf'), async (f) => { await api.post(`/api/admin/tournaments/${id}/winner`, { team_id: +f.team_id, note: f.note }); NX7.confetti(); toast('Winner announced — teams notified'); A.reload(); });
    }
    $$('[data-st]', v).forEach((b) => b.addEventListener('click', async () => { const s = b.dataset.st; let reason = null; if (s === 'cancelled') { reason = await A.reason('Cancel tournament', { cls: 'btn-danger', text: 'Reserved match times are released and teams are notified.' }); if (!reason) return; } A.act$(() => api.post(`/api/admin/tournaments/${id}/status`, { status: s, reason }), 'Status updated'); }));
    $('#edit')?.addEventListener('click', () => A.form({ title: 'Edit tournament', wide: true, fields: tourFields(t0), submit: async (f) => { await api.patch('/api/admin/tournaments/' + id, f); toast('Saved'); A.reload(); } }));
    $('#img')?.addEventListener('click', async () => { if (!A.can('media.manage')) return toast('Uploading images needs the Media permission.', 'err'); const out = await A.pickImage({ title: 'Tournament banner', aspect: '16:9', url: '/api/admin/uploads/image', headers: { 'X-Aspect': '16:9', 'X-Purpose': 'tournament' } }); if (out) { await api.patch('/api/admin/tournaments/' + id, { image: out.src }); toast('Banner saved'); A.reload(); } });
  } });

  // =============================================================== J. Player community
  A.page('community', { title: 'Player requests', perm: 'community.view', async render(v) {
    const d = await api.get('/api/admin/community/requests');
    const can = A.can('community.moderate');
    v.innerHTML = A.head('Player requests & moderation', 'Public requests from customers looking for players.', `<a class="btn btn-glass" href="/community.html" target="_blank">${svg('eye')} Public page</a>`) + `<div class="card pad-sm">${A.table([['Request', (r) => `${actIcon(r.sport)} <b>${h(A.act(r.sport).name_en)}</b> ${A.sample(r.is_sample)}<div class="small muted">${A.d(r.play_date)} · ${h(r.play_time)} · ${A.label(r.level)}</div>`], ['By', (r) => `${h(r.owner_name)}<div class="small muted">${h(r.contact || '')}</div>`], ['Players', (r) => `${r.joined_count}/${r.players_needed}`], ['Description', (r) => `<span class="small">${h(r.description || '')}</span>`], ['Status', (r) => `${A.badge(r.status)}<div class="small muted">${h(r.moderation_reason || '')}</div>`],
      ['', (r) => can ? (r.status === 'hidden' ? `<button class="btn btn-sm btn-ok" type="button" data-m="${r.id}" data-a="approve">Show</button>` : `<button class="btn btn-sm btn-danger" type="button" data-m="${r.id}" data-a="hide">Hide</button>`) + (['open', 'full'].includes(r.status) ? ` <button class="btn btn-sm btn-glass" type="button" data-m="${r.id}" data-a="close">Close</button>` : r.status === 'closed' ? ` <button class="btn btn-sm btn-glass" type="button" data-m="${r.id}" data-a="reopen">Reopen</button>` : '') : '', { cls: 'actions' }]], d.requests, { empty: A.empty('users', 'No player requests') })}</div>`;
    $$('[data-m]', v).forEach((b) => b.addEventListener('click', async () => { const a = b.dataset.a; let reason = ''; if (a === 'hide') { reason = await A.reason('Hide request', { cls: 'btn-danger', text: 'The customer is told the request was hidden with this reason.' }); if (!reason) return; } A.act$(() => api.post(`/api/admin/community/requests/${b.dataset.m}/${a}`, { reason }), 'Updated'); }));
  } });
  A.page('community/profiles', { title: 'Player profiles', perm: 'community.view', async render(v) {
    const d = await api.get('/api/admin/community/profiles');
    v.innerHTML = A.head('Player profiles') + `<div class="card pad-sm">${A.table([['Player', (p) => `<b>${h(p.display_name)}</b><div class="small muted num">${h(p.customer_code)}</div>`], ['Sport', (p) => h(A.act(p.preferred_sport || '').name_en || '—')], ['Position', (p) => h(p.position || '')], ['Experience', (p) => A.label(p.experience)], ['Available', (p) => h(p.available_time || '')], ['Visible', (p) => (p.hidden_by_staff ? A.badge('hidden', 'Hidden by staff') : p.visible ? A.badge('active', 'Public') : A.badge('disabled', 'Private'))],
      ['', (p) => A.can('community.moderate') ? `<button class="btn btn-sm ${p.hidden_by_staff ? 'btn-ok' : 'btn-danger'}" type="button" data-h="${p.customer_id}" data-v="${p.hidden_by_staff ? 0 : 1}">${p.hidden_by_staff ? 'Show' : 'Hide'}</button>` : '', { cls: 'actions' }]], d.profiles, { empty: A.empty('user', 'No player profiles yet') })}</div>`;
    $$('[data-h]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.post(`/api/admin/community/profiles/${b.dataset.h}/visibility`, { hide: b.dataset.v === '1' }), 'Updated')));
  } });
  // v6.0: posts players share in the community feed. Staff hide a post with a reason (audited) or show it again;
  // only the author can delete their own post.
  A.page('community/posts', { title: 'Community posts', perm: 'community.view', async render(v, p, q) {
    const st = q.get('status') || '';
    const d = await api.get('/api/admin/community/posts' + (st ? '?status=' + st : ''));
    v.innerHTML = A.head('Community posts', 'What players share about matches, their experience and the venue. Hide anything rude, off-topic or unsafe (a reason is required and saved in the audit log).') +
      `<div class="tabs">${[['', 'All'], ['visible', 'Visible'], ['hidden', 'Hidden'], ['deleted', 'Deleted by author']].map(([k, l]) => `<a href="#/community/posts${k ? '?status=' + k : ''}" ${k === st ? 'aria-selected="true" class="on"' : ''}>${h(l)}</a>`).join('')}</div>
      <div class="card pad-sm">${A.table([['Player', (x) => `<b>${h(x.author.name)}</b><div class="small muted">${A.dt(x.at)}</div>`], ['Post', (x) => `<span class="chip">${h(A.label(x.category))}</span>${x.sport ? ` <span class="chip">${h(A.act(x.sport).name_en)}</span>` : ''}${x.rating ? ` ${'★'.repeat(x.rating)}` : ''}<div style="max-width:520px;white-space:pre-wrap;overflow-wrap:anywhere">${h(x.body)}</div>${x.image ? `<a href="${h(x.image)}" target="_blank" rel="noopener" class="small">Photo</a>` : ''}`],
        ['Likes / comments', (x) => `${x.likes} / ${x.comments}`], ['Status', (x) => `${A.badge(x.status === 'visible' ? 'active' : x.status === 'hidden' ? 'on_hold' : 'cancelled', A.label(x.status))}${x.hidden_reason ? `<div class="small muted">${h(x.hidden_reason)}</div>` : ''}`],
        ['', (x) => A.can('community.moderate') && x.status !== 'deleted' ? `<button class="btn btn-sm btn-glass" type="button" data-edit="${x.id}">Edit</button> <button class="btn btn-sm ${x.status === 'hidden' ? 'btn-ok' : 'btn-danger'}" type="button" data-mod="${x.id}" data-a="${x.status === 'hidden' ? 'show' : 'hide'}">${x.status === 'hidden' ? 'Show again' : 'Hide'}</button> <button class="btn btn-sm btn-danger" type="button" data-mod="${x.id}" data-a="remove">Remove</button>` : '', { cls: 'actions' }]],
      d.posts, { empty: A.empty('users', 'No posts yet', 'Posts appear here as soon as players share them.') })}</div>`;
    $$('[data-mod]', v).forEach((b) => b.addEventListener('click', async () => {
      let reason = null;
      if (b.dataset.a === 'hide') { reason = await A.reason('Hide this post', { text: 'The player and everyone else will no longer see it. Give a reason (saved in the audit log).' }); if (!reason) return; }
      if (b.dataset.a === 'remove') { reason = await A.reason('Remove this post', { text: 'Removed posts cannot be shown again. Give a reason (saved in the audit log).', cls: 'btn-danger' }); if (!reason) return; }
      A.act$(() => api.post(`/api/admin/community/posts/${b.dataset.mod}/moderate`, { action: b.dataset.a, reason }), b.dataset.a === 'hide' ? 'Post hidden' : b.dataset.a === 'remove' ? 'Post removed' : 'Post visible again');
    }));
    // Edit (e.g. remove a phone number or a rude word): the old text stays in the audit log and the post shows "Edited by the venue".
    v.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
      const x = d.posts.find((p) => String(p.id) === b.dataset.edit); if (!x) return;
      A.form({ title: 'Edit post', fields: [{ name: 'body', label: 'Text', type: 'textarea', value: x.body, required: true, full: true }, { name: 'category', label: 'Category', type: 'select', options: [['match', 'Match'], ['experience', 'Experience'], ['service', 'Our service'], ['general', 'General']], value: x.category },
        ...(x.image ? [{ name: 'remove_image', label: 'Remove the photo', type: 'checkbox' }] : []), { name: 'reason', label: 'Reason (saved in the audit log)', required: true, full: true }],
        submit: async (f) => { await api.patch(`/api/admin/community/posts/${x.id}`, { ...f, remove_image: f.remove_image === true }); toast('Post updated'); A.reload(); } });
    }));
  } });
  // v6.2: what players reported (posts and comments). Hide the item (all reports on it close) or dismiss.
  A.page('community/reports', { title: 'Community reports', perm: 'community.view', async render(v, p, q) {
    const st = q.get('status') || 'open';
    const d = await api.get('/api/admin/community/reports?status=' + st);
    v.innerHTML = A.head('Community reports', 'Posts and comments players reported. Private chats are end-to-end encrypted and can never be seen or reported here.') +
      `<div class="tabs">${[['open', 'Open'], ['actioned', 'Hidden'], ['dismissed', 'Dismissed']].map(([k, l]) => `<a href="#/community/reports?status=${k}" ${k === st ? 'aria-selected="true" class="on"' : ''}>${h(l)}</a>`).join('')}</div>
      <div class="card pad-sm">${A.table([['Reported', (r) => `<b>${h(A.label(r.reason))}</b><div class="small muted">by ${h(r.reporter)} · ${A.dt(r.at)}</div>${r.note ? `<div class="small">${h(r.note)}</div>` : ''}`],
        ['Content', (r) => r.target ? `<span class="chip">${h(A.label(r.target.type))}</span> <b>${h(r.target.author)}</b><div style="max-width:520px;white-space:pre-wrap;overflow-wrap:anywhere">${h(r.target.body || '')}</div>${r.target.image ? `<a href="${h(r.target.image)}" target="_blank" rel="noopener" class="small">Photo</a>` : ''}<div class="small muted">Now: ${h(A.label(r.target.status))}</div>` : '—'],
        ['', (r) => r.status === 'open' && A.can('community.moderate') ? `<button class="btn btn-sm btn-danger" type="button" data-rep="${r.id}" data-a="hide">Hide it</button> <button class="btn btn-sm btn-glass" type="button" data-rep="${r.id}" data-a="dismiss">Dismiss</button>` : '', { cls: 'actions' }]],
      d.reports, { empty: A.empty('flag', st === 'open' ? 'No open reports' : 'Nothing here', st === 'open' ? 'When players report a post or comment, it appears here.' : '') })}</div>`;
    v.querySelectorAll('[data-rep]').forEach((b) => b.addEventListener('click', async () => {
      const note = b.dataset.a === 'hide' ? await A.reason('Hide the reported content', { text: 'Optional note for the audit log.', optional: true }) : '';
      if (note == null) return;
      A.act$(() => api.post(`/api/admin/community/reports/${b.dataset.rep}`, { action: b.dataset.a, note }), b.dataset.a === 'hide' ? 'Hidden' : 'Dismissed');
    }));
  } });
  A.page('community/comments', { title: 'Community comments', perm: 'community.view', async render(v, p, q) {
    const st = q.get('status') || '';
    const d = await api.get('/api/admin/community/comments' + (st ? '?status=' + st : ''));
    v.innerHTML = A.head('Community comments', 'Comments on community posts. Hide anything rude or unsafe (a reason is required and saved in the audit log).') +
      `<div class="tabs">${[['', 'All'], ['visible', 'Visible'], ['hidden', 'Hidden']].map(([k, l]) => `<a href="#/community/comments${k ? '?status=' + k : ''}" ${k === st ? 'aria-selected="true" class="on"' : ''}>${h(l)}</a>`).join('')}</div>
      <div class="card pad-sm">${A.table([['Player', (c) => `<b>${h(c.author)}</b><div class="small muted">${A.dt(c.at)} · post #${c.post_id}</div>`], ['Comment', (c) => `<div style="max-width:560px;white-space:pre-wrap;overflow-wrap:anywhere">${h(c.body)}</div>`], ['Status', (c) => A.badge(c.status === 'visible' ? 'active' : 'on_hold', A.label(c.status))],
        ['', (c) => A.can('community.moderate') && c.status !== 'deleted' ? `<button class="btn btn-sm ${c.status === 'hidden' ? 'btn-ok' : 'btn-danger'}" type="button" data-cmod="${c.id}" data-a="${c.status === 'hidden' ? 'show' : 'hide'}">${c.status === 'hidden' ? 'Show again' : 'Hide'}</button>` : '', { cls: 'actions' }]],
      d.comments, { empty: A.empty('users', 'No comments yet') })}</div>`;
    v.querySelectorAll('[data-cmod]').forEach((b) => b.addEventListener('click', async () => {
      let reason = null;
      if (b.dataset.a === 'hide') { reason = await A.reason('Hide this comment', { text: 'Give a reason (saved in the audit log).' }); if (!reason) return; }
      A.act$(() => api.post(`/api/admin/community/comments/${b.dataset.cmod}/moderate`, { action: b.dataset.a, reason }), b.dataset.a === 'hide' ? 'Comment hidden' : 'Comment visible again');
    }));
  } });
  A.page('community/ratings', { title: 'Player ratings', perm: 'community.view', async render(v) {
    const d = await api.get('/api/admin/community/ratings');
    v.innerHTML = A.head('Player rating & review', d.enabled ? 'Enabled: players who played together can rate each other.' : 'Disabled in the first version (Blueprint §15). The system is ready; switch it on in General settings → Community.') +
      `${d.enabled ? '' : `<p class="note warn" style="margin-bottom:12px">${svg('info')} Ratings are OFF. Customers cannot rate players and no ratings are shown publicly.</p>`}<div class="card pad-sm">${A.table([['Rater', (r) => h(r.rater)], ['Player', (r) => h(r.player)], ['Rating', (r) => '★'.repeat(r.rating)], ['Comment', (r) => h(r.comment || '')], ['Status', (r) => A.badge(r.status)], ['', (r) => A.can('community.moderate') ? `<button class="btn btn-sm btn-glass" type="button" data-r="${r.id}" data-s="${r.status === 'visible' ? 'hidden' : 'visible'}">${r.status === 'visible' ? 'Hide' : 'Show'}</button>` : '', { cls: 'actions' }]], d.ratings, { empty: A.empty('star', 'No player ratings') })}</div>`;
    $$('[data-r]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.post(`/api/admin/community/ratings/${b.dataset.r}/status`, { status: b.dataset.s }), 'Updated')));
  } });
  A.page('reviews', { title: 'Booking reviews', perm: 'customers.view', async render(v) {
    const d = await api.get('/api/admin/reviews');
    v.innerHTML = A.head('Booking reviews', `Real reviews from completed bookings. Public average shows only from ${d.min_count} visible reviews (now ${d.visible_count}${d.average ? ', average ' + d.average : ''}).`) + `<div class="card pad-sm">${A.table([['Customer', (r) => `${h(r.full_name)} ${A.sample(r.is_sample)}<div class="small muted num">${h(r.reference)}</div>`], ['Rating', (r) => '★'.repeat(r.rating)], ['Comment', (r) => h(r.comment || '')], ['Status', (r) => `${A.badge(r.status)}<div class="small muted">${h(r.status_reason || '')}</div>`], ['When', (r) => A.dt(r.created_at)],
      ['', (r) => d.can_manage ? `<button class="btn btn-sm btn-glass" type="button" data-r="${r.id}" data-s="${r.status === 'visible' ? 'hidden' : 'visible'}">${r.status === 'visible' ? 'Hide' : 'Show'}</button>` : '', { cls: 'actions' }]], d.reviews, { empty: A.empty('star', 'No reviews yet') })}</div>`;
    $$('[data-r]', v).forEach((b) => b.addEventListener('click', async () => { const s = b.dataset.s; const reason = await A.reason(s === 'hidden' ? 'Hide review' : 'Show review', { optional: s !== 'hidden' }); if (reason != null) A.act$(() => api.post(`/api/admin/reviews/${b.dataset.r}/status`, { status: s, reason }), 'Updated'); }));
  } });

  // =============================================================== K. Discount & loyalty
  A.page('discounts', { title: 'Discount & loyalty', perm: 'discounts.view', async render(v, p, q) {
    const d = await api.get('/api/admin/discounts');
    const tab = q.get('tab') || 'discounts';
    const can = A.can('discounts.manage');
    const disF = (x = {}) => [{ name: 'name', label: 'Name', value: x.name, required: true }, { name: 'kind', label: 'Type', type: 'select', options: [['percentage', 'Percentage discount'], ['fixed', 'Fixed amount'], ['occasion', 'Special occasion'], ['customer', 'Customer-specific'], ['tournament', 'Tournament']], value: x.kind },
      { name: 'value_type', label: 'Value is', type: 'select', options: [['percent', 'Percent'], ['fixed', 'Taka']], value: x.value_type }, { name: 'value', label: 'Value', type: 'number', value: x.value, required: true }, { name: 'activity', label: 'Facility', type: 'select', options: [['', 'All facilities'], ...A.meta.activities.map((a) => [a.code, a.name_en])], value: x.activity || '' },
      { name: 'customer_id', label: 'Customer ID (customer-specific)', type: 'number', value: x.customer_id || '' }, { name: 'min_amount', label: 'Minimum booking (৳)', type: 'money', value: x.min_amount ?? 0 }, { name: 'max_discount', label: 'Maximum discount (৳)', type: 'money', value: x.max_discount || '' },
      { name: 'valid_from', label: 'Valid from', type: 'date', value: x.valid_from || '' }, { name: 'valid_to', label: 'Valid to', type: 'date', value: x.valid_to || '' }, { name: 'show_public', label: 'Show in the website Offers section', type: 'checkbox', value: !!x.show_public }, { name: 'active', label: 'Active', type: 'checkbox', value: x.active ?? true }];
    const coF = (x = {}) => [{ name: 'code', label: 'Coupon code', value: x.code, required: true }, { name: 'description', label: 'Description', value: x.description }, { name: 'value_type', label: 'Value is', type: 'select', options: [['percent', 'Percent'], ['fixed', 'Taka']], value: x.value_type }, { name: 'value', label: 'Value', type: 'number', value: x.value, required: true },
      { name: 'activity', label: 'Facility', type: 'select', options: [['', 'All'], ...A.meta.activities.map((a) => [a.code, a.name_en])], value: x.activity || '' }, { name: 'min_amount', label: 'Minimum (৳)', type: 'money', value: x.min_amount ?? 0 }, { name: 'max_discount', label: 'Max discount (৳)', type: 'money', value: x.max_discount || '' },
      { name: 'max_uses', label: 'Max uses (empty = unlimited)', type: 'number', value: x.max_uses || '' }, { name: 'per_customer_limit', label: 'Uses per customer', type: 'number', value: x.per_customer_limit ?? 1 }, { name: 'valid_from', label: 'Valid from', type: 'date', value: x.valid_from || '' }, { name: 'valid_to', label: 'Valid to', type: 'date', value: x.valid_to || '' }, { name: 'active', label: 'Active', type: 'checkbox', value: x.active ?? true }];
    const rwF = (x = {}) => [{ name: 'name_en', label: 'Reward (English)', value: x.name_en, required: true }, { name: 'name_bn', label: 'Reward (Bangla)', value: x.name_bn }, { name: 'points_cost', label: 'Points needed', type: 'number', value: x.points_cost, required: true }, { name: 'reward_type', label: 'Type', type: 'select', options: [['booking_credit', 'Booking credit'], ['product', 'Free product'], ['other', 'Other']], value: x.reward_type }, { name: 'value', label: 'Value (৳)', type: 'money', value: x.value ?? 0 }, { name: 'active', label: 'Active', type: 'checkbox', value: x.active ?? true }];
    const T = d.loyalty.totals;
    v.innerHTML = A.head('Discount & loyalty', 'The best automatic discount applies first, then a coupon, then loyalty points (capped). All calculated on the server.') + A.tabs('k', [['#/discounts?tab=discounts', 'Discounts'], ['#/discounts?tab=coupons', 'Coupons'], ['#/discounts?tab=loyalty', 'Loyalty points'], ['#/discounts?tab=rewards', 'Rewards']], '#/discounts?tab=' + tab) + '<div id="kp"></div>';
    const kp = $('#kp');
    if (tab === 'discounts') {
      kp.innerHTML = `${can ? `<button class="btn btn-primary" type="button" id="add" style="margin-bottom:12px">${svg('plus')} New discount</button>` : ''}<div class="card pad-sm">${A.table([['Discount', (x) => `<b>${h(x.name)}</b> ${A.sample(x.is_sample)}<div class="small muted">${A.label(x.kind)}${x.customer_name ? ' · ' + h(x.customer_name) : ''}</div>`], ['Value', (x) => (x.value_type === 'percent' ? x.value + '%' : money(x.value))], ['Facility', (x) => h(x.activity ? A.act(x.activity).name_en : 'All')], ['Valid', (x) => `${x.valid_from ? A.d(x.valid_from) : 'any'} → ${x.valid_to ? A.d(x.valid_to) : 'open'}`], ['Status', (x) => A.badge(x.active ? 'active' : 'disabled')], ['', (x) => can ? `<button class="btn btn-sm btn-glass" type="button" data-e="${x.id}">Edit</button>` : '', { cls: 'actions' }]], d.discounts, { empty: A.empty('percent', 'No discounts') })}</div>`;
      $('#add')?.addEventListener('click', () => A.form({ title: 'New discount', wide: true, fields: disF(), submit: async (f) => { await api.post('/api/admin/discounts', f); toast('Saved'); A.reload(); } }));
      $$('[data-e]', kp).forEach((b) => b.addEventListener('click', () => { const x = d.discounts.find((y) => y.id === +b.dataset.e); A.form({ title: 'Edit discount', wide: true, fields: disF(x), submit: async (f) => { await api.patch('/api/admin/discounts/' + x.id, f); toast('Saved'); A.reload(); } }); }));
    } else if (tab === 'coupons') {
      kp.innerHTML = `${can ? `<button class="btn btn-primary" type="button" id="add" style="margin-bottom:12px">${svg('plus')} New coupon</button>` : ''}<div class="card pad-sm">${A.table([['Code', (x) => `<b class="num">${h(x.code)}</b> ${A.sample(x.is_sample)}<div class="small muted">${h(x.description || '')}</div>`], ['Value', (x) => (x.value_type === 'percent' ? x.value + '%' : money(x.value))], ['Used', (x) => `${x.used}${x.max_uses ? '/' + x.max_uses : ''} · ${money(x.given)} given`], ['Valid', (x) => `${x.valid_from ? A.d(x.valid_from) : 'any'} → ${x.valid_to ? A.d(x.valid_to) : 'open'}`], ['Status', (x) => A.badge(x.active ? 'active' : 'disabled')], ['', (x) => can ? `<button class="btn btn-sm btn-glass" type="button" data-e="${x.id}">Edit</button>` : '', { cls: 'actions' }]], d.coupons, { empty: A.empty('tag', 'No coupons') })}</div>`;
      $('#add')?.addEventListener('click', () => A.form({ title: 'New coupon', wide: true, fields: coF(), submit: async (f) => { await api.post('/api/admin/coupons', f); toast('Saved'); A.reload(); } }));
      $$('[data-e]', kp).forEach((b) => b.addEventListener('click', () => { const x = d.coupons.find((y) => y.id === +b.dataset.e); A.form({ title: 'Edit coupon', wide: true, fields: coF(x), submit: async (f) => { await api.patch('/api/admin/coupons/' + x.id, f); toast('Saved'); A.reload(); } }); }));
    } else if (tab === 'loyalty') {
      kp.innerHTML = `<div class="grid g-kpi">${A.kpi('plus', T.earned, 'Points earned')}${A.kpi('minus', T.used, 'Points used / expired')}${A.kpi('gift', T.outstanding, 'Outstanding points')}</div><p class="small muted" style="margin:12px 0">Policy (points per ৳100, value, minimum, cap, expiry) is in <a href="#/settings">General settings → Loyalty</a>. Adjust a customer's points from their customer page.</p>
        <div class="card pad-sm">${A.table([['When', (x) => A.dt(x.created_at)], ['Customer', (x) => `<a href="#/customers/${x.customer_id}">${h(x.full_name)}</a>`], ['Type', (x) => A.label(x.kind)], ['Points', (x) => `<b style="color:${x.points > 0 ? 'var(--ok)' : 'var(--bad)'}">${x.points > 0 ? '+' : ''}${x.points}</b>`], ['Note', (x) => h(x.note || '')]], d.loyalty.recent, { empty: A.empty('gift', 'No loyalty activity yet') })}</div>`;
    } else {
      kp.innerHTML = `${A.can('loyalty.manage') ? `<button class="btn btn-primary" type="button" id="add" style="margin-bottom:12px">${svg('plus')} New reward</button>` : ''}<div class="grid g3">${d.rewards.map((x) => `<div class="card stack-sm"><div class="row between"><b>${h(x.name_en)}</b>${A.badge(x.active ? 'active' : 'disabled')}</div><div class="row"><span class="chip accent">${x.points_cost} pts</span><span class="chip">${A.label(x.reward_type)}${x.value ? ' · ' + money(x.value) : ''}</span></div>${A.can('loyalty.manage') ? `<div class="row"><button class="btn btn-sm btn-glass" type="button" data-e="${x.id}">Edit</button><button class="btn btn-sm btn-primary" type="button" data-give="${x.id}">Give to customer</button></div>` : ''}</div>`).join('') || A.empty('gift', 'No rewards')}</div>`;
      $('#add')?.addEventListener('click', () => A.form({ title: 'New reward', fields: rwF(), submit: async (f) => { await api.post('/api/admin/rewards', f); toast('Saved'); A.reload(); } }));
      $$('[data-e]', kp).forEach((b) => b.addEventListener('click', () => { const x = d.rewards.find((y) => y.id === +b.dataset.e); A.form({ title: 'Edit reward', fields: rwF(x), submit: async (f) => { await api.post('/api/admin/rewards', { ...f, id: x.id }); toast('Saved'); A.reload(); } }); }));
      $$('[data-give]', kp).forEach((b) => b.addEventListener('click', () => A.form({ title: 'Give reward', intro: '<p class="muted">Deducts the points from the customer (append-only ledger).</p>', fields: [{ name: 'customer_id', label: 'Customer ID', type: 'number', required: true }], submit: async (f) => { const out = await api.post(`/api/admin/rewards/${b.dataset.give}/redeem`, f); toast(`Reward given · balance ${out.balance}`); } })));
    }
  } });

  // =============================================================== L. Financial management
  A.page('finance', { title: 'Revenue & profit', perm: 'finance.view', async render(v, p, q) {
    const from = q.get('from') || A.today().slice(0, 8) + '01', to = q.get('to') || A.today();
    const d = await api.get(`/api/admin/finance/summary?from=${from}&to=${to}`);
    const R = d.revenue;
    v.innerHTML = A.head('Financial management', 'Booking revenue = verified payments minus refunds (advance and balance are separate payments, so nothing is counted twice). Outstanding due is not revenue.', A.csv('financial', d.from, d.to)) +
      `<form class="toolbar" id="flt"><input class="input" type="date" name="from" value="${d.from}" aria-label="From"><input class="input" type="date" name="to" value="${d.to}" aria-label="To"><button class="btn btn-glass" type="submit">${svg('filter')} Apply</button><a class="chip" href="#/finance?from=${A.today()}&to=${A.today()}">Today</a><a class="chip" href="#/finance?from=${A.addDays(A.today(), -6)}&to=${A.today()}">7 days</a><a class="chip" href="#/finance?from=${A.today().slice(0, 8)}01&to=${A.today()}">This month</a><a class="chip" href="#/finance?from=${A.today().slice(0, 4)}-01-01&to=${A.today()}">This year</a></form>
      <div class="grid g-kpi">${A.kpi('cash', R.total, 'Total revenue', { isMoney: true })}${A.kpi('receipt', d.expenses_total, 'Total expenses', { isMoney: true })}${A.kpi('chart', d.gross_profit, 'Gross profit', { isMoney: true, sub: 'revenue − cost of goods' })}${A.kpi('star', d.net_profit, 'Net profit', { isMoney: true })}${A.kpi('wallet', d.outstanding_due.total, 'Outstanding due', { isMoney: true })}${A.kpi('refresh', d.refunds, 'Refunds', { isMoney: true })}</div>
      <div class="split" style="margin-top:16px"><div class="stack"><div class="card"><h3>Daily summary</h3>${NX7.barChart(d.daily.map((x) => ({ label: x.date, short: x.date.slice(8), booking: x.booking, sales: x.sales, expenses: x.expenses })), { keys: ['booking', 'sales', 'expenses'], labels: ['Booking revenue', 'Product sales', 'Expenses'], fmt: (n) => '৳' + NX7.num(n) })}</div>
        <div class="card"><h3>Monthly summary</h3>${A.table([['Month', (m) => m.month], ['Bookings', (m) => money(m.booking)], ['Sales', (m) => money(m.sales)], ['Expenses', (m) => money(m.expenses)], ['Net (before COGS)', (m) => `<b>${money(m.booking + m.sales - m.expenses)}</b>`]], d.monthly)}</div></div>
      <div class="stack"><div class="card"><h3>Revenue categories</h3>${NX7.donut([['Booking', R.booking], ['Additional items', R.sales], ['Tournament', R.tournament], ['Membership', R.membership], ['Other', R.other - R.membership]].filter(([, x]) => x > 0).map(([label, value]) => ({ label, value })))}${R.total === 0 ? '<p class="muted">No revenue in this period.</p>' : ''}</div>
        <div class="card"><h3>Booking revenue by facility</h3>${Object.entries(d.booking_by_facility).map(([k, x]) => `<div class="sum-row"><span>${actIcon(k)} ${h(A.act(k).name_en)}</span><b>${money(x)}</b></div>`).join('') || '<p class="muted">None.</p>'}</div>
        <div class="card"><h3>Profit & loss</h3><div class="sum-row"><span>Total revenue</span><b>${money(R.total)}</b></div><div class="sum-row"><span>− Cost of goods sold</span><span>${money(d.cost_of_goods)}</span></div><div class="sum-row total"><span>Gross profit</span><b>${money(d.gross_profit)}</b></div>${Object.entries(d.expenses).map(([k, x]) => `<div class="sum-row"><span>− ${A.label(k)}</span><span>${money(x)}</span></div>`).join('')}<div class="sum-row total"><span>Net profit</span><b>${money(d.net_profit)}</b></div><p class="small muted">Inventory purchased in period: ${money(d.inventory_purchased)} (counted through cost of goods when sold, not as an expense).</p></div></div></div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/finance?' + new URLSearchParams(new FormData(e.target))); });
  } });
  A.page('expenses', { title: 'Expenses', perm: 'expenses.view', async render(v, p, q) {
    const from = q.get('from') || A.today().slice(0, 8) + '01', to = q.get('to') || A.today(), tab = q.get('tab') || 'expenses';
    const d = await api.get(`/api/admin/expenses?from=${from}&to=${to}`);
    const can = A.can('expenses.edit');
    const expF = (x = {}) => [{ name: 'category', label: 'Category', type: 'select', options: d.categories.map((c) => [c, A.label(c)]), value: x.category }, { name: 'amount', label: 'Amount (৳)', type: 'money', value: x.amount, required: true }, { name: 'business_date', label: 'Date', type: 'date', value: x.business_date || A.today() }, { name: 'paid_to', label: 'Paid to', value: x.paid_to }, { name: 'method', label: 'Paid by', type: 'select', options: A.meta.payment_methods.map((m) => [m.code, m.name_en]), value: x.method }, { name: 'description', label: 'Description', full: true, value: x.description, required: true }];
    v.innerHTML = A.head(tab === 'revenue' ? 'Other revenue' : 'Expenses', 'Corrections are made by voiding (with a reason) — financial records keep an audit trail.', `${A.csv('expenses', from, to)}${can ? `<button class="btn btn-primary" type="button" id="add">${svg('plus')} ${tab === 'revenue' ? 'Add revenue' : 'Add expense'}</button>` : ''}`) +
      A.tabs('e', [[`#/expenses?tab=expenses&from=${from}&to=${to}`, 'Expenses'], [`#/expenses?tab=revenue&from=${from}&to=${to}`, 'Other revenue']], `#/expenses?tab=${tab}&from=${from}&to=${to}`) +
      `<form class="toolbar" id="flt"><input type="hidden" name="tab" value="${tab}"><input class="input" type="date" name="from" value="${from}" aria-label="From"><input class="input" type="date" name="to" value="${to}" aria-label="To"><button class="btn btn-glass" type="submit">${svg('filter')}</button></form>` +
      (tab === 'revenue' ? `<div class="card pad-sm">${A.table([['Date', (x) => A.d(x.business_date)], ['Category', (x) => A.label(x.category)], ['Description', (x) => h(x.description)], ['Amount', (x) => `<b>${money(x.amount)}</b>`], ['Status', (x) => `${A.badge(x.status === 'void' ? 'void' : 'active', A.label(x.status))}<div class="small muted">${h(x.void_reason || '')}</div>`], ['', (x) => can && x.status === 'active' ? `<button class="btn btn-sm btn-danger" type="button" data-vr="${x.id}">Void</button>` : '', { cls: 'actions' }]], d.other_revenue, { empty: A.empty('cash', 'No other revenue', 'Membership or other income goes here.') })}</div>`
        : `<div class="grid g-kpi" style="margin-bottom:16px">${d.categories.map((c) => { const s = d.expenses.filter((x) => x.category === c && x.status === 'active').reduce((a, x) => a + x.amount, 0); return s ? A.kpi('receipt', s, A.label(c), { isMoney: true }) : ''; }).join('')}</div>
          <div class="card pad-sm">${A.table([['Date', (x) => `${A.d(x.business_date)} ${A.sample(x.is_sample)}`], ['Category', (x) => A.label(x.category)], ['Description', (x) => `${h(x.description)}<div class="small muted">${h(x.paid_to || '')}</div>`], ['Amount', (x) => `<b>${money(x.amount)}</b>`], ['By', (x) => h(x.staff_name || '')], ['Status', (x) => `${A.badge(x.status === 'void' ? 'void' : 'active', A.label(x.status))}<div class="small muted">${h(x.void_reason || '')}</div>`],
            ['', (x) => can && x.status === 'active' ? `<button class="btn btn-sm btn-glass" type="button" data-e="${x.id}">Edit</button> <button class="btn btn-sm btn-danger" type="button" data-v="${x.id}">Void</button>` : '', { cls: 'actions' }]], d.expenses, { empty: A.empty('receipt', 'No expenses in this period') })}</div>`);
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/expenses?' + new URLSearchParams(new FormData(e.target))); });
    $('#add')?.addEventListener('click', () => (tab === 'revenue' ? A.form({ title: 'Add other revenue', fields: [{ name: 'category', label: 'Category', type: 'select', options: [['membership', 'Membership'], ['other', 'Other']] }, { name: 'amount', label: 'Amount (৳)', type: 'money', required: true }, { name: 'business_date', label: 'Date', type: 'date', value: A.today() }, { name: 'method', label: 'Received by', type: 'select', options: A.meta.payment_methods.map((m) => [m.code, m.name_en]) }, { name: 'description', label: 'Description', full: true, required: true }], submit: async (f) => { await api.post('/api/admin/other-revenue', f); toast('Saved'); A.reload(); } })
      : A.form({ title: 'Add expense', fields: expF(), submit: async (f) => { await api.post('/api/admin/expenses', f); toast('Saved'); A.reload(); } })));
    $$('[data-e]', v).forEach((b) => b.addEventListener('click', () => { const x = d.expenses.find((y) => y.id === +b.dataset.e); A.form({ title: 'Edit expense', fields: [...expF(x), { name: 'reason', label: 'Reason for change', full: true }], submit: async (f) => { await api.patch('/api/admin/expenses/' + x.id, f); toast('Saved'); A.reload(); } }); }));
    $$('[data-v]', v).forEach((b) => b.addEventListener('click', async () => { const r = await A.reason('Void expense', { cls: 'btn-danger' }); if (r) A.act$(() => api.post(`/api/admin/expenses/${b.dataset.v}/void`, { reason: r }), 'Voided'); }));
    $$('[data-vr]', v).forEach((b) => b.addEventListener('click', async () => { const r = await A.reason('Void revenue entry', { cls: 'btn-danger' }); if (r) A.act$(() => api.post(`/api/admin/other-revenue/${b.dataset.vr}/void`, { reason: r }), 'Voided'); }));
  } });
})();
