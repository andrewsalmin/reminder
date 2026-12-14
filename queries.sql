-- For manual use in psql. Compose runs migrate.py automatically.
\set ON_ERROR_STOP on
BEGIN;
\ir migrations/001_initial.sql
COMMIT;
