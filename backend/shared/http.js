const { randomUUID } = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const config = require('./config');
const { now } = require('./kafka');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Express app with correlation-id propagation and an HTTP trace span per request. */
function createApp({ service, messaging, traceHttp = true, healthCheck }) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());

  app.use((req, res, next) => {
    req.correlationId = req.get('x-correlation-id') || randomUUID();
    res.set('x-correlation-id', req.correlationId);
    const t0 = now();
    const skip = req.path.endsWith('/health') || !traceHttp || !messaging;
    if (!skip) {
      res.on('finish', () => {
        if (!req.route) return; // static files / unmatched routes are not traced
        messaging.span({
          correlationId: req.correlationId, kind: 'http',
          name: `${req.method} ${req.route ? req.route.path : req.path}`,
          status: res.statusCode < 400 ? 'ok' : 'error',
          startedAtMs: t0, durationMs: now() - t0, detail: { statusCode: res.statusCode },
        });
      });
    }
    next();
  });

  app.get('/health', async (req, res) => {
    try {
      if (healthCheck) await healthCheck();
      res.json({ service, status: 'ok' });
    } catch (e) {
      res.status(503).json({ service, status: 'down', error: e.message });
    }
  });
  return app;
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.cookies && req.cookies.token;
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    const p = jwt.verify(token, config.jwtSecret);
    req.user = { id: p.sub, username: p.username };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// eslint-disable-next-line no-unused-vars
const errorHandler = (log) => (err, req, res, next) => {
  log.error('Unhandled error', { error: err.message, path: req.path });
  res.status(500).json({ error: 'Internal server error' });
};

module.exports = { createApp, wrap, requireAuth, errorHandler };
