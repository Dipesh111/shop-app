const path = require('path');
const db = require('../../shared/db');
const config = require('../../shared/config');
const { start } = require('../../shared/runtime');
const { wrap } = require('../../shared/http');

const T = config.topics;
const toApi = (r) => ({
  id: r.id, orderId: r.order_id, type: r.type, channel: r.channel,
  message: r.message, status: r.status, createdAt: r.created_at,
});

start({
  name: 'notification-service',
  port: 8085,
  sqlFile: path.join(__dirname, 'schema.sql'),

  routes(app) {
    app.get('/notifications', wrap(async (req, res) => {
      const orderId = Number(req.query.orderId);
      if (!Number.isInteger(orderId)) return res.status(400).json({ error: 'orderId query parameter is required' });
      const { rows } = await db.query('SELECT * FROM notifications.notifications WHERE order_id = $1 ORDER BY id', [orderId]);
      res.json(rows.map(toApi));
    }));
  },

  consume({ messaging }) {
    const notify = (type, text) => async (event) => {
      const ins = await db.query(
        `INSERT INTO notifications.notifications (order_id, type, message) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [event.orderId, type, text(event)]);
      if (!ins.rowCount) return;
      await messaging.publish(T.notifications, {
        type: 'NotificationSent', orderId: event.orderId, correlationId: event.correlationId,
        data: { notificationType: type, channel: 'email' },
      });
    };
    return {
      topics: [T.orders],
      handlers: {
        OrderConfirmed: notify('ORDER_CONFIRMED', (e) => `Hi ${e.data.username}, your order #${e.orderId} is confirmed.`),
        OrderCancelled: notify('ORDER_CANCELLED', (e) => `Hi ${e.data.username}, your order #${e.orderId} was cancelled (${e.data.reason}).`),
      },
    };
  },
});
