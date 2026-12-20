const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const config = require('../../shared/config');
const { start } = require('../../shared/runtime');
const { wrap, requireAuth } = require('../../shared/http');

const { urls } = config;

/** Forwards the request (with correlation + identity headers) to an internal service. */
async function forward(req, res, base, targetPath) {
  const query = req.originalUrl.includes('?') ? `?${req.originalUrl.split('?')[1]}` : '';
  const hasBody = !['GET', 'HEAD', 'DELETE'].includes(req.method);
  try {
    const r = await fetch(`${base}${targetPath}${query}`, {
      method: req.method,
      headers: {
        'content-type': 'application/json',
        'x-correlation-id': req.correlationId,
        'x-user-id': String(req.user.id),
        'x-username': req.user.username,
      },
      body: hasBody ? JSON.stringify(req.body || {}) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    res.status(r.status).type('application/json').send(await r.text());
  } catch {
    res.status(502).json({ error: 'Upstream service unavailable' });
  }
}

start({
  name: 'gateway',
  port: 8080,
  useKafka: true,

  routes(app) {
    app.use(cookieParser());

    // ---- aggregated health (used for warm-up and "all services up" checks) ----
    app.get('/api/health', wrap(async (req, res) => {
      const targets = {
        auth: urls.auth, inventory: urls.inventory, order: urls.order,
        payment: urls.payment, notification: urls.notification, trace: urls.trace,
      };
      const entries = await Promise.all(Object.entries(targets).map(async ([name, url]) => {
        try {
          const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(4000) });
          return [name, r.ok ? 'up' : 'down'];
        } catch {
          return [name, 'down'];
        }
      }));
      const services = Object.fromEntries(entries);
      const ok = Object.values(services).every((v) => v === 'up');
      res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', services });
    }));

    // ---- auth ----
    app.post('/api/auth/login', wrap(async (req, res) => {
      try {
        const r = await fetch(`${urls.auth}/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-correlation-id': req.correlationId },
          body: JSON.stringify(req.body || {}),
          signal: AbortSignal.timeout(15000),
        });
        const body = await r.json().catch(() => ({}));
        if (r.ok) {
          res.cookie('token', body.token, {
            httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 8 * 60 * 60 * 1000,
          });
        }
        res.status(r.status).json(body);
      } catch {
        res.status(502).json({ error: 'Auth service unavailable' });
      }
    }));
    app.post('/api/auth/logout', (req, res) => {
      res.clearCookie('token');
      res.json({ ok: true });
    });
    app.get('/api/auth/me', requireAuth, (req, res) => res.json(req.user));

    // ---- protected business routes ----
    app.get('/api/products', requireAuth, (req, res) => forward(req, res, urls.inventory, '/products'));
    app.put('/api/products/:sku/stock', requireAuth, (req, res) =>
      forward(req, res, urls.inventory, `/products/${encodeURIComponent(req.params.sku)}/stock`));
    app.get('/api/orders', requireAuth, (req, res) => forward(req, res, urls.order, '/orders'));
    app.post('/api/orders', requireAuth, (req, res) => forward(req, res, urls.order, '/orders'));
    app.get('/api/orders/:id', requireAuth, (req, res) =>
      forward(req, res, urls.order, `/orders/${encodeURIComponent(req.params.id)}`));
    app.get('/api/notifications', requireAuth, (req, res) => forward(req, res, urls.notification, '/notifications'));
    app.get('/api/traces/:correlationId', requireAuth, (req, res) =>
      forward(req, res, urls.trace, `/traces/${encodeURIComponent(req.params.correlationId)}`));

    app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

    // ---- UI ----
    app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
  },
});
