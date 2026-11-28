(function () {
  'use strict';
  const b = document.getElementById('checkin');
  if (!b) return;
  b.addEventListener('click', async () => {
    const msg = document.getElementById('checkin-msg');
    try {
      await NX7.api.post('/api/admin/vouchers/checkin/' + encodeURIComponent(b.dataset.token));
      msg.textContent = 'Checked in. The voucher is now marked as used.';
      b.remove();
    } catch (e) { msg.textContent = e.message; }
  });
})();
