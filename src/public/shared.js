'use strict';

export function formatFCFA(amount) {
  return new Intl.NumberFormat('fr-FR').format(Number(amount || 0)) + ' FCFA';
}

export function formatDateTime(ms) {
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(ms));
}

export function formatTimeRemaining(expiresAtMs, nowMs = Date.now()) {
  const diff = expiresAtMs - nowMs;
  if (diff <= 0) return 'Expirée';
  const totalMinutes = Math.floor(diff / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours} h ${String(minutes).padStart(2, '0')} min`;
}

/**
 * Create a DOM node safely without HTML string interpolation.
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k === 'className') node.className = v;
    else if (k === 'dataset') {
      for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = dv;
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === 'disabled' || k === 'required' || k === 'hidden') {
      if (v) node.setAttribute(k, v === true ? '' : String(v));
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

export function createJewelryFallbackIcon(type) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('width', '56');
  svg.setAttribute('height', '56');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.color = 'var(--primary)';

  const add = (tag, attrs) => {
    const n = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.appendChild(n);
  };

  if (type === 'Bagues') {
    add('ellipse', { cx: '32', cy: '36', rx: '14', ry: '11', stroke: 'currentColor', 'stroke-width': '3', fill: 'none' });
    add('polygon', { points: '32,16 38,24 32,28 26,24', fill: 'currentColor' });
  } else if (type === 'Bracelets') {
    add('circle', { cx: '32', cy: '32', r: '15', stroke: 'currentColor', 'stroke-width': '3', 'stroke-dasharray': '6 3', fill: 'none' });
    add('circle', { cx: '32', cy: '17', r: '3.5', fill: 'currentColor' });
  } else if (type === 'Boucles d’oreilles') {
    add('circle', { cx: '22', cy: '24', r: '5', stroke: 'currentColor', 'stroke-width': '2.5', fill: 'none' });
    add('path', { d: 'M22 29v12', stroke: 'currentColor', 'stroke-width': '2.5' });
    add('circle', { cx: '42', cy: '24', r: '5', stroke: 'currentColor', 'stroke-width': '2.5', fill: 'none' });
    add('path', { d: 'M42 29v12', stroke: 'currentColor', 'stroke-width': '2.5' });
  } else if (type === 'Parures') {
    add('circle', { cx: '32', cy: '26', r: '12', stroke: 'currentColor', 'stroke-width': '2.5', fill: 'none' });
    add('circle', { cx: '20', cy: '44', r: '4', fill: 'currentColor' });
    add('circle', { cx: '32', cy: '46', r: '4.5', fill: 'currentColor' });
    add('circle', { cx: '44', cy: '44', r: '4', fill: 'currentColor' });
  } else {
    add('circle', { cx: '32', cy: '30', r: '14', stroke: 'currentColor', 'stroke-width': '2.5', fill: 'none' });
    add('circle', { cx: '32', cy: '46', r: '5', fill: 'currentColor' });
  }
  return svg;
}

/**
 * Enable light-dismiss fallback for browsers lacking <dialog closedby="any">
 * and always reset dialog.returnValue on close.
 */
export function initDialogs() {
  document.querySelectorAll('dialog').forEach((dlg) => {
    dlg.addEventListener('close', () => {
      dlg.returnValue = '';
    });
  });

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) dialog.close();
      });
    });
  }
}

/**
 * Keep aria-invalid, aria-describedby, and polite live announcements synced with :user-invalid.
 */
export function initFormValidationSync(announcer) {
  const flagged = new WeakSet();
  const announced = new WeakSet();
  let timer;

  const linkError = (input, shown) => {
    const errorId = input.dataset.error;
    if (!errorId) return;
    const ids = (input.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
  };

  const sync = (input, shouldAnnounce = false, fromInteraction = false) => {
    if (!input.matches?.('input, select, textarea')) return;
    const supportsNative = CSS.supports('selector(:user-invalid)');
    const invalid = supportsNative
      ? input.matches(':user-invalid')
      : (fromInteraction && !input.validity.valid);

    if (!supportsNative && fromInteraction) {
      input.classList.toggle('user-invalid-fallback', !input.validity.valid);
    }

    if (invalid) {
      if (shouldAnnounce && !announced.has(input) && announcer) {
        const errEl = document.getElementById(input.dataset.error || '');
        if (errEl) {
          clearTimeout(timer);
          announcer.textContent = '';
          timer = setTimeout(() => {
            announcer.textContent = errEl.textContent.trim();
          }, 400);
          announced.add(input);
        }
      }
      input.setAttribute('aria-invalid', 'true');
      linkError(input, true);
      flagged.add(input);
    } else if (flagged.has(input) || input.getAttribute('aria-invalid') !== 'true') {
      input.setAttribute('aria-invalid', 'false');
      input.classList.remove('user-invalid-fallback');
      linkError(input, false);
      flagged.delete(input);
      announced.delete(input);
    }
  };

  document.querySelectorAll('input, select, textarea').forEach((node) => sync(node));
  document.addEventListener('blur', (e) => sync(e.target, true, true), true);
  document.addEventListener('input', (e) => {
    if (e.target.hasAttribute('aria-invalid')) sync(e.target, false, false);
  });
  document.addEventListener('change', (e) => sync(e.target, true, true), true);
  document.addEventListener('invalid', (e) => {
    announced.add(e.target);
    sync(e.target, false, true);
  }, true);

  return { sync };
}
