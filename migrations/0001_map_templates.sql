-- M0 schema baseline. Access-control relations precede public CRUD endpoints.
CREATE TABLE map_templates (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version > 0),
    map_data JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(map_data) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
