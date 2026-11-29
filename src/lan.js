'use strict';
// Finds the address phones on the same Wi-Fi should use. Windows/Mac often have extra virtual network adapters
// (WSL, Hyper-V, VirtualBox, VMware, Docker, VPNs) whose addresses do NOT work from a phone, so those are listed last
// and labelled, and the real Wi-Fi/Ethernet address is shown first (with a QR code to scan).
const os = require('os');

const VIRTUAL = /(vethernet|virtualbox|vbox|vmware|vmnet|wsl|hyper-v|docker|br-|veth|loopback|tailscale|zerotier|utun|tun|tap|ppp|vpn|hamachi|radmin|npcap|bluetooth)/i;
const privateRank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);

function addresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      const virtual = VIRTUAL.test(name);
      const wifi = /(wi-?fi|wlan|wireless|en0|wlp)/i.test(name);
      out.push({ name, ip: a.address, virtual, wifi, rank: (virtual ? 10 : 0) + (wifi ? 0 : 1) + privateRank(a.address) * 2 });
    }
  }
  return out.sort((x, y) => x.rank - y.rank);
}

async function qr(url) {
  try { return await require('qrcode').toString(url, { type: 'terminal', small: true }); } catch { return ''; }
}

module.exports = { addresses, qr };
