import { Pool } from 'pg';
import { attachDatabasePool } from '@vercel/functions';

let _pool = null;

function resolveConnectionString() {
  return (
    process.env.DATABASE_URL_POOLED ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.SUPABASE_DB_URL ||
    ''
  ).trim();
}

export function isDatabaseConfigured() {
  return resolveConnectionString().length > 0;
}

export function getPool() {
  if (_pool) return _pool;
  const connectionString = resolveConnectionString();
  if (!connectionString) {
    const err = new Error('DATABASE_URL is not configured on this environment.');
    err.code = 'DB_NOT_CONFIGURED';
    throw err;
  }

  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1') ||
    connectionString.includes('sslmode=disable');

  _pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 15000,
    connectionTimeoutMillis: 10000,
    ssl: isLocal ? false : { rejectUnauthorized: false }
  });

  if (process.env.VERCEL) {
    try {
      attachDatabasePool(_pool);
    } catch (_) {
      // Safe fallback outside Fluid Compute
    }
  }

  return _pool;
}

export async function query(text, params = []) {
  const pool = getPool();
  return pool.query(text, params);
}

export async function withTransaction(fn) {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export function makeReferenceCode(prefix) {
  const year = new Date().getUTCFullYear();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const ts = Date.now().toString(36).slice(-3).toUpperCase();
  return `${prefix}-${year}-${ts}${rand}`;
}
