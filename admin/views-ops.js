import {
  state, api, can, esc, fmtDate, fmtBytes, badgeClass, toast,
  openDrawer, openModal, closeModal, fileToBase64, staffOptionsHtml,
  loadStaffDirectory, refreshNotifications
} from './admin.js?v=20261214';

function barChartHtml(items, emptyMsg) {
  if (!items || items.length === 0) {
    return `<div class="empty-state" style="padding:20px"><strong>No data yet</strong>${esc(emptyMsg)}</div>`;
  }
  const max = Math.max(...items.map((i) => Number(i.count || 0)), 1);
  return `<div class="bar-chart">${items.map((i) => {
    const label = i.label || i.status || i.period;
    const pct = Math.max(4, Math.round((Number(i.count || 0) / max) * 100));
    return `<div class="bar-row"><span class="bar-label" title="${esc(label)}">${esc(label)}</span><div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div><span class="bar-val">${esc(i.count)}</span></div>`;
  }).join('')}</div>`;
}

/* ======================== 5. PROGRAMME MANAGEMENT ======================== */
export async function renderProgrammes(container) {
  const data = await api('/api/admin/programmes');
  const progs = data.programmes || [];

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group"><span style="font-size:13px;color:var(--ink-muted)">Anchored to published AWTD programme data (${progs.length} programme${progs.length === 1 ? '' : 's'})</span></div>
      ${can('programmes.manage') ? `<button type="button" id="newProgBtn" class="btn-primary btn-sm">+ Create Programme</button>` : ''}
    </div>

    <div class="panel">
      <div class="table-wrap">
        ${progs.length === 0
          ? `<div class="empty-state"><strong>No programmes configured</strong></div>`
          : `<table class="ledger">
              <thead><tr><th>Code</th><th>Programme</th><th>Location &amp; Dates</th><th>Tracks</th><th>Lead Officer</th><th>Applicants</th><th>Progress</th><th>Status</th><th></th></tr></thead>
              <tbody>
                ${progs.map((p) => `
                  <tr>
                    <td><span class="mono">${esc(p.code)}</span></td>
                    <td><span class="cell-primary">${esc(p.title)}</span><span class="cell-sub">${esc(p.duration_label)}</span></td>
                    <td><span class="cell-primary">${esc(p.location)}</span><span class="cell-sub">${esc(p.start_date || '—')}</span></td>
                    <td>${(p.training_tracks || []).map((t) => `<span class="badge badge--slate" style="margin:2px">${esc(t)}</span>`).join('')}</td>
                    <td>${esc(p.lead_officer_name || 'Unassigned')}</td>
                    <td><strong>${esc(p.applicant_count)}</strong> <span class="cell-sub">(${esc(p.approved_count)} approved / ${esc(p.cohort_capacity)} cap)</span></td>
                    <td style="min-width:110px"><div class="progress-bar"><span style="width:${Number(p.progress_pct || 0)}%"></span></div><small style="color:var(--ink-muted)">${esc(p.progress_pct)}%</small></td>
                    <td><span class="${badgeClass(p.status)}">${esc(p.status)}</span></td>
                    <td style="white-space:nowrap">
                      <button type="button" class="btn-ghost btn-sm" data-open-prog="${esc(p.id)}">Details</button>
                      <a class="btn-ghost btn-sm" href="/api/admin/programmes/${esc(p.id)}/report">↓ Report</a>
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>`}
      </div>
    </div>
  `;

  const newBtn = document.getElementById('newProgBtn');
  if (newBtn) {
    newBtn.onclick = () => openProgrammeModal(null, () => renderProgrammes(container));
  }
  container.querySelectorAll('[data-open-prog]').forEach((btn) => {
    btn.onclick = () => openProgrammeDrawer(btn.getAttribute('data-open-prog'), () => renderProgrammes(container));
  });
}

function openProgrammeModal(existing, onSaved) {
  const p = existing || {};
  openModal(existing ? `Edit Programme — ${p.code}` : 'Create AWTD Programme', `
    <form id="progForm">
      <div class="form-grid-2">
        <div class="field"><label>Programme Code *</label><input name="code" value="${esc(p.code || '')}" ${existing ? 'disabled' : 'required'} placeholder="e.g., AWTD-KAD-2027"></div>
        <div class="field"><label>Status</label>
          <select name="status">
            ${['planned', 'active', 'completed', 'archived'].map((s) => `<option value="${s}" ${(p.status || 'planned') === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="field"><label>Programme Title *</label><input name="title" value="${esc(p.title || '')}" required></div>
      <div class="field"><label>Description</label><textarea name="description">${esc(p.description || '')}</textarea></div>
      <div class="form-grid-2">
        <div class="field"><label>Location</label><input name="location" value="${esc(p.location || 'Abuja, Nigeria')}"></div>
        <div class="field"><label>Start Date / Window</label><input name="startDate" value="${esc(p.start_date || '')}" placeholder="e.g., First week of March 2027"></div>
      </div>
      <div class="form-grid-2">
        <div class="field"><label>Duration</label><input name="durationLabel" value="${esc(p.duration_label || '')}" placeholder="e.g., 8-week certificate (72 hrs)"></div>
        <div class="field"><label>Schedule</label><input name="scheduleLabel" value="${esc(p.schedule_label || '')}" placeholder="e.g., 3 evenings/wk · 18:00–21:00"></div>
      </div>
      <div class="form-grid-2">
        <div class="field"><label>Cohort Capacity</label><input name="cohortCapacity" type="number" min="1" value="${esc(p.cohort_capacity ?? 20)}"></div>
        <div class="field"><label>Progress (%)</label><input name="progressPct" type="number" min="0" max="100" value="${esc(p.progress_pct ?? 0)}"></div>
      </div>
      <div class="form-grid-2">
        <div class="field"><label>Lead Programme Officer</label><select name="leadOfficerId">${staffOptionsHtml(p.lead_officer_id || '')}</select></div>
        <div class="field"><label>Training Tracks (comma-separated)</label><input name="trainingTracks" value="${esc((p.training_tracks || []).join(', '))}"></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
        <button type="button" class="btn-ghost" id="cancelProgModal">Cancel</button>
        <button type="submit" class="btn-primary">${existing ? 'Save Programme Changes' : 'Create Programme'}</button>
      </div>
    </form>
  `);
  document.getElementById('cancelProgModal').onclick = closeModal;
  document.getElementById('progForm').onsubmit = async (e) => {
    e.preventDefault();
    const payload = Object.fromEntries(new FormData(e.target).entries());
    try {
      if (existing) await api(`/api/admin/programmes/${existing.id}`, { method: 'PATCH', body: payload });
      else await api('/api/admin/programmes', { method: 'POST', body: payload });
      closeModal();
      toast(existing ? 'Programme updated.' : 'Programme created.', 'success');
      onSaved();
    } catch (err) { toast(err.message, 'error'); }
  };
}

async function openProgrammeDrawer(id, onUpdated) {
  const data = await api(`/api/admin/programmes/${id}`);
  const p = data.programme;
  const applicants = data.applicants || [];
  const docs = data.documents || [];

  openDrawer(`${p.code} · Programme`, p.title, `
    <div class="detail-section">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <span class="${badgeClass(p.status)}">${esc(p.status)}</span>
        <div style="display:flex;gap:8px">
          ${can('programmes.manage') ? `<button type="button" class="btn-secondary btn-sm" id="editProgDrawerBtn">Edit Programme</button>` : ''}
          <a class="btn-ghost btn-sm" href="/api/admin/programmes/${esc(p.id)}/report">↓ Export Report</a>
        </div>
      </div>
      <p style="font-size:13px;color:var(--ink-2);margin-bottom:12px">${esc(p.description)}</p>
      <dl class="meta-list">
        <div><dt>Location</dt><dd>${esc(p.location)}</dd></div>
        <div><dt>Start</dt><dd>${esc(p.start_date || '—')}</dd></div>
        <div><dt>Duration</dt><dd>${esc(p.duration_label || '—')}</dd></div>
        <div><dt>Schedule</dt><dd>${esc(p.schedule_label || '—')}</dd></div>
        <div><dt>Lead Officer</dt><dd>${esc(p.lead_officer_name || 'Unassigned')}</dd></div>
        <div><dt>Progress</dt><dd>${esc(p.progress_pct)}% (${esc(p.cohort_capacity)} capacity)</dd></div>
      </dl>
    </div>

    <div class="detail-section">
      <h4>Related Applicants (${applicants.length})</h4>
      ${applicants.length === 0 ? '<p style="font-size:12.5px;color:var(--ink-muted)">No applicants linked yet.</p>' : `
        <table class="ledger">
          <thead><tr><th>Ref</th><th>Applicant</th><th>Track</th><th>Status</th></tr></thead>
          <tbody>${applicants.map((a) => `<tr><td class="mono">${esc(a.reference_code)}</td><td>${esc(a.applicant_name)}</td><td>${esc(a.training_track)}</td><td><span class="${badgeClass(a.status)}">${esc(a.status)}</span></td></tr>`).join('')}</tbody>
        </table>`}
    </div>

    <div class="detail-section">
      <h4>Programme Documents (${docs.length})</h4>
      ${docs.length === 0 ? '<p style="font-size:12.5px;color:var(--ink-muted)">No documents uploaded to this programme yet.</p>' : docs.map((d) => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)">
          <div><strong>${esc(d.title)}</strong><div class="cell-sub">${esc(d.original_filename)} · ${esc(fmtBytes(d.size_bytes))}</div></div>
          <a class="btn-ghost btn-sm" href="/api/admin/documents/${esc(d.id)}/download">Download</a>
        </div>`).join('')}
      ${can('documents.manage') ? `
        <form id="progDocUpload" style="margin-top:12px">
          <div class="form-grid-2">
            <div class="field"><label>Document Title</label><input name="title" required placeholder="Curriculum / Syllabus / MOU"></div>
            <div class="field"><label>File</label><input name="file" type="file" required></div>
          </div>
          <button type="submit" class="btn-secondary btn-sm">Upload Programme Document</button>
        </form>` : ''}
    </div>
  `);

  const editBtn = document.getElementById('editProgDrawerBtn');
  if (editBtn) editBtn.onclick = () => openProgrammeModal(p, () => { openProgrammeDrawer(id, onUpdated); onUpdated(); });

  const upForm = document.getElementById('progDocUpload');
  if (upForm) {
    upForm.onsubmit = async (e) => {
      e.preventDefault();
      const file = upForm.querySelector('input[type="file"]').files[0];
      if (!file) return;
      try {
        const base64Data = await fileToBase64(file);
        await api('/api/admin/documents', {
          method: 'POST',
          body: {
            title: upForm.querySelector('input[name="title"]').value.trim(),
            filename: file.name,
            mimeType: file.type,
            base64Data,
            folder: 'Programmes',
            category: p.code,
            programmeId: p.id
          }
        });
        toast('Programme document uploaded.', 'success');
        openProgrammeDrawer(id, onUpdated);
        onUpdated();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

/* ======================== 6. DOCUMENT MANAGEMENT ======================== */
export async function renderDocuments(container, folder = 'All', q = '') {
  const qs = new URLSearchParams();
  if (folder && folder !== 'All') qs.set('folder', folder);
  if (q) qs.set('q', q);

  const data = await api(`/api/admin/documents?${qs.toString()}`);
  const docs = data.documents || [];
  const folders = ['All', ...(data.folders || [])];

  container.innerHTML = `
    <div class="tab-strip">
      ${folders.map((f) => `<button type="button" class="tab-btn ${folder === f ? 'is-active' : ''}" data-folder="${esc(f)}">${esc(f)}</button>`).join('')}
    </div>

    <div class="toolbar">
      <div class="toolbar-group">
        <input id="docSearch" class="control" placeholder="Search document title, filename…" value="${esc(q)}">
        <button type="button" id="docSearchBtn" class="btn-secondary btn-sm">Search</button>
        <span class="badge badge--blue">Private Storage: ${esc(data.storage?.provider || 'configured')}</span>
      </div>
      ${can('documents.manage') ? `<button type="button" id="uploadDocBtn" class="btn-primary btn-sm">+ Upload Document</button>` : ''}
    </div>

    <div class="panel">
      <div class="table-wrap">
        ${docs.length === 0
          ? `<div class="empty-state"><strong>No documents in this folder</strong>Upload PDFs, Word, Excel, or PowerPoint files to AWTD's private document repository.</div>`
          : `<table class="ledger">
              <thead><tr><th>Document</th><th>Folder / Category</th><th>Access</th><th>Size</th><th>Uploaded By</th><th>Date</th><th>Actions</th></tr></thead>
              <tbody>
                ${docs.map((d) => `
                  <tr>
                    <td><span class="cell-primary">${esc(d.title)}</span><span class="cell-sub">${esc(d.original_filename)}</span></td>
                    <td><span class="badge badge--slate">${esc(d.folder)}</span> <span class="cell-sub">${esc(d.category)}</span></td>
                    <td><span class="${badgeClass(d.access_level === 'super_admin' ? 'rejected' : d.access_level === 'approved_external' ? 'approved' : 'new')}">${esc(d.access_level)}</span></td>
                    <td>${esc(fmtBytes(d.size_bytes))}</td>
                    <td>${esc(d.uploader_name || '—')}</td>
                    <td style="white-space:nowrap">${esc(fmtDate(d.created_at))}</td>
                    <td style="white-space:nowrap">
                      <a class="btn-ghost btn-sm" href="/api/admin/documents/${esc(d.id)}/download?preview=1" target="_blank" rel="noopener">Preview</a>
                      <a class="btn-ghost btn-sm" href="/api/admin/documents/${esc(d.id)}/download">↓</a>
                      ${can('documents.manage') ? `<button type="button" class="btn-secondary btn-sm" data-send-doc="${esc(d.id)}" data-doc-title="${esc(d.title)}">Send</button>
                      <button type="button" class="btn-danger btn-sm" data-del-doc="${esc(d.id)}">Delete</button>` : ''}
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>`}
      </div>
    </div>
  `;

  container.querySelectorAll('[data-folder]').forEach((b) => {
    b.onclick = () => renderDocuments(container, b.getAttribute('data-folder'), document.getElementById('docSearch').value.trim());
  });
  document.getElementById('docSearchBtn').onclick = () => renderDocuments(container, folder, document.getElementById('docSearch').value.trim());

  const upBtn = document.getElementById('uploadDocBtn');
  if (upBtn) {
    upBtn.onclick = () => openModal('Upload Private Document', `
      <form id="docUploadModalForm">
        <div class="field"><label>Document Title *</label><input name="title" required placeholder="e.g., The AWTD Blueprint (Board Release)"></div>
        <div class="form-grid-2">
          <div class="field"><label>Folder</label>
            <select name="folder">
              ${['Blueprints', 'Programmes', 'Applications', 'Enquiries', 'Governance', 'General'].map((f) => `<option>${f}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Access Level</label>
            <select name="accessLevel">
              <option value="staff">Authorised Staff</option>
              <option value="approved_external">Approved for External Delivery</option>
              <option value="restricted">Restricted (No Viewers)</option>
              ${state.user?.role === 'super_admin' ? '<option value="super_admin">Super Admin Only</option>' : ''}
            </select>
          </div>
        </div>
        <div class="field"><label>Category</label><input name="category" placeholder="Working Paper / Policy / Curriculum"></div>
        <div class="field"><label>File (PDF, Word, Excel, PowerPoint, Image — max 10 MB) *</label><input name="file" type="file" required accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.png,.jpg,.jpeg,.webp"></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
          <button type="button" class="btn-ghost" id="cancelDocUp">Cancel</button>
          <button type="submit" class="btn-primary">Upload to Private Storage</button>
        </div>
      </form>
    `);
    document.getElementById('cancelDocUp').onclick = closeModal;
    document.getElementById('docUploadModalForm').onsubmit = async (e) => {
      e.preventDefault();
      const form = e.target;
      const file = form.querySelector('input[type="file"]').files[0];
      if (!file) return;
      try {
        const base64Data = await fileToBase64(file);
        await api('/api/admin/documents', {
          method: 'POST',
          body: {
            title: form.title.value.trim(),
            folder: form.folder.value,
            category: form.category.value.trim() || form.folder.value,
            accessLevel: form.accessLevel.value,
            filename: file.name,
            mimeType: file.type,
            base64Data
          }
        });
        closeModal();
        toast('Document securely uploaded.', 'success');
        renderDocuments(container, folder, q);
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  container.querySelectorAll('[data-del-doc]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Permanently delete this document from private storage?')) return;
      try {
        await api(`/api/admin/documents/${btn.getAttribute('data-del-doc')}`, { method: 'DELETE' });
        toast('Document deleted.', 'success');
        renderDocuments(container, folder, q);
      } catch (err) { toast(err.message, 'error'); }
    };
  });

  container.querySelectorAll('[data-send-doc]').forEach((btn) => {
    btn.onclick = () => {
      const docId = btn.getAttribute('data-send-doc');
      const title = btn.getAttribute('data-doc-title');
      openModal(`Send "${title}" Externally`, `
        <form id="sendExtForm">
          <div class="field"><label>Recipient Email *</label><input name="recipientEmail" type="email" required placeholder="partner@organisation.org"></div>
          <div class="field"><label>Subject</label><input name="subject" value="AWTD Document Delivery: ${esc(title)}"></div>
          <div class="field"><label>Message</label><textarea name="message">Please find the requested AWTD document attached.\n\nRegards,\nAfrica Workforce Training & Development (AWTD)</textarea></div>
          <div style="display:flex;justify-content:flex-end;gap:8px">
            <button type="button" class="btn-ghost" id="cancelSendExt">Cancel</button>
            <button type="submit" class="btn-primary">Send Document →</button>
          </div>
        </form>
      `);
      document.getElementById('cancelSendExt').onclick = closeModal;
      document.getElementById('sendExtForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          const res = await api(`/api/admin/documents/${docId}/send`, { method: 'POST', body: Object.fromEntries(new FormData(e.target).entries()) });
          closeModal();
          toast(`Document dispatch logged (${res.emailResult?.status || 'sent'}).`, 'success');
        } catch (err) { toast(err.message, 'error'); }
      };
    };
  });
}

/* ======================== 7. REPORTS & ANALYTICS ======================== */
export async function renderReports(container, range = 'all') {
  const qs = range !== 'all' ? `?range=${encodeURIComponent(range)}` : '';
  const data = await api(`/api/admin/reports${qs}`);
  const enq = data.enquiryPerformance || {};

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <select id="repRange" class="control">
          <option value="all" ${range === 'all' ? 'selected' : ''}>All Time</option>
          <option value="7d" ${range === '7d' ? 'selected' : ''}>Last 7 Days</option>
          <option value="30d" ${range === '30d' ? 'selected' : ''}>Last 30 Days</option>
          <option value="90d" ${range === '90d' ? 'selected' : ''}>Last 90 Days</option>
        </select>
      </div>
      ${can('reports.export') ? `<a class="btn-primary btn-sm" href="/api/admin/reports/export${qs}">↓ Export Analytics CSV</a>` : ''}
    </div>

    <div class="kpi-strip">
      <div class="kpi-cell"><span class="kpi-label">Total Enquiries</span><span class="kpi-val">${esc(enq.total ?? 0)}</span><span class="kpi-sub">${esc(enq.resolved ?? 0)} resolved</span></div>
      <div class="kpi-cell"><span class="kpi-label">Open Enquiries</span><span class="kpi-val">${esc(enq.open_count ?? 0)}</span><span class="kpi-sub">Active inbox items</span></div>
      <div class="kpi-cell"><span class="kpi-label">Avg First Response</span><span class="kpi-val">${enq.avg_first_response_hours != null ? `${esc(enq.avg_first_response_hours)}h` : '—'}</span><span class="kpi-sub">Hours from receipt to reply</span></div>
      <div class="kpi-cell"><span class="kpi-label">Active Staff Tracked</span><span class="kpi-val">${esc((data.staffActivitySummary || []).length)}</span><span class="kpi-sub">Audit-logged accounts</span></div>
    </div>

    <div class="grid-2">
      <div class="panel"><div class="panel-head"><h3>Applications by Status</h3></div><div class="panel-body">${barChartHtml(data.applicationsByStatus, 'No application data in selected range.')}</div></div>
      <div class="panel"><div class="panel-head"><h3>Applications by Training Track</h3></div><div class="panel-body">${barChartHtml(data.applicationsByTrack, 'No track breakdown yet.')}</div></div>
      <div class="panel"><div class="panel-head"><h3>Applications by Location</h3></div><div class="panel-body">${barChartHtml(data.applicationsByLocation, 'No location distribution yet.')}</div></div>
      <div class="panel"><div class="panel-head"><h3>Blueprint Request Statistics</h3></div><div class="panel-body">${barChartHtml(data.blueprintStats, 'No blueprint requests in selected range.')}</div></div>
    </div>

    <div class="panel">
      <div class="panel-head"><h3>Staff Activity Summary</h3></div>
      <div class="table-wrap">
        <table class="ledger">
          <thead><tr><th>Staff Member</th><th>Role</th><th>Account</th><th>Audit Actions</th><th>Open Tasks</th><th>Completed Tasks</th></tr></thead>
          <tbody>
            ${(data.staffActivitySummary || []).map((s) => `
              <tr>
                <td><strong>${esc(s.full_name)}</strong></td>
                <td>${esc(state.roles[s.role]?.label || s.role)}</td>
                <td><span class="${badgeClass(s.is_active ? 'active' : 'rejected')}">${s.is_active ? 'Active' : 'Inactive'}</span></td>
                <td><strong>${esc(s.actions_logged)}</strong></td>
                <td>${esc(s.tasks_open)}</td>
                <td>${esc(s.tasks_completed)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('repRange').onchange = (e) => renderReports(container, e.target.value);
}

/* ======================== 8. STAFF MANAGEMENT & TASKS ======================== */
export async function renderStaffAndTasks(container, tab = null) {
  const canViewStaff = can('staff.view');
  const canManageStaff = can('staff.manage');
  const canManageTasks = can('tasks.manage');
  const activeTab = tab || (canViewStaff ? 'staff' : 'tasks');

  const [staffData, tasksData] = await Promise.all([
    canViewStaff ? api('/api/admin/staff') : Promise.resolve({ staff: [] }),
    api(`/api/admin/tasks?scope=${canManageTasks && activeTab === 'team_tasks' ? 'all' : 'mine'}`)
  ]);

  const staff = staffData.staff || [];
  const tasks = tasksData.tasks || [];

  container.innerHTML = `
    <div class="tab-strip">
      ${canViewStaff ? `<button type="button" class="tab-btn ${activeTab === 'staff' ? 'is-active' : ''}" data-st-tab="staff">Team &amp; Permissions (${staff.length})</button>` : ''}
      <button type="button" class="tab-btn ${activeTab === 'tasks' ? 'is-active' : ''}" data-st-tab="tasks">My Personal Tasks</button>
      ${canManageTasks ? `<button type="button" class="tab-btn ${activeTab === 'team_tasks' ? 'is-active' : ''}" data-st-tab="team_tasks">All Team Tasks</button>` : ''}
    </div>

    ${activeTab === 'staff' && canViewStaff ? `
      <div class="toolbar">
        <div class="toolbar-group"><span style="font-size:13px;color:var(--ink-muted)">Role-based access with custom per-account permissions. Scalable beyond initial 5 staff accounts.</span></div>
        ${canManageStaff ? `<button type="button" id="addStaffBtn" class="btn-primary btn-sm">+ Create / Invite Staff</button>` : ''}
      </div>
      <div class="panel">
        <div class="table-wrap">
          <table class="ledger">
            <thead><tr><th>Staff Member</th><th>Role</th><th>Department</th><th>Status</th><th>Last Login</th><th>Activity / Tasks</th><th></th></tr></thead>
            <tbody>
              ${staff.map((s) => `
                <tr>
                  <td><span class="cell-primary">${esc(s.fullName)}</span><span class="cell-sub">${esc(s.email)}</span></td>
                  <td><span class="badge badge--blue">${esc(state.roles[s.role]?.label || s.role)}</span></td>
                  <td>${esc(s.department || '—')}</td>
                  <td><span class="${badgeClass(s.isActive ? 'active' : 'rejected')}">${s.isActive ? (s.hasPendingInvite ? 'Invited' : 'Active') : 'Deactivated'}</span></td>
                  <td style="white-space:nowrap">${esc(fmtDate(s.lastLoginAt))}</td>
                  <td>${esc(s.activityCount)} logs · ${esc(s.openTasks)} open tasks</td>
                  <td style="white-space:nowrap">
                    ${canManageStaff ? `
                      <button type="button" class="btn-ghost btn-sm" data-edit-staff="${esc(s.id)}">Edit / Perms</button>
                      <button type="button" class="btn-secondary btn-sm" data-reset-staff="${esc(s.id)}">Reset Access</button>` : ''}
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>` : `
      <div class="toolbar">
        <div class="toolbar-group"><span style="font-size:13px;color:var(--ink-muted)">${activeTab === 'team_tasks' ? 'All assigned team tasks' : 'Tasks assigned directly to your account'}</span></div>
        ${canManageTasks ? `<button type="button" id="addTaskBtn" class="btn-primary btn-sm">+ Assign Task</button>` : ''}
      </div>
      <div class="panel">
        <div class="table-wrap">
          ${tasks.length === 0
            ? `<div class="empty-state"><strong>No tasks assigned</strong>Assigned operational follow-ups appear here.</div>`
            : `<table class="ledger">
                <thead><tr><th>Task</th><th>Assigned To</th><th>Priority</th><th>Due Date</th><th>Status</th><th>Update</th></tr></thead>
                <tbody>
                  ${tasks.map((t) => `
                    <tr>
                      <td><span class="cell-primary">${esc(t.title)}</span><span class="cell-sub">${esc(t.description)}</span></td>
                      <td>${esc(t.assigned_to_name || '—')}</td>
                      <td><span class="${badgeClass(t.priority)}">${esc(t.priority)}</span></td>
                      <td>${esc(t.due_date || '—')}</td>
                      <td><span class="${badgeClass(t.status)}">${esc(t.status)}</span></td>
                      <td>
                        <select class="control" style="width:auto;padding:5px 8px;font-size:12px" data-task-status="${esc(t.id)}">
                          ${['pending', 'in_progress', 'completed'].map((st) => `<option value="${st}" ${t.status === st ? 'selected' : ''}>${st}</option>`).join('')}
                        </select>
                      </td>
                    </tr>`).join('')}
                </tbody>
              </table>`}
        </div>
      </div>`}
  `;

  container.querySelectorAll('[data-st-tab]').forEach((b) => {
    b.onclick = () => renderStaffAndTasks(container, b.getAttribute('data-st-tab'));
  });

  const addStaffBtn = document.getElementById('addStaffBtn');
  if (addStaffBtn) addStaffBtn.onclick = () => openStaffModal(null, () => renderStaffAndTasks(container, 'staff'));

  container.querySelectorAll('[data-edit-staff]').forEach((btn) => {
    const member = staff.find((s) => s.id === btn.getAttribute('data-edit-staff'));
    if (member) btn.onclick = () => openStaffModal(member, () => renderStaffAndTasks(container, 'staff'));
  });

  container.querySelectorAll('[data-reset-staff]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Revoke active sessions and generate a 24-hour password reset link for this account?')) return;
      try {
        const res = await api(`/api/admin/staff/${btn.getAttribute('data-reset-staff')}/reset-access`, { method: 'POST' });
        openModal('Password Reset Link Generated', `
          <div class="alert alert--info">Existing sessions have been revoked. Share this secure one-time 24-hour reset link with the staff member:</div>
          <div class="field"><input readonly value="${esc(res.resetUrl)}" onclick="this.select()"></div>
        `);
      } catch (err) { toast(err.message, 'error'); }
    };
  });

  const addTaskBtn = document.getElementById('addTaskBtn');
  if (addTaskBtn) {
    addTaskBtn.onclick = () => openModal('Assign Staff Task', `
      <form id="createTaskForm">
        <div class="field"><label>Task Title *</label><input name="title" required placeholder="e.g., Review Abuja Welding applications"></div>
        <div class="field"><label>Description</label><textarea name="description"></textarea></div>
        <div class="form-grid-2">
          <div class="field"><label>Assign To *</label><select name="assignedTo" required>${staffOptionsHtml('', 'Select staff member…')}</select></div>
          <div class="field"><label>Priority</label><select name="priority"><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option><option value="low">Low</option></select></div>
        </div>
        <div class="field"><label>Due Date</label><input name="dueDate" type="date"></div>
        <div style="display:flex;justify-content:flex-end;gap:8px"><button type="button" class="btn-ghost" id="cancelTask">Cancel</button><button type="submit" class="btn-primary">Assign Task</button></div>
      </form>
    `);
    document.getElementById('cancelTask').onclick = closeModal;
    document.getElementById('createTaskForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/admin/tasks', { method: 'POST', body: Object.fromEntries(new FormData(e.target).entries()) });
        closeModal();
        toast('Task assigned.', 'success');
        refreshNotifications();
        renderStaffAndTasks(container, activeTab);
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  container.querySelectorAll('[data-task-status]').forEach((sel) => {
    sel.onchange = async () => {
      try {
        await api(`/api/admin/tasks/${sel.getAttribute('data-task-status')}`, { method: 'PATCH', body: { status: sel.value } });
        toast('Task updated.', 'success');
        renderStaffAndTasks(container, activeTab);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

function openStaffModal(existing, onSaved) {
  const s = existing || { role: 'programme_officer', isActive: true, permissions: state.roleDefaults.programme_officer || {} };
  const roleKeys = Object.keys(state.roles);

  const renderPermChecks = (roleKey, currentPerms) => {
    const defaults = state.roleDefaults[roleKey] || {};
    const isSuper = roleKey === 'super_admin';
    return state.permissionCatalog.map((p) => {
      const checked = isSuper ? true : (currentPerms && typeof currentPerms[p.key] === 'boolean' ? currentPerms[p.key] : Boolean(defaults[p.key]));
      return `<label class="perm-check"><input type="checkbox" data-perm-key="${esc(p.key)}" ${checked ? 'checked' : ''} ${isSuper ? 'disabled' : ''}><span>${esc(p.label)}</span></label>`;
    }).join('');
  };

  openModal(existing ? `Edit Staff Account — ${s.fullName}` : 'Create or Invite Staff Member', `
    <form id="staffModalForm">
      <div class="form-grid-2">
        <div class="field"><label>Full Name *</label><input name="fullName" value="${esc(s.fullName || '')}" required></div>
        <div class="field"><label>Work Email *</label><input name="email" type="email" value="${esc(s.email || '')}" ${existing ? 'disabled' : 'required'}></div>
      </div>
      <div class="form-grid-2">
        <div class="field"><label>Role *</label>
          <select name="role" id="staffRoleSel">
            ${roleKeys.map((rk) => `<option value="${esc(rk)}" ${s.role === rk ? 'selected' : ''}>${esc(state.roles[rk].label)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Department</label><input name="department" value="${esc(s.department || '')}" placeholder="Programmes / Communications / Operations"></div>
      </div>
      <div class="form-grid-2">
        <div class="field"><label>Job Title</label><input name="jobTitle" value="${esc(s.jobTitle || '')}"></div>
        <div class="field"><label>Phone</label><input name="phone" value="${esc(s.phone || '')}"></div>
      </div>
      ${!existing ? `<div class="field"><label>Initial Password (leave blank to generate a secure 72h invite link)</label><input name="password" type="password" placeholder="Optional — min 10 chars, upper, lower, number"></div>` : `
        <label class="perm-check" style="margin-bottom:12px"><input type="checkbox" name="isActive" ${s.isActive ? 'checked' : ''}> Account Active (unchecking immediately revokes login access)</label>`}
      <div class="field">
        <label>Module-Level Permissions (Customisable per account)</label>
        <div id="permCheckGrid" class="perm-grid">${renderPermChecks(s.role, existing ? s.permissions : null)}</div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
        <button type="button" class="btn-ghost" id="cancelStaffModal">Cancel</button>
        <button type="submit" class="btn-primary">${existing ? 'Save Changes & Permissions' : 'Create Account'}</button>
      </div>
    </form>
  `);

  document.getElementById('cancelStaffModal').onclick = closeModal;
  document.getElementById('staffRoleSel').onchange = (e) => {
    document.getElementById('permCheckGrid').innerHTML = renderPermChecks(e.target.value, null);
  };

  document.getElementById('staffModalForm').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const customPermissions = {};
    form.querySelectorAll('[data-perm-key]').forEach((cb) => {
      customPermissions[cb.getAttribute('data-perm-key')] = cb.checked;
    });
    const payload = {
      fullName: form.fullName.value.trim(),
      role: form.role.value,
      department: form.department.value.trim(),
      jobTitle: form.jobTitle.value.trim(),
      phone: form.phone.value.trim(),
      customPermissions
    };
    if (!existing) {
      payload.email = form.email.value.trim();
      if (form.password.value) payload.password = form.password.value;
    } else {
      payload.isActive = form.isActive.checked;
    }

    try {
      if (existing) {
        await api(`/api/admin/staff/${existing.id}`, { method: 'PATCH', body: payload });
        closeModal();
        toast('Staff profile & permissions updated.', 'success');
      } else {
        const res = await api('/api/admin/staff', { method: 'POST', body: payload });
        if (res.inviteUrl) {
          openModal('Staff Invitation Link Created', `
            <div class="alert alert--success">Account created for <strong>${esc(res.staff.fullName)}</strong>. Share this secure 72-hour activation link so they can set their own password:</div>
            <div class="field"><input readonly value="${esc(res.inviteUrl)}" onclick="this.select()"></div>
          `);
        } else {
          closeModal();
          toast('Staff account created.', 'success');
        }
      }
      await loadStaffDirectory();
      onSaved();
    } catch (err) { toast(err.message, 'error'); }
  };
}

/* ======================== 9. AUDIT LOGS ======================== */
export async function renderAuditLogs(container, q = '', action = '') {
  const qs = new URLSearchParams();
  if (q) qs.set('q', q);
  if (action) qs.set('action', action);

  const data = await api(`/api/admin/audit-logs?${qs.toString()}`);
  const logs = data.logs || [];

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <input id="auditQ" class="control" placeholder="Search actor, summary, action…" value="${esc(q)}">
        <select id="auditAction" class="control">
          <option value="">All Categories</option>
          <option value="auth." ${action === 'auth.' ? 'selected' : ''}>Authentication (Login / Logout)</option>
          <option value="application." ${action === 'application.' ? 'selected' : ''}>Applications</option>
          <option value="blueprint." ${action === 'blueprint.' ? 'selected' : ''}>Blueprint Approvals &amp; Deliveries</option>
          <option value="enquiry." ${action === 'enquiry.' ? 'selected' : ''}>Enquiries &amp; Replies</option>
          <option value="document." ${action === 'document.' ? 'selected' : ''}>Document Uploads &amp; Deletions</option>
          <option value="staff." ${action === 'staff.' ? 'selected' : ''}>Staff &amp; Permission Changes</option>
          <option value="settings." ${action === 'settings.' ? 'selected' : ''}>System Settings</option>
        </select>
        <button type="button" id="auditFilterBtn" class="btn-secondary btn-sm">Filter</button>
      </div>
    </div>

    <div class="panel">
      <div class="table-wrap">
        <table class="ledger">
          <thead><tr><th>Timestamp</th><th>User</th><th>Action</th><th>Affected Record</th><th>Summary</th><th>IP</th></tr></thead>
          <tbody>
            ${logs.map((l) => `
              <tr>
                <td style="white-space:nowrap">${esc(fmtDate(l.created_at))}</td>
                <td><span class="cell-primary">${esc(l.actor_name)}</span><span class="cell-sub">${esc(l.actor_email || l.actor_role)}</span></td>
                <td><span class="mono">${esc(l.action)}</span></td>
                <td><span class="cell-sub">${esc(l.entity_type)}</span><span class="mono">${esc(l.entity_id ? l.entity_id.slice(0, 8) : '—')}</span></td>
                <td>${esc(l.summary)}</td>
                <td class="mono">${esc(l.ip_address || '—')}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const apply = () => renderAuditLogs(container, document.getElementById('auditQ').value.trim(), document.getElementById('auditAction').value);
  document.getElementById('auditFilterBtn').onclick = apply;
  document.getElementById('auditAction').onchange = apply;
  document.getElementById('auditQ').onkeydown = (e) => { if (e.key === 'Enter') apply(); };
}

/* ======================== 10. SUPER ADMIN SETTINGS ======================== */
export async function renderSettings(container) {
  const data = await api('/api/admin/settings');
  const s = data.settings || {};
  const org = s.org_profile || {};
  const email = s.email_config || {};
  const notif = s.notification_prefs || {};
  const docs = s.document_settings || {};
  const apps = s.application_settings || {};
  const infra = data.infrastructure || {};

  container.innerHTML = `
    <div class="alert ${infra.email?.configured ? 'alert--success' : 'alert--info'}">
      <strong>Infrastructure Status:</strong> Private File Storage: <strong>${esc(infra.storage?.provider)}</strong> · Outbound Email Provider: <strong>${infra.email?.configured ? esc(infra.email.provider) : 'Not configured yet (add RESEND_API_KEY or SMTP_* in Vercel Env Vars)'}</strong>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h3>Organisation Profile</h3></div>
        <div class="panel-body">
          <form id="setOrgForm">
            <div class="field"><label>Legal Name</label><input name="legalName" value="${esc(org.legalName || '')}"></div>
            <div class="form-grid-2">
              <div class="field"><label>Contact Email</label><input name="contactEmail" value="${esc(org.contactEmail || '')}"></div>
              <div class="field"><label>Pilot Hub</label><input name="pilotHub" value="${esc(org.pilotHub || '')}"></div>
            </div>
            <div class="field"><label>Pilot Launch Window</label><input name="pilotLaunch" value="${esc(org.pilotLaunch || '')}"></div>
            <button type="submit" class="btn-primary btn-sm">Save Organisation Profile</button>
          </form>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>Email &amp; Delivery Configuration</h3></div>
        <div class="panel-body">
          <form id="setEmailForm">
            <div class="field"><label>Sender Display Name</label><input name="senderName" value="${esc(email.senderName || '')}"></div>
            <div class="form-grid-2">
              <div class="field"><label>Sender Email</label><input name="senderEmail" value="${esc(email.senderEmail || '')}"></div>
              <div class="field"><label>Reply-To Email</label><input name="replyToEmail" value="${esc(email.replyToEmail || '')}"></div>
            </div>
            <label class="perm-check" style="margin-bottom:8px"><input type="checkbox" name="sendApplicantConfirmation" ${email.sendApplicantConfirmation !== false ? 'checked' : ''}> Send confirmation email when an application is submitted</label>
            <label class="perm-check" style="margin-bottom:14px"><input type="checkbox" name="requireApprovalBeforeBlueprintSend" checked disabled> Require authorised approval before sending confidential Blueprint PDFs (locked)</label>
            <button type="submit" class="btn-primary btn-sm">Save Email Settings</button>
          </form>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>Notification Preferences</h3></div>
        <div class="panel-body">
          <form id="setNotifForm">
            <label class="perm-check" style="margin-bottom:8px"><input type="checkbox" name="notifyOnNewApplication" ${notif.notifyOnNewApplication !== false ? 'checked' : ''}> Notify authorised staff on new applications</label>
            <label class="perm-check" style="margin-bottom:8px"><input type="checkbox" name="notifyOnBlueprintRequest" ${notif.notifyOnBlueprintRequest !== false ? 'checked' : ''}> Notify authorised staff on new blueprint requests</label>
            <label class="perm-check" style="margin-bottom:8px"><input type="checkbox" name="notifyOnNewEnquiry" ${notif.notifyOnNewEnquiry !== false ? 'checked' : ''}> Notify authorised staff on new enquiries</label>
            <label class="perm-check" style="margin-bottom:14px"><input type="checkbox" name="notifyOnStatusChange" ${notif.notifyOnStatusChange !== false ? 'checked' : ''}> Notify staff on application status changes &amp; blueprint deliveries</label>
            <button type="submit" class="btn-primary btn-sm">Save Notification Settings</button>
          </form>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>Document &amp; Application Intake Rules</h3></div>
        <div class="panel-body">
          <form id="setIntakeForm">
            <div class="form-grid-2">
              <div class="field"><label>Max Upload Size (MB)</label><input name="maxFileSizeMb" type="number" min="1" max="25" value="${esc(docs.maxFileSizeMb || 10)}"></div>
              <div class="field"><label>Default Pilot Cohort Cap</label><input name="defaultPilotCohortCapacity" type="number" min="1" value="${esc(apps.defaultPilotCohortCapacity || 20)}"></div>
            </div>
            <label class="perm-check" style="margin-bottom:14px"><input type="checkbox" name="intakeOpen" ${apps.intakeOpen !== false ? 'checked' : ''}> Public website application intake is OPEN</label>
            <button type="submit" class="btn-primary btn-sm">Save Operational Rules</button>
          </form>
        </div>
      </div>
    </div>
  `;

  document.getElementById('setOrgForm').onsubmit = async (e) => {
    e.preventDefault();
    await api('/api/admin/settings/org_profile', { method: 'PATCH', body: { ...org, ...Object.fromEntries(new FormData(e.target).entries()) } });
    toast('Organisation profile saved.', 'success');
  };

  document.getElementById('setEmailForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    await api('/api/admin/settings/email_config', {
      method: 'PATCH',
      body: {
        ...email,
        senderName: f.senderName.value.trim(),
        senderEmail: f.senderEmail.value.trim(),
        replyToEmail: f.replyToEmail.value.trim(),
        sendApplicantConfirmation: f.sendApplicantConfirmation.checked,
        requireApprovalBeforeBlueprintSend: true
      }
    });
    toast('Email settings saved.', 'success');
  };

  document.getElementById('setNotifForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    await api('/api/admin/settings/notification_prefs', {
      method: 'PATCH',
      body: {
        notifyOnNewApplication: f.notifyOnNewApplication.checked,
        notifyOnBlueprintRequest: f.notifyOnBlueprintRequest.checked,
        notifyOnNewEnquiry: f.notifyOnNewEnquiry.checked,
        notifyOnStatusChange: f.notifyOnStatusChange.checked,
        notifyOnBlueprintDelivery: true,
        notifyOnStaffAssignment: true
      }
    });
    toast('Notification preferences saved.', 'success');
  };

  document.getElementById('setIntakeForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    await Promise.all([
      api('/api/admin/settings/document_settings', { method: 'PATCH', body: { ...docs, maxFileSizeMb: Number(f.maxFileSizeMb.value || 10) } }),
      api('/api/admin/settings/application_settings', { method: 'PATCH', body: { ...apps, defaultPilotCohortCapacity: Number(f.defaultPilotCohortCapacity.value || 20), intakeOpen: f.intakeOpen.checked } })
    ]);
    toast('Document & application rules saved.', 'success');
  };
}
