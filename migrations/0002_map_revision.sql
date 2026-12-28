ALTER TABLE map_templates
    ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0);
