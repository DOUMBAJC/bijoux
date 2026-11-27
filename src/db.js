'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const ALLOWED_TYPES = ['Colliers', 'Bagues', 'Bracelets', 'Boucles d’oreilles', 'Parures', 'Autre'];
const ALLOWED_OCCASIONS = ['Femme', 'Homme', 'Cadeau', 'Mariage / Cérémonie', 'Tous publics'];
const RESERVATION_TTL_MS = 48 * 60 * 60 * 1000;

/**
 * Open (or create) the SQLite database and initialize tables and indexes.
 * @param {string} dbPath
 */
function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      occasion TEXT NOT NULL,
      price INTEGER NOT NULL CHECK (price >= 0),
      stock_qty INTEGER NOT NULL CHECK (stock_qty >= 0),
      description TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reservations (
      id TEXT PRIMARY KEY,
      reference TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      total_amount INTEGER NOT NULL CHECK (total_amount >= 0),
      status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'expired', 'cancelled')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      closed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS reservation_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservation_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      unit_price INTEGER NOT NULL,
      qty INTEGER NOT NULL CHECK (qty > 0)
    );

    CREATE INDEX IF NOT EXISTS idx_reservations_status_exp ON reservations(status, expires_at);
  `);
  return db;
}

function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Automatically expire pending reservations older than 48h and restore product stock.
 * Runs inside an IMMEDIATE transaction so stock is never restored twice.
 */
function expireOverdueReservations(db, nowMs = Date.now()) {
  return withTransaction(db, () => {
    const overdue = db.prepare(
      `SELECT id FROM reservations WHERE status = 'pending' AND expires_at <= ?`
    ).all(nowMs);

    if (!overdue.length) return 0;

    const getItems = db.prepare(`SELECT product_id, qty FROM reservation_items WHERE reservation_id = ?`);
    const restock = db.prepare(`UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ?`);
    const markExpired = db.prepare(`UPDATE reservations SET status = 'expired', closed_at = ? WHERE id = ? AND status = 'pending'`);

    for (const row of overdue) {
      const res = markExpired.run(nowMs, row.id);
      if (res.changes > 0) {
        const items = getItems.all(row.id);
        for (const item of items) {
          restock.run(item.qty, nowMs, item.product_id);
        }
      }
    }
    return overdue.length;
  });
}

function listProducts(db, filters = {}, nowMs = Date.now()) {
  expireOverdueReservations(db, nowMs);

  const clauses = [];
  const params = [];

  if (filters.type && filters.type !== 'Tous') {
    clauses.push('type = ?');
    params.push(filters.type);
  }
  if (filters.occasion && filters.occasion !== 'all') {
    clauses.push('occasion = ?');
    params.push(filters.occasion);
  }
  if (filters.budget && filters.budget !== 'all') {
    if (filters.budget === 't1') {
      clauses.push('price <= 10000');
    } else if (filters.budget === 't2') {
      clauses.push('price > 10000 AND price <= 50000');
    } else if (filters.budget === 't3') {
      clauses.push('price > 50000 AND price <= 150000');
    } else if (filters.budget === 't4') {
      clauses.push('price > 150000');
    }
  }
  if (filters.q) {
    clauses.push('(LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(type) LIKE ?)');
    const like = `%${String(filters.q).trim().toLowerCase()}%`;
    params.push(like, like, like);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(`SELECT * FROM products ${whereSql} ORDER BY created_at DESC`).all(...params);
}

function getProduct(db, id, nowMs = Date.now()) {
  expireOverdueReservations(db, nowMs);
  return db.prepare(`SELECT * FROM products WHERE id = ?`).get(id) || null;
}

function validateProductInput(input) {
  const name = String(input.name || '').trim();
  const type = String(input.type || '').trim();
  const occasion = String(input.occasion || '').trim();
  const price = Number(input.price);
  const stockQty = Number(input.stock_qty ?? input.stockQty);
  const description = String(input.description || '').trim();
  const imageUrl = String(input.image_url ?? input.imageUrl ?? '').trim();

  if (!name || name.length > 120) {
    return { error: 'Le nom du bijou est requis (120 caractères max).' };
  }
  if (!ALLOWED_TYPES.includes(type)) {
    return { error: 'Type de bijou invalide.' };
  }
  if (!ALLOWED_OCCASIONS.includes(occasion)) {
    return { error: 'Occasion ou public invalide.' };
  }
  if (!Number.isInteger(price) || price < 100) {
    return { error: 'Le prix doit être un entier positif (minimum 100 FCFA).' };
  }
  if (!Number.isInteger(stockQty) || stockQty < 0) {
    return { error: 'La quantité en stock doit être un entier positif ou nul.' };
  }
  if (imageUrl && !imageUrl.startsWith('/uploads/') && !imageUrl.startsWith('data:image/')) {
    return { error: 'URL d’image non autorisée.' };
  }

  return {
    data: { name, type, occasion, price, stockQty, description, imageUrl }
  };
}

function createProduct(db, input, nowMs = Date.now()) {
  const validated = validateProductInput(input);
  if (validated.error) {
    const err = new Error(validated.error);
    err.status = 400;
    throw err;
  }
  const d = validated.data;
  const id = 'prod_' + crypto.randomBytes(6).toString('hex');
  db.prepare(`
    INSERT INTO products (id, name, type, occasion, price, stock_qty, description, image_url, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, d.name, d.type, d.occasion, d.price, d.stockQty, d.description, d.imageUrl, nowMs, nowMs);
  return getProduct(db, id, nowMs);
}

function updateProduct(db, id, input, nowMs = Date.now()) {
  const existing = db.prepare(`SELECT * FROM products WHERE id = ?`).get(id);
  if (!existing) {
    const err = new Error('Bijou introuvable.');
    err.status = 404;
    throw err;
  }
  const merged = {
    name: input.name ?? existing.name,
    type: input.type ?? existing.type,
    occasion: input.occasion ?? existing.occasion,
    price: input.price ?? existing.price,
    stock_qty: input.stock_qty ?? input.stockQty ?? existing.stock_qty,
    description: input.description ?? existing.description,
    image_url: input.image_url ?? input.imageUrl ?? existing.image_url
  };
  const validated = validateProductInput(merged);
  if (validated.error) {
    const err = new Error(validated.error);
    err.status = 400;
    throw err;
  }
  const d = validated.data;
  db.prepare(`
    UPDATE products
    SET name = ?, type = ?, occasion = ?, price = ?, stock_qty = ?, description = ?, image_url = ?, updated_at = ?
    WHERE id = ?
  `).run(d.name, d.type, d.occasion, d.price, d.stockQty, d.description, d.imageUrl, nowMs, id);
  return getProduct(db, id, nowMs);
}

function generateReference() {
  return 'GAR-' + crypto.randomBytes(3).toString('hex').toUpperCase();
}

/**
 * Create a 48h reservation atomically: checks stock, decrements stock_qty, inserts reservation + items.
 */
function createReservation(db, input, nowMs = Date.now(), ttlMs = RESERVATION_TTL_MS) {
  const customerName = String(input.customerName || '').trim();
  const customerPhone = String(input.customerPhone || '').trim();
  const rawItems = Array.isArray(input.items) ? input.items : [];

  if (!customerName || customerName.length > 100) {
    const err = new Error('Le nom complet est requis.');
    err.status = 400;
    throw err;
  }
  const digits = customerPhone.replace(/[\s\-().+]/g, '');
  if (!/^\d{8,15}$/.test(digits)) {
    const err = new Error('Numéro de téléphone invalide (8 à 15 chiffres requis).');
    err.status = 400;
    throw err;
  }
  if (!rawItems.length) {
    const err = new Error('Sélectionnez au moins un bijou à réserver.');
    err.status = 400;
    throw err;
  }

  // Merge duplicate productIds in cart payload
  const mergedMap = new Map();
  for (const it of rawItems) {
    const productId = String(it.productId || '');
    const qty = Number(it.qty);
    if (!productId || !Number.isInteger(qty) || qty <= 0) {
      const err = new Error('Quantité ou produit invalide dans la sélection.');
      err.status = 400;
      throw err;
    }
    mergedMap.set(productId, (mergedMap.get(productId) || 0) + qty);
  }

  expireOverdueReservations(db, nowMs);

  return withTransaction(db, () => {
    const selectProd = db.prepare(`SELECT * FROM products WHERE id = ?`);
    const decStock = db.prepare(`UPDATE products SET stock_qty = stock_qty - ?, updated_at = ? WHERE id = ? AND stock_qty >= ?`);

    const resolvedItems = [];
    let totalAmount = 0;

    for (const [productId, qty] of mergedMap.entries()) {
      const prod = selectProd.get(productId);
      if (!prod) {
        const err = new Error(`Bijou introuvable (${productId}).`);
        err.status = 404;
        throw err;
      }
      const upd = decStock.run(qty, nowMs, productId, qty);
      if (upd.changes === 0) {
        const err = new Error(`Stock insuffisant pour "${prod.name}" (${prod.stock_qty} disponible).`);
        err.status = 409;
        throw err;
      }
      resolvedItems.push({
        productId: prod.id,
        productName: prod.name,
        unitPrice: prod.price,
        qty
      });
      totalAmount += prod.price * qty;
    }

    const id = 'res_' + crypto.randomBytes(6).toString('hex');
    const reference = generateReference();
    const expiresAt = nowMs + ttlMs;

    db.prepare(`
      INSERT INTO reservations (id, reference, customer_name, customer_phone, total_amount, status, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(id, reference, customerName, customerPhone, totalAmount, nowMs, expiresAt);

    const insItem = db.prepare(`
      INSERT INTO reservation_items (reservation_id, product_id, product_name, unit_price, qty)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const item of resolvedItems) {
      insItem.run(id, item.productId, item.productName, item.unitPrice, item.qty);
    }

    return hydrateReservations(db, [db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(id)])[0];
  });
}

function hydrateReservations(db, rows) {
  if (!rows.length) return [];
  const getItems = db.prepare(`SELECT product_id, product_name, unit_price, qty FROM reservation_items WHERE reservation_id = ?`);
  return rows.map((r) => ({
    ...r,
    items: getItems.all(r.id)
  }));
}

function getReservationById(db, id, nowMs = Date.now()) {
  expireOverdueReservations(db, nowMs);
  const row = db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(id);
  if (!row) return null;
  return hydrateReservations(db, [row])[0];
}

function listReservations(db, statusFilter = 'all', nowMs = Date.now()) {
  expireOverdueReservations(db, nowMs);
  let rows;
  if (statusFilter && statusFilter !== 'all') {
    if (statusFilter === 'expired') {
      rows = db.prepare(`SELECT * FROM reservations WHERE status IN ('expired', 'cancelled') ORDER BY created_at DESC`).all();
    } else {
      rows = db.prepare(`SELECT * FROM reservations WHERE status = ? ORDER BY created_at DESC`).all(statusFilter);
    }
  } else {
    rows = db.prepare(`SELECT * FROM reservations ORDER BY created_at DESC`).all();
  }
  return hydrateReservations(db, rows);
}

function completeReservation(db, id, nowMs = Date.now()) {
  expireOverdueReservations(db, nowMs);
  return withTransaction(db, () => {
    const row = db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(id);
    if (!row) {
      const err = new Error('Réservation introuvable.');
      err.status = 404;
      throw err;
    }
    if (row.status !== 'pending') {
      const err = new Error('Seule une réservation en attente peut être validée.');
      err.status = 409;
      throw err;
    }
    db.prepare(`UPDATE reservations SET status = 'completed', closed_at = ? WHERE id = ?`).run(nowMs, id);
    return hydrateReservations(db, [db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(id)])[0];
  });
}

function cancelReservation(db, id, nowMs = Date.now()) {
  expireOverdueReservations(db, nowMs);
  return withTransaction(db, () => {
    const row = db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(id);
    if (!row) {
      const err = new Error('Réservation introuvable.');
      err.status = 404;
      throw err;
    }
    if (row.status !== 'pending') {
      const err = new Error('Cette réservation est déjà clôturée.');
      err.status = 409;
      throw err;
    }
    const items = db.prepare(`SELECT product_id, qty FROM reservation_items WHERE reservation_id = ?`).all(id);
    const restock = db.prepare(`UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ?`);
    for (const item of items) {
      restock.run(item.qty, nowMs, item.product_id);
    }
    db.prepare(`UPDATE reservations SET status = 'cancelled', closed_at = ? WHERE id = ?`).run(nowMs, id);
    return hydrateReservations(db, [db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(id)])[0];
  });
}

module.exports = {
  ALLOWED_TYPES,
  ALLOWED_OCCASIONS,
  RESERVATION_TTL_MS,
  openDatabase,
  expireOverdueReservations,
  listProducts,
  getProduct,
  createProduct,
  updateProduct,
  createReservation,
  getReservationById,
  listReservations,
  completeReservation,
  cancelReservation
};
