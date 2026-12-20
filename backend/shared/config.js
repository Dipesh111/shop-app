// Kafka free tiers (e.g. Aiven) allow only 5 topics, so we use one topic per bounded context
// and carry the event type inside the message envelope.
module.exports = {
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  databaseUrl: process.env.DATABASE_URL || 'postgres://shop:shop@postgres:5432/shop',
  topics: {
    orders: 'orders.events',
    inventory: 'inventory.events',
    payments: 'payments.events',
    notifications: 'notifications.events',
    trace: 'trace.events',
  },
  urls: {
    auth: process.env.AUTH_URL || 'http://auth-service:8081',
    inventory: process.env.INVENTORY_URL || 'http://inventory-service:8082',
    order: process.env.ORDER_URL || 'http://order-service:8083',
    payment: process.env.PAYMENT_URL || 'http://payment-service:8084',
    notification: process.env.NOTIFICATION_URL || 'http://notification-service:8085',
    trace: process.env.TRACE_URL || 'http://trace-service:8086',
  },
};
