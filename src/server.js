'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { loadConfig } = require('./config');
const {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
  createSessionToken,
  verifySessionToken,
  parseCookies
} = require('./auth');
const {
  openDatabase,
  expireOverdueReservations,
  listProducts,
  getProduct,
  createProduct,
  updateProduct,
  createReservation,
  listReservations,
  completeReservation,
  cancelReservation
} = require('./db');

const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml'
};

const UPLOAD_MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp'
};

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function sendFile(res, filePath, contentType) {
  fs.readFile(filePath, (err, content) => {
    if (err) {
      sendJson(res, 404, { error: 'Fichier introuvable.' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(content);
  });
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        const err = new Error('Requête trop volumineuse.');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        const err = new Error('Corps JSON invalide.');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

/**
 * Create the HTTP server and SQLite database instance.
 */
function createApp(overrides = {}) {
  const config = { ...loadConfig(), ...overrides };
  const now = overrides.now || (() => Date.now());
  const db = openDatabase(config.dbPath);
  fs.mkdirSync(config.uploadsDir, { recursive: true });

  const sellerPasswordHash = hashPassword(config.sellerPassword);

  function getSellerSession(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    return verifySessionToken(token, config.sessionSecret, now());
  }

  function requireSeller(req, res) {
    const session = getSellerSession(req);
    if (!session) {
      sendJson(res, 401, { error: 'Authentification vendeur requise.' });
      return null;
    }
    return session;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = req.method || 'GET';

      // Static frontend pages & assets
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        sendFile(res, path.join(PUBLIC_DIR, 'index.html'), MIME_TYPES['.html']);
        return;
      }
      if (method === 'GET' && (pathname === '/vendeur' || pathname === '/vendeur.html')) {
        sendFile(res, path.join(PUBLIC_DIR, 'vendeur.html'), MIME_TYPES['.html']);
        return;
      }
      if (method === 'GET' && ['/styles.css', '/shared.js', '/client.js', '/seller.js'].includes(pathname)) {
        const safeName = path.basename(pathname);
        const ext = path.extname(safeName);
        sendFile(res, path.join(PUBLIC_DIR, safeName), MIME_TYPES[ext] || 'application/octet-stream');
        return;
      }

      // Uploaded product photos
      if (method === 'GET' && pathname.startsWith('/uploads/')) {
        const fileName = path.basename(pathname);
        if (!/^[a-zA-Z0-9._-]+$/.test(fileName)) {
          sendJson(res, 400, { error: 'Nom de fichier invalide.' });
          return;
        }
        const ext = path.extname(fileName).toLowerCase();
        const mime = MIME_TYPES[ext];
        if (!mime || !mime.startsWith('image/')) {
          sendJson(res, 404, { error: 'Image introuvable.' });
          return;
        }
        sendFile(res, path.join(config.uploadsDir, fileName), mime);
        return;
      }

      // Public API: Catalog
      if (method === 'GET' && pathname === '/api/products') {
        const products = listProducts(
          db,
          {
            type: url.searchParams.get('type') || 'Tous',
            budget: url.searchParams.get('budget') || 'all',
            occasion: url.searchParams.get('occasion') || 'all',
            q: url.searchParams.get('q') || ''
          },
          now()
        );
        sendJson(res, 200, { products });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/products/')) {
        const id = decodeURIComponent(pathname.slice('/api/products/'.length));
        const product = getProduct(db, id, now());
        if (!product) {
          sendJson(res, 404, { error: 'Bijou introuvable.' });
          return;
        }
        sendJson(res, 200, { product });
        return;
      }

      // Public API: Create 48h Reservation
      if (method === 'POST' && pathname === '/api/reservations') {
        const body = await readJsonBody(req, 64 * 1024);
        const reservation = createReservation(db, body, now(), config.reservationTtlMs);
        sendJson(res, 201, { reservation });
        return;
      }

      // Seller Auth
      if (method === 'POST' && pathname === '/api/seller/login') {
        const body = await readJsonBody(req, 16 * 1024);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        if (username !== config.sellerUsername || !verifyPassword(password, sellerPasswordHash)) {
          sendJson(res, 401, { error: 'Identifiant ou mot de passe incorrect.' });
          return;
        }
        const token = createSessionToken(username, config.sessionSecret, now());
        const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
        sendJson(
          res,
          200,
          { seller: { username } },
          {
            'Set-Cookie': `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`
          }
        );
        return;
      }

      if (method === 'POST' && pathname === '/api/seller/logout') {
        sendJson(
          res,
          200,
          { ok: true },
          {
            'Set-Cookie': `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
          }
        );
        return;
      }

      if (method === 'GET' && pathname === '/api/seller/me') {
        const session = requireSeller(req, res);
        if (!session) return;
        sendJson(res, 200, { seller: { username: session.u } });
        return;
      }

      // Seller Protected API: Reservations
      if (method === 'GET' && pathname === '/api/seller/reservations') {
        if (!requireSeller(req, res)) return;
        const status = url.searchParams.get('status') || 'all';
        const reservations = listReservations(db, status, now());
        sendJson(res, 200, { reservations });
        return;
      }

      if (method === 'POST' && /^\/api\/seller\/reservations\/[^/]+\/complete$/.test(pathname)) {
        if (!requireSeller(req, res)) return;
        const id = decodeURIComponent(pathname.split('/')[4]);
        const reservation = completeReservation(db, id, now());
        sendJson(res, 200, { reservation });
        return;
      }

      if (method === 'POST' && /^\/api\/seller\/reservations\/[^/]+\/cancel$/.test(pathname)) {
        if (!requireSeller(req, res)) return;
        const id = decodeURIComponent(pathname.split('/')[4]);
        const reservation = cancelReservation(db, id, now());
        sendJson(res, 200, { reservation });
        return;
      }

      // Seller Protected API: Products & Photo Upload
      if (method === 'GET' && pathname === '/api/seller/products') {
        if (!requireSeller(req, res)) return;
        const products = listProducts(db, {}, now());
        sendJson(res, 200, { products });
        return;
      }

      if (method === 'POST' && pathname === '/api/seller/products') {
        if (!requireSeller(req, res)) return;
        const body = await readJsonBody(req, 64 * 1024);
        const product = createProduct(db, body, now());
        sendJson(res, 201, { product });
        return;
      }

      if (method === 'PUT' && pathname.startsWith('/api/seller/products/')) {
        if (!requireSeller(req, res)) return;
        const id = decodeURIComponent(pathname.slice('/api/seller/products/'.length));
        const body = await readJsonBody(req, 64 * 1024);
        const product = updateProduct(db, id, body, now());
        sendJson(res, 200, { product });
        return;
      }

      if (method === 'POST' && pathname === '/api/seller/upload') {
        if (!requireSeller(req, res)) return;
        const body = await readJsonBody(req, 3 * 1024 * 1024);
        const dataUrl = String(body.dataUrl || '');
        const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
        if (!match) {
          sendJson(res, 400, { error: 'Format d’image non supporté (PNG, JPEG ou WEBP uniquement).' });
          return;
        }
        const ext = UPLOAD_MIME_EXT[match[1]];
        const buffer = Buffer.from(match[2], 'base64');
        if (buffer.length === 0 || buffer.length > config.maxUploadBytes) {
          sendJson(res, 400, { error: 'La taille de l’image doit être inférieure à 2 Mo.' });
          return;
        }
        const filename = `bijou-${crypto.randomBytes(8).toString('hex')}${ext}`;
        fs.writeFileSync(path.join(config.uploadsDir, filename), buffer);
        sendJson(res, 201, { imageUrl: `/uploads/${filename}` });
        return;
      }

      sendJson(res, 404, { error: 'Route introuvable.' });
    } catch (err) {
      const status = err.status || 500;
      sendJson(res, status, { error: err.message || 'Erreur serveur interne.' });
    }
  });

  // Periodic background sweep for 48h auto-restock
  const sweepTimer = setInterval(() => {
    try {
      expireOverdueReservations(db, now());
    } catch {
      // Next API request will also run expiration
    }
  }, 60 * 1000);
  sweepTimer.unref();

  function close() {
    clearInterval(sweepTimer);
    return new Promise((resolve) => {
      server.close(() => {
        try {
          db.close();
        } catch {
          // ignore if already closed
        }
        resolve();
      });
    });
  }

  return { server, db, config, close };
}

if (require.main === module) {
  const { server, config } = createApp();
  server.listen(config.port, config.host, () => {
    console.log(`Bijoux Garoua MVP démarré sur http://${config.host}:${config.port}`);
    console.log(`Espace vendeur : http://${config.host}:${config.port}/vendeur`);
  });
}

module.exports = { createApp };
