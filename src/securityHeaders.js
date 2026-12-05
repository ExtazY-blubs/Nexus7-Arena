'use strict';
// Security headers of every page (helmet options), shared by server.js and the Cloudflare static-site build
// (cloudflare/tools/build-site.mjs writes them into Pages' _headers file), so both versions send the same headers.
function helmetOptions(config) {
  return {
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'", 'https://challenges.cloudflare.com', 'https://accounts.google.com/gsi/client'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://accounts.google.com/gsi/style'],
      'img-src': ["'self'", 'data:', 'blob:'],
      'frame-src': ['https://www.google.com', 'https://maps.google.com', 'https://challenges.cloudflare.com', 'https://accounts.google.com/gsi/'],
      'font-src': ["'self'"],
      'connect-src': ["'self'", 'https://accounts.google.com/gsi/', ...(config.cookieSecure ? ['wss:'] : ['ws:', 'wss:'])],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'script-src-attr': ["'none'"],
      'worker-src': ["'self'"],
      'manifest-src': ["'self'"],
      'frame-ancestors': ["'none'"],
      'form-action': ["'self'"],
      'upgrade-insecure-requests': config.cookieSecure ? [] : null,
    },
  },
  strictTransportSecurity: config.cookieSecure ? { maxAge: 31536000, includeSubDomains: true } : false,
  crossOriginEmbedderPolicy: false,
  // Google sign-in opens a pop-up that must be able to answer this page.
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
};
}
const PERMISSIONS = 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), magnetometer=(), gyroscope=(), accelerometer=(), browsing-topics=(), interest-cohort=()';

module.exports = { helmetOptions, PERMISSIONS };
