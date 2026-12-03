-- Schema v48: RTM test cases.
--
-- Requirements & Traceability gets a Test cases tab: test cases written or imported under an RTM, each linked to one
-- or more of its requirements, with numbered steps and an expected result per step. They are kept in their own table,
-- not in the workspace save, so a long list of cases never slows down saving the rest of the workspace:
--
--   tenant_id, id      the account and the test case
--   matrix_id          the RTM it belongs to (an id inside the workspace's RTM list)
--   code               its ID in that RTM, such as TC-001; unique per RTM
--   data               the test case: title, requirements, type, priority, status, preconditions, test data, steps,
--                      owner, and who created and last changed it
--
-- Run once on every existing database, before deploying this release, as the database user the app connects with:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/schema-v48-rtm-test-cases.sql
--
-- Safe to run again. Until it is run, the Test cases tab says this update is needed; everything else works as before.

begin;

CREATE TABLE IF NOT EXISTS public.tenant_test_cases (
    tenant_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    matrix_id text NOT NULL,
    code text NOT NULL,
    data jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_test_cases_pkey PRIMARY KEY (tenant_id, id),
    CONSTRAINT tenant_test_cases_code_key UNIQUE (tenant_id, matrix_id, code)
);

CREATE INDEX IF NOT EXISTS tenant_test_cases_matrix ON public.tenant_test_cases USING btree (tenant_id, matrix_id);

commit;

select 'BA Client Ops Tracker database ready' as result, 48 as schema_version;
