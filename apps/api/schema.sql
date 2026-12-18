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

CREATE TABLE IF NOT EXISTS campus_flight_rankings (
    course text PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS campus_flight_scores (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course text NOT NULL REFERENCES campus_flight_rankings(course),
    user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    seconds double precision NOT NULL,
    speed double precision NOT NULL
);

CREATE INDEX IF NOT EXISTS campus_flight_scores_rank ON campus_flight_scores (course,seconds,id);

CREATE TABLE IF NOT EXISTS campus_friends (
    first_id uuid NOT NULL REFERENCES users(id),
    second_id uuid NOT NULL REFERENCES users(id),
    requested_by uuid NOT NULL REFERENCES users(id),
    accepted boolean NOT NULL DEFAULT false,
    first_shares boolean NOT NULL DEFAULT false,
    second_shares boolean NOT NULL DEFAULT false,
    PRIMARY KEY (first_id,second_id),
    CHECK (first_id < second_id AND requested_by IN (first_id,second_id))
);

CREATE TABLE IF NOT EXISTS campus_blocks (
    blocker_id uuid NOT NULL REFERENCES users(id),
    blocked_id uuid NOT NULL REFERENCES users(id),
    PRIMARY KEY (blocker_id,blocked_id),
    CHECK (blocker_id <> blocked_id)
);

CREATE TABLE IF NOT EXISTS campus_chat_limits (
    user_id uuid PRIMARY KEY REFERENCES users(id),
    muted_until timestamptz,
    banned_until timestamptz
);

CREATE TABLE IF NOT EXISTS campus_public_feed (
    singleton boolean PRIMARY KEY CHECK (singleton)
);

INSERT INTO campus_public_feed VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS campus_messages (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sender_id uuid NOT NULL REFERENCES users(id),
    recipient_id uuid REFERENCES users(id),
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    CHECK (recipient_id IS NULL OR sender_id <> recipient_id)
);

ALTER TABLE campus_messages ADD COLUMN IF NOT EXISTS place jsonb;
CREATE INDEX IF NOT EXISTS campus_messages_public ON campus_messages (id) WHERE recipient_id IS NULL;
CREATE INDEX IF NOT EXISTS campus_messages_sender ON campus_messages (sender_id,created_at);
CREATE INDEX IF NOT EXISTS campus_messages_inbox ON campus_messages (recipient_id,sender_id,id);

CREATE TABLE IF NOT EXISTS campus_conversation_clears (
    owner_id uuid NOT NULL REFERENCES users(id),
    partner_id uuid NOT NULL REFERENCES users(id),
    through_id bigint NOT NULL,
    PRIMARY KEY (owner_id,partner_id)
);

CREATE TABLE IF NOT EXISTS campus_message_reports (
    id uuid PRIMARY KEY,
    reporter_id uuid NOT NULL REFERENCES users(id),
    message_id bigint NOT NULL REFERENCES campus_messages(id) ON DELETE CASCADE,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz,
    UNIQUE (reporter_id,message_id)
);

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
