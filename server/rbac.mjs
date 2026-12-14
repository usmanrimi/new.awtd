export const ROLES = {
  super_admin: {
    label: 'Super Admin',
    description: 'Full access to all modules, staff accounts, permissions, settings, and system audit trails.'
  },
  administrator: {
    label: 'Administrator',
    description: 'Manage authorised operational modules across applications, blueprints, enquiries, programmes, documents, and reports.'
  },
  programme_officer: {
    label: 'Programme Officer',
    description: 'Manage assigned programmes, applicant screening, shortlisting, related documents, and programme reports.'
  },
  communications_officer: {
    label: 'Communications Officer',
    description: 'Manage incoming enquiries, replies, blueprint requests, document delivery, and external communications.'
  },
  viewer: {
    label: 'Viewer',
    description: 'Read-only access to specifically authorised information and analytics.'
  }
};

export const PERMISSION_CATALOG = [
  { key: 'overview.view', group: 'Dashboard', label: 'View Dashboard Overview' },
  { key: 'applications.view', group: 'Applications', label: 'View Applications' },
  { key: 'applications.manage', group: 'Applications', label: 'Review, Assign & Decide Applications' },
  { key: 'applications.export', group: 'Applications', label: 'Export Application Records' },
  { key: 'blueprints.view', group: 'Blueprints', label: 'View Blueprint Requests' },
  { key: 'blueprints.manage', group: 'Blueprints', label: 'Review, Approve & Decline Blueprint Requests' },
  { key: 'blueprints.send', group: 'Blueprints', label: 'Upload & Send Approved Blueprint PDFs' },
  { key: 'enquiries.view', group: 'Enquiries', label: 'View Enquiries Inbox' },
  { key: 'enquiries.manage', group: 'Enquiries', label: 'Reply, Assign & Resolve Enquiries' },
  { key: 'programmes.view', group: 'Programmes', label: 'View Programmes' },
  { key: 'programmes.manage', group: 'Programmes', label: 'Create & Edit Programmes' },
  { key: 'documents.view', group: 'Documents', label: 'View & Download Documents' },
  { key: 'documents.manage', group: 'Documents', label: 'Upload, Organise, Send & Delete Documents' },
  { key: 'reports.view', group: 'Reports', label: 'View Reports & Analytics' },
  { key: 'reports.export', group: 'Reports', label: 'Export Reports' },
  { key: 'tasks.view', group: 'Tasks', label: 'View Personal & Assigned Tasks' },
  { key: 'tasks.manage', group: 'Tasks', label: 'Create & Assign Team Tasks' },
  { key: 'staff.view', group: 'Staff', label: 'View Staff Directory & Activity' },
  { key: 'staff.manage', group: 'Staff', label: 'Create, Edit, Deactivate Staff & Permissions' },
  { key: 'audit.view', group: 'Security', label: 'View Audit Logs' },
  { key: 'settings.manage', group: 'Settings', label: 'Manage Super Admin Settings' }
];

const ALL_TRUE = Object.fromEntries(PERMISSION_CATALOG.map((p) => [p.key, true]));

export const ROLE_DEFAULT_PERMISSIONS = {
  super_admin: { ...ALL_TRUE },
  administrator: {
    'overview.view': true,
    'applications.view': true,
    'applications.manage': true,
    'applications.export': true,
    'blueprints.view': true,
    'blueprints.manage': true,
    'blueprints.send': true,
    'enquiries.view': true,
    'enquiries.manage': true,
    'programmes.view': true,
    'programmes.manage': true,
    'documents.view': true,
    'documents.manage': true,
    'reports.view': true,
    'reports.export': true,
    'tasks.view': true,
    'tasks.manage': true,
    'staff.view': true,
    'staff.manage': false,
    'audit.view': true,
    'settings.manage': false
  },
  programme_officer: {
    'overview.view': true,
    'applications.view': true,
    'applications.manage': true,
    'applications.export': true,
    'blueprints.view': false,
    'blueprints.manage': false,
    'blueprints.send': false,
    'enquiries.view': false,
    'enquiries.manage': false,
    'programmes.view': true,
    'programmes.manage': true,
    'documents.view': true,
    'documents.manage': true,
    'reports.view': true,
    'reports.export': false,
    'tasks.view': true,
    'tasks.manage': false,
    'staff.view': false,
    'staff.manage': false,
    'audit.view': false,
    'settings.manage': false
  },
  communications_officer: {
    'overview.view': true,
    'applications.view': false,
    'applications.manage': false,
    'applications.export': false,
    'blueprints.view': true,
    'blueprints.manage': true,
    'blueprints.send': true,
    'enquiries.view': true,
    'enquiries.manage': true,
    'programmes.view': true,
    'programmes.manage': false,
    'documents.view': true,
    'documents.manage': true,
    'reports.view': true,
    'reports.export': false,
    'tasks.view': true,
    'tasks.manage': false,
    'staff.view': false,
    'staff.manage': false,
    'audit.view': false,
    'settings.manage': false
  },
  viewer: {
    'overview.view': true,
    'applications.view': false,
    'applications.manage': false,
    'applications.export': false,
    'blueprints.view': false,
    'blueprints.manage': false,
    'blueprints.send': false,
    'enquiries.view': false,
    'enquiries.manage': false,
    'programmes.view': true,
    'programmes.manage': false,
    'documents.view': false,
    'documents.manage': false,
    'reports.view': true,
    'reports.export': false,
    'tasks.view': true,
    'tasks.manage': false,
    'staff.view': false,
    'staff.manage': false,
    'audit.view': false,
    'settings.manage': false
  }
};

export function resolvePermissions(user) {
  if (!user) return {};
  if (user.role === 'super_admin') {
    return { ...ALL_TRUE };
  }
  const defaults = ROLE_DEFAULT_PERMISSIONS[user.role] || ROLE_DEFAULT_PERMISSIONS.viewer;
  const overrides = user.permissions && typeof user.permissions === 'object' ? user.permissions : {};
  const merged = {};
  for (const item of PERMISSION_CATALOG) {
    if (typeof overrides[item.key] === 'boolean') {
      merged[item.key] = overrides[item.key];
    } else {
      merged[item.key] = Boolean(defaults[item.key]);
    }
  }
  return merged;
}

export function hasPermission(user, perm) {
  if (!user || !user.is_active) return false;
  if (user.role === 'super_admin') return true;
  const perms = resolvePermissions(user);
  return Boolean(perms[perm]);
}

export function sanitizePermissionOverrides(input) {
  if (!input || typeof input !== 'object') return {};
  const validKeys = new Set(PERMISSION_CATALOG.map((p) => p.key));
  const clean = {};
  for (const [k, v] of Object.entries(input)) {
    if (validKeys.has(k) && typeof v === 'boolean') {
      clean[k] = v;
    }
  }
  return clean;
}
