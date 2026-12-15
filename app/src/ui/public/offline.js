/* global document, window, location */
// Offline page (offline.html, answered by sw.js when the Mac can't be reached): check every few seconds (backing off
// to 30 s, at once when the phone is back online or the app comes to the front) and reload once the Mac answers.
(function () {
  var DOWN = [502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530];
  var delay = 2000;
  var timer = null;
  var busy = false;
  var status = document.getElementById('status');

  function schedule() {
    clearTimeout(timer);
    status.textContent = 'Retrying in ' + Math.round(delay / 1000) + ' s…';
    timer = setTimeout(check, delay);
    delay = Math.min(delay * 2, 30000);
  }

  function check() {
    if (busy) return;
    busy = true;
    clearTimeout(timer);
    status.textContent = 'Checking…';
    // any answer that is not Cloudflare's "origin down" means the Mac is reachable again (a redirect to the
    // Cloudflare Access sign-in included)
    fetch('/healthz', { cache: 'no-store', redirect: 'manual', credentials: 'same-origin' })
      .then(function (res) {
        if (DOWN.indexOf(res.status) >= 0) throw new Error('down');
        status.textContent = 'Connected. Opening…';
        location.reload();
      })
      .catch(function () {
        busy = false;
        schedule();
      });
  }

  function now() {
    delay = 2000;
    check();
  }

  document.getElementById('retry').addEventListener('click', now);
  window.addEventListener('online', now);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') now();
  });
  schedule();
})();
