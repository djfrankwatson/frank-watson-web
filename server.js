'use strict';

/**
 * Frank Watson — site server + admin panel.
 * Zero dependencies (Node built-ins only). Serves ./public.
 * Editable content (shows, releases, texts) is filled in by admin-api.js.
 * Reads PORT from the environment (Coolify injects it); defaults to 3000.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const admin = require('./admin-api');
const stats = require('./stats-api');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = path.join(__dirname, 'public');
const INDEX = path.join(ROOT, 'index.html');

// Old copies and server files that ended up inside public/
const PRIVATE = /^\/(public\/|(server\.js|package\.json|Dockerfile|README\.md)$)|\.bak|\0|\/\./i;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' || ext === '.js' ? 'no-cache' : 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff'
  });
  fs.createReadStream(filePath).pipe(res);
}

function sendHtml(res, html, extra) {
  res.writeHead(200, Object.assign({
    'Content-Type': MIME['.html'],
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  }, extra));
  res.end(html);
}

function sendIndex(res) {
  fs.readFile(INDEX, 'utf8', (err, tpl) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    sendHtml(res, admin.render(tpl));
  });
}

function sendAdmin(res, file) {
  sendHtml(res, fs.readFileSync(path.join(__dirname, 'admin', file)), {
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'X-Robots-Tag': 'noindex, nofollow'
  });
}

const server = http.createServer((req, res) => {
  // Health check for Coolify / uptime monitors
  if (req.url === '/health' || req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }

  let urlPath;
  try {
    urlPath = decodeURIComponent(req.url.split('?')[0]);
  } catch (_) {
    urlPath = '/';
  }
  if (urlPath === '/api/stats') return stats.collect(req, res, admin.signedIn(req)); // own visits don't count
  if (urlPath.startsWith('/api/admin/')) return admin.handle(req, res, urlPath);

  if (urlPath === '/admin' || urlPath === '/admin.html') return sendAdmin(res, 'panel.html');
  if (urlPath === '/admin-dashboard.js') return sendFile(res, path.join(__dirname, 'admin', 'dashboard.js'));
  if (urlPath === '/admin-stats.html') {
    res.writeHead(302, { Location: '/admin.html', 'Cache-Control': 'no-store' });
    return res.end();
  }

  if (urlPath === '/' || urlPath === '' || urlPath === '/index.html') {
    stats.crawler(req);
    return sendIndex(res);
  }
  if (PRIVATE.test(urlPath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }

  const upload = admin.uploadPath(urlPath);

  const filePath = upload || path.normalize(path.join(ROOT, urlPath));

  // Block path traversal outside /public
  if (!upload && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stat) => {
    if (!err && stat.isFile()) return sendFile(res, filePath);
    sendIndex(res); // single-page site: unknown paths show the homepage
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Frank Watson site running on http://${HOST}:${PORT}`);
});
