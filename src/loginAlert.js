'use strict';
// Staff sign-in alerts: every successful staff sign-in queues an e-mail to the Super Admin's private address
// (Admin > Security > Staff sign-in alerts, or STAFF_LOGIN_ALERT_EMAIL in .env). The address is never shown publicly.
// Honest delivery: messaging.send() only reports "sent" when an e-mail provider is connected and the request worked;
// until then the alert is kept in the outbox as "not_configured". An alert problem never blocks the sign-in.
const settings = require('./settings');
const messaging = require('./messaging');
const perms = require('./permissions');

const address = () => String(settings.get('staff_login_alert_email') || process.env.STAFF_LOGIN_ALERT_EMAIL || '').trim();
const mask = (e) => (e ? e.replace(/^(.)(.*)(@.*)$/, (m, a, b, c) => a + '*'.repeat(Math.min(6, b.length)) + c) : '');

function staffSignedIn(staff, req) {
  try {
    const to = address();
    if (!to) return null;
    const when = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short' });
    const ua = String(req.get('user-agent') || 'unknown device').slice(0, 160);
    const body = [
      `${staff.full_name} (${staff.username}, ${perms.roleLabel(staff.role)}) signed in to the Nexus7 Arena admin panel.`,
      `Time: ${when} (Bangladesh time)`, `IP address: ${req.ip || 'unknown'}`, `Device: ${ua}`,
      '', 'If you did not expect this, open Admin > Security, end that session and change the password.',
    ].join('\n');
    return messaging.send('email', to, body, { subject: `Staff sign-in: ${staff.full_name}`, purpose: 'staff_login_alert' });
  } catch { return null; }
}

module.exports = { address, mask, staffSignedIn };
