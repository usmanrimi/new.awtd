import { query, isDatabaseConfigured } from '../db.mjs';
import {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  timingSafeStringEqual,
  createSession,
  destroySession,
  clearSessionCookie,
  getAuthenticatedUser,
  sanitizeStaffUser,
  sha256
} from '../auth.mjs';
import { ROLES, PERMISSION_CATALOG, ROLE_DEFAULT_PERMISSIONS } from '../rbac.mjs';
import { logAudit } from '../audit.mjs';
import { jsonResponse, errorResponse, readJsonBody, cleanText, isValidEmail } from '../http.mjs';

export async function handleAuthStatus(req) {
  if (!isDatabaseConfigured()) {
    return jsonResponse({
      dbConfigured: false,
      initialized: false,
      authenticated: false,
      user: null,
      roles: ROLES,
      permissionCatalog: PERMISSION_CATALOG,
      roleDefaults: ROLE_DEFAULT_PERMISSIONS
    });
  }

  let count = 0;
  try {
    const { rows } = await query(`SELECT COUNT(*)::int AS cnt FROM staff_users`);
    count = rows[0]?.cnt || 0;
  } catch (err) {
    return jsonResponse({
      dbConfigured: true,
      dbSchemaReady: false,
      dbError: err.message,
      initialized: false,
      authenticated: false,
      user: null
    }, 503);
  }

  const user = count > 0 ? await getAuthenticatedUser(req) : null;
  return jsonResponse({
    dbConfigured: true,
    dbSchemaReady: true,
    initialized: count > 0,
    setupTokenConfigured: Boolean(process.env.ADMIN_SETUP_TOKEN),
    authenticated: Boolean(user),
    user: sanitizeStaffUser(user),
    roles: ROLES,
    permissionCatalog: PERMISSION_CATALOG,
    roleDefaults: ROLE_DEFAULT_PERMISSIONS
  });
}

export async function handleInitialSetup(req) {
  if (!isDatabaseConfigured()) {
    return errorResponse('Database is not configured.', 503, 'DB_NOT_CONFIGURED');
  }

  const expectedToken = (process.env.ADMIN_SETUP_TOKEN || '').trim();
  if (!expectedToken) {
    return errorResponse('ADMIN_SETUP_TOKEN is not configured on the server.', 503, 'SETUP_UNAVAILABLE');
  }

  const { rows: existing } = await query(`SELECT COUNT(*)::int AS cnt FROM staff_users`);
  if ((existing[0]?.cnt || 0) > 0) {
    return errorResponse('Initial Super Admin setup is already complete and permanently locked.', 403, 'SETUP_LOCKED');
  }

  const body = await readJsonBody(req);
  const providedToken = cleanText(body.setupToken, 200);
  const fullName = cleanText(body.fullName, 160);
  const email = cleanText(body.email, 200).toLowerCase();
  const password = String(body.password || '');

  if (!timingSafeStringEqual(providedToken, expectedToken)) {
    await logAudit({
      action: 'auth.setup_failed',
      entityType: 'staff_user',
      summary: `Rejected initial Super Admin setup attempt for ${email || 'unknown'} (invalid setup token)`,
      req
    });
    return errorResponse('Invalid Super Admin setup token.', 403, 'INVALID_SETUP_TOKEN');
  }

  if (!fullName || !isValidEmail(email)) {
    return errorResponse('Provide a valid full name and work email address.', 400, 'VALIDATION_ERROR');
  }

  const pwError = validatePasswordStrength(password);
  if (pwError) {
    return errorResponse(pwError, 400, 'WEAK_PASSWORD');
  }

  const passwordHash = hashPassword(password);
  const { rows } = await query(
    `INSERT INTO staff_users (full_name, email, password_hash, role, job_title, department, is_active, must_set_password, last_login_at)
     VALUES ($1, $2, $3, 'super_admin', 'Super Administrator', 'Executive Governance', TRUE, FALSE, NOW())
     RETURNING *`,
    [fullName, email, passwordHash]
  );

  const user = rows[0];
  const session = await createSession(user.id, req);

  await logAudit({
    actor: user,
    action: 'auth.super_admin_initialized',
    entityType: 'staff_user',
    entityId: user.id,
    summary: `Initial Super Admin account created for ${user.full_name} (${user.email})`,
    req
  });

  return jsonResponse(
    { status: 'ok', user: sanitizeStaffUser(user) },
    201,
    { 'Set-Cookie': session.cookie }
  );
}

export async function handleLogin(req) {
  const body = await readJsonBody(req);
  const email = cleanText(body.email, 200).toLowerCase();
  const password = String(body.password || '');

  if (!isValidEmail(email) || !password) {
    return errorResponse('Email and password are required.', 400, 'VALIDATION_ERROR');
  }

  const { rows } = await query(`SELECT * FROM staff_users WHERE LOWER(email) = $1 LIMIT 1`, [email]);
  const user = rows[0];

  if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) {
    await logAudit({
      action: 'auth.login_failed',
      entityType: 'staff_user',
      entityId: user?.id || '',
      summary: `Failed login attempt for ${email}`,
      req
    });
    return errorResponse('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  if (!user.is_active) {
    await logAudit({
      actor: user,
      action: 'auth.login_blocked_inactive',
      entityType: 'staff_user',
      entityId: user.id,
      summary: `Blocked login for deactivated staff account ${user.email}`,
      req
    });
    return errorResponse('This account has been deactivated. Contact the Super Admin.', 403, 'ACCOUNT_INACTIVE');
  }

  await query(`UPDATE staff_users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1`, [user.id]);
  const session = await createSession(user.id, req, Boolean(body.rememberMe));

  await logAudit({
    actor: user,
    action: 'auth.login',
    entityType: 'staff_user',
    entityId: user.id,
    summary: `${user.full_name} (${user.role}) signed into the AWTD Admin Portal`,
    req
  });

  return jsonResponse(
    { status: 'ok', user: sanitizeStaffUser({ ...user, last_login_at: new Date().toISOString() }) },
    200,
    { 'Set-Cookie': session.cookie }
  );
}

export async function handleLogout(req) {
  const user = await getAuthenticatedUser(req);
  await destroySession(req);
  if (user) {
    await logAudit({
      actor: user,
      action: 'auth.logout',
      entityType: 'staff_user',
      entityId: user.id,
      summary: `${user.full_name} signed out`,
      req
    });
  }
  return jsonResponse({ status: 'ok' }, 200, { 'Set-Cookie': clearSessionCookie() });
}

export async function handleAcceptToken(req) {
  const body = await readJsonBody(req);
  const rawToken = cleanText(body.token, 200);
  const mode = cleanText(body.mode, 20) === 'reset' ? 'reset' : 'invite';
  const password = String(body.password || '');

  if (!rawToken) {
    return errorResponse('A valid invitation or reset token is required.', 400, 'VALIDATION_ERROR');
  }

  const pwError = validatePasswordStrength(password);
  if (pwError) {
    return errorResponse(pwError, 400, 'WEAK_PASSWORD');
  }

  const tokenHash = sha256(rawToken);
  const colHash = mode === 'reset' ? 'reset_token_hash' : 'invite_token_hash';
  const colExp = mode === 'reset' ? 'reset_expires_at' : 'invite_expires_at';

  const { rows } = await query(
    `SELECT * FROM staff_users WHERE ${colHash} = $1 AND ${colExp} > NOW() LIMIT 1`,
    [tokenHash]
  );

  const user = rows[0];
  if (!user) {
    return errorResponse('This invitation or reset link is invalid or has expired.', 400, 'INVALID_TOKEN');
  }
  if (!user.is_active) {
    return errorResponse('This account is currently deactivated. Contact the Super Admin.', 403, 'ACCOUNT_INACTIVE');
  }

  const passwordHash = hashPassword(password);
  const { rows: updated } = await query(
    `UPDATE staff_users
     SET password_hash = $1,
         must_set_password = FALSE,
         invite_token_hash = NULL,
         invite_expires_at = NULL,
         reset_token_hash = NULL,
         reset_expires_at = NULL,
         last_login_at = NOW(),
         updated_at = NOW()
     WHERE id = $2
     RETURNING *`,
    [passwordHash, user.id]
  );

  const session = await createSession(user.id, req);

  await logAudit({
    actor: updated[0],
    action: mode === 'reset' ? 'auth.password_reset_completed' : 'auth.invite_accepted',
    entityType: 'staff_user',
    entityId: user.id,
    summary: `${user.full_name} completed ${mode === 'reset' ? 'password reset' : 'account activation'}`,
    req
  });

  return jsonResponse(
    { status: 'ok', user: sanitizeStaffUser(updated[0]) },
    200,
    { 'Set-Cookie': session.cookie }
  );
}

export async function handleUpdateProfile(req, user) {
  const body = await readJsonBody(req);
  const fullName = cleanText(body.fullName, 160);
  const phone = cleanText(body.phone, 60);
  const jobTitle = cleanText(body.jobTitle, 140);
  const department = cleanText(body.department, 140);

  if (body.newPassword) {
    if (!body.currentPassword || !verifyPassword(body.currentPassword, user.password_hash)) {
      return errorResponse('Current password is incorrect.', 400, 'INVALID_PASSWORD');
    }
    const pwErr = validatePasswordStrength(body.newPassword);
    if (pwErr) return errorResponse(pwErr, 400, 'WEAK_PASSWORD');

    const nextHash = hashPassword(body.newPassword);
    await query(
      `UPDATE staff_users SET password_hash = $1, updated_at = NOW() WHERE id = $2`,
      [nextHash, user.id]
    );

    await logAudit({
      actor: user,
      action: 'profile.password_changed',
      entityType: 'staff_user',
      entityId: user.id,
      summary: `${user.full_name} updated their account password`,
      req
    });
  }

  const { rows } = await query(
    `UPDATE staff_users
     SET full_name = COALESCE(NULLIF($1, ''), full_name),
         phone = $2,
         job_title = $3,
         department = $4,
         updated_at = NOW()
     WHERE id = $5
     RETURNING *`,
    [fullName, phone, jobTitle, department, user.id]
  );

  await logAudit({
    actor: rows[0],
    action: 'profile.updated',
    entityType: 'staff_user',
    entityId: user.id,
    summary: `${rows[0].full_name} updated profile details`,
    req
  });

  return jsonResponse({ status: 'ok', user: sanitizeStaffUser(rows[0]) });
}
