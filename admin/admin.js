import { renderOverview, renderApplications, renderBlueprints, renderEnquiries } from './views-core.js?v=20261214';
import { renderProgrammes, renderDocuments, renderReports, renderStaffAndTasks, renderAuditLogs, renderSettings } from './views-ops.js?v=20261214';

export const state = {
  user: null,
  roles: {},
  permissionCatalog: [],
  roleDefaults: {},
  activeView: 'overview',
  staffDirectory: [],
  notifications: [],
  unreadCount: 0,
  notifTimer: null
};

export function esc(val) {
  return String(val == null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  } catch {
    return String(iso);
  }
}

export function fmtBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function badgeClass(status) {
  const s = String(status || '').toLowerCase();
  if (['approved', 'sent', 'completed', 'resolved', 'active'].includes(s)) return 'badge badge--green';
  if (['new', 'under review', 'in progress', 'planned', 'assigned'].includes(s)) return 'badge badge--blue';
  if (['shortlisted', 'awaiting response', 'pending', 'high', 'urgent'].includes(s)) return 'badge badge--gold';
  if (['rejected', 'declined', 'withdrawn', 'failed'].includes(s)) return 'badge badge--red';
  return 'badge badge--slate';
}

export function can(perm) {
  if (!state.user) return false;
  if (state.user.role === 'super_admin') return true;
  return Boolean(state.user.permissions && state.user.permissions[perm]);
}

export async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {})
    },
    ...opts,
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && state.user) {
      state.user = null;
      bootstrap();
    }
    const err = new Error(data.error || `Request failed (HTTP ${res.status})`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

export function toast(message, type = 'info') {
  const host = document.getElementById('toastHost');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'toast--error' : type === 'success' ? 'toast--success' : ''}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 4200);
}

export function openDrawer(kicker, title, html) {
  document.getElementById('drawerKicker').textContent = kicker || '';
  document.getElementById('drawerTitle').textContent = title || 'Details';
  document.getElementById('drawerBody').innerHTML = html;
  document.getElementById('drawerBackdrop').hidden = false;
}

export function closeDrawer() {
  document.getElementById('drawerBackdrop').hidden = true;
}

export function openModal(title, html) {
  document.getElementById('modalTitle').textContent = title || 'Action';
  document.getElementById('modalBody').innerHTML = html;
  document.getElementById('modalBackdrop').hidden = false;
}

export function closeModal() {
  document.getElementById('modalBackdrop').hidden = true;
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export async function loadStaffDirectory() {
  try {
    const res = await api('/api/admin/staff/directory');
    state.staffDirectory = res.staff || [];
  } catch {
    state.staffDirectory = [];
  }
}

export function staffOptionsHtml(selectedId = '', placeholder = 'Unassigned') {
  return `<option value="">${esc(placeholder)}</option>` +
    state.staffDirectory.map((s) =>
      `<option value="${esc(s.id)}" ${s.id === selectedId ? 'selected' : ''}>${esc(s.full_name)} (${esc(state.roles[s.role]?.label || s.role)})</option>`
    ).join('');
}

const NAV_ITEMS = [
  { id: 'overview', section: 'Workspace', label: 'Overview', icon: '◈', perm: 'overview.view', title: 'Dashboard Overview', sub: 'Live operational metrics, charts, and activity summary' },
  { id: 'applications', section: 'Operations', label: 'Applications', icon: '▤', perm: 'applications.view', title: 'Application Management', sub: 'Review, shortlist, approve, assign, and export applicant records' },
  { id: 'blueprints', section: 'Operations', label: 'Blueprint Requests', icon: '◫', perm: 'blueprints.view', title: 'Blueprint Request Management', sub: 'Authorised review, document attachment, and controlled delivery' },
  { id: 'enquiries', section: 'Operations', label: 'Enquiries & Inbox', icon: '✉', perm: 'enquiries.view', title: 'Enquiries & Communication Centre', sub: 'Central inbox for public enquiries, employer needs, and replies' },
  { id: 'programmes', section: 'Operations', label: 'Programmes', icon: '◎', perm: 'programmes.view', title: 'Programme Management', sub: 'Manage AWTD programmes, training tracks, cohorts, and reports' },
  { id: 'documents', section: 'Resources', label: 'Documents', icon: '◰', perm: 'documents.view', title: 'Document Management', sub: 'Private document repository with access control and external dispatch' },
  { id: 'reports', section: 'Resources', label: 'Reports & Analytics', icon: '◔', perm: 'reports.view', title: 'Reports & Analytics', sub: 'Date-filtered trends, track breakdowns, response metrics, and exports' },
  { id: 'staff', section: 'Administration', label: 'Staff & Tasks', icon: '◉', perm: 'tasks.view', title: 'Staff Management & Tasks', sub: 'Team accounts, role permissions, task assignments, and personal checklist' },
  { id: 'audit', section: 'Administration', label: 'Audit Logs', icon: '⛨', perm: 'audit.view', title: 'Audit Logs & Security', sub: 'Immutable record of logins, decisions, deliveries, and system changes' },
  { id: 'settings', section: 'Administration', label: 'Super Admin Settings', icon: '⚙', perm: 'settings.manage', title: 'Super Admin Settings', sub: 'Organisation profile, email config, notifications, documents, and intake rules' }
];

function buildSidebar() {
  const nav = document.getElementById('sidebarNav');
  let html = '';
  let lastSection = '';
  for (const item of NAV_ITEMS) {
    const allowed = item.id === 'staff' ? (can('staff.view') || can('tasks.view')) : can(item.perm);
    if (!allowed) continue;
    if (item.section !== lastSection) {
      html += `<div class="nav-section-label">${esc(item.section)}</div>`;
      lastSection = item.section;
    }
    html += `
      <button type="button" class="nav-btn ${state.activeView === item.id ? 'is-active' : ''}" data-nav="${item.id}">
        <span class="nav-btn-left">
          <span class="nav-btn-icon" aria-hidden="true">${item.icon}</span>
          <span>${esc(item.label)}</span>
        </span>
      </button>`;
  }
  nav.innerHTML = html;
  nav.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeSidebarMobile();
      navigateTo(btn.getAttribute('data-nav'));
    });
  });
}

export async function refreshNotifications() {
  if (!state.user) return;
  try {
    const data = await api('/api/admin/notifications');
    state.notifications = data.notifications || [];
    state.unreadCount = data.unreadCount || 0;
    const badge = document.getElementById('notifBadge');
    badge.textContent = String(state.unreadCount);
    badge.hidden = state.unreadCount === 0;

    const list = document.getElementById('notifList');
    if (state.notifications.length === 0) {
      list.innerHTML = `<div class="empty-state" style="padding:24px"><strong>No notifications yet</strong>Notifications appear here as applications, blueprint requests, and enquiries arrive.</div>`;
    } else {
      list.innerHTML = state.notifications.slice(0, 20).map((n) => `
        <button type="button" class="notif-item ${n.is_read ? '' : 'is-unread'}" data-notif-id="${esc(n.id)}" data-entity-type="${esc(n.entity_type)}">
          <strong>${esc(n.title)}</strong>
          <p>${esc(n.body)}</p>
          <time>${esc(fmtDate(n.created_at))} · ${esc(n.category)}</time>
        </button>`).join('');

      list.querySelectorAll('.notif-item').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const nid = btn.getAttribute('data-notif-id');
          const et = btn.getAttribute('data-entity-type');
          await api(`/api/admin/notifications/${nid}/read`, { method: 'PATCH' }).catch(() => {});
          document.getElementById('notifPopover').hidden = true;
          refreshNotifications();
          const map = { application: 'applications', blueprint_request: 'blueprints', enquiry: 'enquiries', programme: 'programmes', task: 'staff' };
          if (map[et]) navigateTo(map[et]);
        });
      });
    }
  } catch {
    // Non-blocking poll
  }
}

export async function navigateTo(viewId) {
  const item = NAV_ITEMS.find((i) => i.id === viewId) || NAV_ITEMS.find((i) => can(i.perm)) || NAV_ITEMS[0];
  state.activeView = item.id;
  buildSidebar();
  document.getElementById('viewHeading').textContent = item.title;
  document.getElementById('viewSubtitle').textContent = item.sub;

  const container = document.getElementById('portalContent');
  container.innerHTML = `<div class="empty-state">Loading ${esc(item.label)}…</div>`;

  try {
    if (item.id === 'overview') await renderOverview(container);
    else if (item.id === 'applications') await renderApplications(container);
    else if (item.id === 'blueprints') await renderBlueprints(container);
    else if (item.id === 'enquiries') await renderEnquiries(container);
    else if (item.id === 'programmes') await renderProgrammes(container);
    else if (item.id === 'documents') await renderDocuments(container);
    else if (item.id === 'reports') await renderReports(container);
    else if (item.id === 'staff') await renderStaffAndTasks(container);
    else if (item.id === 'audit') await renderAuditLogs(container);
    else if (item.id === 'settings') await renderSettings(container);
  } catch (err) {
    container.innerHTML = `<div class="alert alert--error">${esc(err.message)}</div>`;
  }
}

function openProfileModal() {
  const u = state.user;
  openModal('Account & Password Settings', `
    <form id="profileForm">
      <div class="field"><label>Full Name</label><input name="fullName" value="${esc(u.fullName)}" required></div>
      <div class="form-grid-2">
        <div class="field"><label>Job Title</label><input name="jobTitle" value="${esc(u.jobTitle)}"></div>
        <div class="field"><label>Department</label><input name="department" value="${esc(u.department)}"></div>
      </div>
      <div class="field"><label>Phone</label><input name="phone" value="${esc(u.phone)}"></div>
      <hr style="border:none;border-top:1px solid var(--line);margin:14px 0">
      <p style="font-size:12px;color:var(--ink-muted);margin-bottom:10px">Leave password fields empty unless changing your password (min 10 chars, upper, lower, number).</p>
      <div class="form-grid-2">
        <div class="field"><label>Current Password</label><input type="password" name="currentPassword" autocomplete="current-password"></div>
        <div class="field"><label>New Password</label><input type="password" name="newPassword" autocomplete="new-password"></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">
        <button type="button" class="btn-ghost" id="cancelProfileBtn">Cancel</button>
        <button type="submit" class="btn-primary">Save Account Changes</button>
      </div>
    </form>
  `);
  document.getElementById('cancelProfileBtn').onclick = closeModal;
  document.getElementById('profileForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/admin/profile', {
        method: 'PATCH',
        body: Object.fromEntries(fd.entries())
      });
      state.user = res.user;
      syncUserChrome();
      closeModal();
      toast('Account settings updated.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

function syncUserChrome() {
  const u = state.user;
  if (!u) return;
  const initials = u.fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || 'AW';
  const roleLabel = state.roles[u.role]?.label || u.role;
  document.getElementById('profileInitials').textContent = initials;
  document.getElementById('profileName').textContent = u.fullName;
  document.getElementById('profileRole').textContent = roleLabel;
  document.getElementById('sidebarUserChip').innerHTML = `<strong>${esc(u.fullName)}</strong>${esc(roleLabel)} · ${esc(u.email)}`;
}

function closeSidebarMobile() {
  document.getElementById('portalSidebar').classList.remove('is-open');
  document.getElementById('sidebarBackdrop').hidden = true;
}

function renderAuthScreen(status) {
  document.getElementById('portalShell').hidden = true;
  document.getElementById('authGate').hidden = false;
  const card = document.getElementById('authCardBody');
  const params = new URLSearchParams(window.location.search);
  const inviteToken = params.get('invite');
  const resetToken = params.get('reset');

  if (!status.dbConfigured) {
    card.innerHTML = `
      <h2>Database Connection Pending</h2>
      <p>The AWTD Operations Portal backend is deployed and ready, but <code>DATABASE_URL</code> has not been connected yet.</p>
      <div class="alert alert--info">
        Add your PostgreSQL / Supabase <strong>DATABASE_URL</strong> environment variable in Vercel Project Settings, run the schema migration (<code>db/schema.sql</code>), and reload <code>/admin</code> to complete initial Super Admin setup.
      </div>`;
    return;
  }

  if (status.dbSchemaReady === false) {
    card.innerHTML = `
      <h2>Database Schema Migration Required</h2>
      <p>Connected to PostgreSQL, but portal tables have not been initialized yet.</p>
      <div class="alert alert--warn">Run <code>npm run migrate</code> (or execute <code>db/schema.sql</code>) against your database, then reload this page.</div>`;
    return;
  }

  if (!status.initialized) {
    card.innerHTML = `
      <h2>Initial Super Admin Setup</h2>
      <p>Create the first Super Admin account using the private server-side setup token. Once created, this setup screen is permanently locked.</p>
      <div id="authErr" class="alert alert--error" hidden></div>
      <form id="setupForm">
        <div class="field"><label>Server Setup Token *</label><input name="setupToken" type="password" required placeholder="AWTD-SETUP-..." autocomplete="off"></div>
        <div class="field"><label>Super Admin Full Name *</label><input name="fullName" required placeholder="Full Name"></div>
        <div class="field"><label>Work Email *</label><input name="email" type="email" required placeholder="admin@awtd.org" autocomplete="email"></div>
        <div class="field"><label>Strong Password * (min 10 chars, upper, lower, number)</label><input name="password" type="password" required minlength="10" autocomplete="new-password"></div>
        <button type="submit" class="btn-primary" style="width:100%">Initialize Super Admin Account →</button>
      </form>`;
    document.getElementById('setupForm').onsubmit = async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('authErr');
      errBox.hidden = true;
      try {
        await api('/api/admin/auth/setup', { method: 'POST', body: Object.fromEntries(new FormData(e.target).entries()) });
        toast('Super Admin account initialized.', 'success');
        bootstrap();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    };
    return;
  }

  if (inviteToken || resetToken) {
    const mode = resetToken ? 'reset' : 'invite';
    card.innerHTML = `
      <h2>${mode === 'reset' ? 'Reset Your Portal Password' : 'Activate Your AWTD Staff Account'}</h2>
      <p>Set a strong personal password (at least 10 characters with uppercase, lowercase, and a number) to access your dashboard.</p>
      <div id="authErr" class="alert alert--error" hidden></div>
      <form id="tokenForm">
        <input type="hidden" name="mode" value="${mode}">
        <input type="hidden" name="token" value="${esc(resetToken || inviteToken)}">
        <div class="field"><label>New Password *</label><input name="password" type="password" required minlength="10" autocomplete="new-password"></div>
        <div class="field"><label>Confirm Password *</label><input name="confirmPassword" type="password" required minlength="10" autocomplete="new-password"></div>
        <button type="submit" class="btn-primary" style="width:100%">Set Password &amp; Sign In →</button>
      </form>`;
    document.getElementById('tokenForm').onsubmit = async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('authErr');
      errBox.hidden = true;
      const fd = Object.fromEntries(new FormData(e.target).entries());
      if (fd.password !== fd.confirmPassword) {
        errBox.textContent = 'Passwords do not match.';
        errBox.hidden = false;
        return;
      }
      try {
        await api('/api/admin/auth/accept-token', { method: 'POST', body: { mode: fd.mode, token: fd.token, password: fd.password } });
        window.history.replaceState({}, '', '/admin');
        toast('Password set successfully.', 'success');
        bootstrap();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    };
    return;
  }

  card.innerHTML = `
    <h2>Staff Sign In</h2>
    <p>Sign in with your AWTD work email and password.</p>
    <div id="authErr" class="alert alert--error" hidden></div>
    <form id="loginForm">
      <div class="field">
        <label for="loginEmail">Work Email</label>
        <input id="loginEmail" name="email" type="email" required placeholder="name@awtd.org" autocomplete="email" autofocus>
      </div>
      <div class="field">
        <label for="loginPassword">Password</label>
        <div class="pw-wrap">
          <input id="loginPassword" name="password" type="password" required placeholder="Enter your password" autocomplete="current-password">
          <button type="button" id="togglePwBtn" class="pw-toggle" aria-label="Show password">Show</button>
        </div>
      </div>
      <label class="perm-check" style="margin-bottom:16px">
        <input type="checkbox" name="rememberMe" value="1" checked>
        <span>Keep me signed in on this browser (30 days)</span>
      </label>
      <button type="submit" id="loginSubmitBtn" class="btn-primary" style="width:100%;padding:11px 16px">Sign In →</button>
    </form>`;

  const togglePwBtn = document.getElementById('togglePwBtn');
  const pwInput = document.getElementById('loginPassword');
  togglePwBtn.onclick = () => {
    const isHidden = pwInput.type === 'password';
    pwInput.type = isHidden ? 'text' : 'password';
    togglePwBtn.textContent = isHidden ? 'Hide' : 'Show';
  };

  document.getElementById('loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('authErr');
    const submitBtn = document.getElementById('loginSubmitBtn');
    errBox.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in…';
    const fd = new FormData(e.target);
    try {
      await api('/api/admin/auth/login', {
        method: 'POST',
        body: {
          email: String(fd.get('email') || '').trim(),
          password: String(fd.get('password') || ''),
          rememberMe: fd.get('rememberMe') === '1'
        }
      });
      bootstrap();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In →';
    }
  };
}

async function bootstrap() {
  if (state.notifTimer) clearInterval(state.notifTimer);
  try {
    const res = await fetch('/api/admin/auth/status', { credentials: 'same-origin' });
    const status = await res.json();
    state.roles = status.roles || {};
    state.permissionCatalog = status.permissionCatalog || [];
    state.roleDefaults = status.roleDefaults || {};

    if (!status.authenticated || !status.user) {
      state.user = null;
      renderAuthScreen(status);
      return;
    }

    state.user = status.user;
    document.getElementById('authGate').hidden = true;
    document.getElementById('portalShell').hidden = false;
    syncUserChrome();
    await loadStaffDirectory();
    await refreshNotifications();
    state.notifTimer = setInterval(refreshNotifications, 25000);
    await navigateTo(state.activeView);
  } catch (err) {
    renderAuthScreen({ dbConfigured: false });
    toast(err.message, 'error');
  }
}

/* ---- Global Chrome Bindings ---- */
document.getElementById('drawerCloseBtn').onclick = closeDrawer;
document.getElementById('drawerBackdrop').onclick = (e) => { if (e.target.id === 'drawerBackdrop') closeDrawer(); };
document.getElementById('modalCloseBtn').onclick = closeModal;
document.getElementById('modalBackdrop').onclick = (e) => { if (e.target.id === 'modalBackdrop') closeModal(); };
document.getElementById('refreshViewBtn').onclick = () => { refreshNotifications(); navigateTo(state.activeView); };

document.getElementById('sidebarOpenBtn').onclick = () => {
  document.getElementById('portalSidebar').classList.add('is-open');
  document.getElementById('sidebarBackdrop').hidden = false;
};
document.getElementById('sidebarCloseBtn').onclick = closeSidebarMobile;
document.getElementById('sidebarBackdrop').onclick = closeSidebarMobile;

document.getElementById('notifTriggerBtn').onclick = (e) => {
  e.stopPropagation();
  document.getElementById('profilePopover').hidden = true;
  const pop = document.getElementById('notifPopover');
  pop.hidden = !pop.hidden;
  if (!pop.hidden) refreshNotifications();
};

document.getElementById('markAllReadBtn').onclick = async () => {
  await api('/api/admin/notifications/read-all', { method: 'POST' }).catch(() => {});
  refreshNotifications();
};

document.getElementById('profileTriggerBtn').onclick = (e) => {
  e.stopPropagation();
  document.getElementById('notifPopover').hidden = true;
  const pop = document.getElementById('profilePopover');
  pop.hidden = !pop.hidden;
};

document.getElementById('openProfileBtn').onclick = () => {
  document.getElementById('profilePopover').hidden = true;
  openProfileModal();
};

document.getElementById('logoutBtn').onclick = async () => {
  await api('/api/admin/auth/logout', { method: 'POST' }).catch(() => {});
  state.user = null;
  toast('Signed out cleanly.');
  bootstrap();
};

document.addEventListener('click', (e) => {
  if (!e.target.closest('.popover-anchor')) {
    document.getElementById('notifPopover').hidden = true;
    document.getElementById('profilePopover').hidden = true;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeDrawer();
    closeModal();
    closeSidebarMobile();
  }
});

bootstrap();
