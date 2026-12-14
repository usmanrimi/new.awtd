import { query } from '../db.mjs';
import { logAudit, notifyUser, notifyUsersByPermission } from '../audit.mjs';
import { readPrivateDocument } from '../storage.mjs';
import { sendEmail } from '../email.mjs';
import { jsonResponse, errorResponse, readJsonBody, cleanText, isValidUuid } from '../http.mjs';

const VALID_STATUSES = ['New', 'Under Review', 'Approved', 'Sent', 'Declined', 'Completed'];

export async function handleListBlueprints(req, user, url) {
  const q = cleanText(url.searchParams.get('q'), 120);
  const status = cleanText(url.searchParams.get('status'), 40);
  const clauses = [];
  const params = [];

  if (q) {
    params.push(`%${q}%`);
    clauses.push(`(b.requester_name ILIKE $${params.length} OR b.email ILIKE $${params.length} OR b.organisation ILIKE $${params.length} OR b.requested_document ILIKE $${params.length} OR b.reference_code ILIKE $${params.length})`);
  }
  if (status && VALID_STATUSES.includes(status)) {
    params.push(status);
    clauses.push(`b.status = $${params.length}`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT b.*,
            u.full_name AS assigned_name,
            r.full_name AS reviewer_name,
            s.full_name AS sent_by_name,
            d.title AS attached_document_title,
            d.original_filename AS attached_document_filename
     FROM blueprint_requests b
     LEFT JOIN staff_users u ON u.id = b.assigned_to
     LEFT JOIN staff_users r ON r.id = b.reviewed_by
     LEFT JOIN staff_users s ON s.id = b.sent_by
     LEFT JOIN documents d ON d.id = b.attached_document_id
     ${where}
     ORDER BY b.created_at DESC
     LIMIT 200`,
    params
  );

  return jsonResponse({ requests: rows, statuses: VALID_STATUSES });
}

export async function handleGetBlueprint(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid blueprint request ID.', 400);
  const { rows } = await query(
    `SELECT b.*,
            u.full_name AS assigned_name,
            r.full_name AS reviewer_name,
            s.full_name AS sent_by_name,
            d.title AS attached_document_title,
            d.original_filename AS attached_document_filename,
            d.size_bytes AS attached_document_size
     FROM blueprint_requests b
     LEFT JOIN staff_users u ON u.id = b.assigned_to
     LEFT JOIN staff_users r ON r.id = b.reviewed_by
     LEFT JOIN staff_users s ON s.id = b.sent_by
     LEFT JOIN documents d ON d.id = b.attached_document_id
     WHERE b.id = $1 LIMIT 1`,
    [id]
  );
  if (!rows[0]) return errorResponse('Blueprint request not found.', 404, 'NOT_FOUND');

  const history = await query(
    `SELECT * FROM blueprint_history WHERE request_id = $1 ORDER BY created_at DESC`,
    [id]
  );

  return jsonResponse({ request: rows[0], history: history.rows });
}

export async function handleUpdateBlueprint(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid blueprint request ID.', 400);
  const existingRes = await query(`SELECT * FROM blueprint_requests WHERE id = $1 LIMIT 1`, [id]);
  const existing = existingRes.rows[0];
  if (!existing) return errorResponse('Blueprint request not found.', 404, 'NOT_FOUND');

  const body = await readJsonBody(req);
  const nextStatus = body.status ? cleanText(body.status, 40) : existing.status;
  if (!VALID_STATUSES.includes(nextStatus)) {
    return errorResponse(`Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}`, 400);
  }
  if (nextStatus === 'Sent' && existing.status !== 'Sent') {
    return errorResponse('Use the authorised Send Document action to deliver an approved blueprint.', 400, 'USE_SEND_ACTION');
  }

  const nextAssigned =
    body.assignedTo === '' || body.assignedTo === null
      ? null
      : isValidUuid(body.assignedTo)
        ? body.assignedTo
        : existing.assigned_to;

  const nextDocId =
    body.attachedDocumentId === '' || body.attachedDocumentId === null
      ? null
      : isValidUuid(body.attachedDocumentId)
        ? body.attachedDocumentId
        : existing.attached_document_id;

  const decisionNote = body.decisionNote !== undefined ? cleanText(body.decisionNote, 2000) : existing.decision_note;
  const isDecision = nextStatus !== existing.status && ['Approved', 'Declined', 'Completed'].includes(nextStatus);

  const { rows } = await query(
    `UPDATE blueprint_requests
     SET status = $1,
         assigned_to = $2,
         attached_document_id = $3,
         decision_note = $4,
         reviewed_by = CASE WHEN $5::boolean THEN $6 ELSE reviewed_by END,
         reviewed_at = CASE WHEN $5::boolean THEN NOW() ELSE reviewed_at END,
         updated_at = NOW()
     WHERE id = $7
     RETURNING *`,
    [nextStatus, nextAssigned, nextDocId, decisionNote, isDecision, user.id, id]
  );

  const updated = rows[0];

  if (nextStatus !== existing.status) {
    await query(
      `INSERT INTO blueprint_history (request_id, author_id, author_name, event_type, body)
       VALUES ($1, $2, $3, 'status_change', $4)`,
      [id, user.id, user.full_name, `Status updated from ${existing.status} to ${nextStatus}${decisionNote ? ` — ${decisionNote}` : ''}.`]
    );
  } else if (nextDocId && nextDocId !== existing.attached_document_id) {
    await query(
      `INSERT INTO blueprint_history (request_id, author_id, author_name, event_type, body)
       VALUES ($1, $2, $3, 'document_attached', $4)`,
      [id, user.id, user.full_name, 'Attached approved document file to blueprint request.']
    );
  }

  if (nextAssigned && nextAssigned !== existing.assigned_to) {
    await notifyUser(nextAssigned, {
      category: 'assignment',
      title: `Blueprint Request Assigned (${updated.reference_code})`,
      body: `${user.full_name} assigned ${updated.requester_name}'s request for "${updated.requested_document}" to you.`,
      entityType: 'blueprint_request',
      entityId: id
    });
  }

  await logAudit({
    actor: user,
    action: isDecision ? `blueprint.${nextStatus.toLowerCase()}` : 'blueprint.updated',
    entityType: 'blueprint_request',
    entityId: id,
    summary: `${user.full_name} updated blueprint request ${updated.reference_code} (${existing.status} → ${nextStatus})`,
    details: { referenceCode: updated.reference_code, status: nextStatus, attachedDocumentId: nextDocId },
    req
  });

  return jsonResponse({ status: 'ok', request: updated });
}

export async function handleSendBlueprintDocument(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid blueprint request ID.', 400);
  const existingRes = await query(`SELECT * FROM blueprint_requests WHERE id = $1 LIMIT 1`, [id]);
  const requestRow = existingRes.rows[0];
  if (!requestRow) return errorResponse('Blueprint request not found.', 404, 'NOT_FOUND');

  // Critical governance guard: never send confidential documents without prior authorised approval
  if (!['Approved', 'Sent', 'Completed'].includes(requestRow.status)) {
    return errorResponse(
      'Authorised approval is required before sending confidential AWTD documents. Approve the request first.',
      403,
      'APPROVAL_REQUIRED'
    );
  }

  const body = await readJsonBody(req);
  const docId = isValidUuid(body.documentId) ? body.documentId : requestRow.attached_document_id;
  if (!docId) {
    return errorResponse('Attach or upload the approved PDF/document before sending.', 400, 'DOCUMENT_REQUIRED');
  }

  const docRes = await query(`SELECT * FROM documents WHERE id = $1 LIMIT 1`, [docId]);
  const docRow = docRes.rows[0];
  if (!docRow) {
    return errorResponse('Attached document not found.', 404, 'DOCUMENT_NOT_FOUND');
  }

  const fileBuffer = await readPrivateDocument(docRow);
  if (!fileBuffer) {
    return errorResponse('Unable to read the private document file from storage.', 500, 'STORAGE_READ_ERROR');
  }

  const subject = cleanText(body.subject, 240) || `AWTD Approved Document Delivery — ${requestRow.requested_document} (${requestRow.reference_code})`;
  const messageBody =
    cleanText(body.message, 4000) ||
    `Dear ${requestRow.requester_name},\n\nYour request (${requestRow.reference_code}) for "${requestRow.requested_document}" has been reviewed and approved by Africa Workforce Training & Development (AWTD).\n\nPlease find the approved document attached to this email.\n\nRegards,\n${user.full_name}\nAfrica Workforce Training & Development (AWTD)`;

  const emailResult = await sendEmail({
    to: requestRow.email,
    subject,
    text: messageBody,
    attachments: [
      {
        filename: docRow.original_filename || `${docRow.title}.pdf`,
        content: fileBuffer,
        contentType: docRow.mime_type || 'application/pdf'
      }
    ]
  });

  const deliveryStatus = emailResult.status; // 'sent' | 'not_configured' | 'failed'
  const nextStatus = deliveryStatus === 'failed' ? requestRow.status : 'Sent';

  const { rows: updatedRows } = await query(
    `UPDATE blueprint_requests
     SET attached_document_id = $1,
         status = $2,
         sent_at = CASE WHEN $3 <> 'failed' THEN NOW() ELSE sent_at END,
         sent_by = CASE WHEN $3 <> 'failed' THEN $4 ELSE sent_by END,
         delivery_status = $3,
         delivery_recipient = $5,
         updated_at = NOW()
     WHERE id = $6
     RETURNING *`,
    [docId, nextStatus, deliveryStatus, user.id, requestRow.email, id]
  );

  await query(
    `INSERT INTO blueprint_history (request_id, author_id, author_name, event_type, body)
     VALUES ($1, $2, $3, 'document_sent', $4)`,
    [
      id,
      user.id,
      user.full_name,
      `Dispatched "${docRow.title}" (${docRow.original_filename}) to ${requestRow.email}. Email delivery status: ${deliveryStatus}${emailResult.note ? ` — ${emailResult.note}` : ''}${emailResult.error ? ` — ${emailResult.error}` : ''}`
    ]
  );

  await notifyUsersByPermission('blueprints.view', {
    category: 'blueprint_delivery',
    title: `Blueprint Dispatched (${requestRow.reference_code})`,
    body: `${user.full_name} dispatched "${docRow.title}" to ${requestRow.requester_name} (${deliveryStatus}).`,
    entityType: 'blueprint_request',
    entityId: id,
    excludeUserId: user.id
  });

  await logAudit({
    actor: user,
    action: 'blueprint.document_sent',
    entityType: 'blueprint_request',
    entityId: id,
    summary: `${user.full_name} sent "${docRow.title}" for ${requestRow.reference_code} to ${requestRow.email} (${deliveryStatus})`,
    details: { referenceCode: requestRow.reference_code, documentId: docId, recipient: requestRow.email, emailResult },
    req
  });

  return jsonResponse({
    status: 'ok',
    request: updatedRows[0],
    emailResult
  });
}
