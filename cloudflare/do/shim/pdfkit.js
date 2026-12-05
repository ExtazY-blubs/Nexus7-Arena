'use strict';
// pdfkit inside the Worker bundle: its built-in fonts are normally loaded from its package folder at run time, which a
// bundle does not have, so the ones the vouchers use are registered here (the voucher's own fonts are embedded files).
const pdfkit = require('../../../node_modules/pdfkit/js/pdfkit.js');
pdfkit.registerStdFonts(
  require('../../../node_modules/pdfkit/js/standard-fonts/Helvetica.cjs'),
  require('../../../node_modules/pdfkit/js/standard-fonts/HelveticaBold.cjs'),
);
module.exports = pdfkit;
