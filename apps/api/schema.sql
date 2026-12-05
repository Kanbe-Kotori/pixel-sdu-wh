CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY,
    email text UNIQUE NOT NULL,
    display_name text NOT NULL,
    role text NOT NULL CHECK (role IN ('registered','reviewer','admin')),
    verified_at timestamptz,
    verification_method text,
    verification_ref text,
    verified_email_key text UNIQUE
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS password_digest text;

CREATE TABLE IF NOT EXISTS login_codes (
    purpose text NOT NULL,
    email text NOT NULL,
    owner text NOT NULL,
    digest text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    attempts int NOT NULL DEFAULT 0,
    PRIMARY KEY (purpose, email, owner)
);

CREATE TABLE IF NOT EXISTS sessions (
    digest text PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id),
    expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS login_invites (
    digest text PRIMARY KEY,
    email text NOT NULL,
    display_name text NOT NULL,
    role text NOT NULL CHECK (role IN ('registered','reviewer','admin')),
    expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS photos (
    id uuid PRIMARY KEY,
    author_id uuid NOT NULL REFERENCES users(id),
    sha256 text NOT NULL,
    mime text NOT NULL,
    metadata jsonb NOT NULL,
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (author_id, sha256)
);

CREATE TABLE IF NOT EXISTS requests (
    id uuid PRIMARY KEY,
    author_id uuid NOT NULL REFERENCES users(id),
    building_id text,
    kind text NOT NULL,
    payload jsonb NOT NULL,
    original_text text NOT NULL,
    photo_ids jsonb NOT NULL,
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected')),
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE requests ADD COLUMN IF NOT EXISTS review_reason text;

CREATE TABLE IF NOT EXISTS assertions (
    id uuid PRIMARY KEY,
    request_id uuid UNIQUE NOT NULL REFERENCES requests(id),
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id uuid NOT NULL REFERENCES users(id),
    action text NOT NULL,
    target_id uuid NOT NULL,
    fields jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS travel_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    revision integer NOT NULL CHECK (revision > 0),
    points jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS identity_requests (
    user_id uuid PRIMARY KEY REFERENCES users(id),
    note text NOT NULL,
    state text NOT NULL CHECK (state IN ('pending','approved','rejected')),
    created_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz,
    reviewer_id uuid REFERENCES users(id),
    decision_note text
);

ALTER TABLE photos ADD COLUMN IF NOT EXISTS annotation_revision integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS scene_versions (
    id uuid PRIMARY KEY,
    base_version uuid REFERENCES scene_versions(id),
    base_revision integer,
    scene jsonb NOT NULL,
    change jsonb,
    evidence jsonb NOT NULL DEFAULT '[]',
    author_id uuid REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz
);

ALTER TABLE scene_versions ADD COLUMN IF NOT EXISTS discarded_at timestamptz;

CREATE TABLE IF NOT EXISTS scene_head (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    version uuid NOT NULL REFERENCES scene_versions(id),
    revision integer NOT NULL CHECK (revision >= 0)
);

CREATE TABLE IF NOT EXISTS scene_publications (
    revision integer PRIMARY KEY,
    version uuid NOT NULL REFERENCES scene_versions(id),
    previous_version uuid NOT NULL REFERENCES scene_versions(id),
    kind text NOT NULL CHECK (kind IN ('publish','rollback')),
    actor_id uuid NOT NULL REFERENCES users(id),
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
