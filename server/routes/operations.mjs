import { query } from '../db.mjs';
import {
  hashPassword,
  generateRandomToken,
  sha256,
  validatePasswordStrength,
  sanitizeStaffUser
} from '../auth.mjs';
import { ROLES, sanitizePermissionOverrides, hasPermission } from '../rbac.mjs';
import { logAudit, notifyUser } from '../audit.mjs';
import {
  validateUpload,
  storePrivateDocument,
  readPrivateDocument,
  deletePrivateDocument,
  getStorageStatus
} from '../storage.mjs';
import { sendEmail, getEmailProviderStatus } from '../email.mjs';
import {
  jsonResponse,
  errorResponse,
  csvResponse,
  readJsonBody,
  cleanText,
  isValidEmail,
  isValidUuid,
  getDateRangeFilter
} from '../http.mjs';

/* ======================== PROGRAMMES ======================== */

export async function handleListProgrammes() {
  const { rows } = await query(
    `SELECT p.*,
            u.full_name AS lead_officer_name,
            (SELECT COUNT(*)::int FROM applications a WHERE a.programme_id = p.id) AS applicant_count,
            (SELECT COUNT(*)::int FROM applications a WHERE a.programme_id = p.id AND a.status = 'Approved') AS approved_count,
            (SELECT COUNT(*)::int FROM documents d WHERE d.programme_id = p.id) AS document_count
     FROM programmes p
     LEFT JOIN staff_users u ON u.id = p.lead_officer_id
     ORDER BY p.created_at ASC`
  );
  return jsonResponse({ programmes: rows });
}

export async function handleGetProgramme(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid programme ID.', 400);
  const { rows } = await query(
    `SELECT p.*, u.full_name AS lead_officer_name
     FROM programmes p
     LEFT JOIN staff_users u ON u.id = p.lead_officer_id
     WHERE p.id = $1 LIMIT 1`,
    [id]
  );
  if (!rows[0]) return errorResponse('Programme not found.', 404, 'NOT_FOUND');

  const applicants = hasPermission(user, 'applications.view')
    ? (await query(`SELECT id, reference_code, applicant_name, email, training_track, status, created_at FROM applications WHERE programme_id = $1 ORDER BY created_at DESC`, [id])).rows
    : [];

  const documents = hasPermission(user, 'documents.view')
    ? (await query(`SELECT id, title, original_filename, folder, category, size_bytes, created_at FROM documents WHERE programme_id = $1 ORDER BY created_at DESC`, [id])).rows
    : [];

  return jsonResponse({ programme: rows[0], applicants, documents });
}

export async function handleCreateProgramme(req, user) {
  const body = await readJsonBody(req);
  const code = cleanText(body.code, 40).toUpperCase();
  const title = cleanText(body.title, 200);
  if (!code || !title) return errorResponse('Programme code and title are required.', 400);

  const tracks = Array.isArray(body.trainingTracks)
    ? body.trainingTracks.map((t) => cleanText(t, 120)).filter(Boolean)
    : cleanText(body.trainingTracks, 1000).split(',').map((s) => s.trim()).filter(Boolean);

  const status = ['planned', 'active', 'completed', 'archived'].includes(body.status) ? body.status : 'planned';
  const leadOfficerId = isValidUuid(body.leadOfficerId) ? body.leadOfficerId : null;
  const capacity = Math.max(0, Math.min(10000, parseInt(body.cohortCapacity, 10) || 20));
  const progressPct = Math.max(0, Math.min(100, parseInt(body.progressPct, 10) || 0));

  try {
    const { rows } = await query(
      `INSERT INTO programmes
         (code, title, description, status, location, start_date, end_date, duration_label, schedule_label, cohort_capacity, training_tracks, lead_officer_id, progress_pct, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14)
       RETURNING *`,
      [
        code,
        title,
        cleanText(body.description, 4000),
        status,
        cleanText(body.location || 'Abuja, Nigeria', 180),
        cleanText(body.startDate, 120),
        cleanText(body.endDate, 120),
        cleanText(body.durationLabel, 160),
        cleanText(body.scheduleLabel, 160),
        capacity,
        JSON.stringify(tracks),
        leadOfficerId,
        progressPct,
        user.id
      ]
    );

    await logAudit({
      actor: user,
      action: 'programme.created',
      entityType: 'programme',
      entityId: rows[0].id,
      summary: `${user.full_name} created programme ${code} (${title})`,
      req
    });

    return jsonResponse({ status: 'ok', programme: rows[0] }, 201);
  } catch (err) {
    if (err.code === '23505') return errorResponse('A programme with this code already exists.', 409, 'DUPLICATE');
    throw err;
  }
}

export async function handleUpdateProgramme(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid programme ID.', 400);
  const existingRes = await query(`SELECT * FROM programmes WHERE id = $1 LIMIT 1`, [id]);
  const existing = existingRes.rows[0];
  if (!existing) return errorResponse('Programme not found.', 404, 'NOT_FOUND');

  const body = await readJsonBody(req);
  const tracks = body.trainingTracks !== undefined
    ? (Array.isArray(body.trainingTracks)
      ? body.trainingTracks.map((t) => cleanText(t, 120)).filter(Boolean)
      : cleanText(body.trainingTracks, 1000).split(',').map((s) => s.trim()).filter(Boolean))
    : existing.training_tracks;

  const status = body.status && ['planned', 'active', 'completed', 'archived'].includes(body.status) ? body.status : existing.status;
  const leadOfficerId = body.leadOfficerId === '' || body.leadOfficerId === null
    ? null
    : isValidUuid(body.leadOfficerId) ? body.leadOfficerId : existing.lead_officer_id;
  const capacity = body.cohortCapacity !== undefined ? Math.max(0, Math.min(10000, parseInt(body.cohortCapacity, 10) || 0)) : existing.cohort_capacity;
  const progressPct = body.progressPct !== undefined ? Math.max(0, Math.min(100, parseInt(body.progressPct, 10) || 0)) : existing.progress_pct;

  const { rows } = await query(
    `UPDATE programmes
     SET title = COALESCE(NULLIF($1, ''), title),
         description = $2,
         status = $3,
         location = $4,
         start_date = $5,
         end_date = $6,
         duration_label = $7,
         schedule_label = $8,
         cohort_capacity = $9,
         training_tracks = $10::jsonb,
         lead_officer_id = $11,
         progress_pct = $12,
         updated_at = NOW()
     WHERE id = $13
     RETURNING *`,
    [
      cleanText(body.title, 200),
      body.description !== undefined ? cleanText(body.description, 4000) : existing.description,
      status,
      body.location !== undefined ? cleanText(body.location, 180) : existing.location,
      body.startDate !== undefined ? cleanText(body.startDate, 120) : existing.start_date,
      body.endDate !== undefined ? cleanText(body.endDate, 120) : existing.end_date,
      body.durationLabel !== undefined ? cleanText(body.durationLabel, 160) : existing.duration_label,
      body.scheduleLabel !== undefined ? cleanText(body.scheduleLabel, 160) : existing.schedule_label,
      capacity,
      JSON.stringify(tracks),
      leadOfficerId,
      progressPct,
      id
    ]
  );

  if (leadOfficerId && leadOfficerId !== existing.lead_officer_id) {
    await notifyUser(leadOfficerId, {
      category: 'assignment',
      title: `Assigned as Programme Officer (${rows[0].code})`,
      body: `${user.full_name} assigned you to manage "${rows[0].title}".`,
      entityType: 'programme',
      entityId: id
    });
  }

  await logAudit({
    actor: user,
    action: 'programme.updated',
    entityType: 'programme',
    entityId: id,
    summary: `${user.full_name} updated programme ${rows[0].code} (${rows[0].title})`,
    req
  });

  return jsonResponse({ status: 'ok', programme: rows[0] });
}

export async function handleProgrammeReport(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid programme ID.', 400);
  const progRes = await query(`SELECT * FROM programmes WHERE id = $1 LIMIT 1`, [id]);
  const prog = progRes.rows[0];
  if (!prog) return errorResponse('Programme not found.', 404, 'NOT_FOUND');

  const apps = await query(
    `SELECT reference_code, applicant_name, email, phone, location, training_track, status, created_at
     FROM applications WHERE programme_id = $1 ORDER BY created_at DESC`,
    [id]
  );

  await logAudit({
    actor: user,
    action: 'programme.report_exported',
    entityType: 'programme',
    entityId: id,
    summary: `${user.full_name} exported programme report for ${prog.code}`,
    req
  });

  return csvResponse(
    `awtd-programme-${prog.code.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Programme Code', 'Programme Title', 'Reference', 'Applicant Name', 'Email', 'Phone', 'Location', 'Track', 'Status', 'Submitted At'],
    apps.rows.length
      ? apps.rows.map((a) => [prog.code, prog.title, a.reference_code, a.applicant_name, a.email, a.phone, a.location, a.training_track, a.status, a.created_at])
      : [[prog.code, prog.title, '', 'No applicants yet', '', '', prog.location, (prog.training_tracks || []).join('; '), prog.status, prog.created_at]]
  );
}

/* ======================== DOCUMENTS ======================== */

function canAccessDocument(user, doc) {
  if (user.role === 'super_admin') return true;
  if (doc.access_level === 'super_admin') return false;
  if (doc.access_level === 'restricted' && user.role === 'viewer') return false;
  return true;
}

export async function handleListDocuments(req, user, url) {
  const folder = cleanText(url.searchParams.get('folder'), 80);
  const q = cleanText(url.searchParams.get('q'), 120);
  const clauses = [];
  const params = [];

  if (folder && folder !== 'All') {
    params.push(folder);
    clauses.push(`d.folder = $${params.length}`);
  }
  if (q) {
    params.push(`%${q}%`);
    clauses.push(`(d.title ILIKE $${params.length} OR d.original_filename ILIKE $${params.length} OR d.category ILIKE $${params.length})`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT d.*, u.full_name AS uploader_name, p.title AS programme_title
     FROM documents d
     LEFT JOIN staff_users u ON u.id = d.uploaded_by
     LEFT JOIN programmes p ON p.id = d.programme_id
     ${where}
     ORDER BY d.created_at DESC
     LIMIT 250`,
    params
  );

  const visible = rows.filter((d) => canAccessDocument(user, d));
  return jsonResponse({
    documents: visible,
    folders: ['Blueprints', 'Programmes', 'Applications', 'Enquiries', 'Governance', 'General'],
    storage: getStorageStatus()
  });
}

export async function handleUploadDocument(req, user) {
  const body = await readJsonBody(req, 16 * 1024 * 1024);
  const title = cleanText(body.title, 200);
  const filename = cleanText(body.filename, 200);
  const mimeType = cleanText(body.mimeType, 120) || 'application/octet-stream';
  const base64Data = String(body.base64Data || '').replace(/^data:[^;]+;base64,/, '');

  if (!filename || !base64Data) {
    return errorResponse('Filename and file content are required.', 400);
  }

  const settingsRes = await query(`SELECT value FROM system_settings WHERE key = 'document_settings' LIMIT 1`);
  const maxMb = settingsRes.rows[0]?.value?.maxFileSizeMb || 10;

  const buffer = Buffer.from(base64Data, 'base64');
  const check = validateUpload(filename, mimeType, buffer, maxMb);
  if (!check.ok) {
    return errorResponse(check.error, 400, 'INVALID_UPLOAD');
  }

  const folder = cleanText(body.folder || 'General', 80);
  const category = cleanText(body.category || folder, 80);
  const accessLevel = ['super_admin', 'restricted', 'staff', 'approved_external'].includes(body.accessLevel)
    ? body.accessLevel
    : 'staff';

  if (accessLevel === 'super_admin' && user.role !== 'super_admin') {
    return errorResponse('Only Super Admin can create Super Admin restricted documents.', 403);
  }

  const stored = await storePrivateDocument({
    folder,
    filename: check.safeName,
    mimeType: check.mimeType,
    buffer
  });

  const programmeId = isValidUuid(body.programmeId) ? body.programmeId : null;
  const linkedType = cleanText(body.linkedEntityType, 40) || null;
  const linkedId = isValidUuid(body.linkedEntityId) ? body.linkedEntityId : null;

  const { rows } = await query(
    `INSERT INTO documents
       (title, original_filename, folder, category, mime_type, size_bytes, blob_pathname, blob_url, storage_provider, access_level, description, programme_id, linked_entity_type, linked_entity_id, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     RETURNING *`,
    [
      title || check.safeName,
      check.safeName,
      folder,
      category,
      check.mimeType,
      buffer.length,
      stored.blobPathname,
      stored.blobUrl,
      stored.storageProvider,
      accessLevel,
      cleanText(body.description, 1000),
      programmeId,
      linkedType,
      linkedId,
      user.id
    ]
  );

  const doc = rows[0];

  // If uploaded directly from a blueprint request, attach it automatically
  if (linkedType === 'blueprint_request' && linkedId) {
    await query(
      `UPDATE blueprint_requests SET attached_document_id = $1, updated_at = NOW() WHERE id = $2`,
      [doc.id, linkedId]
    );
    await query(
      `INSERT INTO blueprint_history (request_id, author_id, author_name, event_type, body)
       VALUES ($1, $2, $3, 'document_uploaded', $4)`,
      [linkedId, user.id, user.full_name, `Uploaded and attached "${doc.title}" (${doc.original_filename}).`]
    );
  }

  await logAudit({
    actor: user,
    action: 'document.uploaded',
    entityType: 'document',
    entityId: doc.id,
    summary: `${user.full_name} uploaded "${doc.title}" (${doc.original_filename}, ${doc.size_bytes} bytes) to ${folder}`,
    details: { folder, accessLevel, sizeBytes: doc.size_bytes, storageProvider: doc.storage_provider },
    req
  });

  return jsonResponse({ status: 'ok', document: doc }, 201);
}

export async function handleDownloadDocument(req, user, id, url) {
  if (!isValidUuid(id)) return errorResponse('Invalid document ID.', 400);
  const { rows } = await query(`SELECT * FROM documents WHERE id = $1 LIMIT 1`, [id]);
  const doc = rows[0];
  if (!doc) return errorResponse('Document not found.', 404, 'NOT_FOUND');
  if (!canAccessDocument(user, doc)) {
    return errorResponse('You do not have permission to access this document.', 403, 'FORBIDDEN');
  }

  const buf = await readPrivateDocument(doc);
  if (!buf) {
    return errorResponse('File binary could not be retrieved from private storage.', 404, 'FILE_MISSING');
  }

  const inline = url.searchParams.get('preview') === '1';
  return new Response(buf, {
    status: 200,
    headers: {
      'Content-Type': doc.mime_type || 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${doc.original_filename.replace(/"/g, '')}"`,
      'Content-Length': String(buf.length),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function handleDeleteDocument(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid document ID.', 400);
  const { rows } = await query(`SELECT * FROM documents WHERE id = $1 LIMIT 1`, [id]);
  const doc = rows[0];
  if (!doc) return errorResponse('Document not found.', 404, 'NOT_FOUND');
  if (!canAccessDocument(user, doc)) return errorResponse('Forbidden.', 403);

  await deletePrivateDocument(doc);
  await query(`DELETE FROM documents WHERE id = $1`, [id]);

  await logAudit({
    actor: user,
    action: 'document.deleted',
    entityType: 'document',
    entityId: id,
    summary: `${user.full_name} deleted document "${doc.title}" (${doc.original_filename})`,
    req
  });

  return jsonResponse({ status: 'ok' });
}

export async function handleSendDocumentExternal(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid document ID.', 400);
  const { rows } = await query(`SELECT * FROM documents WHERE id = $1 LIMIT 1`, [id]);
  const doc = rows[0];
  if (!doc) return errorResponse('Document not found.', 404, 'NOT_FOUND');
  if (!canAccessDocument(user, doc)) return errorResponse('Forbidden.', 403);

  const body = await readJsonBody(req);
  const recipientEmail = cleanText(body.recipientEmail, 200).toLowerCase();
  if (!isValidEmail(recipientEmail)) {
    return errorResponse('A valid recipient email address is required.', 400);
  }

  const buf = await readPrivateDocument(doc);
  if (!buf) return errorResponse('Document binary missing from storage.', 404);

  const subject = cleanText(body.subject, 240) || `AWTD Document Delivery: ${doc.title}`;
  const message = cleanText(body.message, 4000) || `Please find attached "${doc.title}" from Africa Workforce Training & Development (AWTD).`;

  const emailResult = await sendEmail({
    to: recipientEmail,
    subject,
    text: message,
    attachments: [{ filename: doc.original_filename, content: buf, contentType: doc.mime_type }]
  });

  await logAudit({
    actor: user,
    action: 'document.sent_external',
    entityType: 'document',
    entityId: id,
    summary: `${user.full_name} sent "${doc.title}" to ${recipientEmail} (${emailResult.status})`,
    details: { recipientEmail, emailResult },
    req
  });

  return jsonResponse({ status: 'ok', emailResult });
}

/* ======================== REPORTS & ANALYTICS ======================== */

export async function handleReports(req, user, url) {
  const { clauses, params } = getDateRangeFilter(url.searchParams, 'created_at');
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const [
    appStats,
    appTrend,
    appByTrack,
    appByLocation,
    blueprintStats,
    enquiryStats,
    programmeStats,
    staffSummary
  ] = await Promise.all([
    query(`SELECT status, COUNT(*)::int AS count FROM applications ${where} GROUP BY status ORDER BY count DESC`, params),
    query(`SELECT TO_CHAR(DATE_TRUNC('month', created_at), 'YYYY-MM') AS period, COUNT(*)::int AS count FROM applications ${where} GROUP BY 1 ORDER BY 1 ASC`, params),
    query(`SELECT COALESCE(NULLIF(training_track, ''), 'Unspecified') AS label, COUNT(*)::int AS count FROM applications ${where} GROUP BY 1 ORDER BY count DESC`, params),
    query(`SELECT COALESCE(NULLIF(location, ''), 'Unspecified') AS label, COUNT(*)::int AS count FROM applications ${where} GROUP BY 1 ORDER BY count DESC`, params),
    query(`SELECT status, COUNT(*)::int AS count FROM blueprint_requests ${where} GROUP BY status ORDER BY count DESC`, params),
    query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'Resolved')::int AS resolved,
        COUNT(*) FILTER (WHERE status <> 'Resolved')::int AS open_count,
        ROUND(AVG(EXTRACT(EPOCH FROM (first_replied_at - created_at)) / 3600.0)::numeric, 1) AS avg_first_response_hours
      FROM enquiries ${where}`, params),
    query(`
      SELECT p.code, p.title, p.status, p.location, p.cohort_capacity, p.progress_pct,
             COUNT(a.id)::int AS total_applicants,
             COUNT(a.id) FILTER (WHERE a.status = 'Approved')::int AS approved_applicants
      FROM programmes p
      LEFT JOIN applications a ON a.programme_id = p.id
      GROUP BY p.id
      ORDER BY p.created_at ASC`),
    query(`
      SELECT u.full_name, u.role, u.is_active,
             COUNT(l.id)::int AS actions_logged,
             (SELECT COUNT(*)::int FROM staff_tasks t WHERE t.assigned_to = u.id AND t.status = 'completed') AS tasks_completed,
             (SELECT COUNT(*)::int FROM staff_tasks t WHERE t.assigned_to = u.id AND t.status <> 'completed') AS tasks_open
      FROM staff_users u
      LEFT JOIN audit_logs l ON l.actor_id = u.id
      GROUP BY u.id
      ORDER BY actions_logged DESC`)
  ]);

  return jsonResponse({
    applicationsByStatus: appStats.rows,
    applicationTrends: appTrend.rows,
    applicationsByTrack: appByTrack.rows,
    applicationsByLocation: appByLocation.rows,
    blueprintStats: blueprintStats.rows,
    enquiryPerformance: enquiryStats.rows[0] || { total: 0, resolved: 0, open_count: 0, avg_first_response_hours: null },
    programmePerformance: programmeStats.rows,
    staffActivitySummary: staffSummary.rows
  });
}

export async function handleExportReport(req, user, url) {
  const reportRes = await handleReports(req, user, url);
  const data = await reportRes.json();

  const rows = [];
  for (const r of data.applicationsByStatus || []) rows.push(['Applications by Status', r.status, r.count]);
  for (const r of data.applicationsByTrack || []) rows.push(['Applications by Track', r.label, r.count]);
  for (const r of data.applicationsByLocation || []) rows.push(['Applications by Location', r.label, r.count]);
  for (const r of data.blueprintStats || []) rows.push(['Blueprint Requests by Status', r.status, r.count]);
  rows.push(['Enquiries', 'Total', data.enquiryPerformance?.total ?? 0]);
  rows.push(['Enquiries', 'Resolved', data.enquiryPerformance?.resolved ?? 0]);
  rows.push(['Enquiries', 'Avg First Response (hrs)', data.enquiryPerformance?.avg_first_response_hours ?? 'N/A']);
  for (const p of data.programmePerformance || []) {
    rows.push(['Programme', `${p.code} — ${p.title} (${p.status})`, `${p.total_applicants} applicants / ${p.approved_applicants} approved / ${p.progress_pct}% progress`]);
  }

  await logAudit({
    actor: user,
    action: 'reports.exported',
    entityType: 'report',
    summary: `${user.full_name} exported AWTD analytics report to CSV`,
    req
  });

  return csvResponse(
    `awtd-analytics-report-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Section', 'Metric / Category', 'Value'],
    rows
  );
}

/* ======================== STAFF & TASKS ======================== */

export async function handleStaffDirectory() {
  const { rows } = await query(
    `SELECT id, full_name, email, role, department, is_active FROM staff_users WHERE is_active = TRUE ORDER BY full_name ASC`
  );
  return jsonResponse({ staff: rows });
}

export async function handleListStaff() {
  const { rows } = await query(
    `SELECT u.*,
            (SELECT COUNT(*)::int FROM audit_logs l WHERE l.actor_id = u.id) AS activity_count,
            (SELECT COUNT(*)::int FROM staff_tasks t WHERE t.assigned_to = u.id AND t.status <> 'completed') AS open_tasks
     FROM staff_users u
     ORDER BY CASE u.role WHEN 'super_admin' THEN 0 ELSE 1 END, u.created_at ASC`
  );
  return jsonResponse({
    staff: rows.map((r) => ({
      ...sanitizeStaffUser(r),
      activityCount: r.activity_count || 0,
      openTasks: r.open_tasks || 0
    }))
  });
}

export async function handleCreateStaff(req, user, url) {
  const body = await readJsonBody(req);
  const fullName = cleanText(body.fullName, 160);
  const email = cleanText(body.email, 200).toLowerCase();
  const role = cleanText(body.role, 40);

  if (!fullName || !isValidEmail(email)) {
    return errorResponse('Full name and valid work email are required.', 400);
  }
  if (!ROLES[role]) {
    return errorResponse('Invalid role selected.', 400);
  }

  const customPerms = sanitizePermissionOverrides(body.customPermissions);
  let passwordHash = null;
  let inviteToken = null;
  let inviteHash = null;
  let inviteExpires = null;
  let mustSetPassword = false;

  if (body.password) {
    const pwErr = validatePasswordStrength(body.password);
    if (pwErr) return errorResponse(pwErr, 400, 'WEAK_PASSWORD');
    passwordHash = hashPassword(body.password);
  } else {
    inviteToken = generateRandomToken(24);
    inviteHash = sha256(inviteToken);
    inviteExpires = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
    mustSetPassword = true;
  }

  try {
    const { rows } = await query(
      `INSERT INTO staff_users
         (full_name, email, password_hash, role, permissions, department, job_title, phone, is_active, must_set_password, invite_token_hash, invite_expires_at, created_by)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,TRUE,$9,$10,$11,$12)
       RETURNING *`,
      [
        fullName,
        email,
        passwordHash,
        role,
        JSON.stringify(customPerms),
        cleanText(body.department, 140),
        cleanText(body.jobTitle, 140),
        cleanText(body.phone, 60),
        mustSetPassword,
        inviteHash,
        inviteExpires,
        user.id
      ]
    );

    const created = rows[0];
    const origin = `${url.protocol}//${url.host}`;
    const inviteUrl = inviteToken ? `${origin}/admin?invite=${inviteToken}` : null;

    let emailResult = null;
    if (inviteUrl) {
      emailResult = await sendEmail({
        to: email,
        subject: 'You have been invited to the AWTD Operations & Admin Portal',
        text: `Dear ${fullName},\n\n${user.full_name} has invited you to join the AWTD Management Portal as ${ROLES[role].label}.\n\nActivate your account and set your password (expires in 72 hours):\n${inviteUrl}\n\nRegards,\nAfrica Workforce Training & Development (AWTD)`
      });
    }

    await logAudit({
      actor: user,
      action: 'staff.created',
      entityType: 'staff_user',
      entityId: created.id,
      summary: `${user.full_name} created staff account for ${fullName} (${email}) with role ${ROLES[role].label}`,
      details: { role, invited: Boolean(inviteUrl) },
      req
    });

    return jsonResponse({
      status: 'ok',
      staff: sanitizeStaffUser(created),
      inviteUrl,
      emailResult
    }, 201);
  } catch (err) {
    if (err.code === '23505') return errorResponse('A staff account with this email already exists.', 409, 'DUPLICATE_EMAIL');
    throw err;
  }
}

export async function handleUpdateStaff(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid staff user ID.', 400);
  const existingRes = await query(`SELECT * FROM staff_users WHERE id = $1 LIMIT 1`, [id]);
  const existing = existingRes.rows[0];
  if (!existing) return errorResponse('Staff account not found.', 404, 'NOT_FOUND');

  const body = await readJsonBody(req);
  const nextRole = body.role && ROLES[body.role] ? body.role : existing.role;
  const nextActive = typeof body.isActive === 'boolean' ? body.isActive : existing.is_active;

  // Prevent locking out the last active Super Admin
  if (existing.role === 'super_admin' && (nextRole !== 'super_admin' || !nextActive)) {
    const cntRes = await query(`SELECT COUNT(*)::int AS cnt FROM staff_users WHERE role = 'super_admin' AND is_active = TRUE AND id <> $1`, [id]);
    if ((cntRes.rows[0]?.cnt || 0) === 0) {
      return errorResponse('Cannot demote or deactivate the only active Super Admin account.', 400, 'LAST_SUPER_ADMIN');
    }
  }

  const nextPerms = body.customPermissions !== undefined
    ? sanitizePermissionOverrides(body.customPermissions)
    : existing.permissions;

  const { rows } = await query(
    `UPDATE staff_users
     SET full_name = COALESCE(NULLIF($1, ''), full_name),
         role = $2,
         permissions = $3::jsonb,
         department = $4,
         job_title = $5,
         phone = $6,
         is_active = $7,
         updated_at = NOW()
     WHERE id = $8
     RETURNING *`,
    [
      cleanText(body.fullName, 160),
      nextRole,
      JSON.stringify(nextPerms),
      body.department !== undefined ? cleanText(body.department, 140) : existing.department,
      body.jobTitle !== undefined ? cleanText(body.jobTitle, 140) : existing.job_title,
      body.phone !== undefined ? cleanText(body.phone, 60) : existing.phone,
      nextActive,
      id
    ]
  );

  // Immediately revoke sessions if deactivated
  if (!nextActive) {
    await query(`DELETE FROM admin_sessions WHERE user_id = $1`, [id]);
  }

  const permsChanged = JSON.stringify(nextPerms) !== JSON.stringify(existing.permissions) || nextRole !== existing.role;
  await logAudit({
    actor: user,
    action: permsChanged ? 'staff.permissions_updated' : (!nextActive && existing.is_active ? 'staff.deactivated' : 'staff.updated'),
    entityType: 'staff_user',
    entityId: id,
    summary: `${user.full_name} updated staff account ${rows[0].full_name} (role: ${nextRole}, active: ${nextActive})`,
    details: { role: nextRole, isActive: nextActive, customPermissions: nextPerms },
    req
  });

  return jsonResponse({ status: 'ok', staff: sanitizeStaffUser(rows[0]) });
}

export async function handleResetStaffAccess(req, user, id, url) {
  if (!isValidUuid(id)) return errorResponse('Invalid staff user ID.', 400);
  const existingRes = await query(`SELECT * FROM staff_users WHERE id = $1 LIMIT 1`, [id]);
  const target = existingRes.rows[0];
  if (!target) return errorResponse('Staff account not found.', 404, 'NOT_FOUND');

  const resetToken = generateRandomToken(24);
  const resetHash = sha256(resetToken);
  const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

  await query(
    `UPDATE staff_users
     SET reset_token_hash = $1, reset_expires_at = $2, must_set_password = TRUE, updated_at = NOW()
     WHERE id = $3`,
    [resetHash, expiresAt, id]
  );
  await query(`DELETE FROM admin_sessions WHERE user_id = $1`, [id]);

  const resetUrl = `${url.protocol}//${url.host}/admin?reset=${resetToken}`;
  const emailResult = await sendEmail({
    to: target.email,
    subject: 'AWTD Admin Portal — Password Reset Link',
    text: `Dear ${target.full_name},\n\nYour access to the AWTD Admin Portal has been reset by ${user.full_name}.\n\nSet a new password within 24 hours:\n${resetUrl}\n\nRegards,\nAWTD Administration`
  });

  await logAudit({
    actor: user,
    action: 'staff.access_reset',
    entityType: 'staff_user',
    entityId: id,
    summary: `${user.full_name} reset access and revoked active sessions for ${target.full_name} (${target.email})`,
    req
  });

  return jsonResponse({ status: 'ok', resetUrl, emailResult });
}

export async function handleListTasks(req, user, url) {
  const scope = url.searchParams.get('scope') || 'mine';
  const canManage = hasPermission(user, 'tasks.manage');
  const showAll = scope === 'all' && canManage;

  const { rows } = await query(
    `SELECT t.*,
            a.full_name AS assigned_to_name,
            b.full_name AS assigned_by_name
     FROM staff_tasks t
     LEFT JOIN staff_users a ON a.id = t.assigned_to
     LEFT JOIN staff_users b ON b.id = t.assigned_by
     ${showAll ? '' : 'WHERE t.assigned_to = $1'}
     ORDER BY CASE t.status WHEN 'completed' THEN 1 ELSE 0 END, t.due_date ASC NULLS LAST, t.created_at DESC
     LIMIT 200`,
    showAll ? [] : [user.id]
  );

  return jsonResponse({ tasks: rows });
}

export async function handleCreateTask(req, user) {
  const body = await readJsonBody(req);
  const title = cleanText(body.title, 200);
  const assignedTo = isValidUuid(body.assignedTo) ? body.assignedTo : null;
  if (!title || !assignedTo) {
    return errorResponse('Task title and assigned staff member are required.', 400);
  }

  const priority = ['low', 'normal', 'high', 'urgent'].includes(body.priority) ? body.priority : 'normal';
  const dueDate = body.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate) ? body.dueDate : null;

  const { rows } = await query(
    `INSERT INTO staff_tasks (title, description, assigned_to, assigned_by, entity_type, entity_id, priority, status, due_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8)
     RETURNING *`,
    [
      title,
      cleanText(body.description, 2000),
      assignedTo,
      user.id,
      cleanText(body.entityType || 'general', 40),
      isValidUuid(body.entityId) ? body.entityId : null,
      priority,
      dueDate
    ]
  );

  await notifyUser(assignedTo, {
    category: 'assignment',
    title: `New Task Assigned: ${title}`,
    body: `${user.full_name} assigned you a ${priority}-priority task${dueDate ? ` (due ${dueDate})` : ''}.`,
    entityType: 'task',
    entityId: rows[0].id
  });

  await logAudit({
    actor: user,
    action: 'task.assigned',
    entityType: 'staff_task',
    entityId: rows[0].id,
    summary: `${user.full_name} assigned task "${title}"`,
    details: { assignedTo, priority, dueDate },
    req
  });

  return jsonResponse({ status: 'ok', task: rows[0] }, 201);
}

export async function handleUpdateTask(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid task ID.', 400);
  const existingRes = await query(`SELECT * FROM staff_tasks WHERE id = $1 LIMIT 1`, [id]);
  const existing = existingRes.rows[0];
  if (!existing) return errorResponse('Task not found.', 404, 'NOT_FOUND');

  const canManage = hasPermission(user, 'tasks.manage');
  if (!canManage && existing.assigned_to !== user.id) {
    return errorResponse('You can only update your own assigned tasks.', 403, 'FORBIDDEN');
  }

  const body = await readJsonBody(req);
  const nextStatus = ['pending', 'in_progress', 'completed'].includes(body.status) ? body.status : existing.status;

  const { rows } = await query(
    `UPDATE staff_tasks
     SET status = $1,
         completed_at = CASE WHEN $1 = 'completed' THEN COALESCE(completed_at, NOW()) ELSE NULL END,
         updated_at = NOW()
     WHERE id = $2
     RETURNING *`,
    [nextStatus, id]
  );

  await logAudit({
    actor: user,
    action: 'task.status_updated',
    entityType: 'staff_task',
    entityId: id,
    summary: `${user.full_name} marked task "${existing.title}" as ${nextStatus}`,
    req
  });

  return jsonResponse({ status: 'ok', task: rows[0] });
}

/* ======================== AUDIT LOGS ======================== */

export async function handleListAuditLogs(req, user, url) {
  const q = cleanText(url.searchParams.get('q'), 120);
  const action = cleanText(url.searchParams.get('action'), 80);
  const { clauses, params } = getDateRangeFilter(url.searchParams, 'created_at');

  if (q) {
    params.push(`%${q}%`);
    clauses.push(`(summary ILIKE $${params.length} OR actor_name ILIKE $${params.length} OR actor_email ILIKE $${params.length} OR action ILIKE $${params.length})`);
  }
  if (action) {
    params.push(`${action}%`);
    clauses.push(`action ILIKE $${params.length}`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT 300`,
    params
  );

  return jsonResponse({ logs: rows });
}

/* ======================== SUPER ADMIN SETTINGS ======================== */

const ALLOWED_SETTING_KEYS = new Set([
  'org_profile',
  'notification_prefs',
  'email_config',
  'document_settings',
  'application_settings'
]);

export async function handleGetSettings() {
  const { rows } = await query(`SELECT key, value, updated_at FROM system_settings`);
  const settings = {};
  for (const r of rows) {
    settings[r.key] = r.value;
  }
  return jsonResponse({
    settings,
    infrastructure: {
      storage: getStorageStatus(),
      email: getEmailProviderStatus()
    }
  });
}

export async function handleUpdateSetting(req, user, key) {
  if (!ALLOWED_SETTING_KEYS.has(key)) {
    return errorResponse('Unknown settings category.', 400);
  }
  const body = await readJsonBody(req);
  const value = body.value && typeof body.value === 'object' ? body.value : body;

  const { rows } = await query(
    `INSERT INTO system_settings (key, value, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, updated_by = $3, updated_at = NOW()
     RETURNING *`,
    [key, JSON.stringify(value), user.id]
  );

  await logAudit({
    actor: user,
    action: 'settings.updated',
    entityType: 'system_settings',
    entityId: key,
    summary: `${user.full_name} updated system settings (${key})`,
    details: { key },
    req
  });

  return jsonResponse({ status: 'ok', setting: rows[0] });
}
