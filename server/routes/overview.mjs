import { query } from '../db.mjs';
import { hasPermission } from '../rbac.mjs';
import { jsonResponse, getDateRangeFilter, isValidUuid, errorResponse } from '../http.mjs';

export async function handleOverview(req, user, url) {
  const { clauses, params } = getDateRangeFilter(url.searchParams, 'created_at');
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const canApps = hasPermission(user, 'applications.view');
  const canBlueprints = hasPermission(user, 'blueprints.view');
  const canEnquiries = hasPermission(user, 'enquiries.view');
  const canProgrammes = hasPermission(user, 'programmes.view');
  const canAudit = hasPermission(user, 'audit.view');

  const kpis = {
    totalApplications: null,
    pendingApplications: null,
    approvedApplications: null,
    rejectedApplications: null,
    newBlueprintRequests: null,
    unresolvedEnquiries: null,
    unreadNotifications: 0,
    activeProgrammes: null,
    myPendingTasks: 0
  };

  let applicationsByStatus = [];
  let applicationsByTrack = [];
  let monthlyTrend = [];
  let recentActivities = [];

  if (canApps) {
    const appSummary = await query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status IN ('New', 'Under Review', 'Shortlisted'))::int AS pending,
         COUNT(*) FILTER (WHERE status = 'Approved')::int AS approved,
         COUNT(*) FILTER (WHERE status = 'Rejected')::int AS rejected
       FROM applications ${where}`,
      params
    );
    const r = appSummary.rows[0] || {};
    kpis.totalApplications = r.total || 0;
    kpis.pendingApplications = r.pending || 0;
    kpis.approvedApplications = r.approved || 0;
    kpis.rejectedApplications = r.rejected || 0;

    const statusRows = await query(
      `SELECT status, COUNT(*)::int AS count FROM applications ${where} GROUP BY status ORDER BY count DESC`,
      params
    );
    applicationsByStatus = statusRows.rows;

    const trackRows = await query(
      `SELECT COALESCE(NULLIF(training_track, ''), 'Unspecified') AS label, COUNT(*)::int AS count
       FROM applications ${where}
       GROUP BY 1 ORDER BY count DESC LIMIT 8`,
      params
    );
    applicationsByTrack = trackRows.rows;

    const trendRows = await query(
      `SELECT TO_CHAR(DATE_TRUNC('day', created_at), 'YYYY-MM-DD') AS day, COUNT(*)::int AS count
       FROM applications ${where}
       GROUP BY 1 ORDER BY 1 ASC LIMIT 30`,
      params
    );
    monthlyTrend = trendRows.rows;
  }

  if (canBlueprints) {
    const bp = await query(
      `SELECT COUNT(*) FILTER (WHERE status IN ('New', 'Under Review'))::int AS open_cnt,
              COUNT(*)::int AS total_cnt
       FROM blueprint_requests ${where}`,
      params
    );
    kpis.newBlueprintRequests = bp.rows[0]?.open_cnt || 0;
  }

  if (canEnquiries) {
    const enq = await query(
      `SELECT COUNT(*) FILTER (WHERE status <> 'Resolved')::int AS unresolved
       FROM enquiries ${where}`,
      params
    );
    kpis.unresolvedEnquiries = enq.rows[0]?.unresolved || 0;
  }

  if (canProgrammes) {
    const prog = await query(
      `SELECT COUNT(*) FILTER (WHERE status IN ('active', 'planned'))::int AS active_cnt FROM programmes`
    );
    kpis.activeProgrammes = prog.rows[0]?.active_cnt || 0;
  }

  const notif = await query(
    `SELECT COUNT(*)::int AS unread FROM notifications WHERE recipient_id = $1 AND is_read = FALSE`,
    [user.id]
  );
  kpis.unreadNotifications = notif.rows[0]?.unread || 0;

  const tasks = await query(
    `SELECT COUNT(*)::int AS pending FROM staff_tasks WHERE assigned_to = $1 AND status <> 'completed'`,
    [user.id]
  );
  kpis.myPendingTasks = tasks.rows[0]?.pending || 0;

  if (canAudit) {
    const audit = await query(
      `SELECT id, actor_name, actor_role, action, entity_type, summary, created_at
       FROM audit_logs
       ORDER BY created_at DESC LIMIT 12`
    );
    recentActivities = audit.rows;
  } else {
    const ownAudit = await query(
      `SELECT id, actor_name, actor_role, action, entity_type, summary, created_at
       FROM audit_logs
       WHERE actor_id = $1
       ORDER BY created_at DESC LIMIT 10`,
      [user.id]
    );
    recentActivities = ownAudit.rows;
  }

  return jsonResponse({
    kpis,
    charts: {
      applicationsByStatus,
      applicationsByTrack,
      dailyApplications: monthlyTrend
    },
    recentActivities
  });
}

export async function handleListNotifications(req, user, url) {
  const unreadOnly = url.searchParams.get('unread') === '1';
  const category = url.searchParams.get('category') || '';
  const params = [user.id];
  const clauses = ['recipient_id = $1'];
  if (unreadOnly) clauses.push('is_read = FALSE');
  if (category) {
    params.push(category);
    clauses.push(`category = $${params.length}`);
  }

  const { rows } = await query(
    `SELECT * FROM notifications WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 60`,
    params
  );
  const unreadRes = await query(
    `SELECT COUNT(*)::int AS unread FROM notifications WHERE recipient_id = $1 AND is_read = FALSE`,
    [user.id]
  );
  return jsonResponse({
    notifications: rows,
    unreadCount: unreadRes.rows[0]?.unread || 0
  });
}

export async function handleMarkNotificationRead(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid notification ID.', 400);
  await query(
    `UPDATE notifications SET is_read = TRUE, read_at = NOW() WHERE id = $1 AND recipient_id = $2`,
    [id, user.id]
  );
  return jsonResponse({ status: 'ok' });
}

export async function handleMarkAllNotificationsRead(req, user) {
  await query(
    `UPDATE notifications SET is_read = TRUE, read_at = NOW() WHERE recipient_id = $1 AND is_read = FALSE`,
    [user.id]
  );
  return jsonResponse({ status: 'ok' });
}
