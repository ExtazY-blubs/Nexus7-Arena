// The Cloudflare SMTP client (do/shim/smtp.js) against a scripted fake mail server (no network): implicit TLS (465),
// STARTTLS (587), refusing to send a password without encryption, and server errors passed on to the admin screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const smtp = require('../do/shim/smtp.js');

function fakeServer({ starttls = true, failAt = null } = {}) {
  const log = { lines: [], opts: [], tls: false };
  let inData = false, data = '';
  const make = () => {
    let push;
    const readable = new ReadableStream({ start(c) { push = (s) => c.enqueue(new TextEncoder().encode(s)); } });
    const reply = (line) => {
      log.lines.push(line);
      if (inData) { data += line + '\r\n'; if (data.endsWith('\r\n.\r\n')) { inData = false; log.data = data; push('250 2.0.0 OK queued\r\n'); } return; }
      const verb = line.split(' ')[0].toUpperCase();
      if (failAt && verb === failAt) return push('535 5.7.8 Username and Password not accepted\r\n');
      if (verb === 'EHLO') return push(`250-smtp.fake\r\n${starttls && !log.tls ? '250-STARTTLS\r\n' : ''}250 AUTH LOGIN PLAIN\r\n`);
      if (verb === 'STARTTLS') return push('220 2.0.0 Ready to start TLS\r\n');
      if (verb === 'AUTH') return push('334 VXNlcm5hbWU6\r\n');
      if (log.lines.length && log.lines[log.lines.length - 2]?.startsWith('AUTH')) return push('334 UGFzc3dvcmQ6\r\n');
      if (log.lines[log.lines.length - 3]?.startsWith('AUTH')) return push('235 2.7.0 Accepted\r\n');
      if (verb === 'MAIL' || verb === 'RCPT') return push('250 2.1.0 OK\r\n');
      if (verb === 'DATA') { inData = true; data = ''; return push('354 Go ahead\r\n'); }
      if (verb === 'QUIT') return push('221 bye\r\n');
      return push('500 what\r\n');
    };
    let pending = '';
    const writable = new WritableStream({ write(chunk) {
      pending += new TextDecoder().decode(chunk);
      let i; while ((i = pending.indexOf('\r\n')) >= 0) { const line = pending.slice(0, i); pending = pending.slice(i + 2); reply(line); }
    } });
    setTimeout(() => { if (!log.greeted) { log.greeted = true; push('220 smtp.fake ESMTP\r\n'); } });
    return { readable, writable, close: async () => {}, startTls() { log.tls = true; return make(); } };
  };
  return { log, connect: (addr, opts) => { log.opts.push({ addr, opts }); return make(); } };
}
const mail = { host: 'smtp.gmail.com', user: 'venue@example.com', pass: 'app-password-test', from: 'venue@example.com', fromName: 'নেক্সাস৭ Arena', to: 'player@example.com', subject: 'আপনার কোড', text: 'Code 123456\n.dot line' };

test('port 465: TLS from the start, AUTH LOGIN, message sent', async () => {
  const f = fakeServer(); smtp.setConnect(f.connect);
  const r = await smtp.sendMail({ ...mail, port: 465 });
  assert.match(r, /^250/);
  assert.deepEqual(f.log.opts[0], { addr: { hostname: 'smtp.gmail.com', port: 465 }, opts: { secureTransport: 'on', allowHalfOpen: false } });
  assert.ok(f.log.lines.includes(Buffer.from('venue@example.com').toString('base64')));
  assert.ok(f.log.lines.includes('RCPT TO:<player@example.com>'));
  assert.match(f.log.data, /Subject: =\?UTF-8\?B\?/);
  assert.match(f.log.data, /From: =\?UTF-8\?B\?[^?]+\?= <venue@example.com>/);
});

test('port 587: upgrades with STARTTLS before the password', async () => {
  const f = fakeServer(); smtp.setConnect(f.connect);
  await smtp.sendMail({ ...mail, port: 587 });
  assert.equal(f.log.opts[0].opts.secureTransport, 'starttls');
  const iTls = f.log.lines.indexOf('STARTTLS'), iAuth = f.log.lines.indexOf('AUTH LOGIN');
  assert.ok(iTls >= 0 && iAuth > iTls);
});

test('refuses to send the password when the server offers no encryption', async () => {
  const f = fakeServer({ starttls: false }); smtp.setConnect(f.connect);
  await assert.rejects(smtp.sendMail({ ...mail, port: 587 }), /refusing to send the password/);
  assert.ok(!f.log.lines.includes('AUTH LOGIN'));
});

test('a server refusal is reported with its own words; port 25 is refused up front', async () => {
  const f = fakeServer({ failAt: 'MAIL' }); smtp.setConnect(f.connect);
  await assert.rejects(smtp.sendMail({ ...mail, port: 465 }), /Mail server said: 535/);
  await assert.rejects(smtp.sendMail({ ...mail, port: 25 }), /Port 25 is blocked/);
});
