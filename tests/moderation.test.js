'use strict';
// v6.2 staff management of PUBLIC community content: reports, edit (audited, labelled), hide comments, remove posts.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { Client, db } = T;

before(async () => { await T.start(); });
after(() => T.stop());

test('players report posts/comments; staff dismiss or hide; all reports on the item close together', async () => {
  const a = await T.newCustomer(), b = await T.newCustomer(), c = await T.newCustomer();
  const post = (await a.post('/api/me/posts', { body: 'Selling tickets, call 01712345678' })).data.post;
  assert.equal((await a.post('/api/me/report', { post_id: post.id, reason: 'spam' })).status, 400); // not your own
  assert.equal((await b.post('/api/me/report', { post_id: post.id, reason: 'nonsense' })).status, 400);
  assert.equal((await b.post('/api/me/report', { post_id: post.id, reason: 'spam', note: 'phone number' })).status, 200);
  await c.post('/api/me/report', { post_id: post.id, reason: 'fake' });
  const mod = await T.newStaff('super_admin');
  let r = await mod.get('/api/admin/community/reports');
  const mine = r.data.reports.filter((x) => x.target && x.target.id === post.id);
  assert.equal(mine.length, 2); assert.equal(mine[0].target.type, 'post');
  assert.equal((await mod.post(`/api/admin/community/reports/${mine[0].id}`, { action: 'hide', note: 'Spam' })).status, 200);
  assert.equal((await mod.get('/api/admin/community/reports')).data.reports.filter((x) => x.target && x.target.id === post.id).length, 0);
  assert.ok(!(await new Client().get('/api/public/community')).data.posts.some((p) => p.id === post.id));
  // comment report + hide
  const p2 = (await a.post('/api/me/posts', { body: 'Great turf tonight' })).data.post;
  const cm = (await b.post(`/api/me/posts/${p2.id}/comments`, { body: 'rude words' })).data.comments[0];
  await c.post('/api/me/report', { comment_id: cm.id, reason: 'abuse' });
  r = await mod.get('/api/admin/community/reports');
  const rep = r.data.reports.find((x) => x.target && x.target.type === 'comment' && x.target.id === cm.id);
  await mod.post(`/api/admin/community/reports/${rep.id}`, { action: 'hide' });
  assert.equal((await new Client().get(`/api/public/community/posts/${p2.id}/comments`)).data.comments.length, 0);
  assert.equal((await mod.post(`/api/admin/community/comments/${cm.id}/moderate`, { action: 'show' })).status, 200);
  assert.equal((await new Client().get(`/api/public/community/posts/${p2.id}/comments`)).data.comments.length, 1);
});

test('staff edit a post with a reason (old text kept in the audit log, post labelled), or remove it; cashier cannot', async () => {
  const a = await T.newCustomer();
  const post = (await a.post('/api/me/posts', { body: 'Call me on 01799999999 for a match' })).data.post;
  const mod = await T.newStaff('super_admin');
  assert.equal((await mod.patch(`/api/admin/community/posts/${post.id}`, { body: 'Message me for a match' })).status, 400); // reason needed
  assert.equal((await mod.patch(`/api/admin/community/posts/${post.id}`, { body: 'Message me for a match', reason: 'Phone number removed' })).status, 200);
  const pub = (await new Client().get('/api/public/community')).data.posts.find((p) => p.id === post.id);
  assert.equal(pub.body, 'Message me for a match'); assert.equal(pub.edited_by_staff, true);
  const log = db.get().prepare(`SELECT * FROM audit_logs WHERE action = 'community.post_edit' AND entity_id = ?`).get(String(post.id));
  assert.ok(log && log.old_values.includes('01799999999'));
  const cashier = await T.newStaff('cashier');
  assert.equal((await cashier.patch(`/api/admin/community/posts/${post.id}`, { body: 'x', reason: 'y' })).status, 403);
  assert.equal((await mod.post(`/api/admin/community/posts/${post.id}/moderate`, { action: 'remove' })).status, 400);
  assert.equal((await mod.post(`/api/admin/community/posts/${post.id}/moderate`, { action: 'remove', reason: 'Duplicate' })).status, 200);
  assert.ok(!(await new Client().get('/api/public/community')).data.posts.some((p) => p.id === post.id));
});
