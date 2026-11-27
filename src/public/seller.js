'use strict';

import {
  formatFCFA,
  formatTimeRemaining,
  el,
  createJewelryFallbackIcon,
  initDialogs,
  initFormValidationSync
} from '/shared.js';

const state = {
  resFilter: 'all',
  reservations: [],
  products: []
};

const announcer = document.getElementById('live-announcer');
initDialogs();
const { sync } = initFormValidationSync(announcer);

function announce(msg) {
  announcer.textContent = '';
  setTimeout(() => { announcer.textContent = msg; }, 50);
}

const loginSection = document.getElementById('seller-login-section');
const dashSection = document.getElementById('seller-dashboard-section');
const logoutBtn = document.getElementById('logout-btn');

function setAuthenticated(isAuth) {
  loginSection.classList.toggle('hidden', isAuth);
  dashSection.classList.toggle('hidden', !isAuth);
  logoutBtn.classList.toggle('hidden', !isAuth);
}

// ---------- Tabs ----------
const tabRes = document.getElementById('tab-reservations');
const tabCat = document.getElementById('tab-catalog');
const panelRes = document.getElementById('panel-reservations');
const panelCat = document.getElementById('panel-catalog');

function switchTab(name) {
  const isRes = name === 'reservations';
  tabRes.setAttribute('aria-selected', String(isRes));
  tabCat.setAttribute('aria-selected', String(!isRes));
  tabRes.tabIndex = isRes ? 0 : -1;
  tabCat.tabIndex = !isRes ? 0 : -1;

  if (isRes) {
    panelRes.removeAttribute('hidden');
    panelRes.tabIndex = 0;
    panelCat.hidden = 'until-found';
    panelCat.removeAttribute('tabindex');
    fetchReservations();
  } else {
    panelCat.removeAttribute('hidden');
    panelCat.tabIndex = 0;
    panelRes.hidden = 'until-found';
    panelRes.removeAttribute('tabindex');
    fetchSellerProducts();
  }
}

tabRes.addEventListener('click', () => switchTab('reservations'));
tabCat.addEventListener('click', () => switchTab('catalog'));
panelRes.addEventListener('beforematch', () => switchTab('reservations'));
panelCat.addEventListener('beforematch', () => switchTab('catalog'));
[tabRes, tabCat].forEach((t) => {
  t.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = t === tabRes ? tabCat : tabRes;
      next.focus();
      switchTab(next === tabRes ? 'reservations' : 'catalog');
    }
  });
});

// ---------- Auth ----------
async function checkSession() {
  const res = await fetch('/api/seller/me');
  if (res.ok) {
    setAuthenticated(true);
    await Promise.all([fetchReservations(), fetchSellerProducts()]);
  } else {
    setAuthenticated(false);
  }
}

const togglePwBtn = document.getElementById('toggle-password-btn');
const loginPwInput = document.getElementById('login-password');
togglePwBtn.addEventListener('click', () => {
  const shown = loginPwInput.type === 'text';
  loginPwInput.type = shown ? 'password' : 'text';
  togglePwBtn.setAttribute('aria-pressed', String(!shown));
  togglePwBtn.textContent = shown ? 'Afficher' : 'Masquer';
});

document.getElementById('seller-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const errBanner = document.getElementById('login-error-banner');
  errBanner.classList.add('hidden');

  if (!form.checkValidity()) {
    [...form.elements].forEach((node) => sync(node, false, true));
    form.querySelector(':invalid')?.focus();
    return;
  }

  const res = await fetch('/api/seller/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: document.getElementById('login-username').value.trim(),
      password: loginPwInput.value
    })
  });
  const data = await res.json();
  if (!res.ok) {
    errBanner.textContent = data.error || 'Connexion refusée.';
    errBanner.classList.remove('hidden');
    return;
  }

  form.reset();
  setAuthenticated(true);
  await Promise.all([fetchReservations(), fetchSellerProducts()]);
});

logoutBtn.addEventListener('click', async () => {
  await fetch('/api/seller/logout', { method: 'POST' });
  setAuthenticated(false);
});

// ---------- Reservations ----------
function statusBadge(status) {
  if (status === 'pending') return el('span', { className: 'badge badge-warn' }, 'En attente (48 h)');
  if (status === 'completed') return el('span', { className: 'badge badge-ok' }, 'Retirée & payée');
  if (status === 'cancelled') return el('span', { className: 'badge badge-muted' }, 'Annulée');
  return el('span', { className: 'badge badge-muted' }, 'Expirée (48 h)');
}

async function fetchReservations() {
  const res = await fetch(`/api/seller/reservations?status=${encodeURIComponent(state.resFilter)}`);
  if (res.status === 401) {
    setAuthenticated(false);
    return;
  }
  const data = await res.json();
  state.reservations = data.reservations || [];
  renderReservations();
}

function renderReservations() {
  const tbody = document.getElementById('reservations-tbody');
  if (!state.reservations.length) {
    tbody.replaceChildren(
      el('tr', {}, el('td', { colspan: '7', style: 'text-align:center; color:var(--muted); padding:1.5rem;' }, 'Aucune réservation dans cette catégorie.'))
    );
    return;
  }

  tbody.replaceChildren(
    ...state.reservations.map((r) => {
      const summary = (r.items || []).map((i) => `${i.qty}× ${i.product_name}`).join(', ');
      return el(
        'tr',
        {},
        el('th', { scope: 'row' }, r.reference),
        el('td', {}, el('div', { style: 'font-weight:600;' }, r.customer_name), el('div', { className: 'hint' }, r.customer_phone)),
        el('td', { style: 'max-width:14rem;' }, summary),
        el('td', { style: 'font-weight:700; font-variant-numeric:tabular-nums; white-space:nowrap;' }, formatFCFA(r.total_amount)),
        el('td', { style: 'white-space:nowrap;' }, r.status === 'pending' ? formatTimeRemaining(r.expires_at) : '—'),
        el('td', {}, statusBadge(r.status)),
        el(
          'td',
          {},
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-sm',
              onClick: () => openResDetail(r)
            },
            'Gérer'
          )
        )
      );
    })
  );
}

const resDialog = document.getElementById('res-detail-dialog');
document.getElementById('res-dialog-close').addEventListener('click', () => resDialog.close());

function openResDetail(r) {
  document.getElementById('res-dialog-title').textContent = `Réservation ${r.reference}`;
  document.getElementById('res-dialog-sub').textContent = `${r.customer_name} · ${r.customer_phone}`;

  const body = document.getElementById('res-dialog-body');
  const itemsList = el(
    'ul',
    { className: 'stack', style: 'margin:0; padding:0.75rem; list-style:none; border:1px solid var(--border); border-radius:0.5rem; background:var(--surface-alt);' },
    ...(r.items || []).map((it) =>
      el('li', { className: 'row-between', style: 'font-size:0.875rem;' }, el('span', {}, `${it.qty} × ${it.product_name}`), el('strong', {}, formatFCFA(it.unit_price * it.qty)))
    ),
    el('li', { className: 'row-between', style: 'padding-top:0.5rem; border-top:1px solid var(--border); font-weight:700;' }, el('span', {}, 'Total à encaisser au retrait :'), el('span', {}, formatFCFA(r.total_amount)))
  );

  const actions =
    r.status === 'pending'
      ? el(
          'div',
          { className: 'stack' },
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              onClick: async () => {
                const res = await fetch(`/api/seller/reservations/${encodeURIComponent(r.id)}/complete`, { method: 'POST' });
                if (res.ok) {
                  resDialog.close();
                  announce(`Réservation ${r.reference} validée comme retirée et payée.`);
                  fetchReservations();
                }
              }
            },
            'Valider retrait & paiement en boutique'
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-danger',
              onClick: async () => {
                const res = await fetch(`/api/seller/reservations/${encodeURIComponent(r.id)}/cancel`, { method: 'POST' });
                if (res.ok) {
                  resDialog.close();
                  announce(`Réservation ${r.reference} annulée et stock restitué.`);
                  await Promise.all([fetchReservations(), fetchSellerProducts()]);
                }
              }
            },
            'Annuler et remettre en stock'
          )
        )
      : el('p', { className: 'hint', style: 'margin:0;' }, 'Cette réservation est clôturée.');

  body.replaceChildren(
    el('div', { className: 'row-between' }, el('span', {}, 'Statut :'), statusBadge(r.status)),
    itemsList,
    actions
  );
  resDialog.showModal();
}

document.querySelectorAll('.res-filter').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.resFilter = btn.dataset.status;
    document.querySelectorAll('.res-filter').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    fetchReservations();
  });
});

// ---------- Catalog Management ----------
async function fetchSellerProducts() {
  const res = await fetch('/api/seller/products');
  if (res.status === 401) {
    setAuthenticated(false);
    return;
  }
  const data = await res.json();
  state.products = data.products || [];
  renderSellerCatalog();
}

function renderSellerCatalog() {
  const grid = document.getElementById('seller-catalog-grid');
  if (!state.products.length) {
    grid.replaceChildren(
      el('div', { className: 'card', style: 'grid-column:1 / -1; padding:1.5rem; text-align:center; color:var(--muted);' }, 'Aucun bijou enregistré. Cliquez sur « + Ajouter un bijou ».')
    );
    return;
  }

  grid.replaceChildren(
    ...state.products.map((p) => {
      const thumb = el('div', { className: 'product-media', style: 'width:4.5rem; height:4.5rem; aspect-ratio:1; border-radius:0.5rem; flex:none;' });
      if (p.image_url) thumb.append(el('img', { src: p.image_url, alt: p.name }));
      else thumb.append(createJewelryFallbackIcon(p.type));

      return el(
        'article',
        { className: 'card stack', style: 'padding:0.875rem; justify-content:space-between;' },
        el(
          'div',
          { style: 'display:flex; gap:0.75rem; align-items:flex-start;' },
          thumb,
          el(
            'div',
            { style: 'min-width:0; flex:1;' },
            el('div', { className: 'product-meta' }, `${p.type} · ${p.occasion}`),
            el('h2', { className: 'product-title', style: 'margin-top:0.15rem;' }, p.name),
            el('div', { className: 'product-price' }, formatFCFA(p.price))
          )
        ),
        el(
          'div',
          { className: 'row-between', style: 'padding-top:0.65rem; border-top:1px solid var(--border); font-size:0.875rem;' },
          el('span', {}, 'Stock : ', el('strong', { style: `color:var(${p.stock_qty > 0 ? '--success' : '--error'})` }, `${p.stock_qty} ex.`)),
          el('button', { type: 'button', className: 'btn btn-sm', onClick: () => openProductModal(p) }, 'Modifier')
        )
      );
    })
  );
}

const prodDialog = document.getElementById('product-dialog');
document.getElementById('prod-dialog-close').addEventListener('click', () => prodDialog.close());
document.getElementById('prod-dialog-cancel').addEventListener('click', () => prodDialog.close());
document.getElementById('add-product-btn').addEventListener('click', () => openProductModal(null));

function openProductModal(product) {
  const form = document.getElementById('product-form');
  form.reset();
  [...form.elements].forEach((node) => sync(node, false, false));
  document.getElementById('prod-form-error').classList.add('hidden');
  document.getElementById('prod-dialog-title').textContent = product ? 'Modifier le bijou' : 'Ajouter un bijou';
  document.getElementById('prod-id').value = product ? product.id : '';
  document.getElementById('prod-name').value = product ? product.name : '';
  document.getElementById('prod-type').value = product ? product.type : 'Colliers';
  document.getElementById('prod-occasion').value = product ? product.occasion : 'Femme';
  document.getElementById('prod-price').value = product ? product.price : '';
  document.getElementById('prod-stock').value = product ? product.stock_qty : '';
  document.getElementById('prod-desc').value = product ? product.description : '';
  document.getElementById('prod-image-url').value = product ? product.image_url : '';
  document.getElementById('prod-photo-status').textContent = product?.image_url ? 'Image actuelle conservée (choisissez un fichier pour remplacer).' : '';
  prodDialog.showModal();
}

document.getElementById('prod-photo').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  const statusEl = document.getElementById('prod-photo-status');
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    statusEl.textContent = 'Erreur : L’image dépasse 2 Mo.';
    e.target.value = '';
    return;
  }
  statusEl.textContent = 'Téléversement de l’image...';
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const res = await fetch('/api/seller/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, dataUrl })
  });
  const data = await res.json();
  if (!res.ok) {
    statusEl.textContent = data.error || 'Échec du téléversement.';
    return;
  }
  document.getElementById('prod-image-url').value = data.imageUrl;
  statusEl.textContent = 'Photo prête.';
});

document.getElementById('product-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const errEl = document.getElementById('prod-form-error');
  errEl.classList.add('hidden');

  if (!form.checkValidity()) {
    [...form.elements].forEach((node) => sync(node, false, true));
    form.querySelector(':invalid')?.focus();
    return;
  }

  const id = document.getElementById('prod-id').value;
  const payload = {
    name: document.getElementById('prod-name').value.trim(),
    type: document.getElementById('prod-type').value,
    occasion: document.getElementById('prod-occasion').value,
    price: Number(document.getElementById('prod-price').value),
    stock_qty: Number(document.getElementById('prod-stock').value),
    description: document.getElementById('prod-desc').value.trim(),
    image_url: document.getElementById('prod-image-url').value.trim()
  };

  const url = id ? `/api/seller/products/${encodeURIComponent(id)}` : '/api/seller/products';
  const method = id ? 'PUT' : 'POST';
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    errEl.textContent = data.error || 'Erreur lors de l’enregistrement.';
    errEl.classList.remove('hidden');
    return;
  }

  prodDialog.close();
  announce(`${payload.name} enregistré dans le catalogue.`);
  await fetchSellerProducts();
});

// Boot
checkSession();
