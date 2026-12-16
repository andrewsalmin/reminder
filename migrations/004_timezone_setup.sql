-- Existing UTC values may be deliberate. Only new bot registrations opt out.
ALTER TABLE users ADD COLUMN timezone_configured BOOLEAN NOT NULL DEFAULT TRUE;
