import { ensureSchema, isDatabaseConfigured } from '../server/db.mjs';
import { getAuthenticatedUser } from '../server/auth.mjs';
import { hasPermission } from '../server/rbac.mjs';
import { errorResponse } from '../server/http.mjs';
import { handlePublicHealth, handlePublicSubmit } from '../server/routes/public.mjs';
import {
  handleAuthStatus,
  handleInitialSetup,
  handleLogin,
  handleLogout,
  handleAcceptToken,
  handleUpdateProfile
} from '../server/routes/auth.mjs';
import {
  handleOverview,
  handleListNotifications,
  handleMarkNotificationRead,
  handleMarkAllNotificationsRead
} from '../server/routes/overview.mjs';
import {
  handleListApplications,
  handleExportApplications,
  handleGetApplication,
  handleCreateApplication,
  handleUpdateApplication,
  handleAddApplicationNote
} from '../server/routes/applications.mjs';
import {
  handleListBlueprints,
  handleGetBlueprint,
  handleUpdateBlueprint,
  handleSendBlueprintDocument
} from '../server/routes/blueprints.mjs';
import {
  handleListEnquiries,
  handleGetEnquiry,
  handleUpdateEnquiry,
  handlePostEnquiryMessage
} from '../server/routes/enquiries.mjs';
import {
  handleListProgrammes,
  handleGetProgramme,
  handleCreateProgramme,
  handleUpdateProgramme,
  handleProgrammeReport,
  handleListDocuments,
  handleUploadDocument,
  handleDownloadDocument,
  handleDeleteDocument,
  handleSendDocumentExternal,
  handleReports,
  handleExportReport,
  handleStaffDirectory,
  handleListStaff,
  handleCreateStaff,
  handleUpdateStaff,
  handleResetStaffAccess,
  handleListTasks,
  handleCreateTask,
  handleUpdateTask,
  handleListAuditLogs,
  handleGetSettings,
  handleUpdateSetting
} from '../server/routes/operations.mjs';

async function requireAuth(req, requiredPerm = null) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return { error: errorResponse('Authentication required. Please sign in.', 401, 'UNAUTHORIZED') };
  }
  if (requiredPerm && !hasPermission(user, requiredPerm)) {
    return {
      error: errorResponse(
        `Access denied: your account does not have the "${requiredPerm}" permission.`,
        403,
        'FORBIDDEN'
      )
    };
  }
  return { user };
}

export async function routeRequest(req) {
  try {
    const url = new URL(req.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method.toUpperCase();

    if (isDatabaseConfigured()) {
      await ensureSchema();
    }

    /* ---- Public Website Endpoints ---- */
    if (pathname === '/api/public/health' && method === 'GET') {
      return handlePublicHealth();
    }
    if (pathname === '/api/public/submit' && method === 'POST') {
      return handlePublicSubmit(req);
    }

    /* ---- Admin Authentication Endpoints (Publicly Reachable Auth Gate) ---- */
    if (pathname === '/api/admin/auth/status' && method === 'GET') {
      return handleAuthStatus(req);
    }
    if (pathname === '/api/admin/auth/setup' && method === 'POST') {
      return handleInitialSetup(req);
    }
    if (pathname === '/api/admin/auth/login' && method === 'POST') {
      return handleLogin(req);
    }
    if (pathname === '/api/admin/auth/logout' && method === 'POST') {
      return handleLogout(req);
    }
    if (pathname === '/api/admin/auth/accept-token' && method === 'POST') {
      return handleAcceptToken(req);
    }

    /* ---- Authenticated Profile & Notifications ---- */
    if (pathname === '/api/admin/profile' && method === 'PATCH') {
      const auth = await requireAuth(req);
      if (auth.error) return auth.error;
      return handleUpdateProfile(req, auth.user);
    }

    if (pathname === '/api/admin/overview' && method === 'GET') {
      const auth = await requireAuth(req, 'overview.view');
      if (auth.error) return auth.error;
      return handleOverview(req, auth.user, url);
    }

    if (pathname === '/api/admin/notifications' && method === 'GET') {
      const auth = await requireAuth(req);
      if (auth.error) return auth.error;
      return handleListNotifications(req, auth.user, url);
    }
    if (pathname === '/api/admin/notifications/read-all' && method === 'POST') {
      const auth = await requireAuth(req);
      if (auth.error) return auth.error;
      return handleMarkAllNotificationsRead(req, auth.user);
    }
    let m = pathname.match(/^\/api\/admin\/notifications\/([^/]+)\/read$/);
    if (m && method === 'PATCH') {
      const auth = await requireAuth(req);
      if (auth.error) return auth.error;
      return handleMarkNotificationRead(req, auth.user, m[1]);
    }

    /* ---- Applications Module ---- */
    if (pathname === '/api/admin/applications' && method === 'GET') {
      const auth = await requireAuth(req, 'applications.view');
      if (auth.error) return auth.error;
      return handleListApplications(req, auth.user, url);
    }
    if (pathname === '/api/admin/applications' && method === 'POST') {
      const auth = await requireAuth(req, 'applications.manage');
      if (auth.error) return auth.error;
      return handleCreateApplication(req, auth.user);
    }
    if (pathname === '/api/admin/applications/export' && method === 'GET') {
      const auth = await requireAuth(req, 'applications.export');
      if (auth.error) return auth.error;
      return handleExportApplications(req, auth.user, url);
    }
    m = pathname.match(/^\/api\/admin\/applications\/([^/]+)$/);
    if (m && method === 'GET') {
      const auth = await requireAuth(req, 'applications.view');
      if (auth.error) return auth.error;
      return handleGetApplication(req, auth.user, m[1]);
    }
    if (m && method === 'PATCH') {
      const auth = await requireAuth(req, 'applications.manage');
      if (auth.error) return auth.error;
      return handleUpdateApplication(req, auth.user, m[1]);
    }
    m = pathname.match(/^\/api\/admin\/applications\/([^/]+)\/notes$/);
    if (m && method === 'POST') {
      const auth = await requireAuth(req, 'applications.manage');
      if (auth.error) return auth.error;
      return handleAddApplicationNote(req, auth.user, m[1]);
    }

    /* ---- Blueprint Requests Module ---- */
    if (pathname === '/api/admin/blueprints' && method === 'GET') {
      const auth = await requireAuth(req, 'blueprints.view');
      if (auth.error) return auth.error;
      return handleListBlueprints(req, auth.user, url);
    }
    m = pathname.match(/^\/api\/admin\/blueprints\/([^/]+)$/);
    if (m && method === 'GET') {
      const auth = await requireAuth(req, 'blueprints.view');
      if (auth.error) return auth.error;
      return handleGetBlueprint(req, auth.user, m[1]);
    }
    if (m && method === 'PATCH') {
      const auth = await requireAuth(req, 'blueprints.manage');
      if (auth.error) return auth.error;
      return handleUpdateBlueprint(req, auth.user, m[1]);
    }
    m = pathname.match(/^\/api\/admin\/blueprints\/([^/]+)\/send$/);
    if (m && method === 'POST') {
      const auth = await requireAuth(req, 'blueprints.send');
      if (auth.error) return auth.error;
      return handleSendBlueprintDocument(req, auth.user, m[1]);
    }

    /* ---- Enquiries & Communication Centre ---- */
    if (pathname === '/api/admin/enquiries' && method === 'GET') {
      const auth = await requireAuth(req, 'enquiries.view');
      if (auth.error) return auth.error;
      return handleListEnquiries(req, auth.user, url);
    }
    m = pathname.match(/^\/api\/admin\/enquiries\/([^/]+)$/);
    if (m && method === 'GET') {
      const auth = await requireAuth(req, 'enquiries.view');
      if (auth.error) return auth.error;
      return handleGetEnquiry(req, auth.user, m[1]);
    }
    if (m && method === 'PATCH') {
      const auth = await requireAuth(req, 'enquiries.manage');
      if (auth.error) return auth.error;
      return handleUpdateEnquiry(req, auth.user, m[1]);
    }
    m = pathname.match(/^\/api\/admin\/enquiries\/([^/]+)\/messages$/);
    if (m && method === 'POST') {
      const auth = await requireAuth(req, 'enquiries.manage');
      if (auth.error) return auth.error;
      return handlePostEnquiryMessage(req, auth.user, m[1]);
    }

    /* ---- Programmes Module ---- */
    if (pathname === '/api/admin/programmes' && method === 'GET') {
      const auth = await requireAuth(req, 'programmes.view');
      if (auth.error) return auth.error;
      return handleListProgrammes();
    }
    if (pathname === '/api/admin/programmes' && method === 'POST') {
      const auth = await requireAuth(req, 'programmes.manage');
      if (auth.error) return auth.error;
      return handleCreateProgramme(req, auth.user);
    }
    m = pathname.match(/^\/api\/admin\/programmes\/([^/]+)$/);
    if (m && method === 'GET') {
      const auth = await requireAuth(req, 'programmes.view');
      if (auth.error) return auth.error;
      return handleGetProgramme(req, auth.user, m[1]);
    }
    if (m && method === 'PATCH') {
      const auth = await requireAuth(req, 'programmes.manage');
      if (auth.error) return auth.error;
      return handleUpdateProgramme(req, auth.user, m[1]);
    }
    m = pathname.match(/^\/api\/admin\/programmes\/([^/]+)\/report$/);
    if (m && method === 'GET') {
      const auth = await requireAuth(req, 'programmes.view');
      if (auth.error) return auth.error;
      return handleProgrammeReport(req, auth.user, m[1]);
    }

    /* ---- Documents Module ---- */
    if (pathname === '/api/admin/documents' && method === 'GET') {
      const auth = await requireAuth(req, 'documents.view');
      if (auth.error) return auth.error;
      return handleListDocuments(req, auth.user, url);
    }
    if (pathname === '/api/admin/documents' && method === 'POST') {
      const auth = await requireAuth(req, 'documents.manage');
      if (auth.error) return auth.error;
      return handleUploadDocument(req, auth.user);
    }
    m = pathname.match(/^\/api\/admin\/documents\/([^/]+)\/download$/);
    if (m && method === 'GET') {
      const auth = await requireAuth(req, 'documents.view');
      if (auth.error) return auth.error;
      return handleDownloadDocument(req, auth.user, m[1], url);
    }
    m = pathname.match(/^\/api\/admin\/documents\/([^/]+)\/send$/);
    if (m && method === 'POST') {
      const auth = await requireAuth(req, 'documents.manage');
      if (auth.error) return auth.error;
      return handleSendDocumentExternal(req, auth.user, m[1]);
    }
    m = pathname.match(/^\/api\/admin\/documents\/([^/]+)$/);
    if (m && method === 'DELETE') {
      const auth = await requireAuth(req, 'documents.manage');
      if (auth.error) return auth.error;
      return handleDeleteDocument(req, auth.user, m[1]);
    }

    /* ---- Reports & Analytics ---- */
    if (pathname === '/api/admin/reports' && method === 'GET') {
      const auth = await requireAuth(req, 'reports.view');
      if (auth.error) return auth.error;
      return handleReports(req, auth.user, url);
    }
    if (pathname === '/api/admin/reports/export' && method === 'GET') {
      const auth = await requireAuth(req, 'reports.export');
      if (auth.error) return auth.error;
      return handleExportReport(req, auth.user, url);
    }

    /* ---- Staff & Tasks ---- */
    if (pathname === '/api/admin/staff/directory' && method === 'GET') {
      const auth = await requireAuth(req);
      if (auth.error) return auth.error;
      return handleStaffDirectory();
    }
    if (pathname === '/api/admin/staff' && method === 'GET') {
      const auth = await requireAuth(req, 'staff.view');
      if (auth.error) return auth.error;
      return handleListStaff();
    }
    if (pathname === '/api/admin/staff' && method === 'POST') {
      const auth = await requireAuth(req, 'staff.manage');
      if (auth.error) return auth.error;
      return handleCreateStaff(req, auth.user, url);
    }
    m = pathname.match(/^\/api\/admin\/staff\/([^/]+)$/);
    if (m && method === 'PATCH') {
      const auth = await requireAuth(req, 'staff.manage');
      if (auth.error) return auth.error;
      return handleUpdateStaff(req, auth.user, m[1]);
    }
    m = pathname.match(/^\/api\/admin\/staff\/([^/]+)\/reset-access$/);
    if (m && method === 'POST') {
      const auth = await requireAuth(req, 'staff.manage');
      if (auth.error) return auth.error;
      return handleResetStaffAccess(req, auth.user, m[1], url);
    }

    if (pathname === '/api/admin/tasks' && method === 'GET') {
      const auth = await requireAuth(req, 'tasks.view');
      if (auth.error) return auth.error;
      return handleListTasks(req, auth.user, url);
    }
    if (pathname === '/api/admin/tasks' && method === 'POST') {
      const auth = await requireAuth(req, 'tasks.manage');
      if (auth.error) return auth.error;
      return handleCreateTask(req, auth.user);
    }
    m = pathname.match(/^\/api\/admin\/tasks\/([^/]+)$/);
    if (m && method === 'PATCH') {
      const auth = await requireAuth(req, 'tasks.view');
      if (auth.error) return auth.error;
      return handleUpdateTask(req, auth.user, m[1]);
    }

    /* ---- Audit Logs ---- */
    if (pathname === '/api/admin/audit-logs' && method === 'GET') {
      const auth = await requireAuth(req, 'audit.view');
      if (auth.error) return auth.error;
      return handleListAuditLogs(req, auth.user, url);
    }

    /* ---- Super Admin Settings ---- */
    if (pathname === '/api/admin/settings' && method === 'GET') {
      const auth = await requireAuth(req, 'settings.manage');
      if (auth.error) return auth.error;
      return handleGetSettings();
    }
    m = pathname.match(/^\/api\/admin\/settings\/([^/]+)$/);
    if (m && method === 'PATCH') {
      const auth = await requireAuth(req, 'settings.manage');
      if (auth.error) return auth.error;
      return handleUpdateSetting(req, auth.user, m[1]);
    }

    return errorResponse(`API route not found: ${method} ${pathname}`, 404, 'NOT_FOUND');
  } catch (err) {
    console.error('[api] Unhandled error:', err);
    if (err.code === 'DB_NOT_CONFIGURED') {
      return errorResponse('Database connection (DATABASE_URL) is not configured yet.', 503, 'DB_NOT_CONFIGURED');
    }
    return errorResponse(err.message || 'Internal server error.', err.status || 500, 'SERVER_ERROR');
  }
}

export async function GET(req) { return routeRequest(req); }
export async function POST(req) { return routeRequest(req); }
export async function PATCH(req) { return routeRequest(req); }
export async function PUT(req) { return routeRequest(req); }
export async function DELETE(req) { return routeRequest(req); }
