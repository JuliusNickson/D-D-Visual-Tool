-- Sources are private copies. Library edits and deletion must never cascade here.
CREATE TABLE saved_combats (
    id UUID PRIMARY KEY,
    owner TEXT NOT NULL DEFAULT 'local_dm' CHECK (owner = 'local_dm'),
    schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version > 0),
    revision INTEGER NOT NULL CHECK (revision > 0),
    sources JSONB NOT NULL CHECK (jsonb_typeof(sources) = 'object' AND octet_length(sources::text) <= 8388608),
    state JSONB NOT NULL CHECK (jsonb_typeof(state) = 'object' AND octet_length(state::text) <= 65536)
);

CREATE TABLE combat_events (
    combat_id UUID NOT NULL REFERENCES saved_combats(id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    request_id UUID NOT NULL,
    actor TEXT NOT NULL DEFAULT 'local_dm' CHECK (actor = 'local_dm'),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 65536),
    PRIMARY KEY (combat_id, revision),
    UNIQUE (combat_id, request_id)
);

-- Creation retries arrive before the client knows the encounter ID.
CREATE UNIQUE INDEX combat_creation_requests ON combat_events(actor, request_id)
    WHERE revision = 1;
