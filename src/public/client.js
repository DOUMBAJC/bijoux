'use strict';

import {
  formatFCFA,
  formatDateTime,
  el,
  createJewelryFallbackIcon,
  initFormValidationSync
} from '/shared.js';

const TYPES = ['Tous', 'Colliers', 'Bagues', 'Bracelets', 'Boucles d’oreilles', 'Parures', 'Autre'];
const CART_STORAGE_KEY = 'bijoux_garoua_cart_v1';

const state = {
  view: 'catalog',
  products: [],
  selectedProduct: null,
  filters: { q: '', type: 'Tous', budget: 'all', occasion: 'all' },
  cart: loadStoredCart(),
  confirmation: null
};

const announcer = document.getElementById('live-announcer');
const { sync } = initFormValidationSync(announcer);

function announce(msg) {
  announcer.textContent = '';
  setTimeout(() => { announcer.textContent = msg; }, 50);
}

function loadStoredCart() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCart() {
  localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart));
  const totalQty = state.cart.reduce((s, item) => s + item.qty, 0);
  document.getElementById('cart-count-badge').textContent = String(totalQty);
}

function showView(name) {
  state.view = name;
  ['catalog', 'detail', 'cart', 'confirm'].forEach((v) => {
    document.getElementById(`view-${v}`).classList.toggle('hidden', v !== name);
  });
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function renderMedia(product, heightPx) {
  const wrap = el('div', { className: 'product-media', style: heightPx ? `aspect-ratio:auto; height:${heightPx}px;` : '' });
  if (product.image_url) {
    wrap.append(el('img', { src: product.image_url, alt: product.name, loading: 'lazy' }));
  } else {
    wrap.append(createJewelryFallbackIcon(product.type));
  }
  const out = product.stock_qty <= 0;
  wrap.append(
    el(
      'span',
      { className: `badge stock-badge ${out ? 'badge-err' : 'badge-ok'}` },
      out ? 'Rupture' : `${product.stock_qty} dispo`
    )
  );
  return wrap;
}

async function fetchCatalog() {
  const params = new URLSearchParams();
  if (state.filters.type !== 'Tous') params.set('type', state.filters.type);
  if (state.filters.budget !== 'all') params.set('budget', state.filters.budget);
  if (state.filters.occasion !== 'all') params.set('occasion', state.filters.occasion);
  if (state.filters.q.trim()) params.set('q', state.filters.q.trim());

  const res = await fetch(`/api/products?${params.toString()}`);
  const data = await res.json();
  state.products = data.products || [];
  renderCatalog();
}

function renderTypePills() {
  const group = document.getElementById('type-filter-group');
  group.replaceChildren(
    ...TYPES.map((t) =>
      el(
        'button',
        {
          type: 'button',
          className: 'pill-btn',
          'aria-pressed': String(state.filters.type === t),
          onClick: () => {
            state.filters.type = t;
            renderTypePills();
            fetchCatalog();
          }
        },
        t
      )
    )
  );
}

function renderCatalog() {
  const grid = document.getElementById('catalog-grid');
  const countEl = document.getElementById('catalog-count');
  const resetBtn = document.getElementById('reset-filters-btn');

  const hasFilter =
    state.filters.q.trim() ||
    state.filters.type !== 'Tous' ||
    state.filters.budget !== 'all' ||
    state.filters.occasion !== 'all';
  resetBtn.classList.toggle('hidden', !hasFilter);

  countEl.textContent = `${state.products.length} bijou${state.products.length > 1 ? 'x' : ''} disponible${state.products.length > 1 ? 's' : ''}`;

  if (!state.products.length) {
    grid.replaceChildren(
      el(
        'div',
        { className: 'card', style: 'grid-column: 1 / -1; padding: 1.5rem; text-align: center; color: var(--muted);' },
        hasFilter
          ? 'Aucun bijou ne correspond à ces critères.'
          : 'Aucun bijou n’est encore publié dans le catalogue.'
      )
    );
    return;
  }

  grid.replaceChildren(
    ...state.products.map((p) =>
      el(
        'article',
        { className: 'card product-card' },
        el(
          'button',
          {
            type: 'button',
            className: 'product-card-trigger',
            onClick: () => openProductDetail(p.id)
          },
          renderMedia(p),
          el(
            'div',
            { className: 'product-body' },
            el('span', { className: 'product-meta' }, `${p.type} · ${p.occasion}`),
            el('h2', { className: 'product-title' }, p.name),
            el('p', { className: 'product-price' }, formatFCFA(p.price))
          )
        )
      )
    )
  );
}

async function openProductDetail(id) {
  const res = await fetch(`/api/products/${encodeURIComponent(id)}`);
  if (!res.ok) return;
  const data = await res.json();
  state.selectedProduct = data.product;
  renderDetail();
  showView('detail');
}

function renderDetail() {
  const p = state.selectedProduct;
  if (!p) return;
  const container = document.getElementById('detail-container');
  const inCart = state.cart.find((c) => c.productId === p.id)?.qty || 0;
  const canAdd = p.stock_qty - inCart > 0;

  const addBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary',
      style: 'width: 100%;',
      disabled: !canAdd,
      onClick: () => {
        const existing = state.cart.find((c) => c.productId === p.id);
        if (existing) existing.qty += 1;
        else state.cart.push({ productId: p.id, name: p.name, price: p.price, stock_qty: p.stock_qty, qty: 1 });
        saveCart();
        announce(`${p.name} ajouté à votre sélection.`);
        renderDetail();
      }
    },
    p.stock_qty <= 0
      ? 'Momentanément épuisé'
      : !canAdd
        ? `Maximum en stock déjà sélectionné (${inCart})`
        : 'Ajouter pour réserver (retrait boutique)'
  );

  const infoCard = el(
    'div',
    { className: 'card stack', style: 'padding: 1.25rem;' },
    el('span', { className: 'product-meta' }, `${p.type} · ${p.occasion}`),
    el('h1', { style: 'margin:0; font-size:1.375rem;' }, p.name),
    el('p', { style: 'margin:0; font-size:1.25rem; font-weight:700; font-variant-numeric:tabular-nums;' }, formatFCFA(p.price)),
    p.description ? el('p', { style: 'margin:0; color:var(--muted); font-size:0.9375rem;' }, p.description) : null,
    el(
      'div',
      { className: 'row-between', style: 'padding-block:0.75rem; border-block:1px solid var(--border); font-size:0.875rem;' },
      el('span', {}, 'Stock boutique :'),
      el('strong', { style: `color: var(${p.stock_qty > 0 ? '--success' : '--error'})` }, p.stock_qty > 0 ? `${p.stock_qty} exemplaire${p.stock_qty > 1 ? 's' : ''}` : 'Épuisé')
    ),
    el(
      'p',
      { className: 'hint', style: 'margin:0;' },
      'Réservation gratuite · Paiement au retrait au Grand Marché de Garoua · Remise en stock automatique après 48 h.'
    ),
    addBtn,
    inCart > 0
      ? el(
          'button',
          {
            type: 'button',
            className: 'btn',
            style: 'width: 100%;',
            onClick: () => openCart()
          },
          `Voir ma sélection (${inCart}) →`
        )
      : null
  );

  container.replaceChildren(
    el('div', { className: 'card' }, renderMedia(p, 280)),
    infoCard
  );
}

async function openCart() {
  // Refresh latest product stock from server before rendering cart
  const res = await fetch('/api/products');
  if (res.ok) {
    const data = await res.json();
    const map = new Map((data.products || []).map((p) => [p.id, p]));
    state.cart = state.cart
      .map((entry) => {
        const fresh = map.get(entry.productId);
        if (!fresh || fresh.stock_qty <= 0) return null;
        return {
          productId: fresh.id,
          name: fresh.name,
          price: fresh.price,
          stock_qty: fresh.stock_qty,
          qty: Math.min(entry.qty, fresh.stock_qty)
        };
      })
      .filter(Boolean);
    saveCart();
  }
  document.getElementById('cart-error-banner').classList.add('hidden');
  renderCart();
  showView('cart');
}

function renderCart() {
  const listEl = document.getElementById('cart-items');
  const emptyEl = document.getElementById('cart-empty');
  const formEl = document.getElementById('reservation-form');

  if (!state.cart.length) {
    listEl.replaceChildren();
    emptyEl.classList.remove('hidden');
    formEl.classList.add('hidden');
    return;
  }
  emptyEl.classList.add('hidden');
  formEl.classList.remove('hidden');

  let total = 0;
  listEl.replaceChildren(
    ...state.cart.map((entry) => {
      total += entry.price * entry.qty;
      return el(
        'div',
        { className: 'card row-between', style: 'padding: 0.75rem 1rem;' },
        el(
          'div',
          {},
          el('div', { style: 'font-weight:600;' }, entry.name),
          el('div', { className: 'hint' }, `${formatFCFA(entry.price)} × ${entry.qty}`)
        ),
        el(
          'div',
          { style: 'display:flex; align-items:center; gap:0.5rem;' },
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-sm',
              'aria-label': `Retirer un exemplaire de ${entry.name}`,
              onClick: () => {
                entry.qty -= 1;
                if (entry.qty <= 0) state.cart = state.cart.filter((c) => c.productId !== entry.productId);
                saveCart();
                renderCart();
              }
            },
            '-'
          ),
          el('strong', { style: 'min-width:1.5rem; text-align:center;' }, String(entry.qty)),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-sm',
              disabled: entry.qty >= entry.stock_qty,
              'aria-label': `Ajouter un exemplaire de ${entry.name}`,
              onClick: () => {
                if (entry.qty < entry.stock_qty) entry.qty += 1;
                saveCart();
                renderCart();
              }
            },
            '+'
          )
        )
      );
    })
  );

  document.getElementById('cart-total').textContent = formatFCFA(total);
}

function renderConfirmation() {
  const c = state.confirmation;
  if (!c) return;
  const card = document.getElementById('confirm-card');
  card.replaceChildren(
    el('h1', { style: 'margin:0 0 0.5rem; font-size:1.25rem; color:var(--success);' }, 'Réservation confirmée !'),
    el(
      'p',
      { style: 'margin:0 0 1rem; font-size:0.875rem; color:var(--muted);' },
      'Vos bijoux sont mis de côté. Présentez cette référence au vendeur pour vérifier vos articles et payer sur place.'
    ),
    el(
      'div',
      { className: 'stack', style: 'padding:0.875rem; border:1px solid var(--border); border-radius:0.5rem; background:var(--surface-alt); margin-bottom:1rem; font-size:0.875rem;' },
      el('div', { className: 'row-between' }, el('span', {}, 'Référence :'), el('strong', { style: 'font-family:monospace; font-size:1rem;' }, c.reference)),
      el('div', { className: 'row-between' }, el('span', {}, 'Client :'), el('span', {}, `${c.customer_name} (${c.customer_phone})`)),
      el('div', { className: 'row-between' }, el('span', {}, 'Lieu de retrait :'), el('strong', {}, 'Grand Marché de Garoua')),
      el('div', { className: 'row-between' }, el('span', {}, 'Valable jusqu’au :'), el('strong', {}, formatDateTime(c.expires_at))),
      el('div', { className: 'row-between', style: 'padding-top:0.5rem; border-top:1px solid var(--border);' }, el('span', {}, 'Total à payer au retrait :'), el('strong', {}, formatFCFA(c.total_amount)))
    ),
    el('h2', { style: 'margin:0 0 0.5rem; font-size:0.9375rem;' }, 'Articles réservés'),
    el(
      'ul',
      { style: 'margin:0 0 1rem; padding-left:1.25rem; font-size:0.875rem; color:var(--muted);' },
      ...(c.items || []).map((it) => el('li', {}, `${it.qty} × ${it.product_name} (${formatFCFA(it.unit_price * it.qty)})`))
    ),
    el(
      'p',
      { className: 'hint', style: 'margin:0 0 1rem;' },
      'Passé le délai de 48 h sans retrait, la réservation expire et les articles sont remis en stock automatiquement.'
    ),
    el(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary',
        style: 'width:100%;',
        onClick: () => {
          fetchCatalog();
          showView('catalog');
        }
      },
      'Retour au catalogue'
    )
  );
}

// Event listeners
document.getElementById('brand-home-btn').addEventListener('click', () => {
  fetchCatalog();
  showView('catalog');
});
document.getElementById('open-cart-btn').addEventListener('click', openCart);
document.getElementById('detail-back-btn').addEventListener('click', () => {
  fetchCatalog();
  showView('catalog');
});
document.getElementById('cart-back-btn').addEventListener('click', () => {
  fetchCatalog();
  showView('catalog');
});
document.getElementById('empty-catalog-btn').addEventListener('click', () => {
  fetchCatalog();
  showView('catalog');
});

let searchTimer;
document.getElementById('search-input').addEventListener('input', (e) => {
  state.filters.q = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(fetchCatalog, 180);
});
document.getElementById('budget-select').addEventListener('change', (e) => {
  state.filters.budget = e.target.value;
  fetchCatalog();
});
document.getElementById('occasion-select').addEventListener('change', (e) => {
  state.filters.occasion = e.target.value;
  fetchCatalog();
});
document.getElementById('reset-filters-btn').addEventListener('click', () => {
  state.filters = { q: '', type: 'Tous', budget: 'all', occasion: 'all' };
  document.getElementById('search-input').value = '';
  document.getElementById('budget-select').value = 'all';
  document.getElementById('occasion-select').value = 'all';
  renderTypePills();
  fetchCatalog();
});

document.getElementById('reservation-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const errBanner = document.getElementById('cart-error-banner');
  errBanner.classList.add('hidden');

  if (!form.checkValidity()) {
    [...form.elements].forEach((node) => sync(node, false, true));
    form.querySelector(':invalid')?.focus();
    return;
  }

  const submitBtn = document.getElementById('submit-reservation-btn');
  submitBtn.disabled = true;

  try {
    const res = await fetch('/api/reservations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: document.getElementById('customer-name').value.trim(),
        customerPhone: document.getElementById('customer-phone').value.trim(),
        items: state.cart.map((c) => ({ productId: c.productId, qty: c.qty }))
      })
    });
    const data = await res.json();
    if (!res.ok) {
      errBanner.textContent = data.error || 'Impossible de valider la réservation.';
      errBanner.classList.remove('hidden');
      openCart();
      return;
    }

    state.confirmation = data.reservation;
    state.cart = [];
    saveCart();
    form.reset();
    [...form.elements].forEach((node) => sync(node, false, false));
    renderConfirmation();
    showView('confirm');
    announce(`Réservation ${data.reservation.reference} confirmée pour 48 heures.`);
  } finally {
    submitBtn.disabled = false;
  }
});

// Boot
saveCart();
renderTypePills();
fetchCatalog();
