-- Schema v50: RTM defects.
--
-- Requirements & Traceability gets a Defects tab: a bug raised from a failed or blocked test case in a test run, tied
-- to the case, its requirements and the run, and followed until a retest passes (a passing retest closes it, a failing
-- one reopens it). Kept in its own table, not in the workspace save:
--
--   tenant_id, id      the account and the defect
--   matrix_id          the RTM it belongs to (an id inside the workspace's RTM list)
--   code               its ID in that RTM, such as DEF-001; unique per RTM
--   data               the defect: title, severity, priority, status, steps to reproduce, expected and actual result,
--                      environment, build, assignee, linked requirements, test cases and runs, and its history
--
-- Needs schema v49 first. Run once on every existing database, before deploying this release, as the database user
-- the app connects with:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/schema-v50-rtm-defects.sql
--
-- Safe to run again. Until it is run, the Defects tab says this update is needed; everything else works as before.

begin;

CREATE TABLE IF NOT EXISTS public.tenant_defects (
    tenant_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    matrix_id text NOT NULL,
    code text NOT NULL,
    data jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_defects_pkey PRIMARY KEY (tenant_id, id),
    CONSTRAINT tenant_defects_code_key UNIQUE (tenant_id, matrix_id, code)
);

CREATE INDEX IF NOT EXISTS tenant_defects_matrix ON public.tenant_defects USING btree (tenant_id, matrix_id);

commit;

select 'BA Client Ops Tracker database ready' as result, 50 as schema_version;
