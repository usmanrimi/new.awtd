import { query, makeReferenceCode } from '../db.mjs';
import { logAudit, notifyUser, notifyUsersByPermission } from '../audit.mjs';
import { sendEmail } from '../email.mjs';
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

const VALID_STATUSES = ['New', 'Under Review', 'Shortlisted', 'Approved', 'Rejected', 'Withdrawn'];

export async function handleListApplications(req, user, url) {
  const q = cleanText(url.searchParams.get('q'), 120);
  const status = cleanText(url.searchParams.get('status'), 40);
  const track = cleanText(url.searchParams.get('track'), 120);
  const assignedTo = cleanText(url.searchParams.get('assignedTo'), 60);
  const programmeId = cleanText(url.searchParams.get('programmeId'), 60);

  const { clauses, params } = getDateRangeFilter(url.searchParams, 'a.created_at');

  if (q) {
    params.push(`%${q}%`);
    clauses.push(`(a.applicant_name ILIKE $${params.length} OR a.email ILIKE $${params.length} OR a.reference_code ILIKE $${params.length} OR a.training_track ILIKE $${params.length} OR a.location ILIKE $${params.length})`);
  }
  if (status && VALID_STATUSES.includes(status)) {
    params.push(status);
    clauses.push(`a.status = $${params.length}`);
  }
  if (track) {
    params.push(track);
    clauses.push(`a.training_track = $${params.length}`);
  }
  if (assignedTo === 'unassigned') {
    clauses.push('a.assigned_to IS NULL');
  } else if (assignedTo === 'me') {
    params.push(user.id);
    clauses.push(`a.assigned_to = $${params.length}`);
  } else if (isValidUuid(assignedTo)) {
    params.push(assignedTo);
    clauses.push(`a.assigned_to = $${params.length}`);
  }
  if (isValidUuid(programmeId)) {
    params.push(programmeId);
    clauses.push(`a.programme_id = $${params.length}`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT a.*,
            u.full_name AS assigned_name,
            p.title AS programme_title,
            p.code AS programme_code
     FROM applications a
     LEFT JOIN staff_users u ON u.id = a.assigned_to
     LEFT JOIN programmes p ON p.id = a.programme_id
     ${where}
     ORDER BY a.created_at DESC
     LIMIT 250`,
    params
  );

  return jsonResponse({ applications: rows, statuses: VALID_STATUSES });
}

export async function handleExportApplications(req, user, url) {
  const listRes = await handleListApplications(req, user, url);
  const data = await listRes.json();
  const rows = data.applications || [];

  await logAudit({
    actor: user,
    action: 'application.exported',
    entityType: 'application',
    summary: `${user.full_name} exported ${rows.length} application record(s) to CSV`,
    details: { count: rows.length },
    req
  });

  return csvResponse(
    `awtd-applications-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Reference', 'Applicant Name', 'Email', 'Phone', 'Location', 'Training Track', 'Programme', 'Status', 'Assigned Staff', 'Submitted At'],
    rows.map((r) => [
      r.reference_code,
      r.applicant_name,
      r.email,
      r.phone,
      r.location,
      r.training_track,
      r.programme_title || '',
      r.status,
      r.assigned_name || 'Unassigned',
      r.created_at
    ])
  );
}

export async function handleGetApplication(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid application ID.', 400);
  const { rows } = await query(
    `SELECT a.*, u.full_name AS assigned_name, p.title AS programme_title, p.code AS programme_code
     FROM applications a
     LEFT JOIN staff_users u ON u.id = a.assigned_to
     LEFT JOIN programmes p ON p.id = a.programme_id
     WHERE a.id = $1 LIMIT 1`,
    [id]
  );
  if (!rows[0]) return errorResponse('Application not found.', 404, 'NOT_FOUND');

  const notes = await query(
    `SELECT * FROM application_notes WHERE application_id = $1 ORDER BY created_at DESC`,
    [id]
  );
  const docs = await query(
    `SELECT id, title, original_filename, mime_type, size_bytes, folder, category, created_at
     FROM documents WHERE linked_entity_type = 'application' AND linked_entity_id = $1
     ORDER BY created_at DESC`,
    [id]
  );

  return jsonResponse({
    application: rows[0],
    notes: notes.rows,
    documents: docs.rows
  });
}

export async function handleCreateApplication(req, user) {
  const body = await readJsonBody(req);
  const name = cleanText(body.applicantName, 180);
  const email = cleanText(body.email, 200).toLowerCase();
  if (!name || !isValidEmail(email)) {
    return errorResponse('Applicant full name and valid email are required.', 400);
  }

  const refCode = makeReferenceCode('APP');
  const programmeId = isValidUuid(body.programmeId) ? body.programmeId : null;
  const assignedTo = isValidUuid(body.assignedTo) ? body.assignedTo : null;

  const { rows } = await query(
    `INSERT INTO applications
       (reference_code, source_form, applicant_name, email, phone, organisation, location, training_track, programme_id, qualifications, motivation, status, assigned_to)
     VALUES ($1, 'manual', $2, $3, $4, $5, $6, $7, $8, $9, $10, 'New', $11)
     RETURNING *`,
    [
      refCode,
      name,
      email,
      cleanText(body.phone, 60),
      cleanText(body.organisation, 180),
      cleanText(body.location || 'Abuja, Nigeria', 160),
      cleanText(body.trainingTrack || 'Electrical & Solar PV', 160),
      programmeId,
      cleanText(body.qualifications, 2000),
      cleanText(body.motivation, 4000),
      assignedTo
    ]
  );

  await query(
    `INSERT INTO application_notes (application_id, author_id, author_name, note_type, body)
     VALUES ($1, $2, $3, 'comment', $4)`,
    [rows[0].id, user.id, user.full_name, 'Application record entered manually by administrator.']
  );

  await logAudit({
    actor: user,
    action: 'application.created',
    entityType: 'application',
    entityId: rows[0].id,
    summary: `${user.full_name} created manual application ${refCode} for ${name}`,
    req
  });

  return jsonResponse({ status: 'ok', application: rows[0] }, 201);
}

export async function handleUpdateApplication(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid application ID.', 400);
  const existingRes = await query(`SELECT * FROM applications WHERE id = $1 LIMIT 1`, [id]);
  const existing = existingRes.rows[0];
  if (!existing) return errorResponse('Application not found.', 404, 'NOT_FOUND');

  const body = await readJsonBody(req);
  const nextStatus = body.status ? cleanText(body.status, 40) : existing.status;
  if (!VALID_STATUSES.includes(nextStatus)) {
    return errorResponse(`Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}`, 400);
  }

  const nextAssigned =
    body.assignedTo === '' || body.assignedTo === null
      ? null
      : isValidUuid(body.assignedTo)
        ? body.assignedTo
        : existing.assigned_to;

  const nextProgramme =
    body.programmeId === '' || body.programmeId === null
      ? null
      : isValidUuid(body.programmeId)
        ? body.programmeId
        : existing.programme_id;

  const decisionReason = body.decisionReason !== undefined ? cleanText(body.decisionReason, 2000) : existing.decision_reason;
  const qualifications = body.qualifications !== undefined ? cleanText(body.qualifications, 2000) : existing.qualifications;

  const { rows } = await query(
    `UPDATE applications
     SET status = $1,
         assigned_to = $2,
         programme_id = $3,
         decision_reason = $4,
         qualifications = $5,
         updated_at = NOW()
     WHERE id = $6
     RETURNING *`,
    [nextStatus, nextAssigned, nextProgramme, decisionReason, qualifications, id]
  );

  const updated = rows[0];
  let emailResult = null;

  if (nextStatus !== existing.status) {
    await query(
      `INSERT INTO application_notes (application_id, author_id, author_name, note_type, body)
       VALUES ($1, $2, $3, 'status_change', $4)`,
      [id, user.id, user.full_name, `Status changed from ${existing.status} to ${nextStatus}${decisionReason ? ` — ${decisionReason}` : ''}.`]
    );

    await notifyUsersByPermission('applications.view', {
      category: 'status_change',
      title: `Application ${updated.reference_code} → ${nextStatus}`,
      body: `${user.full_name} updated ${updated.applicant_name}'s status to ${nextStatus}.`,
      entityType: 'application',
      entityId: id,
      excludeUserId: user.id
    });

    if (body.notifyApplicant && ['Shortlisted', 'Approved', 'Rejected'].includes(nextStatus)) {
      emailResult = await sendEmail({
        to: updated.email,
        subject: `AWTD Application Update (${updated.reference_code}) — ${nextStatus}`,
        text: `Dear ${updated.applicant_name},\n\nYour application (${updated.reference_code}) for ${updated.training_track} has been updated to: ${nextStatus}.\n${decisionReason ? `\nNotes: ${decisionReason}\n` : ''}\nRegards,\nAfrica Workforce Training & Development (AWTD)`
      });
      await query(`UPDATE applications SET notified_at = NOW() WHERE id = $1`, [id]);
      await query(
        `INSERT INTO application_notes (application_id, author_id, author_name, note_type, body)
         VALUES ($1, $2, $3, 'email_sent', $4)`,
        [id, user.id, user.full_name, `Applicant decision notification (${nextStatus}) status: ${emailResult.status}.`]
      );
    }
  }

  if (nextAssigned && nextAssigned !== existing.assigned_to) {
    const assigneeRes = await query(`SELECT full_name FROM staff_users WHERE id = $1 LIMIT 1`, [nextAssigned]);
    const assigneeName = assigneeRes.rows[0]?.full_name || 'Staff Member';
    await query(
      `INSERT INTO application_notes (application_id, author_id, author_name, note_type, body)
       VALUES ($1, $2, $3, 'assignment', $4)`,
      [id, user.id, user.full_name, `Assigned application to ${assigneeName}.`]
    );
    await notifyUser(nextAssigned, {
      category: 'assignment',
      title: `Application Assigned (${updated.reference_code})`,
      body: `${user.full_name} assigned ${updated.applicant_name}'s application to you.`,
      entityType: 'application',
      entityId: id
    });
  }

  await logAudit({
    actor: user,
    action: nextStatus !== existing.status ? 'application.status_changed' : 'application.updated',
    entityType: 'application',
    entityId: id,
    summary: `${user.full_name} updated application ${updated.reference_code} (${existing.status} → ${nextStatus})`,
    details: { referenceCode: updated.reference_code, previousStatus: existing.status, status: nextStatus, assignedTo: nextAssigned },
    req
  });

  return jsonResponse({ status: 'ok', application: updated, emailResult });
}

export async function handleAddApplicationNote(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid application ID.', 400);
  const body = await readJsonBody(req);
  const text = cleanText(body.body, 3000);
  if (!text) return errorResponse('Comment body cannot be empty.', 400);

  const exists = await query(`SELECT reference_code FROM applications WHERE id = $1 LIMIT 1`, [id]);
  if (!exists.rows[0]) return errorResponse('Application not found.', 404, 'NOT_FOUND');

  const { rows } = await query(
    `INSERT INTO application_notes (application_id, author_id, author_name, note_type, body)
     VALUES ($1, $2, $3, 'comment', $4)
     RETURNING *`,
    [id, user.id, user.full_name, text]
  );

  await logAudit({
    actor: user,
    action: 'application.comment_added',
    entityType: 'application',
    entityId: id,
    summary: `${user.full_name} added internal note on ${exists.rows[0].reference_code}`,
    req
  });

  return jsonResponse({ status: 'ok', note: rows[0] }, 201);
}
