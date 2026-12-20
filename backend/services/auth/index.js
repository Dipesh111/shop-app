const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../../shared/db');
const config = require('../../shared/config');
const { start } = require('../../shared/runtime');
const { wrap } = require('../../shared/http');

start({
  name: 'auth-service',
  port: 8081,
  sqlFile: path.join(__dirname, 'schema.sql'),

  async seed() {
    const hash = await bcrypt.hash(process.env.SEED_PASSWORD || 'Password123!', 10);
    for (const [username, locked] of [['qa_user', false], ['locked_user', true]]) {
      await db.query(
        `INSERT INTO auth.users (username, password_hash, is_locked) VALUES ($1, $2, $3)
         ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, is_locked = EXCLUDED.is_locked`,
        [username, hash, locked],
      );
    }
  },

  routes(app) {
    app.post('/login', wrap(async (req, res) => {
      const { username, password } = req.body || {};
      if (!username || !password) return res.status(400).json({ error: 'Username and password are required' });
      const { rows } = await db.query(
        'SELECT id, username, password_hash, is_locked FROM auth.users WHERE username = $1', [username]);
      const user = rows[0];
      if (!user || !(await bcrypt.compare(password, user.password_hash))) {
        return res.status(401).json({ error: 'Invalid username or password' });
      }
      if (user.is_locked) return res.status(403).json({ error: 'This account is locked' });
      const token = jwt.sign({ sub: user.id, username: user.username }, config.jwtSecret, { expiresIn: '8h' });
      res.json({ token, user: { id: user.id, username: user.username } });
    }));
  },
});
