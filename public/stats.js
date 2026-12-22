/* Frank Watson - anonymous, cookieless visitor statistics.
   Sends small events to this site's own server (/api/stats). Nothing is stored
   on the visitor's device. Respects Do Not Track and Global Privacy Control. */
(function () {
  'use strict';
  try { localStorage.removeItem('fw_stats_v1'); } catch (e) {} // counter of the previous version
  if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl || navigator.webdriver) return;

  function send(o) {
    var b = JSON.stringify(o);
    try { if (navigator.sendBeacon && navigator.sendBeacon('/api/stats', new Blob([b], { type: 'application/json' }))) return; } catch (e) {}
    try { fetch('/api/stats', { method: 'POST', body: b, keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } }).catch(function () {}); } catch (e) {}
  }
  var q = new URLSearchParams(location.search), tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  send({ t: 'view', p: location.pathname, r: document.referrer.split('?')[0], us: q.get('utm_source') || '', uc: q.get('utm_campaign') || '',
    w: innerWidth, l: (navigator.language || '').slice(0, 5), z: tz });

  /* sections that came into view */
  if (window.IntersectionObserver) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); send({ t: 'section', n: e.target.id }); } });
    }, { rootMargin: '-40% 0px -40% 0px' });
    document.querySelectorAll('section[id]').forEach(function (s) { io.observe(s); });
  }

  /* clicks */
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a,button');
    if (!a) return;
    var href = a.getAttribute('href') || '', store = a.getAttribute('data-store'), gig = a.closest('.gig');
    if (store) return send({ t: 'click', k: 'music', s: store, n: a.getAttribute('data-track') || '' });
    if (/^mailto:/.test(href)) return send({ t: 'click', k: 'booking' });
    if (gig && href) return send({ t: 'click', k: 'show', n: (gig.querySelector('h3') || a).textContent });
    if (a.classList.contains('consent-accept') || a.id === 'cookie-accept') return send({ t: 'click', k: 'player' });
    if (/^https?:/.test(href)) {
      var h = new URL(href).hostname.replace(/^www\./, '');
      if (h !== location.hostname.replace(/^www\./, '')) send({ t: 'click', k: 'out', n: a.getAttribute('aria-label') || h });
    }
  }, true);

  /* time on page (only while visible), scroll depth, load speed */
  var last = document.hidden ? 0 : Date.now(), secs = 0, deep = 0, sent = 0, lcp = 0, lcpSent = false;
  function tick() { var n = Date.now(); if (last) secs += Math.min(60, (n - last) / 1000); last = document.hidden ? 0 : n; }
  addEventListener('scroll', function () {
    var h = document.documentElement;
    deep = Math.max(deep, (h.scrollTop + h.clientHeight) / h.scrollHeight * 100);
  }, { passive: true });
  try { new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { lcp = e.startTime; }); }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) {}
  function flush() {
    tick();
    var o = { t: 'time', s: Math.round(secs) }, d = [25, 50, 75, 100].filter(function (x) { return deep >= x - 1 && x > sent; });
    secs -= o.s;
    if (d.length) { o.d = d; sent = d[d.length - 1]; }
    if (lcp && !lcpSent) { o.v = Math.round(lcp); lcpSent = true; }
    if (o.s > 0 || o.d || o.v) send(o);
  }
  setInterval(function () { if (!document.hidden) flush(); }, 30000);
  document.addEventListener('visibilitychange', function () { if (document.hidden) flush(); else last = Date.now(); });
  addEventListener('pagehide', flush);
})();
