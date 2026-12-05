'use strict';
// Cloudflare replacement for src/smtp.js (same sendMail API and the same message format), on Cloudflare's TCP sockets
// (`connect` from cloudflare:sockets, handed in by index.js). Gmail: smtp.gmail.com port 465 (TLS from the start) or
// 587 (STARTTLS). Cloudflare does not allow port 25. The password never leaves the encrypted connection.
const { message } = require('../../../src/smtp.js');

let connectFn = null;
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');

function sendMail(o) {
  if (!connectFn) return Promise.reject(new Error('Sending e-mail is not available here.'));
  const port = Number(o.port) || 465;
  if (port === 25) return Promise.reject(new Error('Port 25 is blocked on Cloudflare. Use port 465 or 587.'));
  const implicitTls = port === 465 && !o.plain;
  const timeout = o.timeoutMs || 20000;
  return new Promise((resolve, reject) => {
    let sock = connectFn({ hostname: o.host, port }, { secureTransport: implicitTls ? 'on' : o.plain ? 'off' : 'starttls', allowHalfOpen: false });
    let reader, writer, buf = '', done = false;
    const dec = new TextDecoder(), enc = new TextEncoder();
    const fail = (e) => { if (done) return; done = true; clearTimeout(timer); try { sock.close(); } catch { /* closed */ } reject(e instanceof Error ? e : new Error(String(e))); };
    const timer = setTimeout(() => fail(new Error(`No answer from ${o.host}:${port} (timed out)`)), timeout);
    const use = (s) => { reader = s.readable.getReader(); writer = s.writable.getWriter(); };
    use(sock);
    // one complete reply: its last line is "NNN text" (not "NNN-text")
    async function read() {
      for (;;) {
        const lines = buf.split('\r\n');
        if (lines.length >= 2 && /^\d{3} /.test(lines[lines.length - 2])) { const r = buf; buf = ''; return r; }
        const { value, done: end } = await reader.read();
        if (end) throw new Error(`${o.host} closed the connection`);
        buf += dec.decode(value, { stream: true });
      }
    }
    const expect = async (codes) => {
      const r = await read();
      if (!codes.includes(Number(r.slice(0, 3)))) throw new Error(`Mail server said: ${r.trim().split('\r\n').pop()}`);
      return r;
    };
    const cmd = async (line, codes) => { await writer.write(enc.encode(line + '\r\n')); return expect(codes); };
    (async () => {
      await expect([220]);
      const name = 'nexus7.local';
      let ehlo = await cmd(`EHLO ${name}`, [250]);
      if (!implicitTls && !o.plain && /STARTTLS/i.test(ehlo)) {
        await cmd('STARTTLS', [220]);
        reader.releaseLock(); writer.releaseLock();
        sock = sock.startTls({ expectedServerHostname: o.host });
        use(sock);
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
      try { await writer.write(enc.encode('QUIT\r\n')); } catch { /* closing anyway */ }
      clearTimeout(timer); done = true;
      try { await sock.close(); } catch { /* closed */ }
      resolve(final.trim());
    })().catch(fail);
  });
}

module.exports = { sendMail, message, setConnect: (fn) => { connectFn = fn; } };
