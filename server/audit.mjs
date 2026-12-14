import { query } from './db.mjs';
import { getClientMeta } from './auth.mjs';
import { hasPermission } from './rbac.mjs';

export async function logAudit({
  actor = null,
  action,
  entityType = '',
  entityId = '',
  summary,
  details = {},
  req = null
}) {
  try {
    const meta = req ? getClientMeta(req) : { ip: '', userAgent: '' };
    await query(
      `INSERT INTO audit_logs (actor_id, actor_name, actor_email, actor_role, action, entity_type, entity_id, summary, details, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)`,
      [
        actor?.id || null,
        actor?.full_name || actor?.fullName || 'System',
        actor?.email || '',
        actor?.role || 'system',
        action,
        entityType,
        String(entityId || ''),
        summary,
        JSON.stringify(details || {}),
        meta.ip,
        meta.userAgent
      ]
    );
  } catch (err) {
    console.error('[audit] Failed to write audit log:', err.message);
  }
}

export async function notifyUser(recipientId, { category, title, body = '', entityType = '', entityId = null }) {
  if (!recipientId) return;
  try {
    await query(
      `INSERT INTO notifications (recipient_id, category, title, body, entity_type, entity_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [recipientId, category, title, body, entityType, entityId || null]
    );
  } catch (err) {
    console.error('[notify] Failed to insert notification:', err.message);
  }
}

export async function notifyUsersByPermission(
  permission,
  { category, title, body = '', entityType = '', entityId = null, excludeUserId = null }
) {
  try {
    const { rows: users } = await query(`SELECT * FROM staff_users WHERE is_active = TRUE`);
    const recipients = users.filter((u) => {
      if (excludeUserId && u.id === excludeUserId) return false;
      return hasPermission(u, permission);
    });
    for (const u of recipients) {
      await notifyUser(u.id, { category, title, body, entityType, entityId });
    }
  } catch (err) {
    console.error('[notify] Broadcast failed:', err.message);
  }
}
