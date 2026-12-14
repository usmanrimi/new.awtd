import crypto from 'node:crypto';
import { query } from './db.mjs';
import { resolvePermissions } from './rbac.mjs';

export const SESSION_COOKIE_NAME = 'awtd_admin_session';
const SESSION_TTL_HOURS = 12;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexKey] = parts;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hexKey, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateRandomToken(byteLen = 32) {
  return crypto.randomBytes(byteLen).toString('hex');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function validatePasswordStrength(password) {
  const pw = String(password || '');
  if (pw.length < 10) return 'Password must be at least 10 characters long.';
  if (!/[A-Z]/.test(pw)) return 'Password must include at least one uppercase letter.';
  if (!/[a-z]/.test(pw)) return 'Password must include at least one lowercase letter.';
  if (!/[0-9]/.test(pw)) return 'Password must include at least one number.';
  return null;
}

export function serializeSessionCookie(token, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookie() {
  return serializeSessionCookie('', 0);
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function getClientMeta(req) {
  const fwd = req.headers?.get ? req.headers.get('x-forwarded-for') : req.headers?.['x-forwarded-for'];
  const ua = req.headers?.get ? req.headers.get('user-agent') : req.headers?.['user-agent'];
  const ip = (fwd || '').split(',')[0].trim().slice(0, 64);
  return {
    ip: ip || 'unknown',
    userAgent: String(ua || '').slice(0, 240)
  };
}

export async function createSession(userId, req, rememberMe = false) {
  const rawToken = generateRandomToken(32);
  const tokenHash = sha256(rawToken);
  const { ip, userAgent } = getClientMeta(req);
  const ttlHours = rememberMe ? 24 * 30 : SESSION_TTL_HOURS;
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);

  await query(
    `INSERT INTO admin_sessions (user_id, token_hash, ip_address, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, tokenHash, ip, userAgent, expiresAt.toISOString()]
  );

  // Prune expired sessions opportunistically
  await query(`DELETE FROM admin_sessions WHERE expires_at < NOW()`).catch(() => {});

  return {
    rawToken,
    cookie: serializeSessionCookie(rawToken, ttlHours * 3600),
    expiresAt: expiresAt.toISOString()
  };
}

export async function destroySession(req) {
  const cookieHeader = req.headers?.get ? req.headers.get('cookie') : req.headers?.cookie;
  const cookies = parseCookies(cookieHeader);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (rawToken) {
    await query(`DELETE FROM admin_sessions WHERE token_hash = $1`, [sha256(rawToken)]).catch(() => {});
  }
}

export function sanitizeStaffUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    permissions: resolvePermissions(row),
    customPermissions: row.permissions || {},
    department: row.department || '',
    jobTitle: row.job_title || '',
    phone: row.phone || '',
    isActive: Boolean(row.is_active),
    mustSetPassword: Boolean(row.must_set_password),
    hasPendingInvite: Boolean(row.invite_token_hash && row.invite_expires_at && new Date(row.invite_expires_at) > new Date()),
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function getAuthenticatedUser(req) {
  const cookieHeader = req.headers?.get ? req.headers.get('cookie') : req.headers?.cookie;
  const cookies = parseCookies(cookieHeader);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;

  const tokenHash = sha256(rawToken);
  const { rows } = await query(
    `SELECT u.*, s.id AS session_id, s.expires_at AS session_expires_at
     FROM admin_sessions s
     JOIN staff_users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > NOW()
     LIMIT 1`,
    [tokenHash]
  );

  if (rows.length === 0) return null;
  const user = rows[0];
  if (!user.is_active) return null;
  return user;
}
