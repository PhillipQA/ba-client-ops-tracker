-- Schema v49: RTM test runs.
--
-- Requirements & Traceability gets a Test runs tab: a run executes chosen test cases of an RTM against one build, and
-- every result is kept, so a case has a history across runs and the requirement's Testing stage follows the latest
-- results. Kept in their own tables, not in the workspace save:
--
--   tenant_releases       a release of an RTM (a version such as 4.2) that runs belong to; name is unique per RTM
--   tenant_test_runs      a run: name, release, build, environment, dates, its test cases and testers, open or closed
--   tenant_test_results   one result per case per run: the mark and actual result of each step, a note, the case as
--                         it was run, evidence files (in Google Drive), and who ran it when
--
-- Needs schema v48 (tenant_test_cases) first. Run once on every existing database, before deploying this release, as
-- the database user the app connects with:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/schema-v49-rtm-test-runs.sql
--
-- Safe to run again. Until it is run, the Test runs tab says this update is needed; everything else works as before.

begin;

CREATE TABLE IF NOT EXISTS public.tenant_releases (
    tenant_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    matrix_id text NOT NULL,
    name text NOT NULL,
    data jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_releases_pkey PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_releases_name ON public.tenant_releases USING btree (tenant_id, matrix_id, lower(name));

CREATE TABLE IF NOT EXISTS public.tenant_test_runs (
    tenant_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    matrix_id text NOT NULL,
    release_id uuid,
    data jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_test_runs_pkey PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS tenant_test_runs_matrix ON public.tenant_test_runs USING btree (tenant_id, matrix_id);

CREATE TABLE IF NOT EXISTS public.tenant_test_results (
    tenant_id uuid NOT NULL,
    run_id uuid NOT NULL,
    case_id uuid NOT NULL,
    matrix_id text NOT NULL,
    status text NOT NULL,
    data jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_test_results_pkey PRIMARY KEY (tenant_id, run_id, case_id),
    CONSTRAINT tenant_test_results_run_fkey FOREIGN KEY (tenant_id, run_id)
        REFERENCES public.tenant_test_runs(tenant_id, id) ON DELETE CASCADE,
    CONSTRAINT tenant_test_results_case_fkey FOREIGN KEY (tenant_id, case_id)
        REFERENCES public.tenant_test_cases(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS tenant_test_results_matrix ON public.tenant_test_results USING btree (tenant_id, matrix_id);
CREATE INDEX IF NOT EXISTS tenant_test_results_case ON public.tenant_test_results USING btree (tenant_id, case_id);

commit;

select 'BA Client Ops Tracker database ready' as result, 49 as schema_version;
