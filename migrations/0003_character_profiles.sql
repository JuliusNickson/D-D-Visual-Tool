-- Only the trusted local editor owns profiles in this prototype.
CREATE TABLE character_profiles (
    id UUID PRIMARY KEY,
    owner TEXT NOT NULL DEFAULT 'local_dm' CHECK (owner = 'local_dm'),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    document JSONB NOT NULL CHECK (jsonb_typeof(document) = 'object'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
