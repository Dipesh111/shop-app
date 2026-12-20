const q = (name, root = document) => root.querySelector(`[data-test="${name}"]`);
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const expanded = new Set(); // order ids whose trace is open
let products = [];
let pollTimer;

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  if (res.status === 401) {
    window.location.href = '/';
    throw new Error('unauthorised');
  }
  const body = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body };
}

function el(tag, attrs = {}, text) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

function showStock() {
  const p = products.find((x) => x.sku === q('product-select').value);
  q('stock-info').textContent = p ? `${p.name} - ${money(p.priceCents)} - ${p.stock} in stock` : '';
}

async function loadProducts() {
  const { body } = await api('/api/products');
  products = body || [];
  q('product-select').replaceChildren(...products.map((p) => {
    const o = el('option', { value: p.sku }, `${p.sku} (${p.name})`);
    return o;
  }));
  showStock();
}

async function renderTrace(order, list) {
  const { body } = await api(`/api/traces/${order.correlationId}`);
  list.replaceChildren(...((body && body.spans) || []).map((s) => el('li', {
    'data-test': 'trace-span', 'data-service': s.service, 'data-kind': s.kind,
    'data-name': s.name, 'data-status': s.status,
  }, `${s.service} | ${s.kind} | ${s.name} | ${s.status}`)));
}

function renderOrder(order) {
  const li = el('li', {
    'data-test': 'order-row', 'data-order-id': order.id,
    'data-status': order.status, 'data-correlation-id': order.correlationId,
  });
  const head = el('div', { class: 'order-head' });
  head.append(
    el('strong', { 'data-test': 'order-id' }, `#${order.id}`),
    el('span', { class: 'grow', 'data-test': 'order-product' }, `${order.sku} x ${order.quantity}`),
    el('span', { 'data-test': 'order-total' }, money(order.totalCents)),
    el('span', { class: 'badge', 'data-test': 'order-status' }, order.status),
    el('span', { class: 'muted', 'data-test': 'order-reason' }, order.cancelReason || ''),
  );
  const trace = el('button', { type: 'button', class: 'secondary', 'data-test': 'view-trace' }, 'Trace');
  head.append(trace);
  const spans = el('ul', { class: 'spans', 'data-test': 'trace-spans' });
  spans.hidden = !expanded.has(order.id);
  trace.addEventListener('click', async () => {
    if (expanded.has(order.id)) { expanded.delete(order.id); spans.hidden = true; return; }
    expanded.add(order.id);
    spans.hidden = false;
    await renderTrace(order, spans);
    schedulePoll();
  });
  li.append(head, spans);
  if (expanded.has(order.id)) renderTrace(order, spans);
  return li;
}

async function loadOrders() {
  const { body } = await api('/api/orders');
  const orders = body || [];
  q('orders-list').replaceChildren(...orders.map(renderOrder));
  return orders;
}

function schedulePoll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    const orders = await loadOrders();
    if (orders.some((o) => o.status === 'PENDING')) schedulePoll();
  }, 1500);
}

q('product-select').addEventListener('change', showStock);

document.getElementById('order-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = q('order-error');
  err.hidden = true;
  const res = await api('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      sku: q('product-select').value,
      quantity: Number(q('quantity-input').value),
      cardNumber: q('card-input').value,
    }),
  });
  if (!res.ok) {
    err.textContent = (res.body && res.body.error) || 'Could not place order';
    err.hidden = false;
    return;
  }
  q('last-order-id').textContent = String(res.body.id);
  await loadOrders();
  schedulePoll();
  loadProducts();
});

q('logout-button').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/';
});

(async () => {
  const me = await api('/api/auth/me');
  q('current-user').textContent = me.body.username;
  await loadProducts();
  const orders = await loadOrders();
  if (orders.some((o) => o.status === 'PENDING')) schedulePoll();
})();
