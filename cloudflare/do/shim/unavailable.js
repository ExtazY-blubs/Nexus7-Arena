'use strict';
// Stand-in for Node-only packages (native code, local disk, child processes). Requiring is fine; using one says so clearly.
const msg = (n) => `${n} is not available on the Cloudflare version (see docs/cloudflare-migration).`;
module.exports = new Proxy(function unavailable() { throw new Error(msg('This feature')); }, {
  get: (t, k) => (k === '__esModule' ? false : k === 'default' ? module.exports : () => { throw new Error(msg(String(k))); }),
  apply: () => { throw new Error(msg('This feature')); },
});
