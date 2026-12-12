'use strict';
// A small in-memory fake of Google's OAuth token endpoint and Drive v3 (folders, resumable uploads, list, download,
// delete) for tests/drive_backup.test.js and local screenshots. Point the app at it with NX7_GOOGLE_OAUTH_BASE /
// NX7_GOOGLE_DRIVE_BASE. Accepts the code "good-code" and the client secret "GOCSPX-test-secret-123".
const http = require('http');

const G = { files: new Map(), seq: 0, sessions: new Map(), revoked: new Set(), calls: [], failUploads: false };
const fake = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const json = (code, o, h = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    G.calls.push(`${req.method} ${u.pathname}`);
    if (u.pathname === '/token') {
      const f = new URLSearchParams(body.toString());
      if (f.get('client_secret') !== 'GOCSPX-test-secret-123') return json(401, { error: 'invalid_client' });
      if (f.get('grant_type') === 'authorization_code') {
        if (f.get('code') !== 'good-code' || f.get('redirect_uri') !== 'postmessage') return json(400, { error: 'invalid_grant', error_description: 'Bad code' });
        const idt = 'x.' + Buffer.from(JSON.stringify({ email: 'venue.owner@example.com' })).toString('base64url') + '.y';
        return json(200, { access_token: 'at-1', expires_in: 3599, refresh_token: 'rt-1', scope: 'openid email https://www.googleapis.com/auth/drive.file', id_token: idt });
      }
      if (G.revoked.has(f.get('refresh_token'))) return json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
      return json(200, { access_token: 'at-2', expires_in: 3599 });
    }
    if (u.pathname === '/revoke') { G.revoked.add(new URLSearchParams(body.toString()).get('token')); return json(200, {}); }
    if (!/^Bearer at-/.test(req.headers.authorization || '') && !u.pathname.startsWith('/upload/session/')) return json(401, { error: { message: 'no token' } });
    if (u.pathname === '/drive/v3/files' && req.method === 'GET') {
      const q = u.searchParams.get('q');
      const parent = (/'([^']+)' in parents/.exec(q) || [])[1];
      const name = (/name = '([^']+)'/.exec(q) || [])[1];
      const isFolder = /mimeType = 'application\/vnd.google-apps.folder'/.test(q), notFolder = /mimeType != /.test(q);
      const files = [...G.files.values()].filter((f) => !f.trashed && f.parents.includes(parent) && (!name || f.name === name) && (!isFolder || f.folder) && (!notFolder || !f.folder));
      return json(200, { files: files.map(({ id, name: n, data, appProperties, createdTime }) => ({ id, name: n, size: String(data ? data.length : 0), appProperties, createdTime })) });
    }
    if (u.pathname === '/drive/v3/files' && req.method === 'POST') {
      const m = JSON.parse(body.toString());
      const id = 'f' + (++G.seq);
      G.files.set(id, { id, name: m.name, folder: true, parents: m.parents || ['root'], createdTime: new Date().toISOString() });
      return json(200, { id });
    }
    if (u.pathname === '/upload/drive/v3/files' && req.method === 'POST') {
      if (G.failUploads) return json(503, { error: { message: 'Backend Error' } });
      const sid = 's' + (++G.seq);
      G.sessions.set(sid, JSON.parse(body.toString()));
      res.writeHead(200, { location: `http://127.0.0.1:${fake.address().port}/upload/session/${sid}` }); return res.end();
    }
    if (u.pathname.startsWith('/upload/session/') && req.method === 'PUT') {
      const m = G.sessions.get(u.pathname.split('/').pop());
      const id = 'f' + (++G.seq);
      G.files.set(id, { id, name: m.name, parents: m.parents, appProperties: m.appProperties, data: body, createdTime: new Date(Date.now() + G.seq).toISOString() });
      return json(200, { id, name: m.name, size: String(body.length) });
    }
    const m = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (m) {
      const f = G.files.get(m[1]);
      if (!f) return json(404, { error: { message: 'File not found' } });
      if (req.method === 'DELETE') { G.files.delete(f.id); res.writeHead(204); return res.end(); }
      if (u.searchParams.get('alt') === 'media') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(f.data); }
      return json(200, { id: f.id, trashed: !!f.trashed });
    }
    json(404, { error: { message: 'unknown ' + u.pathname } });
  });
});

module.exports = { G, fake };
