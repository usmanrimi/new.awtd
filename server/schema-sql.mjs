export const SCHEMA_SQL = `-- ============================================================================
-- AWTD Super Admin Dashboard & Management Portal — PostgreSQL Schema
-- Idempotent migration (safe to run repeatedly on Postgres / Supabase / Neon)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Staff Users (Super Admin + Authorised Team Accounts)
CREATE TABLE IF NOT EXISTS staff_users (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name         TEXT NOT NULL,
  email             TEXT NOT NULL UNIQUE,
  password_hash     TEXT,
  role              TEXT NOT NULL CHECK (role IN ('super_admin', 'administrator', 'programme_officer', 'communications_officer', 'viewer')),
  permissions       JSONB NOT NULL DEFAULT '{}'::jsonb,
  department        TEXT NOT NULL DEFAULT '',
  job_title         TEXT NOT NULL DEFAULT '',
  phone             TEXT NOT NULL DEFAULT '',
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  must_set_password BOOLEAN NOT NULL DEFAULT FALSE,
  invite_token_hash TEXT,
  invite_expires_at TIMESTAMPTZ,
  reset_token_hash  TEXT,
  reset_expires_at  TIMESTAMPTZ,
  last_login_at     TIMESTAMPTZ,
  created_by        UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_users_email ON staff_users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_staff_users_role ON staff_users (role);

-- 2. Admin Sessions (HTTP-only Cookie Token Hashes)
CREATE TABLE IF NOT EXISTS admin_sessions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  ip_address  TEXT NOT NULL DEFAULT '',
  user_agent  TEXT NOT NULL DEFAULT '',
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_user ON admin_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions (expires_at);

-- 3. Programmes (Anchored to real AWTD programme information)
CREATE TABLE IF NOT EXISTS programmes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code            TEXT NOT NULL UNIQUE,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'completed', 'archived')),
  location        TEXT NOT NULL DEFAULT 'Abuja, Nigeria',
  start_date      TEXT NOT NULL DEFAULT '',
  end_date        TEXT NOT NULL DEFAULT '',
  duration_label  TEXT NOT NULL DEFAULT '',
  schedule_label  TEXT NOT NULL DEFAULT '',
  cohort_capacity INTEGER NOT NULL DEFAULT 20,
  training_tracks JSONB NOT NULL DEFAULT '[]'::jsonb,
  lead_officer_id UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  progress_pct    INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),
  created_by      UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Documents (Private Vercel Blob Storage Metadata)
CREATE TABLE IF NOT EXISTS documents (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title               TEXT NOT NULL,
  original_filename   TEXT NOT NULL,
  folder              TEXT NOT NULL DEFAULT 'General',
  category            TEXT NOT NULL DEFAULT 'General',
  mime_type           TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes          BIGINT NOT NULL DEFAULT 0,
  blob_pathname       TEXT NOT NULL,
  blob_url            TEXT NOT NULL DEFAULT '',
  storage_provider    TEXT NOT NULL DEFAULT 'vercel_blob',
  access_level        TEXT NOT NULL DEFAULT 'staff' CHECK (access_level IN ('super_admin', 'restricted', 'staff', 'approved_external')),
  description         TEXT NOT NULL DEFAULT '',
  programme_id        UUID REFERENCES programmes(id) ON DELETE SET NULL,
  linked_entity_type  TEXT,
  linked_entity_id    UUID,
  uploaded_by         UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_folder ON documents (folder);
CREATE INDEX IF NOT EXISTS idx_documents_programme ON documents (programme_id);

-- 5. Applications (Connected to Public Website Application Forms)
CREATE TABLE IF NOT EXISTS applications (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code  TEXT NOT NULL UNIQUE,
  source_form     TEXT NOT NULL DEFAULT 'entrepreneurship',
  applicant_name  TEXT NOT NULL,
  email           TEXT NOT NULL,
  phone           TEXT NOT NULL DEFAULT '',
  organisation    TEXT NOT NULL DEFAULT '',
  location        TEXT NOT NULL DEFAULT 'Abuja, Nigeria',
  training_track  TEXT NOT NULL DEFAULT '',
  programme_id    UUID REFERENCES programmes(id) ON DELETE SET NULL,
  qualifications  TEXT NOT NULL DEFAULT '',
  motivation      TEXT NOT NULL DEFAULT '',
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Under Review', 'Shortlisted', 'Approved', 'Rejected', 'Withdrawn')),
  assigned_to     UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  decision_reason TEXT NOT NULL DEFAULT '',
  notified_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_applications_status ON applications (status);
CREATE INDEX IF NOT EXISTS idx_applications_track ON applications (training_track);
CREATE INDEX IF NOT EXISTS idx_applications_assigned ON applications (assigned_to);
CREATE INDEX IF NOT EXISTS idx_applications_created ON applications (created_at DESC);

-- 6. Application Notes & History
CREATE TABLE IF NOT EXISTS application_notes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  author_id       UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  author_name     TEXT NOT NULL DEFAULT 'System',
  note_type       TEXT NOT NULL DEFAULT 'comment' CHECK (note_type IN ('comment', 'status_change', 'assignment', 'email_sent', 'document_attached')),
  body            TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_notes_app ON application_notes (application_id, created_at DESC);

-- 7. Blueprint & Document Requests (Governance-Gated Delivery)
CREATE TABLE IF NOT EXISTS blueprint_requests (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code       TEXT NOT NULL UNIQUE,
  requester_name       TEXT NOT NULL,
  organisation         TEXT NOT NULL DEFAULT '',
  email                TEXT NOT NULL,
  phone                TEXT NOT NULL DEFAULT '',
  stakeholder_pathway  TEXT NOT NULL DEFAULT 'Brief / Position Paper Request',
  requested_document   TEXT NOT NULL DEFAULT 'The AWTD Blueprint',
  scope_message        TEXT NOT NULL DEFAULT '',
  status               TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Under Review', 'Approved', 'Sent', 'Declined', 'Completed')),
  assigned_to          UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  reviewed_by          UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  reviewed_at          TIMESTAMPTZ,
  decision_note        TEXT NOT NULL DEFAULT '',
  attached_document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
  sent_at              TIMESTAMPTZ,
  sent_by              UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  delivery_status      TEXT NOT NULL DEFAULT 'pending',
  delivery_recipient   TEXT NOT NULL DEFAULT '',
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blueprint_status ON blueprint_requests (status);
CREATE INDEX IF NOT EXISTS idx_blueprint_created ON blueprint_requests (created_at DESC);

-- 8. Blueprint Request History & Communication Log
CREATE TABLE IF NOT EXISTS blueprint_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  UUID NOT NULL REFERENCES blueprint_requests(id) ON DELETE CASCADE,
  author_id   UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL DEFAULT 'System',
  event_type  TEXT NOT NULL DEFAULT 'note',
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blueprint_history_req ON blueprint_history (request_id, created_at DESC);

-- 9. Enquiries & Communication Inbox
CREATE TABLE IF NOT EXISTS enquiries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code  TEXT NOT NULL UNIQUE,
  source_form     TEXT NOT NULL DEFAULT 'get_involved',
  sender_name     TEXT NOT NULL,
  organisation    TEXT NOT NULL DEFAULT '',
  email           TEXT NOT NULL,
  phone           TEXT NOT NULL DEFAULT '',
  category        TEXT NOT NULL DEFAULT 'General Enquiry',
  location        TEXT NOT NULL DEFAULT '',
  subject         TEXT NOT NULL DEFAULT 'Website Enquiry',
  message         TEXT NOT NULL DEFAULT '',
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Assigned', 'In Progress', 'Awaiting Response', 'Resolved')),
  assigned_to     UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  first_replied_at TIMESTAMPTZ,
  resolved_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_enquiries_status ON enquiries (status);
CREATE INDEX IF NOT EXISTS idx_enquiries_assigned ON enquiries (assigned_to);
CREATE INDEX IF NOT EXISTS idx_enquiries_created ON enquiries (created_at DESC);

-- 10. Enquiry Conversation Thread & Internal Notes
CREATE TABLE IF NOT EXISTS enquiry_messages (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id             UUID NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  author_id              UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  author_name            TEXT NOT NULL DEFAULT 'Visitor',
  direction              TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound_reply', 'internal_note')),
  subject                TEXT NOT NULL DEFAULT '',
  body                   TEXT NOT NULL,
  attachment_document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
  email_status           TEXT NOT NULL DEFAULT '',
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_enquiry_messages_enq ON enquiry_messages (enquiry_id, created_at ASC);

-- 11. Role-Scoped Notification Centre
CREATE TABLE IF NOT EXISTS notifications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id  UUID NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  category      TEXT NOT NULL CHECK (category IN ('application', 'blueprint', 'enquiry', 'message', 'status_change', 'blueprint_delivery', 'assignment', 'system')),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL DEFAULT '',
  entity_type   TEXT NOT NULL DEFAULT '',
  entity_id     UUID,
  is_read       BOOLEAN NOT NULL DEFAULT FALSE,
  read_at       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications (recipient_id, is_read, created_at DESC);

-- 12. Staff Tasks & Assignments
CREATE TABLE IF NOT EXISTS staff_tasks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  assigned_to   UUID NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  assigned_by   UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  entity_type   TEXT NOT NULL DEFAULT 'general',
  entity_id     UUID,
  priority      TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
  due_date      DATE,
  completed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_tasks_assigned ON staff_tasks (assigned_to, status);

-- 13. Immutable Administrative Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id    UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  actor_name  TEXT NOT NULL DEFAULT 'System',
  actor_email TEXT NOT NULL DEFAULT '',
  actor_role  TEXT NOT NULL DEFAULT '',
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id   TEXT NOT NULL DEFAULT '',
  summary     TEXT NOT NULL,
  details     JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address  TEXT NOT NULL DEFAULT '',
  user_agent  TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs (action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_id);

-- 14. Super Admin System Settings
CREATE TABLE IF NOT EXISTS system_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row-Level Security on all administrative tables so public/anon API keys (e.g. Supabase PostgREST) have zero direct access
ALTER TABLE staff_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE programmes ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE blueprint_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE blueprint_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE enquiry_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_settings ENABLE ROW LEVEL SECURITY;

-- Baseline AWTD Programmes (sourced strictly from existing published AWTD website content)
INSERT INTO programmes (code, title, description, status, location, start_date, end_date, duration_label, schedule_label, cohort_capacity, training_tracks, progress_pct)
VALUES
  (
    'AWTD-ABJ-2027',
    'Nigeria Pilot — Abuja Technical Certificate',
    'Free-to-attend Abuja proof-of-concept cohort (no stipend or transport provided) delivering employer-certified, 70% hands-on workshop instruction across Electrical & Solar PV and Welding & Fabrication, culminating in Capstone Validation and the Replication Kit.',
    'planned',
    'Abuja, Nigeria',
    'First week of March 2027',
    'April 2027',
    '8-week certificate (72 contact hours)',
    '3 evenings/wk · 18:00–21:00',
    20,
    '["Electrical & Solar PV", "Welding & Fabrication"]'::jsonb,
    15
  ),
  (
    'AWTD-ENT-2027',
    'AWTD Entrepreneurship Track',
    'Parallel entrepreneurship pathway running alongside the Abuja technical certificate tracks, equipping trainees with costing, quoting, customer service, and financial discipline, with 3-month enterprise launch backing for verified graduates not placed in wage employment.',
    'planned',
    'Abuja, Nigeria',
    'First week of March 2027',
    'July 2027',
    'Parallel 8-week track + 3-month transition backing',
    'Evening cohort sessions alongside technical tracks',
    20,
    '["Electrical + Entrepreneurship", "Welding + Entrepreneurship", "Entrepreneurship Track Only"]'::jsonb,
    10
  )
ON CONFLICT (code) DO NOTHING;

-- Baseline System Settings (sourced strictly from existing AWTD organisation identity)
INSERT INTO system_settings (key, value)
VALUES
  ('org_profile', '{
    "legalName": "Africa Workforce Training & Development, Inc.",
    "shortName": "AWTD",
    "contactEmail": "info@awtd.org",
    "websiteUrl": "https://newawtd.vercel.app",
    "operatingCountries": ["United States", "Nigeria (Abuja)", "South Africa"],
    "pilotHub": "Abuja, Nigeria",
    "pilotLaunch": "First week of March 2027"
  }'::jsonb),
  ('notification_prefs', '{
    "notifyOnNewApplication": true,
    "notifyOnBlueprintRequest": true,
    "notifyOnNewEnquiry": true,
    "notifyOnStatusChange": true,
    "notifyOnBlueprintDelivery": true,
    "notifyOnStaffAssignment": true
  }'::jsonb),
  ('email_config', '{
    "senderName": "Africa Workforce Training & Development (AWTD)",
    "senderEmail": "info@awtd.org",
    "replyToEmail": "info@awtd.org",
    "sendApplicantConfirmation": true,
    "sendDecisionNotifications": true,
    "requireApprovalBeforeBlueprintSend": true
  }'::jsonb),
  ('document_settings', '{
    "maxFileSizeMb": 10,
    "allowedExtensions": [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".csv", ".png", ".jpg", ".jpeg", ".webp"],
    "defaultAccessLevel": "staff"
  }'::jsonb),
  ('application_settings', '{
    "intakeOpen": true,
    "defaultPilotCohortCapacity": 20,
    "safetyIncidentTolerance": 0,
    "placementTargetPct": 70,
    "availableTracks": [
      "Electrical & Solar PV",
      "Welding & Fabrication",
      "Electrical + Entrepreneurship",
      "Welding + Entrepreneurship",
      "Entrepreneurship Track Only",
      "Industrial Maintenance",
      "Automotive & Transport",
      "ICT Field Support",
      "Construction Trades",
      "Refrigeration & AC",
      "Agro-Processing"
    ]
  }'::jsonb)
ON CONFLICT (key) DO NOTHING;
`;
