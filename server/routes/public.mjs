import { query, isDatabaseConfigured, makeReferenceCode } from '../db.mjs';
import { jsonResponse, errorResponse, readJsonBody, cleanText, isValidEmail } from '../http.mjs';
import { logAudit, notifyUsersByPermission } from '../audit.mjs';
import { sendEmail, getEmailProviderStatus } from '../email.mjs';
import { getStorageStatus } from '../storage.mjs';

export async function handlePublicHealth() {
  let dbConnected = false;
  let initialized = false;
  if (isDatabaseConfigured()) {
    try {
      const { rows } = await query(`SELECT COUNT(*)::int AS cnt FROM staff_users`);
      dbConnected = true;
      initialized = rows[0].cnt > 0;
    } catch {
      dbConnected = false;
    }
  }
  return jsonResponse({
    status: 'ok',
    dbConfigured: isDatabaseConfigured(),
    dbConnected,
    initialized,
    storage: getStorageStatus(),
    email: getEmailProviderStatus()
  });
}

async function getSetting(key) {
  try {
    const { rows } = await query(`SELECT value FROM system_settings WHERE key = $1 LIMIT 1`, [key]);
    return rows[0]?.value || {};
  } catch {
    return {};
  }
}

export async function handlePublicSubmit(req) {
  if (!isDatabaseConfigured()) {
    return errorResponse('Portal database is not yet configured.', 503, 'DB_NOT_CONFIGURED');
  }

  const body = await readJsonBody(req);
  const rawFormType = cleanText(body.formType || body.type || 'enquiry', 60).toLowerCase();
  const email = cleanText(body.email, 200).toLowerCase();
  const name = cleanText(body.fullName || body.name || body.contactName || body.authorName, 180);

  if (!name) {
    return errorResponse('Please provide your full name.', 400, 'VALIDATION_ERROR');
  }
  if (!isValidEmail(email)) {
    return errorResponse('Please provide a valid email address.', 400, 'VALIDATION_ERROR');
  }

  const organisation = cleanText(body.organisation || body.company || body.institution, 200);
  const phone = cleanText(body.phone, 60);
  const role = cleanText(body.role || body.stakeholderPathway, 160);
  const requestedDoc = cleanText(body.requestedDocument || body.doc, 220);
  const message = cleanText(body.message || body.needs || body.ventureConcept || body.abstract, 6000);
  const track = cleanText(body.tradeTrack || body.sector || body.field, 180);
  const location = cleanText(body.location || 'Abuja, Nigeria', 180);
  const pageUrl = cleanText(body.pageUrl, 400);

  const emailCfg = await getSetting('email_config');
  const notifyPrefs = await getSetting('notification_prefs');

  // 1. Route Blueprint / Document Release Requests -> blueprint_requests
  const isBlueprintRequest =
    rawFormType === 'blueprint_request' ||
    rawFormType === 'blueprint' ||
    Boolean(requestedDoc) ||
    role.toLowerCase().includes('brief') ||
    role.toLowerCase().includes('position paper') ||
    role.toLowerCase().includes('blueprint');

  if (isBlueprintRequest) {
    const refCode = makeReferenceCode('BPR');
    const docName = requestedDoc || (message.match(/["“]([^"”]+)["”]/)?.[1]) || 'The AWTD Blueprint';
    const { rows } = await query(
      `INSERT INTO blueprint_requests
         (reference_code, requester_name, organisation, email, phone, stakeholder_pathway, requested_document, scope_message, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'New')
       RETURNING *`,
      [refCode, name, organisation, email, phone, role || 'Brief / Position Paper Request', docName, message]
    );
    const created = rows[0];

    await query(
      `INSERT INTO blueprint_history (request_id, author_name, event_type, body)
       VALUES ($1, $2, 'submitted', $3)`,
      [created.id, name, `Submitted public request for "${docName}" via ${pageUrl || 'AWTD website'}.`]
    );

    if (notifyPrefs.notifyOnBlueprintRequest !== false) {
      await notifyUsersByPermission('blueprints.view', {
        category: 'blueprint',
        title: `New Blueprint Request (${refCode})`,
        body: `${name}${organisation ? ` (${organisation})` : ''} requested "${docName}".`,
        entityType: 'blueprint_request',
        entityId: created.id
      });
    }

    await logAudit({
      action: 'blueprint.requested',
      entityType: 'blueprint_request',
      entityId: created.id,
      summary: `Public blueprint request ${refCode} received from ${name} (${email}) for ${docName}`,
      details: { referenceCode: refCode, requestedDocument: docName, organisation },
      req
    });

    return jsonResponse({
      status: 'ok',
      recordType: 'blueprint_request',
      referenceCode: refCode,
      id: created.id,
      message: `Thank you. Your document request (${refCode}) has been logged for authorised AWTD review.`
    }, 201);
  }

  // 2. Route Programme / Entrepreneurship Applications -> applications
  const isApplication =
    rawFormType === 'application' ||
    rawFormType === 'entrepreneurship' ||
    rawFormType === 'entrepreneurship application' ||
    rawFormType === 'pilot_application';

  if (isApplication) {
    const appSettings = await getSetting('application_settings');
    if (appSettings.intakeOpen === false) {
      return errorResponse('Applications are currently paused by AWTD administration.', 403, 'INTAKE_CLOSED');
    }

    const refCode = makeReferenceCode('APP');
    const progCode = rawFormType.includes('entrepreneurship') ? 'AWTD-ENT-2027' : 'AWTD-ABJ-2027';
    const progRes = await query(`SELECT id FROM programmes WHERE code = $1 LIMIT 1`, [progCode]);
    const programmeId = progRes.rows[0]?.id || null;

    const { rows } = await query(
      `INSERT INTO applications
         (reference_code, source_form, applicant_name, email, phone, organisation, location, training_track, programme_id, qualifications, motivation, metadata, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, 'New')
       RETURNING *`,
      [
        refCode,
        rawFormType.includes('entrepreneurship') ? 'entrepreneurship' : 'pilot',
        name,
        email,
        phone,
        organisation,
        location,
        track || 'Electrical & Solar PV',
        programmeId,
        cleanText(body.qualifications, 2000),
        message,
        JSON.stringify({ pageUrl, submittedRole: role })
      ]
    );
    const created = rows[0];

    await query(
      `INSERT INTO application_notes (application_id, author_name, note_type, body)
       VALUES ($1, $2, 'comment', $3)`,
      [created.id, 'System', `Application submitted via public website (${created.source_form}).`]
    );

    if (notifyPrefs.notifyOnNewApplication !== false) {
      await notifyUsersByPermission('applications.view', {
        category: 'application',
        title: `New Application (${refCode})`,
        body: `${name} applied for ${created.training_track}.`,
        entityType: 'application',
        entityId: created.id
      });
    }

    let confirmationEmail = null;
    if (emailCfg.sendApplicantConfirmation !== false) {
      confirmationEmail = await sendEmail({
        to: email,
        subject: `AWTD Application Received — ${refCode}`,
        text: `Dear ${name},\n\nThank you for submitting your application to Africa Workforce Training & Development (AWTD).\n\nReference Code: ${refCode}\nSelected Track: ${created.training_track}\nStatus: New (Queued for Review)\n\nOur programme team will review your submission and follow up regarding next steps.\n\nRegards,\nAfrica Workforce Training & Development (AWTD)`
      });
    }

    await logAudit({
      action: 'application.submitted',
      entityType: 'application',
      entityId: created.id,
      summary: `Public application ${refCode} received from ${name} (${created.training_track})`,
      details: { referenceCode: refCode, track: created.training_track, emailStatus: confirmationEmail?.status || 'skipped' },
      req
    });

    return jsonResponse({
      status: 'ok',
      recordType: 'application',
      referenceCode: refCode,
      id: created.id,
      message: `Thank you. Your application (${refCode}) has been received by the AWTD Programme Office.`
    }, 201);
  }

  // 3. Route General Enquiries, Employer Training Needs & Academic Paper Submissions -> enquiries
  const refCode = makeReferenceCode('ENQ');
  const sourceForm =
    rawFormType.includes('employer') ? 'employers'
      : rawFormType.includes('article') || rawFormType.includes('paper') ? 'academic_paper'
        : 'get_involved';

  const category =
    sourceForm === 'employers' ? 'Employer Training Need'
      : sourceForm === 'academic_paper' ? 'Academic Paper Submission'
        : (role || 'General Enquiry');

  const subject = cleanText(
    body.title ||
      (sourceForm === 'employers' ? `Employer Training Need — ${track || organisation || name}` : `${category} — ${organisation || name}`),
    240
  );

  const { rows } = await query(
    `INSERT INTO enquiries
       (reference_code, source_form, sender_name, organisation, email, phone, category, location, subject, message, metadata, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, 'New')
     RETURNING *`,
    [
      refCode,
      sourceForm,
      name,
      organisation,
      email,
      phone,
      category,
      location,
      subject,
      message || `Submitted enquiry regarding ${category}.`,
      JSON.stringify({
        pageUrl,
        sector: track,
        publicationState: cleanText(body.publicationState, 120)
      })
    ]
  );
  const created = rows[0];

  await query(
    `INSERT INTO enquiry_messages (enquiry_id, author_name, direction, subject, body)
     VALUES ($1, $2, 'inbound', $3, $4)`,
    [created.id, name, subject, created.message]
  );

  if (notifyPrefs.notifyOnNewEnquiry !== false) {
    await notifyUsersByPermission('enquiries.view', {
      category: 'enquiry',
      title: `New ${category} (${refCode})`,
      body: `${name}${organisation ? ` · ${organisation}` : ''}: ${subject}`,
      entityType: 'enquiry',
      entityId: created.id
    });
  }

  await logAudit({
    action: 'enquiry.submitted',
    entityType: 'enquiry',
    entityId: created.id,
    summary: `Public enquiry ${refCode} (${category}) received from ${name} (${email})`,
    details: { referenceCode: refCode, sourceForm, category },
    req
  });

  return jsonResponse({
    status: 'ok',
    recordType: 'enquiry',
    referenceCode: refCode,
    id: created.id,
    message: `Thank you for contacting AWTD. Your reference number is ${refCode}.`
  }, 201);
}
