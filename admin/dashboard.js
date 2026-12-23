/* Statistics screens of the admin panel. Plain data drawing, no secrets. */
(function () {
  'use strict';
  var RANGES = [['today', 'Vandaag'], ['7', '7 d'], ['30', '30 d'], ['90', '90 d'], ['365', '1 jaar'], ['all', 'Alles']];
  var TABS = [['sum', 'Overzicht'], ['src', 'Herkomst'], ['aud', 'Publiek'], ['use', 'Gedrag'], ['mus', 'Muziek en shows']];
  var DAYS = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'];
  var SECT = { top: 'Startscherm', about: 'Biografie', music: 'Luisteren', mixes: 'Nieuwste mixes', videos: 'Video\'s', playlist: 'Playlist', disco: 'Discografie', radio: 'Radio', shows: 'Shows', social: 'Sociale media', contact: 'Boeking' };
  var PAGE = { '/': 'Homepage', '/50.html': 'Frank turns 50', '/privacy.html': 'Privacy' };
  var ACT = { music: 'Muzieklinks', show: 'Shows en tickets', out: 'Sociale en andere links', player: 'Spelers geladen (cookies aanvaard)', booking: 'Boekingsmail' };
  var range = '30', tab = 'sum', metric = 'visitors', D = null, host, api, el, wait = false, err = '', table = false, sort = 'date', timer;

  var nf = new Intl.NumberFormat('nl-BE'), n1 = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 1 });
  var num = function (n) { return nf.format(n); };
  var pct = function (a, b) { return b ? Math.round(a / b * 100) + '%' : '–'; };
  var dur = function (s) { s = Math.round(s); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0'); };
  var day = function (d, y) { return new Date(d + 'T12:00:00').toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: y ? 'numeric' : undefined }); };
  var names = function (type, code) { try { return new Intl.DisplayNames('nl', { type: type }).of(code) || code; } catch (e) { return code; } };
  var pairs = function (o) { return Object.keys(o).map(function (k) { return [k, o[k]]; }).sort(function (a, b) { return b[1] - a[1]; }); };
  var add = function (o) { return Object.keys(o).reduce(function (a, k) { return a + o[k]; }, 0); };

  /* ---------- tooltip ---------- */
  var tip;
  function showTip(x, y, lines) {
    if (!tip) { tip = el('div', { className: 'tip', role: 'status' }); document.body.append(tip); }
    tip.replaceChildren.apply(tip, lines.map(function (l, i) { return el(i ? 'div' : 'b', { textContent: l }); }));
    tip.hidden = false;
    var w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)) + 'px';
    tip.style.top = (y - h - 14 < 8 ? y + 18 : y - h - 14) + 'px';
  }
  function hideTip() { if (tip) tip.hidden = true; }

  /* ---------- pieces ---------- */
  function card(title, body, opt) {
    opt = opt || {};
    return el('div', { className: 'card' + (opt.wide ? ' wide' : '') }, [
      el('div', { className: 'cardhead' }, [el('h3', { textContent: title }), opt.side || null]),
      opt.note ? el('p', { className: 'hint', textContent: opt.note }) : null].concat(body));
  }
  var none = function (t) { return el('p', { className: 'none', textContent: t || 'Nog geen gegevens in deze periode.' }); };

  // horizontal bars; share is relative to `total`
  function bars(rows, total, opt) {
    opt = opt || {};
    if (!rows.length) return none(opt.empty);
    var max = Math.max.apply(null, rows.map(function (r) { return r[1]; })), cut = opt.max || 8;
    var box = el('div', { className: 'bars' });
    function fill(all) {
      box.replaceChildren.apply(box, (all ? rows : rows.slice(0, cut)).map(function (r) {
        return el('div', { className: 'bar' }, [
          el('span', { className: 'bn', textContent: r[0], title: r[0] }), el('span', { className: 'bv', textContent: num(r[1]) }),
          total ? el('span', { className: 'bp', textContent: pct(r[1], total) }) : null,
          el('span', { className: 'bt' }, el('i', { style: 'width:' + Math.max(1, r[1] / max * 100) + '%' }))]);
      }));
      if (rows.length > cut) box.append(el('button', { type: 'button', className: 'link', textContent: all ? 'Minder tonen' : 'Alle ' + rows.length + ' tonen', on: { click: function () { fill(!all); } } }));
    }
    fill(false);
    return box;
  }

  var S = 'http://www.w3.org/2000/svg';
  function svg(tag, a, kids) { var n = document.createElementNS(S, tag); Object.keys(a || {}).forEach(function (k) { n.setAttribute(k, a[k]); }); (kids || []).forEach(function (k) { n.append(k); }); return n; }
  function ticks(max) {
    var p = Math.pow(10, Math.floor(Math.log10(Math.max(max, 1)))), s = [1, 2, 5, 10].map(function (m) { return m * p / 5; }).find(function (x) { return max / x <= 4; }) || p * 2;
    s = Math.max(1, Math.ceil(s)); var o = []; for (var i = 0; i <= Math.ceil(Math.max(max, 1) / s); i++) o.push(i * s); return o;
  }

  // one series, optionally with the previous period as a quiet dashed line
  function line(pts, prev, unit) {
    var box = el('div', { className: 'plot', tabIndex: 0, role: 'img', 'aria-label': unit + ' per periode. Gebruik de pijltjestoetsen of open de tabel.' }), idx = -1;
    function paint() {
      var W = box.clientWidth, H = 240, L = 38, R = 10, T = 12, B = 28; if (!W) return;
      var vals = pts.map(function (p) { return p.v; }).concat(prev ? prev.map(function (p) { return p.v; }) : []);
      var tk = ticks(Math.max.apply(null, vals)), max = tk[tk.length - 1], n = pts.length;
      var X = function (i) { return n < 2 ? (L + W - R) / 2 : L + i / (n - 1) * (W - L - R); }, Y = function (v) { return H - B - v / max * (H - T - B); };
      var path = function (a) { return a.map(function (p, i) { return (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.v).toFixed(1); }).join(''); };
      var s = svg('svg', { width: W, height: H, 'aria-hidden': 'true' });
      tk.forEach(function (v) {
        s.append(svg('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'grid' }));
        var t = svg('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }); t.textContent = num(v); s.append(t);
      });
      var step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - L) / 74))));
      for (var i = 0; i < n; i += step) {
        var t = svg('text', { x: X(i), y: H - 8, 'text-anchor': i === 0 && n > 1 ? 'start' : X(i) > W - 40 ? 'end' : 'middle' }); t.textContent = pts[i].s; s.append(t);
      }
      if (prev) s.append(svg('path', { d: path(prev), class: 'prev' }));
      if (n > 1) { s.append(svg('path', { d: path(pts) + 'L' + X(n - 1) + ' ' + Y(0) + 'L' + X(0) + ' ' + Y(0) + 'Z', class: 'area' })); s.append(svg('path', { d: path(pts), class: 'line' })); }
      else s.append(svg('circle', { cx: X(0), cy: Y(pts[0].v), r: 5, class: 'dot' }));
      var hair = svg('line', { y1: T, y2: H - B, class: 'hair', visibility: 'hidden' }), dot = svg('circle', { r: 5, class: 'dot', visibility: 'hidden' });
      s.append(hair, dot); box.replaceChildren(s);
      box._at = function (i) {
        idx = Math.max(0, Math.min(n - 1, i)); var x = X(idx), r = box.getBoundingClientRect();
        hair.setAttribute('x1', x); hair.setAttribute('x2', x); dot.setAttribute('cx', x); dot.setAttribute('cy', Y(pts[idx].v));
        [hair, dot].forEach(function (e) { e.setAttribute('visibility', 'visible'); });
        showTip(r.left + x, r.top + Y(pts[idx].v), [pts[idx].l, num(pts[idx].v) + ' ' + unit.toLowerCase()].concat(prev && prev[idx] ? ['Vorige periode: ' + num(prev[idx].v)] : []));
      };
      box._off = function () { [hair, dot].forEach(function (e) { e.setAttribute('visibility', 'hidden'); }); hideTip(); };
      box._i = function (cx) { return Math.round((cx - box.getBoundingClientRect().left - L) / (W - L - R) * (n - 1)); };
    }
    box._at = box._off = box._i = function () {}; // replaced by paint()
    box.addEventListener('pointermove', function (e) { box._at(box._i(e.clientX)); });
    box.addEventListener('pointerdown', function (e) { box._at(box._i(e.clientX)); });
    box.addEventListener('pointerleave', function () { box._off(); });
    box.addEventListener('blur', function () { box._off(); });
    box.addEventListener('keydown', function (e) { var d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); box._at(idx + d); } });
    new ResizeObserver(paint).observe(box);
    return box;
  }

  /* ---------- series ---------- */
  function bucket(list, key) {
    if (range === 'today') return D.total.hours.slice(0, D.hour + 1).map(function (v, h) { return { v: v, s: h + ' u', l: h + ':00 – ' + h + ':59' }; });
    if (list.length <= 92) return list.map(function (p) { return { v: p[key], s: day(p.day), l: new Date(p.day + 'T12:00:00').toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long' }) }; });
    var o = []; // weeks, counted back from today so the last one is complete
    for (var e = list.length; e > 0; e -= 7) {
      var w = list.slice(Math.max(0, e - 7), e);
      o.unshift({ v: w.reduce(function (a, p) { return a + p[key]; }, 0), s: day(w[0].day), l: day(w[0].day) + ' – ' + day(w[w.length - 1].day, true) });
    }
    return o;
  }

  /* ---------- screens ---------- */
  function delta(now, old, lower) {
    if (old === null || old === undefined) return el('span', { className: 'delta', textContent: '' });
    if (!old) return el('span', { className: 'delta', textContent: 'Vorige periode: 0' });
    var d = Math.round((now - old) / old * 100), good = lower ? d < 0 : d > 0;
    return el('span', { className: 'delta ' + (d ? (good ? 'up' : 'down') : '') }, [d ? (d > 0 ? '▲ ' : '▼ ') : '', Math.abs(d) + '%']);
  }

  function summary() {
    var t = D.total, p = D.prev, today = range === 'today';
    var g = function (f) { return p ? f(p) : null; };
    var tiles = [
      ['visitors', 'Bezoekers', num(t.visitors), t.visitors, g(function (x) { return x.visitors; })],
      ['views', 'Paginaweergaven', num(t.views), t.views, g(function (x) { return x.views; })],
      ['sessions', 'Bezoeken', num(t.sessions), t.sessions, g(function (x) { return x.sessions; })],
      ['music', 'Klikken op muziek', num(t.action.music || 0), t.action.music || 0, g(function (x) { return x.action.music || 0; })],
      ['booking', 'Klikken op boeken', num(t.action.booking || 0), t.action.booking || 0, g(function (x) { return x.action.booking || 0; })],
      [null, 'Gemiddelde tijd', t.sessions ? dur(t.secs / t.sessions) : '–', t.sessions ? t.secs / t.sessions : 0, g(function (x) { return x.sessions ? x.secs / x.sessions : 0; })],
      [null, 'Pagina’s per bezoek', t.sessions ? n1.format(t.views / t.sessions) : '–', t.sessions ? t.views / t.sessions : 0, g(function (x) { return x.sessions ? x.views / x.sessions : 0; })],
      [null, 'Meteen weer weg', pct(t.bounces, t.sessions), t.sessions ? t.bounces / t.sessions : 0, g(function (x) { return x.sessions ? x.bounces / x.sessions : 0; }), true]
    ];
    var metric_ = today ? 'views' : metric;
    var label = tiles.find(function (x) { return x[0] === metric_; })[1], pts = bucket(D.series, metric_), prev = D.before && !today ? bucket(D.before, metric_) : null;
    var toggle = el('button', { type: 'button', className: 'link', textContent: table ? 'Grafiek' : 'Tabel', on: { click: function () { table = !table; draw(); } } });
    var span = { 7: '7 dagen', 30: '30 dagen', 90: '90 dagen', 365: '12 maanden' }[range];
    return [
      el('p', { className: 'compare', textContent: (p ? (today ? 'Vergeleken met heel gisteren.' : 'Vergeleken met de ' + span + ' ervoor.') : 'Nog geen vorige periode om mee te vergelijken.') + ' Vandaag loopt nog.' }),
      el('div', { className: 'tiles' }, tiles.map(function (x) {
        var can = x[0] && !today;
        return el(can ? 'button' : 'div', Object.assign({ className: 'tile' }, can ? { type: 'button', 'aria-pressed': String(metric === x[0]), on: { click: function () { metric = x[0]; draw(); } } } : {}),
          [el('span', { textContent: x[1] }), el('strong', { textContent: x[2] }), delta(x[3], x[4], x[5])]);
      })),
      card(label + (today ? ' per uur' : pts.length < D.series.length ? ' per week' : ' per dag'), [
        prev && !table ? el('div', { className: 'legend' }, [el('i'), 'Deze periode', el('i', { className: 'p' }), 'Vorige periode']) : null,
        table ? el('div', { className: 'scroll' }, el('table', {}, [el('tr', {}, ['Periode', label].concat(prev ? ['Vorige periode'] : []).map(function (h) { return el('th', { textContent: h }); }))].concat(pts.map(function (q, i) {
          return el('tr', {}, [q.l, num(q.v)].concat(prev ? [num(prev[i] ? prev[i].v : 0)] : []).map(function (c) { return el('td', { textContent: c }); }));
        }).reverse()))) : line(pts, prev, label)
      ], { wide: true, side: toggle }),
      card('Waar komen ze vandaan', bars(pairs(t.source), t.sessions, { max: 6 })),
      card('Meest aangeklikte muziek', bars(tracks().map(function (r) { return [r[0], r[4]]; }), 0, { max: 6 })),
      card('Meest aangeklikte shows', bars(pairs(t.show), 0, { max: 6 })),
      card('Wat doen bezoekers', bars(pairs(t.action).map(function (r) { return [ACT[r[0]] || r[0], r[1]]; }), 0, { max: 6 }))
    ];
  }

  function origin() {
    var t = D.total;
    return [
      card('Kanalen', bars(pairs(t.channel), t.sessions), { note: 'Aandeel van alle bezoeken.' }),
      card('Bronnen', bars(pairs(t.source), t.sessions, { max: 12 }), { note: '"Rechtstreeks" is ook wie uit een app komt die geen bron doorgeeft.' }),
      card('Landen', bars(pairs(t.country).map(function (r) { return [r[0] === '??' ? 'Onbekend' : r[0].length === 2 ? names('region', r[0]) : r[0], r[1]]; }), t.visitors, { max: 12 }), { note: 'Geschat op basis van de tijdzone van de bezoeker.' }),
      card('Talen', bars(pairs(t.lang).map(function (r) { return [r[0].length === 2 ? names('language', r[0]) : r[0], r[1]]; }), t.visitors)),
      card('Campagnes', bars(pairs(t.campaign), 0, { empty: 'Nog geen campagnes gemeten.' }), { wide: true, note: 'Deel een link als frankwatson.be/?utm_source=instagram&utm_campaign=jewelria en je ziet hier hoeveel bezoeken hij oplevert.' })
    ];
  }

  function audience() {
    var t = D.total, mx = Math.max.apply(null, [1].concat(t.grid.map(function (r) { return Math.max.apply(null, r); })));
    var heat = el('div', { className: 'heat' });
    t.grid.forEach(function (r, d) {
      heat.append(el('span', { textContent: DAYS[d] }));
      r.forEach(function (v, h) { heat.append(el('i', { style: v ? 'background:color-mix(in oklab,var(--mark) ' + Math.round(18 + v / mx * 82) + '%,var(--card))' : '', 'data-t': DAYS[d] + ' ' + h + ':00|' + num(v) + ' paginaweergaven' })); });
    });
    heat.append(el('span')); for (var h = 0; h < 24; h += 6) heat.append(el('b', { textContent: h + ' u' }));
    var on = function (e) { var c = e.target.getAttribute && e.target.getAttribute('data-t'); if (!c) return hideTip(); var r = e.target.getBoundingClientRect(); showTip(r.left + r.width / 2, r.top, c.split('|')); };
    heat.addEventListener('pointerover', on); heat.addEventListener('pointerdown', on); heat.addEventListener('pointerleave', hideTip);
    var best = [0, 0, 0]; t.grid.forEach(function (r, d) { r.forEach(function (v, x) { if (v > best[0]) best = [v, d, x]; }); });
    return [
      card('Drukste momenten', t.views ? heat : none(), { wide: true, note: best[0] ? 'Het drukst: ' + DAYS[best[1]] + ' tussen ' + best[2] + ' en ' + (best[2] + 1) + ' uur. Belgische tijd, donker is rustig.' : '' }),
      card('Toestellen', bars(pairs(t.device), t.visitors)), card('Browsers', bars(pairs(t.browser), t.visitors)),
      card('Besturingssystemen', bars(pairs(t.os), t.visitors)), card('Schermbreedte', bars(pairs(t.screen), t.visitors))
    ];
  }

  function usage() {
    var t = D.total, home = t.page['/'] || 0;
    var order = function (o, keys, nm) { return keys.filter(function (k) { return o[k]; }).map(function (k) { return [nm(k), o[k]]; }); };
    return [
      card('Hoe ver komen bezoekers', bars(order(t.section, Object.keys(SECT), function (k) { return SECT[k]; }), home), { note: 'Aandeel van de homepageweergaven waarbij het onderdeel in beeld kwam.' }),
      card('Scrolldiepte', bars(order(t.depth, ['25', '50', '75', '100'], function (k) { return k + '% van de pagina'; }), t.views)),
      card('Pagina’s', bars(pairs(t.page).map(function (r) { return [PAGE[r[0]] || r[0], r[1]]; }), t.views)),
      card('Acties', bars(pairs(t.action).map(function (r) { return [ACT[r[0]] || r[0], r[1]]; }), 0), { note: t.visitors ? 'Per 100 bezoekers ' + n1.format((t.action.booking || 0) / t.visitors * 100) + ' klikken op boeken.' : '' }),
      card('Laadsnelheid', bars(order(t.speed, ['good', 'mid', 'slow'], function (k) { return { good: 'Snel (tot 2,5 s)', mid: 'Matig (2,5 tot 4 s)', slow: 'Traag (meer dan 4 s)' }[k]; }), add(t.speed)), { note: 'Tijd tot het grootste beeld zichtbaar is, gemeten in Chrome, Edge en andere browsers die dit doorgeven.' }),
      card('Zoekmachines en bots', bars(pairs(t.bot), 0), { note: 'Bezoeken van robots. Die tellen niet mee als bezoekers.' })
    ];
  }

  function tracks() {
    var m = {};
    pairs(D.total.track).forEach(function (r) {
      var i = r[0].indexOf('|'), s = r[0].slice(0, i), n = i < 0 ? r[0] : r[0].slice(i + 1);
      m[n] = m[n] || [n, 0, 0, 0, 0]; m[n][{ Beatport: 1, Spotify: 2 }[s] || 3] += r[1]; m[n][4] += r[1];
    });
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return b[4] - a[4]; });
  }
  function grid(head, rows, max) {
    if (!rows.length) return none();
    var box = el('div', { className: 'scroll' });
    (function fill(all) {
      box.replaceChildren(el('table', {}, [el('tr', {}, head.map(function (h) { return el('th', {}, h); }))].concat((all ? rows : rows.slice(0, max)).map(function (r) { return el('tr', {}, r.map(function (c) { return el('td', {}, [typeof c === 'number' ? num(c) : c]); })); }))));
      if (rows.length > max) box.append(el('button', { type: 'button', className: 'link', textContent: all ? 'Minder tonen' : 'Alle ' + rows.length + ' tonen', on: { click: function () { fill(!all); } } }));
    })(false);
    return box;
  }

  function music() {
    var t = D.total, m = D.mixcloud, out = [
      card('Klikken per release', grid(['Release', 'Totaal', 'Beatport', 'Spotify', 'Andere'], tracks().map(function (r) { return [r[0], r[4], r[1], r[2], r[3]]; }), 10), { wide: true }),
      card('Winkels en streaming', bars(pairs(t.store), add(t.store))), card('Shows en tickets', bars(pairs(t.show), 0)),
      card('Sociale en andere links', bars(pairs(t.out), 0))];
    if (!m) return out.concat(card('Mixcloud', none('Mixcloud antwoordt nu niet. We proberen het vanzelf opnieuw.')));
    var hist = D.series.filter(function (p) { return p.mix; }), a = hist[0], b = hist[hist.length - 1];
    var grow = function (k) { return a && b && a !== b ? (b.mix[k] >= a.mix[k] ? '+' : '') + num(b.mix[k] - a.mix[k]) + ' sinds ' + day(a.day) : 'Groei zichtbaar vanaf morgen'; };
    var casts = m.casts.slice().sort(function (x, y) { return sort === 'date' ? y.date.localeCompare(x.date) : y.plays - x.plays; });
    return out.concat([
      card('Mixcloud', el('div', { className: 'minis' }, [['Volgers', m.followers, grow('followers')], ['Keer beluisterd', m.plays, grow('plays')], ['Likes', m.likes, 'In totaal'], ['Uitzendingen', m.count, 'In totaal']].map(function (x) {
        return el('div', {}, [el('span', { textContent: x[0] }), el('strong', { textContent: num(x[1]) }), el('small', { textContent: x[2] })]);
      }))),
      card('Mixcloud per uitzending', grid(['Uitzending', 'Datum', 'Beluisterd', 'Likes', 'Reposts'], casts.map(function (c) {
        return [/^https:\/\//.test(c.url) ? el('a', { href: c.url, target: '_blank', rel: 'noopener', textContent: c.name }) : c.name, c.date ? day(c.date, true) : '–', c.plays, c.likes, c.reposts];
      }), 8), { wide: true, side: el('button', { type: 'button', className: 'link', textContent: sort === 'date' ? 'Sorteer op populair' : 'Sorteer op nieuwste', on: { click: function () { sort = sort === 'date' ? 'plays' : 'date'; draw(); } } }) })
    ]);
  }

  /* ---------- export ---------- */
  function csv() {
    var q = function (v) { v = String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    var L = [['Onderdeel', 'Item', 'Aantal']];
    D.series.forEach(function (p) { L.push(['Bezoekers per dag', p.day, p.visitors], ['Paginaweergaven per dag', p.day, p.views], ['Bezoeken per dag', p.day, p.sessions]); });
    var nm = { channel: 'Kanaal', source: 'Bron', campaign: 'Campagne', page: 'Pagina', country: 'Land', lang: 'Taal', device: 'Toestel', browser: 'Browser', os: 'Besturingssysteem', screen: 'Schermbreedte', section: 'Onderdeel bekeken', depth: 'Scrolldiepte', store: 'Winkel', track: 'Release', show: 'Show', out: 'Andere link', action: 'Actie', speed: 'Laadsnelheid', bot: 'Bot' };
    Object.keys(nm).forEach(function (k) { pairs(D.total[k]).forEach(function (r) { L.push([nm[k], r[0].replace('|', ': '), r[1]]); }); });
    if (D.mixcloud) D.mixcloud.casts.forEach(function (c) { L.push(['Mixcloud beluisterd', c.name, c.plays]); });
    var u = URL.createObjectURL(new Blob(['\ufeff' + L.map(function (r) { return r.map(q).join(';'); }).join('\r\n')], { type: 'text/csv' }));
    el('a', { href: u, download: 'frankwatson-statistieken-' + D.today + '.csv' }).click();
    setTimeout(function () { URL.revokeObjectURL(u); }, 1000);
  }

  /* ---------- screen ---------- */
  async function load(quiet) {
    var want = range; if (!quiet) { wait = true; err = ''; draw(); }
    try { var r = await api('GET', 'stats?range=' + want); if (want !== range) return; D = r; err = ''; } catch (e) { if (!quiet) err = e.message; }
    if (want === range) { wait = false; draw(); }
  }
  function draw() {
    if (!host || host.hidden) return;
    hideTip();
    var body;
    if (err) body = [none(err)];
    else if (!D) body = [none('Statistieken laden…')];
    else body = { sum: summary, src: origin, aud: audience, use: usage, mus: music }[tab]();
    var seg = function (list, cur, fn, cls, lab) { return el('div', { className: cls, role: 'group', 'aria-label': lab }, list.map(function (r) { return el('button', { type: 'button', textContent: r[1], 'aria-pressed': String(r[0] === cur), on: { click: function () { fn(r[0]); } } }); })); };
    var keep = [].map.call(host.querySelectorAll('.seg,.subtabs'), function (n) { return n.scrollLeft; });
    host.replaceChildren(
      el('div', { className: 'head' }, [el('h2', { textContent: 'Statistieken' }), el('span', { className: 'live' + (D && D.live ? ' on' : '') }, D ? [el('i'), D.live === 1 ? '1 bezoeker nu' : num(D.live) + ' bezoekers nu'] : [])]),
      el('div', { className: 'tools' }, [seg(RANGES, range, function (r) { range = r; load(); }, 'seg', 'Periode')]),
      seg(TABS, tab, function (t) { tab = t; draw(); }, 'subtabs', 'Onderwerp'),
      el('div', { className: 'cards' + (wait ? ' wait' : '') }, body.filter(Boolean)),
      D ? el('p', { className: 'hint foot', textContent: 'Gemeten sinds ' + day(D.first, true) + '. Bezoeken terwijl jij aangemeld bent, bots en mensen met Do Not Track tellen niet mee. Iemand die op twee dagen langskomt, telt als twee bezoekers.' }) : '',
      D ? el('button', { type: 'button', className: 'btn small', textContent: 'CSV downloaden', on: { click: csv } }) : '');
    [].forEach.call(host.querySelectorAll('.seg,.subtabs'), function (n, i) { n.scrollLeft = keep[i] || 0; });
  }
  window.FWDash = {
    show: function (node, a, e) {
      host = node; api = a; el = e; host.hidden = false; D ? draw() : null; load(!!D);
      clearInterval(timer); timer = setInterval(function () { if (!host.hidden && !document.hidden && !wait && !table) load(true); }, 60000);
    }
  };
})();
