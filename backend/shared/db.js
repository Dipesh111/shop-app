const fs = require('fs');
const { Pool } = require('pg');
const config = require('./config');

let pool;

function poolConfig() {
  const url = new URL(config.databaseUrl);
  // Managed Postgres (Aiven/Neon) uses private CAs: drop sslmode and set ssl explicitly.
  const sslmode = url.searchParams.get('sslmode');
  url.searchParams.delete('sslmode');
  const useSsl = (sslmode && sslmode !== 'disable') || process.env.DB_SSL === 'true';
  return {
    connectionString: url.toString(),
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    max: Number(process.env.DB_POOL_MAX || 2),
  };
}

const getPool = () => (pool = pool || new Pool(poolConfig()));

module.exports = {
  query: (text, params) => getPool().query(text, params),
  async tx(fn) {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  },
  init: (sqlFile) => getPool().query(fs.readFileSync(sqlFile, 'utf8')),
  end: () => (pool ? pool.end() : Promise.resolve()),
};
