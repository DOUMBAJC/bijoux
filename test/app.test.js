'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createApp } = require('../src/server');
const { RESERVATION_TTL_MS } = require('../src/db');

async function startTestServer(initialNow = 1_700_000_000_000) {
  let clock = initialNow;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bijoux-test-'));
  const app = createApp({
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    uploadsDir: path.join(tmpDir, 'uploads'),
    sellerUsername: 'vendeur',
    sellerPassword: 'secret-test-password',
    sessionSecret: 'test-secret',
    now: () => clock
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    advanceTime: (ms) => { clock += ms; },
    cleanup: async () => {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

async function loginAsSeller(baseUrl) {
  const res = await fetch(`${baseUrl}/api/seller/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'vendeur', password: 'secret-test-password' })
  });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie');
  assert.ok(cookie && cookie.includes('bijoux_seller_session='));
  return cookie.split(';')[0];
}

test('Static HTML routes serve client and seller pages', async () => {
  const ctx = await startTestServer();
  try {
    const home = await fetch(`${ctx.baseUrl}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Grand Marché de Garoua/);

    const seller = await fetch(`${ctx.baseUrl}/vendeur`);
    assert.equal(seller.status, 200);
    assert.match(await seller.text(), /Espace Vendeur/);
  } finally {
    await ctx.cleanup();
  }
});

test('Seller auth, product CRUD, image upload, and catalog A/B/D filtering', async () => {
  const ctx = await startTestServer();
  try {
    // Unauthenticated seller endpoints must return 401
    const unauth = await fetch(`${ctx.baseUrl}/api/seller/reservations`);
    assert.equal(unauth.status, 401);

    const badLogin = await fetch(`${ctx.baseUrl}/api/seller/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'vendeur', password: 'wrong' })
    });
    assert.equal(badLogin.status, 401);

    const cookie = await loginAsSeller(ctx.baseUrl);

    // Upload a tiny valid 1x1 PNG
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const uploadRes = await fetch(`${ctx.baseUrl}/api/seller/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ filename: 'test.png', dataUrl: tinyPng })
    });
    assert.equal(uploadRes.status, 201);
    const { imageUrl } = await uploadRes.json();
    assert.match(imageUrl, /^\/uploads\/bijou-.*\.png$/);

    const imgFetch = await fetch(`${ctx.baseUrl}${imageUrl}`);
    assert.equal(imgFetch.status, 200);
    assert.equal(imgFetch.headers.get('content-type'), 'image/png');

    // Create 3 products across types, budgets, and occasions
    const items = [
      { name: 'Boucles simples', type: 'Boucles d’oreilles', occasion: 'Femme', price: 1500, stock_qty: 5, image_url: imageUrl },
      { name: 'Bague homme', type: 'Bagues', occasion: 'Homme', price: 25000, stock_qty: 3 },
      { name: 'Parure mariage', type: 'Parures', occasion: 'Mariage / Cérémonie', price: 350000, stock_qty: 2 }
    ];
    for (const item of items) {
      const r = await fetch(`${ctx.baseUrl}/api/seller/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(item)
      });
      assert.equal(r.status, 201);
    }

    // Filter by Type (A)
    const byType = await (await fetch(`${ctx.baseUrl}/api/products?type=Bagues`)).json();
    assert.equal(byType.products.length, 1);
    assert.equal(byType.products[0].name, 'Bague homme');

    // Filter by Budget (B)
    const byBudget = await (await fetch(`${ctx.baseUrl}/api/products?budget=t4`)).json();
    assert.equal(byBudget.products.length, 1);
    assert.equal(byBudget.products[0].name, 'Parure mariage');

    // Filter by Occasion (D)
    const byOccasion = await (await fetch(`${ctx.baseUrl}/api/products?occasion=Femme`)).json();
    assert.equal(byOccasion.products.length, 1);
    assert.equal(byOccasion.products[0].name, 'Boucles simples');
  } finally {
    await ctx.cleanup();
  }
});

test('Atomic reservation, insufficient stock rollback, and automatic 48h restock', async () => {
  const ctx = await startTestServer();
  try {
    const cookie = await loginAsSeller(ctx.baseUrl);

    const p1Res = await fetch(`${ctx.baseUrl}/api/seller/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Collier doré', type: 'Colliers', occasion: 'Cadeau', price: 10000, stock_qty: 3 })
    });
    const { product: p1 } = await p1Res.json();

    const p2Res = await fetch(`${ctx.baseUrl}/api/seller/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Bracelet argent', type: 'Bracelets', occasion: 'Femme', price: 15000, stock_qty: 1 })
    });
    const { product: p2 } = await p2Res.json();

    // Attempt reservation exceeding p2 stock: must fail 409 and NOT decrement p1 stock
    const failRes = await fetch(`${ctx.baseUrl}/api/reservations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Aïssatou',
        customerPhone: '699001122',
        items: [
          { productId: p1.id, qty: 2 },
          { productId: p2.id, qty: 2 }
        ]
      })
    });
    assert.equal(failRes.status, 409);
    const p1AfterFail = await (await fetch(`${ctx.baseUrl}/api/products/${p1.id}`)).json();
    assert.equal(p1AfterFail.product.stock_qty, 3);

    // Valid reservation of 2x p1
    const okRes = await fetch(`${ctx.baseUrl}/api/reservations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Moussa',
        customerPhone: '677112233',
        items: [{ productId: p1.id, qty: 2 }]
      })
    });
    assert.equal(okRes.status, 201);
    const { reservation } = await okRes.json();
    assert.equal(reservation.total_amount, 20000);
    assert.equal(reservation.status, 'pending');

    const p1DuringHold = await (await fetch(`${ctx.baseUrl}/api/products/${p1.id}`)).json();
    assert.equal(p1DuringHold.product.stock_qty, 1);

    // Advance 47h -> still pending, stock still 1
    ctx.advanceTime(RESERVATION_TTL_MS - 60 * 60 * 1000);
    const p1At47h = await (await fetch(`${ctx.baseUrl}/api/products/${p1.id}`)).json();
    assert.equal(p1At47h.product.stock_qty, 1);

    // Advance past 48h -> auto-expires and restores stock to 3
    ctx.advanceTime(2 * 60 * 60 * 1000);
    const p1After48h = await (await fetch(`${ctx.baseUrl}/api/products/${p1.id}`)).json();
    assert.equal(p1After48h.product.stock_qty, 3);

    // Re-authenticate after advancing >12h session TTL, then check expired list
    const freshCookie = await loginAsSeller(ctx.baseUrl);
    const sellerList = await (
      await fetch(`${ctx.baseUrl}/api/seller/reservations?status=expired`, { headers: { Cookie: freshCookie } })
    ).json();
    assert.equal(sellerList.reservations.length, 1);
    assert.equal(sellerList.reservations[0].id, reservation.id);
    assert.equal(sellerList.reservations[0].status, 'expired');
  } finally {
    await ctx.cleanup();
  }
});

test('Seller can complete pickup or cancel reservation (restoring stock)', async () => {
  const ctx = await startTestServer();
  try {
    const cookie = await loginAsSeller(ctx.baseUrl);
    const { product } = await (
      await fetch(`${ctx.baseUrl}/api/seller/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'Parure test', type: 'Parures', occasion: 'Mariage / Cérémonie', price: 80000, stock_qty: 4 })
      })
    ).json();

    // Reservation 1 -> Cancel -> restores stock
    const { reservation: r1 } = await (
      await fetch(`${ctx.baseUrl}/api/reservations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerName: 'Client 1', customerPhone: '690000001', items: [{ productId: product.id, qty: 2 }] })
      })
    ).json();

    const cancelRes = await fetch(`${ctx.baseUrl}/api/seller/reservations/${r1.id}/cancel`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(cancelRes.status, 200);
    assert.equal((await cancelRes.json()).reservation.status, 'cancelled');

    const afterCancel = await (await fetch(`${ctx.baseUrl}/api/products/${product.id}`)).json();
    assert.equal(afterCancel.product.stock_qty, 4);

    // Reservation 2 -> Complete pickup -> stock stays decremented
    const { reservation: r2 } = await (
      await fetch(`${ctx.baseUrl}/api/reservations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerName: 'Client 2', customerPhone: '690000002', items: [{ productId: product.id, qty: 1 }] })
      })
    ).json();

    const completeRes = await fetch(`${ctx.baseUrl}/api/seller/reservations/${r2.id}/complete`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(completeRes.status, 200);
    assert.equal((await completeRes.json()).reservation.status, 'completed');

    const afterComplete = await (await fetch(`${ctx.baseUrl}/api/products/${product.id}`)).json();
    assert.equal(afterComplete.product.stock_qty, 3);
  } finally {
    await ctx.cleanup();
  }
});
