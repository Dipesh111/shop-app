const path = require('path');
const db = require('../../shared/db');
const config = require('../../shared/config');
const { start } = require('../../shared/runtime');
const { wrap } = require('../../shared/http');

const T = config.topics;
const toApi = (r) => ({ sku: r.sku, name: r.name, priceCents: r.price_cents, stock: r.stock });

const PRODUCTS = [
  ['SKU-LAPTOP', 'Laptop Pro 14', 99900, 1000000],
  ['SKU-MOUSE', 'Wireless Mouse', 2500, 1000000],
  ['SKU-TRACKED', 'Limited Keyboard (stock-tracking tests)', 1000, 1000],
  ['SKU-OOS', 'Out-of-stock Gadget', 1000, 0],
];

start({
  name: 'inventory-service',
  port: 8082,
  sqlFile: path.join(__dirname, 'schema.sql'),

  async seed() {
    for (const [sku, name, price, stock] of PRODUCTS) {
      await db.query(
        `INSERT INTO inventory.products (sku, name, price_cents, stock) VALUES ($1,$2,$3,$4) ON CONFLICT (sku) DO NOTHING`,
        [sku, name, price, stock]);
    }
  },

  routes(app) {
    app.get('/products', wrap(async (req, res) => {
      const { rows } = await db.query('SELECT * FROM inventory.products ORDER BY sku');
      res.json(rows.map(toApi));
    }));

    app.get('/products/:sku', wrap(async (req, res) => {
      const { rows } = await db.query('SELECT * FROM inventory.products WHERE sku = $1', [req.params.sku]);
      if (!rows[0]) return res.status(404).json({ error: 'Product not found' });
      res.json(toApi(rows[0]));
    }));

    // Test-support endpoint: lets automated tests put a SKU into a known state.
    if (process.env.ENABLE_TEST_ENDPOINTS !== 'false') {
      app.put('/products/:sku/stock', wrap(async (req, res) => {
        const stock = req.body && req.body.stock;
        if (!Number.isInteger(stock) || stock < 0) {
          return res.status(400).json({ error: 'stock must be a non-negative integer' });
        }
        const { rows } = await db.query(
          'UPDATE inventory.products SET stock = $2 WHERE sku = $1 RETURNING *', [req.params.sku, stock]);
        if (!rows[0]) return res.status(404).json({ error: 'Product not found' });
        res.json(toApi(rows[0]));
      }));
    }
  },

  consume({ messaging }) {
    return {
      topics: [T.orders, T.payments],
      handlers: {
        // Reserve stock for a new order (idempotent per order id)
        OrderCreated: async (event) => {
          const { sku, quantity } = event.data;
          const outcome = await db.tx(async (c) => {
            const claim = await c.query(
              `INSERT INTO inventory.reservations (order_id, sku, quantity, status)
               VALUES ($1,$2,$3,'PENDING') ON CONFLICT (order_id) DO NOTHING`,
              [event.orderId, sku, quantity]);
            if (!claim.rowCount) return null; // duplicate delivery
            const upd = await c.query(
              `UPDATE inventory.products SET stock = stock - $2 WHERE sku = $1 AND stock >= $2 RETURNING stock`,
              [sku, quantity]);
            const ok = upd.rowCount === 1;
            await c.query('UPDATE inventory.reservations SET status = $2 WHERE order_id = $1',
              [event.orderId, ok ? 'RESERVED' : 'REJECTED']);
            return { ok, remaining: ok ? upd.rows[0].stock : null };
          });
          if (!outcome) return;
          const base = { orderId: event.orderId, correlationId: event.correlationId };
          if (outcome.ok) {
            await messaging.publish(T.inventory, {
              ...base, type: 'StockReserved', data: { ...event.data, remainingStock: outcome.remaining },
            });
          } else {
            await messaging.publish(T.inventory, {
              ...base, type: 'StockRejected', data: { sku, quantity, reason: 'out_of_stock' },
            });
          }
        },

        // Compensation: give stock back when payment fails
        PaymentFailed: async (event) => {
          const released = await db.tx(async (c) => {
            const r = await c.query(
              `UPDATE inventory.reservations SET status = 'RELEASED'
               WHERE order_id = $1 AND status = 'RESERVED' RETURNING sku, quantity`, [event.orderId]);
            if (!r.rowCount) return null;
            await c.query('UPDATE inventory.products SET stock = stock + $2 WHERE sku = $1',
              [r.rows[0].sku, r.rows[0].quantity]);
            return r.rows[0];
          });
          if (released) {
            await messaging.publish(T.inventory, {
              type: 'StockReleased', orderId: event.orderId, correlationId: event.correlationId,
              data: { sku: released.sku, quantity: released.quantity, reason: 'payment_failed' },
            });
          }
        },
      },
    };
  },
});
