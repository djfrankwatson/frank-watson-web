'use strict';

/**
 * Admin panel backend. Node built-ins only.
 *
 * ADMIN_PASSWORD  required (12+ characters). Without it the panel stays shut.
 * DATA_DIR        where saved content and posters live. Must be persistent
 *                 storage in Coolify, otherwise a redeploy wipes it.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const stats = require('./stats-api');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const UPLOADS = path.join(DATA_DIR, 'uploads');
const HISTORY = path.join(DATA_DIR, 'history');
const CONTENT = path.join(DATA_DIR, 'content.json');
const DEFAULTS = path.join(__dirname, 'content.default.json');
const PASSWORD = process.env.ADMIN_PASSWORD || '';
const MIN_PASSWORD = 12;
const SESSION_MS = 12 * 60 * 60 * 1000;
const KEEP_HISTORY = 30;
const MAX_JSON = 512 * 1024;
const MAX_IMAGE = 8 * 1024 * 1024;

/* ---------------- validation ---------------- */
class Invalid extends Error {}

function text(v, max, name, required) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw new Invalid(name + ': ongeldige waarde.');
  v = v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim();
  if (required && !v) throw new Invalid(name + ' is verplicht.');
  if (v.length > max) throw new Invalid(name + ' is te lang (maximaal ' + max + ' tekens).');
  return v;
}

// Only web links or files on this site: blocks javascript: and the like.
function link(v, name) {
  v = text(v, 600, name);
  if (!v || /^#[\w-]+$/.test(v)) return v;
  if (/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(v) && /\.(html|jpe?g|png|webp|pdf)$/i.test(v)) return v;
  try {
    const u = new URL(v);
    if (u.protocol === 'https:' || u.protocol === 'http:') return v;
  } catch (_) { /* fall through */ }
  throw new Invalid(name + ': gebruik een volledige link die met https:// begint.');
}

function date(v, name) {
  v = text(v, 10, name);
  if (!v) return '';
  const d = new Date(v + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(d) || d.toISOString().slice(0, 10) !== v) {
    throw new Invalid(name + ': ongeldige datum.');
  }
  return v;
}

function list(v, max, name) {
  if (!Array.isArray(v)) throw new Invalid(name + ' ontbreekt.');
  if (v.length > max) throw new Invalid(name + ': maximaal ' + max + '.');
  return v.map((x) => (x && typeof x === 'object') || typeof x === 'string' ? x : {});
}

function clean(c) {
  if (!c || typeof c !== 'object') throw new Invalid('Geen geldige inhoud.');
  return {
    sub: text(c.sub, 300, 'Ondertitel', true),
    bio: list(c.bio, 12, 'Biografie').map((p) => text(p, 3000, 'Alinea', true)),
    shows: list(c.shows, 300, 'Shows').map((s) => {
      const n = 'Show "' + (typeof s.name === 'string' ? s.name.slice(0, 40) : '') + '"';
      return {
        date: date(s.date, n + ', datum'),
        name: text(s.name, 160, n + ', naam', true),
        info: text(s.info, 400, n + ', info'),
        link: link(s.link, n + ', link'),
        label: text(s.label, 30, n + ', knoptekst'),
        poster: link(s.poster, n + ', poster'),
        thumb: link(s.thumb, n + ', poster')
      };
    }),
    releases: list(c.releases, 300, 'Releases').map((r) => {
      const n = 'Release "' + (typeof r.title === 'string' ? r.title.slice(0, 40) : '') + '"';
      const year = text(r.year, 4, n + ', jaar', true);
      if (!/^\d{4}$/.test(year)) throw new Invalid(n + ', jaar: gebruik vier cijfers.');
      return {
        year,
        title: text(r.title, 160, n + ', titel', true),
        credit: text(r.credit, 200, n + ', extra'),
        label: text(r.label, 160, n + ', label'),
        beatport: link(r.beatport, n + ', Beatport'),
        spotify: link(r.spotify, n + ', Spotify')
      };
    })
  };
}

/* ---------------- storage ---------------- */
let current = null;

function revOf(c) {
  return crypto.createHash('sha256').update(JSON.stringify(c)).digest('hex').slice(0, 16);
}

function content() {
  if (current) return current;
  try {
    current = clean(JSON.parse(fs.readFileSync(CONTENT, 'utf8')));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Saved content unreadable, using defaults:', e.message);
    current = clean(JSON.parse(fs.readFileSync(DEFAULTS, 'utf8')));
  }
  return current;
}

function writeAtomic(file, data) {
  const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function versions() {
  try {
    return fs.readdirSync(HISTORY).filter((f) => /^\d+\.json$/.test(f))
      .sort((a, b) => parseInt(b, 10) - parseInt(a, 10));
  } catch (_) { return []; }
}

function save(next) {
  fs.mkdirSync(HISTORY, { recursive: true });
  // keep what was live, so every save can be undone
  let stamp = Date.now();
  while (fs.existsSync(path.join(HISTORY, stamp + '.json'))) stamp++;
  writeAtomic(path.join(HISTORY, stamp + '.json'), JSON.stringify(content(), null, 2));
  writeAtomic(CONTENT, JSON.stringify(next, null, 2));
  current = next;
  versions().slice(KEEP_HISTORY).forEach((f) => fs.unlinkSync(path.join(HISTORY, f)));
}

// 'ok' | 'temporary' (inside the container, lost on redeploy) | 'readonly'
function storage() {
  try {
    fs.mkdirSync(UPLOADS, { recursive: true });
    fs.accessSync(DATA_DIR, fs.constants.W_OK);
    return fs.statSync(DATA_DIR).dev === fs.statSync(__dirname).dev ? 'temporary' : 'ok';
  } catch (_) { return 'readonly'; }
}

/* ---------------- page rendering ---------------- */
function esc(t) {
  return String(t).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const rich = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');

const ICON = {
  Beatport: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-1 4h2v6.2l3.1-3.1 1.4 1.4-4.5 4.5a1.4 1.4 0 0 1-2 0V6Z',
  Spotify: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.59 14.42a.62.62 0 0 1-.86.2c-2.35-1.43-5.3-1.76-8.79-.96a.62.62 0 1 1-.28-1.2c3.82-.88 7.08-.5 9.72 1.11.3.18.39.56.21.85Zm1.23-2.73a.78.78 0 0 1-1.07.25c-2.69-1.65-6.79-2.13-9.98-1.16a.78.78 0 1 1-.45-1.5c3.64-1.1 8.15-.55 11.24 1.34.36.22.48.7.26 1.07Zm.11-2.85C14.83 8.97 9.6 8.8 6.6 9.71a.94.94 0 1 1-.55-1.8c3.44-1.04 9.22-.84 12.87 1.32a.94.94 0 0 1-.98 1.61Z'
};

function buy(store, cls, verb, r, href) {
  if (!href) return '';
  const t = esc(r.title);
  return '        <a class="sbtn ' + cls + '" href="' + esc(href) + '" target="_blank" rel="noopener" data-track="' + t +
    '" data-store="' + store + '" aria-label="' + t + ' on ' + store + '" title="' + verb + ' ' + t + ' on ' + store +
    '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + ICON[store] + '"/></svg><span>' + store + '</span></a>\n';
}

function release(r) {
  return '    <div class="rel">\n      <div class="yr">' + esc(r.year) + '</div>\n      <div class="t"><b>' + esc(r.title) +
    '</b>' + (r.credit ? ' ' + esc(r.credit) : '') + '<span>' + esc(r.label) + '</span></div>\n      <div class="buy">\n' +
    buy('Beatport', 'bp', 'Buy', r, r.beatport) + buy('Spotify', 'sp', 'Play', r, r.spotify) +
    '      </div>\n    </div>';
}

function render(template) {
  const c = content();
  const js = JSON.stringify(c.shows).replace(/[<>\u2028\u2029]/g, (x) =>
    '\\u' + x.charCodeAt(0).toString(16).padStart(4, '0'));
  return template
    .replace('<!--fw:sub--><!--/fw:sub-->', () => esc(c.sub))
    .replace('<!--fw:bio--><!--/fw:bio-->', () => c.bio.map((p) => '<p>' + rich(p) + '</p>').join('\n    '))
    .replace('<!--fw:releases--><!--/fw:releases-->', () => c.releases.map(release).join('\n').trimStart())
    .replace('/*fw:shows*/[]/*/fw:shows*/', () => js);
}

/* ---------------- sessions ---------------- */
const sessions = new Map(); // sha256(token) -> expiry
const failures = new Map(); // ip -> { n, until }
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const enabled = () => PASSWORD.length >= MIN_PASSWORD;

function clientIp(req) {
  // Coolify's proxy appends the real address last; earlier entries can be faked
  const f = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
  return f || req.socket.remoteAddress || '?';
}

function tokenOf(req) {
  const m = /(?:^|;\s*)fw_admin=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
  return m ? sha(m[1]).toString('hex') : '';
}

function signedIn(req) {
  const t = tokenOf(req);
  const exp = t && sessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(t); return false; }
  return enabled();
}

function cookie(req, value, maxAge) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return 'fw_admin=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge + secure;
}

setInterval(() => {
  const now = Date.now();
  sessions.forEach((exp, k) => { if (exp < now) sessions.delete(k); });
  failures.forEach((f, k) => { if (f.until < now) failures.delete(k); });
}, 10 * 60 * 1000).unref();

/* ---------------- http helpers ---------------- */
function json(res, code, body, headers) {
  res.writeHead(code, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }, headers));
  res.end(JSON.stringify(body));
}

function body(req, max) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (d) => {
      size += d.length;
      if (size <= max) parts.push(d); // keep draining so the reply still arrives
    });
    req.on('end', () => (size > max ? reject(new Invalid('Bestand of inhoud is te groot.')) : resolve(Buffer.concat(parts))));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await body(req, MAX_JSON);
  try { return JSON.parse(raw.toString('utf8')) || {}; } catch (_) { throw new Invalid('Ongeldige gegevens.'); }
}

function imageType(b) {
  if (b.length > 12) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
    if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  }
  return null;
}

/* ---------------- routes ---------------- */
async function route(req, res, url) {
  const key = req.method + ' ' + url;

  // Browsers cannot send this header from another site, which stops forged requests
  if (req.method !== 'GET' && req.headers['x-fw-admin'] !== '1') return json(res, 403, { error: 'Geweigerd.' });

  if (key === 'GET /api/admin/session') return json(res, 200, { enabled: enabled(), signedIn: signedIn(req) });

  if (key === 'POST /api/admin/login') {
    if (!enabled()) return json(res, 503, { error: 'Het paneel is nog niet ingesteld.' });
    const ip = clientIp(req);
    const f = failures.get(ip);
    if (f && f.n >= 8 && f.until > Date.now()) {
      return json(res, 429, { error: 'Te veel pogingen. Probeer het over 15 minuten opnieuw.' });
    }
    const given = (await readJson(req)).password;
    if (!crypto.timingSafeEqual(sha(given), sha(PASSWORD))) {
      const prev = failures.get(ip);
      failures.set(ip, { n: (prev && prev.until > Date.now() ? prev.n : 0) + 1, until: Date.now() + 15 * 60 * 1000 });
      await new Promise((r) => setTimeout(r, 400));
      return json(res, 401, { error: 'Verkeerd wachtwoord.' });
    }
    failures.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(sha(token).toString('hex'), Date.now() + SESSION_MS);
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, token, SESSION_MS / 1000) });
  }

  if (!signedIn(req)) return json(res, 401, { error: 'Je bent niet meer aangemeld.' });

  if (key === 'POST /api/admin/logout') {
    sessions.delete(tokenOf(req));
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, '', 0) });
  }

  if (key === 'GET /api/admin/content') {
    const c = content();
    return json(res, 200, { content: c, rev: revOf(c), storage: storage(), versions: versions().map((f) => parseInt(f, 10)) });
  }

  if (key === 'GET /api/admin/stats') {
    return json(res, 200, await stats.report(new URL(req.url, 'http://x').searchParams.get('range')));
  }

  if (key === 'PUT /api/admin/content') {
    const b = await readJson(req);
    if (b.rev !== revOf(content())) {
      return json(res, 409, { error: 'De inhoud is ondertussen elders gewijzigd. Herlaad de pagina om de nieuwste versie te zien.' });
    }
    const next = clean(b.content);
    save(next);
    return json(res, 200, { content: next, rev: revOf(next), versions: versions().map((f) => parseInt(f, 10)) });
  }

  const v = /^GET \/api\/admin\/versions\/(\d{1,16})$/.exec(key);
  if (v) {
    if (!versions().includes(v[1] + '.json')) return json(res, 404, { error: 'Versie niet gevonden.' });
    return json(res, 200, { content: clean(JSON.parse(fs.readFileSync(path.join(HISTORY, v[1] + '.json'), 'utf8'))) });
  }

  if (key === 'POST /api/admin/image') {
    const buf = await body(req, MAX_IMAGE);
    const ext = imageType(buf);
    if (!ext) throw new Invalid('Alleen JPG, PNG of WebP.');
    fs.mkdirSync(UPLOADS, { recursive: true });
    const name = crypto.randomBytes(10).toString('hex') + '.' + ext;
    writeAtomic(path.join(UPLOADS, name), buf);
    return json(res, 201, { url: 'uploads/' + name });
  }

  return json(res, 404, { error: 'Niet gevonden.' });
}

async function handle(req, res, url) {
  try {
    await route(req, res, url);
  } catch (e) {
    if (e instanceof Invalid) return json(res, 400, { error: e.message });
    console.error('Admin error:', e);
    const disk = ['EACCES', 'EROFS', 'ENOSPC', 'EPERM'].includes(e.code);
    if (!res.headersSent) json(res, 500, { error: disk ? 'Opslaan lukt niet: de server kan niet naar de opslagmap schrijven.' : 'Er ging iets mis op de server.' });
  }
}

function uploadPath(url) {
  const m = /^\/uploads\/([a-f0-9]{20}\.(?:jpg|png|webp))$/.exec(url);
  return m ? path.join(UPLOADS, m[1]) : null;
}

module.exports = { handle, render, signedIn, uploadPath };
