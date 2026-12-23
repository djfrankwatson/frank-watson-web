'use strict';

/**
 * Visitor statistics. Node built-ins only, no cookies.
 * Per day only totals are kept. To count a visitor once a day, a hash of
 * IP + browser with a random daily salt is used; hash and salt are erased
 * when the day ends. IP addresses are never written to disk.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ZONES = require('./timezones.json');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const DIR = path.join(DATA_DIR, 'stats');
const TODAY = path.join(DIR, 'today.json');
const MIXCLOUD = 'https://api.mixcloud.com/' + (process.env.MIXCLOUD_USER || 'DJ_Frank_Watson') + '/';
const TZ = 'Europe/Brussels';
const DIMS = ['channel', 'source', 'campaign', 'page', 'country', 'lang', 'device', 'browser', 'os', 'screen',
  'section', 'depth', 'store', 'track', 'show', 'out', 'action', 'speed', 'bot'];
const NUMS = ['views', 'visitors', 'sessions', 'bounces', 'secs'];
const MAX_KEYS = 250;
const SESSION_GAP = 30 * 60 * 1000;
const PAGES = new Set(fs.readdirSync(path.join(__dirname, 'public')).filter((f) => /^[\w-]+\.html$/.test(f) && f !== 'index.html').map((f) => '/' + f));

const clock = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
function local(t) {
  const p = {};
  clock.formatToParts(t || Date.now()).forEach((x) => { p[x.type] = x.value; });
  return { day: p.year + '-' + p.month + '-' + p.day, hour: +p.hour };
}
function shift(day, n) { return new Date(Date.parse(day + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }

function blank() {
  const d = { hours: new Array(24).fill(0) };
  NUMS.forEach((k) => { d[k] = 0; });
  DIMS.forEach((k) => { d[k] = Object.create(null); });
  return d;
}

/* ---------------- storage ---------------- */
const days = new Map(); // finished days
let cur, seen, salt, dirty = false;

function newDay(day) { cur = blank(); cur.day = day; seen = new Map(); salt = crypto.randomBytes(24).toString('hex'); }

function revive(o) {
  const d = Object.assign(blank(), o);
  DIMS.forEach((k) => { d[k] = Object.assign(Object.create(null), o[k]); });
  return d;
}
function write(file, obj) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(obj));
    fs.renameSync(file + '.tmp', file);
    return true;
  } catch (e) { return false; }
}
function finish() { // keep the totals, drop salt and hashes
  if (cur.views || cur.mix || Object.keys(cur.bot).length) {
    days.set(cur.day, cur);
    write(path.join(DIR, cur.day + '.json'), cur);
  }
  try { fs.unlinkSync(TODAY); } catch (_) { /* nothing saved yet */ }
}
function roll() {
  const day = local().day;
  if (cur.day !== day) { finish(); newDay(day); }
}
function flush() {
  roll();
  if (dirty && write(TODAY, { cur, salt, seen: [...seen] })) dirty = false;
}

(function load() {
  newDay(local().day);
  let files = [];
  try { files = fs.readdirSync(DIR); } catch (_) { return; }
  files.filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).forEach((f) => {
    try { days.set(f.slice(0, 10), revive(JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')))); } catch (e) { console.error('Skipping', f, e.message); }
  });
  try {
    const t = JSON.parse(fs.readFileSync(TODAY, 'utf8'));
    cur = revive(t.cur); salt = t.salt; seen = new Map(t.seen);
    roll();
  } catch (_) { /* first run today */ }
})();
setInterval(flush, 20000).unref();
['SIGTERM', 'SIGINT'].forEach((s) => process.on(s, () => { flush(); process.exit(0); }));

/* ---------------- collecting ---------------- */
function bump(dim, key, n) {
  key = String(key === undefined || key === null ? '' : key).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
  if (!key) return;
  const m = cur[dim];
  if (!(key in m) && Object.keys(m).length >= MAX_KEYS) key = 'Overige';
  m[key] = (m[key] || 0) + (n || 1);
}

const BOT = /bot|crawl|spider|slurp|headless|preview|facebookexternalhit|whatsapp|telegram|curl|wget|python|monitor|uptime|lighthouse|scan|fetch|http-client|axios|java\/|^$/i;
const BOTS = [[/googlebot|google-inspection/i, 'Google'], [/bingbot/i, 'Bing'], [/gptbot|chatgpt|oai-search/i, 'OpenAI'], [/claude|anthropic/i, 'Anthropic'], [/perplexity/i, 'Perplexity'],
  [/applebot/i, 'Apple'], [/facebookexternalhit|meta-external/i, 'Meta'], [/whatsapp/i, 'WhatsApp'], [/telegram/i, 'Telegram'], [/yandex/i, 'Yandex'],
  [/ahrefs|semrush|mj12|dotbot/i, 'SEO-crawlers'], [/uptime|monitor|curl|wget/i, 'Monitoring en scripts']];

function agent(ua) {
  const tablet = /iPad|Tablet|PlayBook|Silk|Android(?!.*Mobile)/i.test(ua);
  const pick = (l) => (l.find((x) => x[0].test(ua)) || [0, 'Andere'])[1];
  return {
    device: tablet ? 'Tablet' : /Mobi|iPhone|iPod/i.test(ua) ? 'Mobiel' : 'Desktop',
    browser: pick([[/Instagram/, 'Instagram-app'], [/FBAN|FBAV/, 'Facebook-app'], [/Edg/, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/SamsungBrowser/, 'Samsung Internet'],
      [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]),
    os: pick([[/Windows/, 'Windows'], [/iPhone|iPad|iPod/, 'iOS'], [/Android/, 'Android'], [/Mac OS X/, 'macOS'], [/CrOS/, 'ChromeOS'], [/Linux/, 'Linux']])
  };
}

const SOURCES = [[/(^|\.)google\./, 'Google', 'Zoekmachines'], [/(^|\.)bing\.com/, 'Bing', 'Zoekmachines'], [/duckduckgo/, 'DuckDuckGo', 'Zoekmachines'], [/ecosia/, 'Ecosia', 'Zoekmachines'],
  [/yahoo\./, 'Yahoo', 'Zoekmachines'], [/qwant|startpage|search\.brave/, 'Andere zoekmachine', 'Zoekmachines'],
  [/facebook\.com|^fb\./, 'Facebook', 'Sociale media'], [/instagram\.com/, 'Instagram', 'Sociale media'], [/tiktok\.com/, 'TikTok', 'Sociale media'], [/youtube\.com|youtu\.be/, 'YouTube', 'Sociale media'],
  [/^t\.co$|twitter\.com|(^|\.)x\.com$/, 'X', 'Sociale media'], [/threads\.(net|com)/, 'Threads', 'Sociale media'], [/linkedin|lnkd\.in/, 'LinkedIn', 'Sociale media'], [/reddit/, 'Reddit', 'Sociale media'],
  [/linktr\.ee/, 'Linktree', 'Sociale media'], [/whatsapp|^wa\.me/, 'WhatsApp', 'Sociale media'],
  [/soundcloud/, 'SoundCloud', 'Muziekplatformen'], [/mixcloud/, 'Mixcloud', 'Muziekplatformen'], [/spotify/, 'Spotify', 'Muziekplatformen'], [/beatport/, 'Beatport', 'Muziekplatformen'],
  [/x-rayfm/, 'X-Ray FM', 'Muziekplatformen'], [/discogs/, 'Discogs', 'Muziekplatformen'], [/chatgpt|openai|claude\.ai|perplexity|gemini\.|copilot/, 'AI-assistenten', 'AI-assistenten']];

function source(ref, utm, host) {
  if (utm) {
    const u = utm.toLowerCase();
    const hit = SOURCES.find((s) => s[1].toLowerCase() === u || s[0].test(u + '.com'));
    return hit ? [hit[1], hit[2]] : [utm.slice(0, 60), 'Campagnes'];
  }
  let h = '';
  try { h = new URL(ref).hostname.replace(/^www\./, '').toLowerCase(); } catch (_) { /* no referrer */ }
  if (!h || h === String(host || '').replace(/^www\./, '').replace(/:\d+$/, '')) return ['Rechtstreeks', 'Rechtstreeks'];
  const hit = SOURCES.find((s) => s[0].test(h));
  return hit ? [hit[1], hit[2]] : [h, 'Andere websites'];
}

function ipOf(req) {
  return String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';
}

const SECTIONS = new Set(['top', 'about', 'music', 'mixes', 'videos', 'playlist', 'disco', 'radio', 'shows', 'social', 'contact']);
const rate = new Map();
setInterval(() => rate.clear(), 60000).unref();

function record(req, e) {
  roll();
  const ua = String(req.headers['user-agent'] || '');
  if (BOT.test(ua)) return;
  const id = crypto.createHash('sha256').update(salt + ipOf(req) + ua).digest('base64').slice(0, 16);
  const now = Date.now();
  let v = seen.get(id);
  const str = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
  const engage = () => { if (v && !v.e) { v.e = 1; cur.bounces--; } };

  if (e.t === 'view') {
    const page = PAGES.has(e.p) ? e.p : '/';
    if (!v) {
      if (seen.size >= 50000) return;
      v = { l: 0, e: 0, s: 0 }; seen.set(id, v);
      cur.visitors++;
      const a = agent(ua), w = +e.w || 0;
      bump('device', a.device); bump('browser', a.browser); bump('os', a.os);
      bump('screen', w < 480 ? 'Tot 480 px' : w < 768 ? '480–767 px' : w < 1024 ? '768–1023 px' : w < 1440 ? '1024–1439 px' : '1440 px en breder');
      const lang = str(e.l, 2).toLowerCase();
      if (/^[a-z]{2}$/.test(lang)) bump('lang', lang);
      bump('country', ZONES[str(e.z, 60)] || '??');
    }
    if (now - v.l > SESSION_GAP) {
      cur.sessions++; cur.bounces++; v.e = 0; v.s = 0;
      const s = source(str(e.r, 300), str(e.us, 60), req.headers.host);
      bump('source', s[0]); bump('channel', s[1]); bump('campaign', str(e.uc, 80));
    } else engage();
    cur.views++; cur.hours[local().hour]++; bump('page', page);
  } else if (!v) return; // events only count after a page view
  else if (e.t === 'section') { if (SECTIONS.has(e.n)) bump('section', e.n); }
  else if (e.t === 'click') {
    engage();
    const n = str(e.n, 100).trim();
    if (e.k === 'music') { const s = ['Beatport', 'Spotify', 'Mixcloud'].includes(e.s) ? e.s : 'Andere'; bump('store', s); bump('track', s + '|' + n); bump('action', 'music'); }
    else if (e.k === 'show') { bump('show', n); bump('action', 'show'); }
    else if (e.k === 'out') { bump('out', n); bump('action', 'out'); }
    else if (e.k === 'booking' || e.k === 'player') bump('action', e.k);
  } else if (e.t === 'time') {
    const s = Math.max(0, Math.min(120, Math.round(+e.s) || 0));
    cur.secs += s; v.s += s;
    if (v.s >= 10) engage();
    if (Array.isArray(e.d)) [25, 50, 75, 100].forEach((x) => { if (e.d.includes(x)) bump('depth', x); });
    if (e.v > 0 && e.v < 60000) bump('speed', e.v <= 2500 ? 'good' : e.v <= 4000 ? 'mid' : 'slow');
  } else return;
  v.l = now;
  dirty = true;
}

function collect(req, res, skip) {
  let raw = '', size = 0;
  const done = (c) => { res.writeHead(c, { 'Cache-Control': 'no-store' }); res.end(); };
  req.on('data', (d) => { size += d.length; if (size <= 2048) raw += d; });
  req.on('end', () => {
    const ip = ipOf(req), n = (rate.get(ip) || 0) + 1;
    rate.set(ip, n);
    let ok = req.method === 'POST' && size <= 2048 && n <= 120 && !skip;
    try { if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) ok = false; } catch (_) { ok = false; }
    if (ok) { try { const e = JSON.parse(raw); if (e && typeof e === 'object') record(req, e); } catch (_) { /* ignore junk */ } }
    done(204);
  });
  req.on('error', () => {});
}

function crawler(req) { // search engines and other bots that open the homepage
  const ua = String(req.headers['user-agent'] || '');
  if (!BOT.test(ua)) return;
  roll();
  bump('bot', (BOTS.find((b) => b[0].test(ua)) || [0, 'Andere bots'])[1]);
  dirty = true;
}

/* ---------------- Mixcloud: public numbers ---------------- */
let mix = null, mixTry = 0;
async function mixcloud() {
  if (Date.now() - mixTry < (mix ? 3600e3 : 300e3)) return mix;
  mixTry = Date.now();
  try {
    const get = async (u) => {
      const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    };
    const user = await get(MIXCLOUD);
    let casts = [];
    for (let o = 0; o < 1000; o += 100) {
      const p = (await get(MIXCLOUD + 'cloudcasts/?limit=100&offset=' + o)).data || [];
      casts = casts.concat(p);
      if (p.length < 100) break;
    }
    const sum = (k) => casts.reduce((a, c) => a + (c[k] || 0), 0);
    mix = {
      at: Date.now(), followers: user.follower_count || 0, count: casts.length, plays: sum('play_count'), likes: sum('favorite_count'), reposts: sum('repost_count'),
      casts: casts.map((c) => ({ name: String(c.name || ''), url: String(c.url || ''), date: String(c.created_time || '').slice(0, 10), plays: c.play_count || 0, likes: c.favorite_count || 0, reposts: c.repost_count || 0 }))
    };
    roll();
    cur.mix = { followers: mix.followers, plays: mix.plays }; dirty = true;
  } catch (e) { console.error('Mixcloud:', e.message); }
  return mix;
}
setTimeout(mixcloud, 5000).unref();
setInterval(mixcloud, 6 * 3600e3).unref();

/* ---------------- reporting ---------------- */
function sum(list) {
  const t = blank();
  t.grid = Array.from({ length: 7 }, () => new Array(24).fill(0)); // Monday first
  list.forEach((d) => {
    NUMS.forEach((k) => { t[k] += d[k]; });
    DIMS.forEach((k) => { for (const x in d[k]) t[k][x] = (t[k][x] || 0) + d[k][x]; });
    const wd = (new Date(d.day + 'T12:00:00Z').getUTCDay() + 6) % 7;
    d.hours.forEach((n, h) => { t.hours[h] += n; t.grid[wd][h] += n; });
  });
  return t;
}
const point = (d, day) => ({ day, views: d ? d.views : 0, visitors: d ? d.visitors : 0, sessions: d ? d.sessions : 0, music: d ? d.action.music || 0 : 0, booking: d ? d.action.booking || 0 : 0, mix: d && d.mix });

async function report(range) {
  roll();
  const all = new Map(days); all.set(cur.day, cur);
  const first = [...all.keys()].sort()[0];
  const today = cur.day;
  let n = { today: 1, 7: 7, 30: 30, 90: 90, 365: 365 }[range];
  if (!n) n = Math.round((Date.parse(today) - Date.parse(first)) / 864e5) + 1;
  const span = (end) => Array.from({ length: n }, (_, i) => shift(end, i - n + 1));
  const now = span(today), before = span(shift(today, -n));
  const has = (l) => l.map((d) => all.get(d)).filter(Boolean);
  const live = [...seen.values()].filter((v) => Date.now() - v.l < 5 * 60000).length;
  return {
    range, first, today, live, hour: local().hour,
    total: sum(has(now)), prev: before[0] >= first ? sum(has(before)) : null,
    series: now.map((d) => point(all.get(d), d)), before: before[0] >= first ? before.map((d) => point(all.get(d), d)) : null,
    mixcloud: await mixcloud()
  };
}

module.exports = { collect, crawler, report, flush };
