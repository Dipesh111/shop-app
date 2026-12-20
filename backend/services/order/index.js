const path = require('path');
const db = require('../../shared/db');
const config = require('../../shared/config');
const { start } = require('../../shared/runtime');
const { wrap } = require('../../shared/http');

const T = config.topics;
const toApi = (r) => ({
  id: r.id, sku: r.sku, quantity: r.quantity, unitPriceCents: r.unit_price_cents,
  totalCents: r.total_cents, status: r.status, cancelReason: r.cancel_reason,
  correlationId: r.correlation_id, createdAt: r.created_at,
});

start({
  name: 'order-service',
  port: 8083,
  sqlFile: path.join(__dirname, 'schema.sql'),

  routes(app, { messaging }) {
    app.post('/orders', wrap(async (req, res) => {
      const userId = Number(req.get('x-user-id'));
      if (!userId) return res.status(401).json({ error: 'Authentication required' });

      const { sku, quantity, cardNumber } = req.body || {};
      if (typeof sku !== 'string' || !sku.trim()) return res.status(400).json({ error: 'sku is required' });
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
        return res.status(400).json({ error: 'quantity must be an integer between 1 and 10' });
      }
      const digits = String(cardNumber || '').replace(/\s+/g, '');
      if (!/^\d{12,19}$/.test(digits)) return res.status(400).json({ error: 'Invalid card number' });

      // Synchronous REST hop: price lookup in inventory-service
      let product;
      try {
        const r = await fetch(`${config.urls.inventory}/products/${encodeURIComponent(sku)}`, {
          headers: { 'x-correlation-id': req.correlationId },
          signal: AbortSignal.timeout(8000),
        });
        if (r.status === 404) return res.status(422).json({ error: 'Unknown product' });
        if (!r.ok) throw new Error(`inventory responded ${r.status}`);
        product = await r.json();
      } catch (e) {
        return res.status(502).json({ error: 'Inventory service unavailable' });
      }

      const total = product.priceCents * quantity;
      const { rows } = await db.query(
        `INSERT INTO orders.orders (user_id, username, sku, quantity, unit_price_cents, total_cents, card_last4, status, correlation_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING',$8) RETURNING *`,
        [userId, req.get('x-username') || 'unknown', sku, quantity, product.priceCents, total,
          digits.slice(-4), req.correlationId]);
      const order = rows[0];

      // NOTE: a production system would use the transactional-outbox pattern here.
      await messaging.publish(T.orders, {
        type: 'OrderCreated', orderId: order.id, correlationId: req.correlationId,
        data: { sku, quantity, totalCents: total, cardLast4: order.card_last4, userId, username: order.username },
      });
      res.status(201).json(toApi(order));
    }));

    app.get('/orders', wrap(async (req, res) => {
      const { rows } = await db.query(
        'SELECT * FROM orders.orders WHERE user_id = $1 ORDER BY id DESC LIMIT 20', [Number(req.get('x-user-id'))]);
      res.json(rows.map(toApi));
    }));

    app.get('/orders/:id', wrap(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return res.status(404).json({ error: 'Order not found' });
      const { rows } = await db.query(
        'SELECT * FROM orders.orders WHERE id = $1 AND user_id = $2', [id, Number(req.get('x-user-id'))]);
      if (!rows[0]) return res.status(404).json({ error: 'Order not found' });
      res.json(toApi(rows[0]));
    }));
  },

  consume({ messaging }) {
    // Moves a PENDING order to its final state exactly once, then announces it.
    const settle = async (event, status, reason, eventType) => {
      const { rows } = await db.query(
        `UPDATE orders.orders SET status = $2, cancel_reason = $3, updated_at = now()
         WHERE id = $1 AND status = 'PENDING' RETURNING *`, [event.orderId, status, reason]);
      if (!rows[0]) return; // already settled (duplicate / late event)
      await messaging.publish(T.orders, {
        type: eventType, orderId: event.orderId, correlationId: event.correlationId,
        data: { username: rows[0].username, totalCents: rows[0].total_cents, reason },
      });
    };
    return {
      topics: [T.payments, T.inventory],
      handlers: {
        PaymentProcessed: (e) => settle(e, 'CONFIRMED', null, 'OrderConfirmed'),
        PaymentFailed: (e) => settle(e, 'CANCELLED', e.data.reason || 'payment_failed', 'OrderCancelled'),
        StockRejected: (e) => settle(e, 'CANCELLED', e.data.reason || 'out_of_stock', 'OrderCancelled'),
      },
    };
  },
});
