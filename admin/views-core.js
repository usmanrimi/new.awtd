import {
  api, can, esc, fmtDate, fmtBytes, badgeClass, toast,
  openDrawer, closeDrawer, openModal, closeModal,
  fileToBase64, staffOptionsHtml, navigateTo, refreshNotifications
} from './admin.js?v=20261214';

function renderBarChart(items, emptyText) {
  if (!items || items.length === 0) {
    return `<div class="empty-state" style="padding:24px"><strong>No records yet</strong>${esc(emptyText)}</div>`;
  }
  const max = Math.max(...items.map((i) => Number(i.count || 0)), 1);
  return `<div class="bar-chart">${items.map((item) => {
    const pct = Math.max(4, Math.round((Number(item.count || 0) / max) * 100));
    const label = item.label || item.status || item.day || item.period;
    return `
      <div class="bar-row">
        <span class="bar-label" title="${esc(label)}">${esc(label)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <span class="bar-val">${esc(item.count)}</span>
      </div>`;
  }).join('')}</div>`;
}

/* ======================== 1. MAIN OVERVIEW ======================== */
export async function renderOverview(container, range = 'all') {
  const qs = range && range !== 'all' ? `?range=${encodeURIComponent(range)}` : '';
  const data = await api(`/api/admin/overview${qs}`);
  const k = data.kpis || {};

  const kpiCells = [
    k.totalApplications !== null ? { label: 'Total Applications', val: k.totalApplications, sub: `${k.pendingApplications} pending review` } : null,
    k.approvedApplications !== null ? { label: 'Approved / Rejected', val: `${k.approvedApplications} / ${k.rejectedApplications}`, sub: 'Completed decisions' } : null,
    k.newBlueprintRequests !== null ? { label: 'New Blueprint Requests', val: k.newBlueprintRequests, sub: 'Awaiting authorised review' } : null,
    k.unresolvedEnquiries !== null ? { label: 'Unresolved Enquiries', val: k.unresolvedEnquiries, sub: 'Open inbox conversations' } : null,
    { label: 'Unread Notifications', val: k.unreadNotifications, sub: 'Role-scoped alerts' },
    k.activeProgrammes !== null ? { label: 'Active & Planned Programmes', val: k.activeProgrammes, sub: 'AWTD portfolio' } : null,
    { label: 'My Open Tasks', val: k.myPendingTasks, sub: 'Assigned to your account' },
    { label: 'Recent Activity Events', val: (data.recentActivities || []).length, sub: 'Logged in audit trail' }
  ].filter(Boolean);

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <label style="font-size:12px;font-weight:700;color:var(--ink-muted)">Date Range:</label>
        <select id="overviewRange" class="control">
          <option value="all" ${range === 'all' ? 'selected' : ''}>All Time</option>
          <option value="7d" ${range === '7d' ? 'selected' : ''}>Last 7 Days</option>
          <option value="30d" ${range === '30d' ? 'selected' : ''}>Last 30 Days</option>
          <option value="90d" ${range === '90d' ? 'selected' : ''}>Last 90 Days</option>
        </select>
      </div>
      <div class="toolbar-group">
        ${can('applications.view') ? `<button type="button" class="btn-secondary btn-sm" data-jump="applications">Open Applications →</button>` : ''}
        ${can('blueprints.view') ? `<button type="button" class="btn-secondary btn-sm" data-jump="blueprints">Blueprint Requests →</button>` : ''}
        ${can('enquiries.view') ? `<button type="button" class="btn-secondary btn-sm" data-jump="enquiries">Enquiries Inbox →</button>` : ''}
      </div>
    </div>

    <div class="kpi-strip">
      ${kpiCells.map((c) => `
        <div class="kpi-cell">
          <span class="kpi-label">${esc(c.label)}</span>
          <span class="kpi-val">${esc(c.val)}</span>
          <span class="kpi-sub">${esc(c.sub)}</span>
        </div>`).join('')}
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h3>Applications by Status</h3></div>
        <div class="panel-body">${renderBarChart(data.charts?.applicationsByStatus, 'Live application statistics will appear once applicants submit through the website.')}</div>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Applications by Training Track</h3></div>
        <div class="panel-body">${renderBarChart(data.charts?.applicationsByTrack, 'Track demand distribution populates automatically from live submissions.')}</div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head">
        <h3>Recent Administrative Activities</h3>
        ${can('audit.view') ? `<button type="button" class="link-btn" data-jump="audit">View Full Audit Log →</button>` : ''}
      </div>
      <div class="table-wrap">
        ${(data.recentActivities || []).length === 0
          ? `<div class="empty-state"><strong>No administrative activity recorded yet</strong>Logins, decisions, uploads, and public form submissions appear here in real time.</div>`
          : `<table class="ledger">
              <thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Summary</th></tr></thead>
              <tbody>
                ${data.recentActivities.map((a) => `
                  <tr>
                    <td style="white-space:nowrap">${esc(fmtDate(a.created_at))}</td>
                    <td><span class="cell-primary">${esc(a.actor_name)}</span><span class="cell-sub">${esc(a.actor_role)}</span></td>
                    <td><span class="mono">${esc(a.action)}</span></td>
                    <td>${esc(a.summary)}</td>
                  </tr>`).join('')}
              </tbody>
            </table>`}
      </div>
    </div>
  `;

  document.getElementById('overviewRange').onchange = (e) => renderOverview(container, e.target.value);
  container.querySelectorAll('[data-jump]').forEach((b) => {
    b.onclick = () => navigateTo(b.getAttribute('data-jump'));
  });
}

/* ======================== 2. APPLICATION MANAGEMENT ======================== */
export async function renderApplications(container, filters = {}) {
  const qs = new URLSearchParams();
  if (filters.q) qs.set('q', filters.q);
  if (filters.status) qs.set('status', filters.status);
  if (filters.assignedTo) qs.set('assignedTo', filters.assignedTo);

  const data = await api(`/api/admin/applications?${qs.toString()}`);
  const apps = data.applications || [];
  const statuses = data.statuses || [];

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <input id="appSearch" class="control" placeholder="Search name, email, ref, track…" value="${esc(filters.q || '')}">
        <select id="appStatusFilter" class="control">
          <option value="">All Statuses</option>
          ${statuses.map((s) => `<option value="${esc(s)}" ${filters.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
        </select>
        <select id="appAssignFilter" class="control">
          <option value="">All Assignees</option>
          <option value="me" ${filters.assignedTo === 'me' ? 'selected' : ''}>Assigned to Me</option>
          <option value="unassigned" ${filters.assignedTo === 'unassigned' ? 'selected' : ''}>Unassigned</option>
        </select>
        <button type="button" id="appFilterApply" class="btn-secondary btn-sm">Filter</button>
      </div>
      <div class="toolbar-group">
        ${can('applications.export') ? `<a class="btn-ghost btn-sm" href="/api/admin/applications/export?${qs.toString()}">↓ Export CSV</a>` : ''}
        ${can('applications.manage') ? `<button type="button" id="newAppBtn" class="btn-primary btn-sm">+ Log Application</button>` : ''}
      </div>
    </div>

    <div class="panel">
      <div class="table-wrap">
        ${apps.length === 0
          ? `<div class="empty-state"><strong>No applications found</strong>Submissions from the public AWTD application forms appear here automatically.</div>`
          : `<table class="ledger">
              <thead><tr><th>Reference</th><th>Applicant</th><th>Training Track</th><th>Location</th><th>Status</th><th>Assigned To</th><th>Submitted</th><th></th></tr></thead>
              <tbody>
                ${apps.map((a) => `
                  <tr>
                    <td><span class="mono">${esc(a.reference_code)}</span></td>
                    <td><span class="cell-primary">${esc(a.applicant_name)}</span><span class="cell-sub">${esc(a.email)}</span></td>
                    <td><span class="cell-primary">${esc(a.training_track)}</span><span class="cell-sub">${esc(a.programme_title || a.source_form)}</span></td>
                    <td>${esc(a.location)}</td>
                    <td><span class="${badgeClass(a.status)}">${esc(a.status)}</span></td>
                    <td>${esc(a.assigned_name || 'Unassigned')}</td>
                    <td style="white-space:nowrap">${esc(fmtDate(a.created_at))}</td>
                    <td><button type="button" class="btn-ghost btn-sm" data-open-app="${esc(a.id)}">Review →</button></td>
                  </tr>`).join('')}
              </tbody>
            </table>`}
      </div>
    </div>
  `;

  const applyFilters = () => renderApplications(container, {
    q: document.getElementById('appSearch').value.trim(),
    status: document.getElementById('appStatusFilter').value,
    assignedTo: document.getElementById('appAssignFilter').value
  });

  document.getElementById('appFilterApply').onclick = applyFilters;
  document.getElementById('appSearch').onkeydown = (e) => { if (e.key === 'Enter') applyFilters(); };
  document.getElementById('appStatusFilter').onchange = applyFilters;
  document.getElementById('appAssignFilter').onchange = applyFilters;

  const newBtn = document.getElementById('newAppBtn');
  if (newBtn) {
    newBtn.onclick = () => openModal('Log Manual Application', `
      <form id="createAppForm">
        <div class="form-grid-2">
          <div class="field"><label>Applicant Name *</label><input name="applicantName" required></div>
          <div class="field"><label>Email *</label><input name="email" type="email" required></div>
        </div>
        <div class="form-grid-2">
          <div class="field"><label>Phone</label><input name="phone"></div>
          <div class="field"><label>Location</label><input name="location" value="Abuja, Nigeria"></div>
        </div>
        <div class="form-grid-2">
          <div class="field"><label>Training Track</label>
            <select name="trainingTrack">
              <option>Electrical & Solar PV</option>
              <option>Welding & Fabrication</option>
              <option>Electrical + Entrepreneurship</option>
              <option>Welding + Entrepreneurship</option>
              <option>Entrepreneurship Track Only</option>
            </select>
          </div>
          <div class="field"><label>Assign Staff</label><select name="assignedTo">${staffOptionsHtml()}</select></div>
        </div>
        <div class="field"><label>Qualifications / Background</label><textarea name="qualifications"></textarea></div>
        <div class="field"><label>Motivation / Notes</label><textarea name="motivation"></textarea></div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn-ghost" id="cancelAppModal">Cancel</button>
          <button type="submit" class="btn-primary">Create Application</button>
        </div>
      </form>
    `);
    const cancel = document.getElementById('cancelAppModal');
    if (cancel) cancel.onclick = closeModal;
    const f = document.getElementById('createAppForm');
    if (f) {
      f.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('/api/admin/applications', { method: 'POST', body: Object.fromEntries(new FormData(f).entries()) });
          closeModal();
          toast('Application logged.', 'success');
          applyFilters();
        } catch (err) { toast(err.message, 'error'); }
      };
    }
  }

  container.querySelectorAll('[data-open-app]').forEach((btn) => {
    btn.onclick = () => openApplicationDrawer(btn.getAttribute('data-open-app'), applyFilters);
  });
}

async function openApplicationDrawer(id, onUpdated) {
  const data = await api(`/api/admin/applications/${id}`);
  const a = data.application;
  const notes = data.notes || [];
  const canManage = can('applications.manage');

  openDrawer(`${a.reference_code} · Application`, a.applicant_name, `
    <div class="detail-section">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px">
        <span class="${badgeClass(a.status)}">${esc(a.status)}</span>
        <span style="font-size:12px;color:var(--ink-muted)">Submitted ${esc(fmtDate(a.created_at))}</span>
      </div>
      <dl class="meta-list">
        <div><dt>Email</dt><dd>${esc(a.email)}</dd></div>
        <div><dt>Phone</dt><dd>${esc(a.phone || '—')}</dd></div>
        <div><dt>Training Track</dt><dd>${esc(a.training_track || '—')}</dd></div>
        <div><dt>Location</dt><dd>${esc(a.location || '—')}</dd></div>
        <div><dt>Programme</dt><dd>${esc(a.programme_title || 'Unlinked')}</dd></div>
        <div><dt>Assigned Officer</dt><dd>${esc(a.assigned_name || 'Unassigned')}</dd></div>
      </dl>
    </div>

    <div class="detail-section">
      <h4>Motivation &amp; Background</h4>
      <p style="font-size:13px;color:var(--ink-2);white-space:pre-wrap">${esc(a.motivation || 'No motivation statement supplied.')}</p>
      ${a.qualifications ? `<h4 style="margin-top:12px">Qualifications</h4><p style="font-size:13px;color:var(--ink-2);white-space:pre-wrap">${esc(a.qualifications)}</p>` : ''}
    </div>

    ${canManage ? `
    <div class="detail-section">
      <h4>Review Decision &amp; Assignment</h4>
      <form id="appDecisionForm">
        <div class="form-grid-2">
          <div class="field"><label>Application Status</label>
            <select name="status">
              ${['New', 'Under Review', 'Shortlisted', 'Approved', 'Rejected', 'Withdrawn'].map((s) => `<option value="${s}" ${a.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Assign Staff Member</label>
            <select name="assignedTo">${staffOptionsHtml(a.assigned_to || '')}</select>
          </div>
        </div>
        <div class="field"><label>Decision / Screening Reason</label><input name="decisionReason" value="${esc(a.decision_reason || '')}" placeholder="Optional rationale for status change"></div>
        <label class="perm-check" style="margin-bottom:12px"><input type="checkbox" name="notifyApplicant" value="1"> Notify applicant via email if Shortlisted, Approved, or Rejected</label>
        <button type="submit" class="btn-primary btn-sm">Update Application</button>
      </form>
    </div>

    <div class="detail-section">
      <h4>Internal Comments</h4>
      <form id="appNoteForm" style="margin-bottom:12px">
        <div class="field"><textarea name="body" required placeholder="Add internal review note…"></textarea></div>
        <button type="submit" class="btn-secondary btn-sm">Add Comment</button>
      </form>
    </div>` : ''}

    <div class="detail-section">
      <h4>Application History (${notes.length})</h4>
      <div class="timeline">
        ${notes.length === 0 ? '<p style="font-size:12.5px;color:var(--ink-muted)">No history yet.</p>' : notes.map((n) => `
          <div class="timeline-item">
            <small>${esc(n.author_name)} · ${esc(fmtDate(n.created_at))} · ${esc(n.note_type)}</small>
            ${esc(n.body)}
          </div>`).join('')}
      </div>
    </div>
  `);

  if (canManage) {
    document.getElementById('appDecisionForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/api/admin/applications/${id}`, {
          method: 'PATCH',
          body: {
            status: fd.get('status'),
            assignedTo: fd.get('assignedTo'),
            decisionReason: fd.get('decisionReason'),
            notifyApplicant: fd.get('notifyApplicant') === '1'
          }
        });
        toast('Application updated.', 'success');
        refreshNotifications();
        openApplicationDrawer(id, onUpdated);
        onUpdated();
      } catch (err) { toast(err.message, 'error'); }
    };

    document.getElementById('appNoteForm').onsubmit = async (e) => {
      e.preventDefault();
      const body = new FormData(e.target).get('body');
      try {
        await api(`/api/admin/applications/${id}/notes`, { method: 'POST', body: { body } });
        toast('Internal comment added.', 'success');
        openApplicationDrawer(id, onUpdated);
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

/* ======================== 3. BLUEPRINT REQUESTS ======================== */
export async function renderBlueprints(container, filters = {}) {
  const qs = new URLSearchParams();
  if (filters.q) qs.set('q', filters.q);
  if (filters.status) qs.set('status', filters.status);

  const data = await api(`/api/admin/blueprints?${qs.toString()}`);
  const items = data.requests || [];
  const statuses = data.statuses || [];

  container.innerHTML = `
    <div class="alert alert--info">
      <strong>Governance Control Active:</strong> Confidential AWTD blueprints and working papers are never dispatched automatically. Every request requires authorised approval before a PDF can be sent to the requester.
    </div>
    <div class="toolbar">
      <div class="toolbar-group">
        <input id="bpSearch" class="control" placeholder="Search requester, org, document, ref…" value="${esc(filters.q || '')}">
        <select id="bpStatusFilter" class="control">
          <option value="">All Statuses</option>
          ${statuses.map((s) => `<option value="${esc(s)}" ${filters.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
        </select>
        <button type="button" id="bpFilterBtn" class="btn-secondary btn-sm">Filter</button>
      </div>
    </div>

    <div class="panel">
      <div class="table-wrap">
        ${items.length === 0
          ? `<div class="empty-state"><strong>No blueprint requests yet</strong>Document requests submitted through the public AWTD website appear here immediately.</div>`
          : `<table class="ledger">
              <thead><tr><th>Reference</th><th>Requester</th><th>Requested Document</th><th>Status</th><th>Attached PDF</th><th>Delivery</th><th>Requested</th><th></th></tr></thead>
              <tbody>
                ${items.map((b) => `
                  <tr>
                    <td><span class="mono">${esc(b.reference_code)}</span></td>
                    <td><span class="cell-primary">${esc(b.requester_name)}</span><span class="cell-sub">${esc(b.organisation || b.email)}</span></td>
                    <td><span class="cell-primary">${esc(b.requested_document)}</span><span class="cell-sub">${esc(b.stakeholder_pathway)}</span></td>
                    <td><span class="${badgeClass(b.status)}">${esc(b.status)}</span></td>
                    <td>${b.attached_document_filename ? `<span class="badge badge--blue">${esc(b.attached_document_filename)}</span>` : '<span style="color:var(--ink-muted)">None</span>'}</td>
                    <td>${b.sent_at ? `<span class="badge badge--green">Sent ${esc(fmtDate(b.sent_at))}</span>` : `<span class="badge badge--slate">${esc(b.delivery_status || 'pending')}</span>`}</td>
                    <td style="white-space:nowrap">${esc(fmtDate(b.created_at))}</td>
                    <td><button type="button" class="btn-ghost btn-sm" data-open-bp="${esc(b.id)}">Manage →</button></td>
                  </tr>`).join('')}
              </tbody>
            </table>`}
      </div>
    </div>
  `;

  const apply = () => renderBlueprints(container, {
    q: document.getElementById('bpSearch').value.trim(),
    status: document.getElementById('bpStatusFilter').value
  });
  document.getElementById('bpFilterBtn').onclick = apply;
  document.getElementById('bpStatusFilter').onchange = apply;
  document.getElementById('bpSearch').onkeydown = (e) => { if (e.key === 'Enter') apply(); };

  container.querySelectorAll('[data-open-bp]').forEach((btn) => {
    btn.onclick = () => openBlueprintDrawer(btn.getAttribute('data-open-bp'), apply);
  });
}

async function openBlueprintDrawer(id, onUpdated) {
  const [data, docsData] = await Promise.all([
    api(`/api/admin/blueprints/${id}`),
    can('documents.view') ? api('/api/admin/documents').catch(() => ({ documents: [] })) : Promise.resolve({ documents: [] })
  ]);
  const b = data.request;
  const history = data.history || [];
  const docs = docsData.documents || [];
  const isApproved = ['Approved', 'Sent', 'Completed'].includes(b.status);

  openDrawer(`${b.reference_code} · Blueprint Request`, b.requested_document, `
    <div class="detail-section">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <span class="${badgeClass(b.status)}">${esc(b.status)}</span>
        <span style="font-size:12px;color:var(--ink-muted)">Requested ${esc(fmtDate(b.created_at))}</span>
      </div>
      <dl class="meta-list">
        <div><dt>Requester</dt><dd>${esc(b.requester_name)}</dd></div>
        <div><dt>Organisation</dt><dd>${esc(b.organisation || '—')}</dd></div>
        <div><dt>Email</dt><dd>${esc(b.email)}</dd></div>
        <div><dt>Pathway</dt><dd>${esc(b.stakeholder_pathway)}</dd></div>
        <div><dt>Attached File</dt><dd>${esc(b.attached_document_filename || 'No document attached')}</dd></div>
        <div><dt>Delivery Status</dt><dd>${esc(b.delivery_status || 'pending')}${b.sent_at ? ` (${esc(fmtDate(b.sent_at))})` : ''}</dd></div>
      </dl>
      ${b.scope_message ? `<p style="margin-top:12px;font-size:13px;color:var(--ink-2);background:var(--canvas);padding:10px 12px;border-radius:8px">${esc(b.scope_message)}</p>` : ''}
    </div>

    ${can('blueprints.manage') ? `
    <div class="detail-section">
      <h4>1. Authorised Review &amp; Approval</h4>
      <form id="bpReviewForm">
        <div class="form-grid-2">
          <div class="field"><label>Status</label>
            <select name="status">
              ${['New', 'Under Review', 'Approved', 'Declined', 'Completed'].map((s) => `<option value="${s}" ${b.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Assign Staff</label><select name="assignedTo">${staffOptionsHtml(b.assigned_to || '')}</select></div>
        </div>
        <div class="field"><label>Attach Existing Repository Document</label>
          <select name="attachedDocumentId">
            <option value="">Select uploaded document…</option>
            ${docs.map((d) => `<option value="${esc(d.id)}" ${d.id === b.attached_document_id ? 'selected' : ''}>${esc(d.title)} (${esc(d.original_filename)})</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Review / Governance Note</label><input name="decisionNote" value="${esc(b.decision_note || '')}" placeholder="Approval note or reason for declining"></div>
        <button type="submit" class="btn-primary btn-sm">Save Review Decision</button>
      </form>
    </div>` : ''}

    ${can('documents.manage') ? `
    <div class="detail-section">
      <h4>2. Upload Requested PDF Directly</h4>
      <form id="bpUploadForm">
        <div class="form-grid-2">
          <div class="field"><label>Document Title</label><input name="title" value="${esc(b.requested_document)}" required></div>
          <div class="field"><label>PDF / Office File *</label><input name="file" type="file" accept=".pdf,.doc,.docx" required></div>
        </div>
        <button type="submit" class="btn-secondary btn-sm">Upload &amp; Attach to Request</button>
      </form>
    </div>` : ''}

    ${can('blueprints.send') ? `
    <div class="detail-section">
      <h4>3. Deliver Approved Document to Requester</h4>
      ${!isApproved
        ? `<div class="alert alert--warn">Approve this request first before sending the confidential document.</div>`
        : !b.attached_document_id
          ? `<div class="alert alert--warn">Attach or upload the approved PDF document above before sending.</div>`
          : `<form id="bpSendForm">
              <div class="field"><label>Email Subject</label><input name="subject" value="AWTD Approved Document Delivery — ${esc(b.requested_document)} (${esc(b.reference_code)})"></div>
              <div class="field"><label>Cover Message to ${esc(b.email)}</label><textarea name="message">Dear ${esc(b.requester_name)},\n\nYour request (${esc(b.reference_code)}) for "${esc(b.requested_document)}" has been reviewed and approved by AWTD. Please find the approved document attached.\n\nRegards,\nAfrica Workforce Training & Development (AWTD)</textarea></div>
              <button type="submit" class="btn-primary btn-sm">Send Approved Document via Email →</button>
            </form>`}
    </div>` : ''}

    <div class="detail-section">
      <h4>Request &amp; Delivery History</h4>
      <div class="timeline">
        ${history.map((h) => `<div class="timeline-item"><small>${esc(h.author_name)} · ${esc(fmtDate(h.created_at))} · ${esc(h.event_type)}</small>${esc(h.body)}</div>`).join('')}
      </div>
    </div>
  `);

  const reviewForm = document.getElementById('bpReviewForm');
  if (reviewForm) {
    reviewForm.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(reviewForm);
      try {
        await api(`/api/admin/blueprints/${id}`, {
          method: 'PATCH',
          body: {
            status: fd.get('status'),
            assignedTo: fd.get('assignedTo'),
            attachedDocumentId: fd.get('attachedDocumentId'),
            decisionNote: fd.get('decisionNote')
          }
        });
        toast('Blueprint request updated.', 'success');
        openBlueprintDrawer(id, onUpdated);
        onUpdated();
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  const uploadForm = document.getElementById('bpUploadForm');
  if (uploadForm) {
    uploadForm.onsubmit = async (e) => {
      e.preventDefault();
      const file = uploadForm.querySelector('input[type="file"]').files[0];
      if (!file) return;
      try {
        const base64Data = await fileToBase64(file);
        await api('/api/admin/documents', {
          method: 'POST',
          body: {
            title: uploadForm.querySelector('input[name="title"]').value.trim(),
            filename: file.name,
            mimeType: file.type || 'application/pdf',
            base64Data,
            folder: 'Blueprints',
            category: 'Blueprint Delivery',
            accessLevel: 'approved_external',
            linkedEntityType: 'blueprint_request',
            linkedEntityId: id
          }
        });
        toast('Document uploaded and attached.', 'success');
        openBlueprintDrawer(id, onUpdated);
        onUpdated();
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  const sendForm = document.getElementById('bpSendForm');
  if (sendForm) {
    sendForm.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(sendForm);
      try {
        const res = await api(`/api/admin/blueprints/${id}/send`, {
          method: 'POST',
          body: { subject: fd.get('subject'), message: fd.get('message') }
        });
        toast(res.emailResult?.status === 'sent' ? 'Blueprint emailed to requester!' : 'Blueprint marked Sent (configure Resend/SMTP env vars for live SMTP dispatch).', 'success');
        refreshNotifications();
        openBlueprintDrawer(id, onUpdated);
        onUpdated();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

/* ======================== 4. ENQUIRIES & COMMUNICATION CENTRE ======================== */
export async function renderEnquiries(container, filters = {}, selectedId = null) {
  const qs = new URLSearchParams();
  if (filters.q) qs.set('q', filters.q);
  if (filters.status) qs.set('status', filters.status);

  const data = await api(`/api/admin/enquiries?${qs.toString()}`);
  const enquiries = data.enquiries || [];
  const statuses = data.statuses || [];
  const activeId = selectedId && enquiries.some((e) => e.id === selectedId) ? selectedId : (enquiries[0]?.id || null);

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <input id="enqSearch" class="control" placeholder="Search sender, org, subject, ref…" value="${esc(filters.q || '')}">
        <select id="enqStatusFilter" class="control">
          <option value="">All Statuses</option>
          ${statuses.map((s) => `<option value="${esc(s)}" ${filters.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
        </select>
        <button type="button" id="enqFilterBtn" class="btn-secondary btn-sm">Filter</button>
      </div>
    </div>

    ${enquiries.length === 0
      ? `<div class="panel"><div class="empty-state"><strong>Inbox is clear</strong>Incoming enquiries, employer needs, and paper submissions from the public website appear here.</div></div>`
      : `<div class="inbox-split">
          <div class="inbox-list">
            ${enquiries.map((e) => `
              <button type="button" class="inbox-row ${e.id === activeId ? 'is-active' : ''}" data-select-enq="${esc(e.id)}">
                <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px">
                  <span class="mono">${esc(e.reference_code)}</span>
                  <span class="${badgeClass(e.status)}">${esc(e.status)}</span>
                </div>
                <strong style="display:block;font-size:13.5px;color:var(--ink)">${esc(e.sender_name)}</strong>
                <span style="display:block;font-size:12px;color:var(--blue);font-weight:600">${esc(e.subject)}</span>
                <span style="display:block;font-size:11.5px;color:var(--ink-muted);margin-top:3px">${esc(e.category)} · ${esc(fmtDate(e.created_at))}</span>
              </button>`).join('')}
          </div>
          <div id="enqThreadPane" class="inbox-thread"><div class="empty-state">Loading conversation…</div></div>
        </div>`}
  `;

  const apply = (nextId = activeId) => renderEnquiries(container, {
    q: document.getElementById('enqSearch').value.trim(),
    status: document.getElementById('enqStatusFilter').value
  }, nextId);

  document.getElementById('enqFilterBtn').onclick = () => apply(null);
  document.getElementById('enqStatusFilter').onchange = () => apply(null);
  document.getElementById('enqSearch').onkeydown = (e) => { if (e.key === 'Enter') apply(null); };

  container.querySelectorAll('[data-select-enq]').forEach((btn) => {
    btn.onclick = () => apply(btn.getAttribute('data-select-enq'));
  });

  if (activeId) {
    await loadEnquiryThread(activeId, () => apply(activeId));
  }
}

async function loadEnquiryThread(id, onRefresh) {
  const pane = document.getElementById('enqThreadPane');
  if (!pane) return;
  const [data, docsRes] = await Promise.all([
    api(`/api/admin/enquiries/${id}`),
    can('documents.view') ? api('/api/admin/documents').catch(() => ({ documents: [] })) : Promise.resolve({ documents: [] })
  ]);
  const e = data.enquiry;
  const msgs = data.messages || [];
  const docs = docsRes.documents || [];
  const canManage = can('enquiries.manage');

  pane.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid var(--line)">
      <div>
        <span class="mono">${esc(e.reference_code)} · ${esc(e.category)}</span>
        <h3 style="font-size:17px;margin:4px 0 2px">${esc(e.subject)}</h3>
        <span style="font-size:12.5px;color:var(--ink-muted)">${esc(e.sender_name)}${e.organisation ? ` (${esc(e.organisation)})` : ''} · ${esc(e.email)}${e.phone ? ` · ${esc(e.phone)}` : ''}</span>
      </div>
      ${canManage ? `
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <select id="enqStatusSel" class="control" style="width:auto;padding:6px 10px;font-size:12.5px">
          ${['New', 'Assigned', 'In Progress', 'Awaiting Response', 'Resolved'].map((s) => `<option value="${s}" ${e.status === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
        <select id="enqAssignSel" class="control" style="width:auto;padding:6px 10px;font-size:12.5px">
          ${staffOptionsHtml(e.assigned_to || '')}
        </select>
      </div>` : `<span class="${badgeClass(e.status)}">${esc(e.status)}</span>`}
    </div>

    <div style="display:flex;flex-direction:column;gap:10px;flex:1">
      ${msgs.map((m) => `
        <div class="msg-bubble ${m.direction === 'outbound_reply' ? 'msg-bubble--outbound' : m.direction === 'internal_note' ? 'msg-bubble--note' : ''}">
          <div class="msg-meta">
            <strong>${esc(m.author_name)} · ${m.direction === 'outbound_reply' ? 'Email Reply' : m.direction === 'internal_note' ? 'Internal Staff Note' : 'Inbound Message'}</strong>
            <span>${esc(fmtDate(m.created_at))}${m.email_status ? ` · Email: ${esc(m.email_status)}` : ''}</span>
          </div>
          <div style="white-space:pre-wrap;font-size:13px;color:var(--ink)">${esc(m.body)}</div>
          ${m.attachment_filename ? `<div style="margin-top:8px"><span class="badge badge--blue">📎 ${esc(m.attachment_filename)}</span></div>` : ''}
        </div>`).join('')}
    </div>

    ${canManage ? `
    <form id="enqReplyForm" style="border-top:1px solid var(--line);padding-top:14px">
      <div class="form-grid-2">
        <div class="field"><label>Response Mode</label>
          <select name="direction">
            <option value="outbound_reply">Reply to ${esc(e.email)} (Email + Thread)</option>
            <option value="internal_note">Internal Staff Note (Private)</option>
          </select>
        </div>
        <div class="field"><label>Attach Document (Optional)</label>
          <select name="attachmentDocumentId">
            <option value="">None</option>
            ${docs.map((d) => `<option value="${esc(d.id)}">${esc(d.title)} (${esc(d.original_filename)})</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="field"><textarea name="body" required placeholder="Write your reply or internal staff note…"></textarea></div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <label class="perm-check"><input type="checkbox" name="markResolved" value="1"> Mark conversation as Resolved after sending</label>
        <button type="submit" class="btn-primary btn-sm">Send / Save Message →</button>
      </div>
    </form>` : ''}
  `;

  if (canManage) {
    document.getElementById('enqStatusSel').onchange = async (ev) => {
      await api(`/api/admin/enquiries/${id}`, { method: 'PATCH', body: { status: ev.target.value } });
      toast('Enquiry status updated.', 'success');
      onRefresh();
    };
    document.getElementById('enqAssignSel').onchange = async (ev) => {
      await api(`/api/admin/enquiries/${id}`, { method: 'PATCH', body: { assignedTo: ev.target.value } });
      toast('Enquiry assignment updated.', 'success');
      onRefresh();
    };
    document.getElementById('enqReplyForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      try {
        const res = await api(`/api/admin/enquiries/${id}/messages`, {
          method: 'POST',
          body: {
            direction: fd.get('direction'),
            attachmentDocumentId: fd.get('attachmentDocumentId'),
            body: fd.get('body'),
            markResolved: fd.get('markResolved') === '1'
          }
        });
        toast(fd.get('direction') === 'internal_note' ? 'Internal note saved.' : `Reply recorded (${res.emailResult?.status || 'saved'}).`, 'success');
        onRefresh();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}
