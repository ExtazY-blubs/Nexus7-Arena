'use strict';
// Minimal SMTP client using only Node's built-in net/tls (no packages). Made for Gmail:
//   host smtp.gmail.com, port 465 (TLS from the start) or 587 (STARTTLS), user = the Gmail address,
//   password = a Google "App Password" (Google Account > Security > 2-Step Verification > App passwords).
// It sends plain-text UTF-8 mail. Errors carry the server's reply so the admin screen can show what went wrong.
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');

const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
// Subject / names with non-ASCII characters (e.g. Bangla) use RFC 2047 encoded-words.
const encWord = (s) => (/^[\x20-\x7E]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const cleanHeader = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();

function message({ from, fromName, to, subject, text }) {
  const domain = String(from).split('@')[1] || 'localhost';
  const body = String(text || '').replace(/\r?\n/g, '\r\n').split('\r\n').map((l) => (l.startsWith('.') ? '.' + l : l)).join('\r\n');
  return [
    `From: ${fromName ? `${encWord(cleanHeader(fromName))} <${from}>` : `<${from}>`}`,
    `To: <${to}>`,
    `Subject: ${encWord(cleanHeader(subject))}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(body).replace(/(.{76})/g, '$1\r\n'),
  ].join('\r\n');
}

/**
 * sendMail({ host, port, user, pass, from, fromName, to, subject, text, timeoutMs, plain })
 * plain: true only for local tests (no TLS). Resolves with the server's final reply.
 */
function sendMail(o) {
  const port = Number(o.port) || 465;
  const implicitTls = port === 465 && !o.plain;
  const timeout = o.timeoutMs || 20000;
  return new Promise((resolve, reject) => {
    let sock = implicitTls ? tls.connect({ host: o.host, port, servername: o.host }) : net.connect({ host: o.host, port });
    let buf = '', waiting = null, done = false;
    const fail = (e) => { if (done) return; done = true; try { sock.destroy(); } catch {} reject(e instanceof Error ? e : new Error(String(e))); };
    const timer = setTimeout(() => fail(new Error(`No answer from ${o.host}:${port} (timed out)`)), timeout);
    const attach = (s) => {
      s.setEncoding('utf8');
      s.on('data', (d) => {
        buf += d;
        // A reply is complete when its last line is "NNN text" (not "NNN-text").
        const lines = buf.split('\r\n');
        if (lines.length < 2) return;
        const last = lines[lines.length - 2];
        if (/^\d{3} /.test(last) && waiting) { const reply = buf; buf = ''; const w = waiting; waiting = null; w(reply); }
      });
      s.on('error', fail);
    };
    attach(sock);
    const read = () => new Promise((ok) => { waiting = ok; });
    const expect = async (codes) => {
      const r = await read();
      const code = Number(r.slice(0, 3));
      if (!codes.includes(code)) throw new Error(`Mail server said: ${r.trim().split('\r\n').pop()}`);
      return r;
    };
    const cmd = (line, codes) => { sock.write(line + '\r\n'); return expect(codes); };
    (async () => {
      await expect([220]);
      const name = 'nexus7.local';
      let ehlo = await cmd(`EHLO ${name}`, [250]);
      if (!implicitTls && !o.plain && /STARTTLS/i.test(ehlo)) {
        await cmd('STARTTLS', [220]);
        sock.removeAllListeners('data');
        sock = tls.connect({ socket: sock, servername: o.host });
        attach(sock);
        await new Promise((ok, no) => { sock.once('secureConnect', ok); sock.once('error', no); });
        ehlo = await cmd(`EHLO ${name}`, [250]);
      } else if (!implicitTls && !o.plain) {
        throw new Error('The mail server does not offer an encrypted connection; refusing to send the password in clear text.');
      }
      if (o.user) {
        await cmd('AUTH LOGIN', [334]);
        await cmd(b64(o.user), [334]);
        await cmd(b64(o.pass), [235]);
      }
      await cmd(`MAIL FROM:<${o.from}>`, [250]);
      await cmd(`RCPT TO:<${o.to}>`, [250, 251]);
      await cmd('DATA', [354]);
      const final = await cmd(message(o) + '\r\n.', [250]);
      try { sock.write('QUIT\r\n'); } catch {}
      clearTimeout(timer); done = true; sock.end();
      resolve(final.trim());
    })().catch((e) => { clearTimeout(timer); fail(e); });
  });
}

module.exports = { sendMail, message };
