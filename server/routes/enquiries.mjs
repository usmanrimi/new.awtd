import { query } from '../db.mjs';
import { logAudit, notifyUser, notifyUsersByPermission } from '../audit.mjs';
import { readPrivateDocument } from '../storage.mjs';
import { sendEmail } from '../email.mjs';
import { jsonResponse, errorResponse, readJsonBody, cleanText, isValidUuid } from '../http.mjs';

const VALID_STATUSES = ['New', 'Assigned', 'In Progress', 'Awaiting Response', 'Resolved'];

export async function handleListEnquiries(req, user, url) {
  const q = cleanText(url.searchParams.get('q'), 120);
  const status = cleanText(url.searchParams.get('status'), 40);
  const category = cleanText(url.searchParams.get('category'), 120);
  const assignedTo = cleanText(url.searchParams.get('assignedTo'), 60);

  const clauses = [];
  const params = [];

  if (q) {
    params.push(`%${q}%`);
    clauses.push(`(e.sender_name ILIKE $${params.length} OR e.email ILIKE $${params.length} OR e.organisation ILIKE $${params.length} OR e.subject ILIKE $${params.length} OR e.message ILIKE $${params.length} OR e.reference_code ILIKE $${params.length})`);
  }
  if (status && VALID_STATUSES.includes(status)) {
    params.push(status);
    clauses.push(`e.status = $${params.length}`);
  }
  if (category) {
    params.push(category);
    clauses.push(`e.category = $${params.length}`);
  }
  if (assignedTo === 'me') {
    params.push(user.id);
    clauses.push(`e.assigned_to = $${params.length}`);
  } else if (assignedTo === 'unassigned') {
    clauses.push('e.assigned_to IS NULL');
  } else if (isValidUuid(assignedTo)) {
    params.push(assignedTo);
    clauses.push(`e.assigned_to = $${params.length}`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT e.*,
            u.full_name AS assigned_name,
            (SELECT COUNT(*)::int FROM enquiry_messages m WHERE m.enquiry_id = e.id) AS message_count
     FROM enquiries e
     LEFT JOIN staff_users u ON u.id = e.assigned_to
     ${where}
     ORDER BY e.created_at DESC
     LIMIT 200`,
    params
  );

  return jsonResponse({ enquiries: rows, statuses: VALID_STATUSES });
}

export async function handleGetEnquiry(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid enquiry ID.', 400);
  const { rows } = await query(
    `SELECT e.*, u.full_name AS assigned_name
     FROM enquiries e
     LEFT JOIN staff_users u ON u.id = e.assigned_to
     WHERE e.id = $1 LIMIT 1`,
    [id]
  );
  if (!rows[0]) return errorResponse('Enquiry not found.', 404, 'NOT_FOUND');

  const messages = await query(
    `SELECT m.*, d.title AS attachment_title, d.original_filename AS attachment_filename
     FROM enquiry_messages m
     LEFT JOIN documents d ON d.id = m.attachment_document_id
     WHERE m.enquiry_id = $1
     ORDER BY m.created_at ASC`,
    [id]
  );

  return jsonResponse({ enquiry: rows[0], messages: messages.rows });
}

export async function handleUpdateEnquiry(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid enquiry ID.', 400);
  const existingRes = await query(`SELECT * FROM enquiries WHERE id = $1 LIMIT 1`, [id]);
  const existing = existingRes.rows[0];
  if (!existing) return errorResponse('Enquiry not found.', 404, 'NOT_FOUND');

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

  const finalStatus = nextAssigned && nextStatus === 'New' && !body.status ? 'Assigned' : nextStatus;

  const { rows } = await query(
    `UPDATE enquiries
     SET status = $1,
         assigned_to = $2,
         resolved_at = CASE WHEN $1 = 'Resolved' AND resolved_at IS NULL THEN NOW() WHEN $1 <> 'Resolved' THEN NULL ELSE resolved_at END,
         updated_at = NOW()
     WHERE id = $3
     RETURNING *`,
    [finalStatus, nextAssigned, id]
  );

  if (nextAssigned && nextAssigned !== existing.assigned_to) {
    await notifyUser(nextAssigned, {
      category: 'assignment',
      title: `Enquiry Assigned (${existing.reference_code})`,
      body: `${user.full_name} assigned ${existing.sender_name}'s enquiry ("${existing.subject}") to you.`,
      entityType: 'enquiry',
      entityId: id
    });
  }

  await logAudit({
    actor: user,
    action: 'enquiry.updated',
    entityType: 'enquiry',
    entityId: id,
    summary: `${user.full_name} updated enquiry ${existing.reference_code} (${existing.status} → ${finalStatus})`,
    details: { referenceCode: existing.reference_code, status: finalStatus, assignedTo: nextAssigned },
    req
  });

  return jsonResponse({ status: 'ok', enquiry: rows[0] });
}

export async function handlePostEnquiryMessage(req, user, id) {
  if (!isValidUuid(id)) return errorResponse('Invalid enquiry ID.', 400);
  const existingRes = await query(`SELECT * FROM enquiries WHERE id = $1 LIMIT 1`, [id]);
  const enquiry = existingRes.rows[0];
  if (!enquiry) return errorResponse('Enquiry not found.', 404, 'NOT_FOUND');

  const body = await readJsonBody(req);
  const direction = body.direction === 'internal_note' ? 'internal_note' : 'outbound_reply';
  const text = cleanText(body.body, 6000);
  if (!text) return errorResponse('Message content is required.', 400);

  const subject = cleanText(body.subject, 240) || `Re: ${enquiry.subject} (${enquiry.reference_code})`;
  const attachmentDocId = isValidUuid(body.attachmentDocumentId) ? body.attachmentDocumentId : null;

  let emailResult = null;
  let emailStatus = '';

  if (direction === 'outbound_reply') {
    const attachments = [];
    if (attachmentDocId) {
      const docRes = await query(`SELECT * FROM documents WHERE id = $1 LIMIT 1`, [attachmentDocId]);
      const docRow = docRes.rows[0];
      if (docRow) {
        const buf = await readPrivateDocument(docRow);
        if (buf) {
          attachments.push({
            filename: docRow.original_filename || `${docRow.title}.pdf`,
            content: buf,
            contentType: docRow.mime_type || 'application/octet-stream'
          });
        }
      }
    }

    emailResult = await sendEmail({
      to: enquiry.email,
      subject,
      text,
      attachments
    });
    emailStatus = emailResult.status;

    const nextStatus = body.markResolved ? 'Resolved' : (enquiry.status === 'New' || enquiry.status === 'Assigned' ? 'Awaiting Response' : enquiry.status);
    await query(
      `UPDATE enquiries
       SET status = $1,
           first_replied_at = COALESCE(first_replied_at, NOW()),
           resolved_at = CASE WHEN $1 = 'Resolved' THEN COALESCE(resolved_at, NOW()) ELSE resolved_at END,
           updated_at = NOW()
       WHERE id = $2`,
      [nextStatus, id]
    );

    await notifyUsersByPermission('enquiries.view', {
      category: 'message',
      title: `Reply Sent on ${enquiry.reference_code}`,
      body: `${user.full_name} replied to ${enquiry.sender_name} (${emailStatus}).`,
      entityType: 'enquiry',
      entityId: id,
      excludeUserId: user.id
    });
  }

  const { rows } = await query(
    `INSERT INTO enquiry_messages (enquiry_id, author_id, author_name, direction, subject, body, attachment_document_id, email_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [id, user.id, user.full_name, direction, subject, text, attachmentDocId, emailStatus]
  );

  await logAudit({
    actor: user,
    action: direction === 'outbound_reply' ? 'enquiry.replied' : 'enquiry.note_added',
    entityType: 'enquiry',
    entityId: id,
    summary: `${user.full_name} ${direction === 'outbound_reply' ? `sent reply to ${enquiry.email}` : 'added internal note'} on ${enquiry.reference_code}`,
    details: { referenceCode: enquiry.reference_code, direction, emailStatus },
    req
  });

  return jsonResponse({ status: 'ok', message: rows[0], emailResult }, 201);
}
