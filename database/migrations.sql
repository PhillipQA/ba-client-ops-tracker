-- BA Client Ops Tracker: database updates for an existing database.
--
-- schema.sql builds a new, empty database at the latest version. This file brings an existing database (the live one)
-- up to that same version. It holds every update since schema v36, oldest first, each in its own transaction.
--
-- Run the whole file before deploying a release that changes the database (CHANGELOG.md says "Database update
-- needed"), as the database user the app connects with:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations.sql
--
-- Every update is safe to run again: updates already applied change nothing, so there is no need to know which
-- version the database is on. It ends with "BA Client Ops Tracker database ready" and the latest version.
--
-- A new database change: add a section at the end ("-- Schema vNN: what it does"), written so it can run again
-- (if not exists, or replace…), make the same change in schema.sql, and raise the version in both last lines.

-- ==================================================================================================================
-- Schema v36: people added to a tracker by hand.
--
-- A tracker shows in the folder of each of its users: its creator, the people on its projects, and the people its
-- creator or an Administrator adds by hand. This column keeps those added people (account ids). Trackers made before
-- it have nobody added, so the default is an empty list.
--
-- Safe to run again: it changes nothing the second time.

begin;
alter table public.tenant_trackers add column if not exists members jsonb default '[]'::jsonb not null;
commit;

-- ==================================================================================================================
-- Schema v37: trackers that add new Seeds projects as rows.
--
-- A tracker switched on for it ("Add new Seeds projects as rows", in Tracker details) gets a row, with its task, for
-- each new Seeds project of one of its clients that the Seeds sync brings in. Trackers made before it are off.
--
-- Safe to run again: it changes nothing the second time.

begin;
alter table public.tenant_trackers add column if not exists seeds_rows boolean default false not null;
commit;

-- ==================================================================================================================
-- Schema v38: the BA Assistant's memory.
--
-- Each person can ask the BA Assistant to remember short notes (their preferences and standing facts). They are kept
-- here, one row per person. Until this is run the assistant works as before and simply remembers nothing.
--
-- Safe to run again: it changes nothing the second time.

begin;
create table if not exists public.user_assistant_memory (
    tenant_id uuid not null references public.organizations(id) on delete cascade,
    user_id text not null,
    notes jsonb default '[]'::jsonb not null,
    updated_at timestamp with time zone default now() not null,
    primary key (tenant_id, user_id)
);
commit;

-- ==================================================================================================================
-- Schema v39: task timers.
--
-- A person can time their work on a task instead of typing the hours. Their timers are kept here, one row per
-- person, so a closed tab or another device loses nothing. Until this is run, timers are unavailable and the rest of
-- the app works as before.
--
-- Safe to run again: it changes nothing the second time.

begin;
create table if not exists public.user_task_timers (
    tenant_id uuid not null references public.organizations(id) on delete cascade,
    user_id text not null,
    timers jsonb default '[]'::jsonb not null,
    updated_at timestamp with time zone default now() not null,
    primary key (tenant_id, user_id)
);
commit;

-- ==================================================================================================================
-- Schema v40: per-person preferences.
--
-- Each person's own settings that follow them across browsers and devices, one row per person as JSON. The first
-- one is their Action Center layout (which widgets, in what order, how wide). Until this is run, a person's layout is
-- kept only in their browser and the rest of the app works as before.
--
-- Safe to run again: it changes nothing the second time.

begin;
create table if not exists public.user_preferences (
    tenant_id uuid not null references public.organizations(id) on delete cascade,
    user_id text not null,
    prefs jsonb default '{}'::jsonb not null,
    updated_at timestamp with time zone default now() not null,
    primary key (tenant_id, user_id)
);
commit;

-- ==================================================================================================================
-- Schema v41: GitLab tickets from every project, and more about each one.
--
-- Work Hub now pulls the GitLab issues a person is part of from every project they can see: ones they created, ones
-- assigned to them, and ones they commented on. Three columns are added to the cached issues:
--   commented_by_me  the person commented on the issue (kept once found)
--   due_date         the issue's due date, for the Due filter and sorting
--   details          weight, time estimate and spent, checklist progress, iteration, confidential, linked merge
--                    requests, type, and when and by whom it was closed
-- Until this is run, GitLab sync and the ticket list in Work Hub stop with a message asking for it.
--
-- Safe to run again: it changes nothing the second time.

begin;
alter table public.user_gitlab_issues add column if not exists commented_by_me boolean default false not null;
alter table public.user_gitlab_issues add column if not exists due_date date;
alter table public.user_gitlab_issues add column if not exists details jsonb default '{}'::jsonb not null;
create index if not exists user_gitlab_issues_owner_due
    on public.user_gitlab_issues (tenant_id, owner_user_id, instance_url, gitlab_user_id, due_date);
commit;

-- ==================================================================================================================
-- Schema v42: GIT Tracker.
--
-- A GIT Tracker is a special kind of tracker. A person adds a GitLab or GitHub ticket to it from Work Hub (never
-- automatically), and the tracker's template turns the ticket into rows, Tasks and Subtasks under the Client and
-- Project its repository is mapped to. One GIT Tracker can hold tickets of every client.
--
--   tenant_trackers.kind                 'standard' (every tracker so far) or 'git'
--   tenant_trackers.git_config           the GIT template's generation rules, copied when the tracker is made
--   tenant_trackers.git_template_id/_revision   which template, and which revision of it, was copied
--   tenant_tracker_templates.kind        'standard' or 'git'; GIT templates are offered only for GIT Trackers
--   tenant_tracker_templates.generation  a GIT template's rows, column rules and field mapping
--   tenant_git_repository_mappings       per workspace, set by Administrators: repository -> Client and Project
--   tenant_git_tracker_tickets           a ticket added to a GIT Tracker, with the Client and Project it was mapped to
--                                        when it was added (kept even if the mapping changes) and its generation status
--   tenant_git_ticket_tasks              each Task and Subtask a ticket entry generated, and the rule that made it
--   user_github_issues.repository_id, user_gitlab_issues.repository_id
--                                        the provider's stable repository id, filled in by the next sync
--
-- Safe to run again: it changes nothing the second time. Existing trackers and templates become 'standard' and
-- behave exactly as before.

begin;

alter table public.tenant_trackers add column if not exists kind text default 'standard' not null;
alter table public.tenant_trackers add column if not exists git_config jsonb default '{}'::jsonb not null;
alter table public.tenant_trackers add column if not exists git_template_id uuid;
alter table public.tenant_trackers add column if not exists git_template_revision integer;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tenant_trackers_kind_check') then
    alter table public.tenant_trackers
      add constraint tenant_trackers_kind_check check (kind = any (array['standard'::text, 'git'::text]));
  end if;
end $$;
create index if not exists tenant_trackers_git on public.tenant_trackers (tenant_id) where kind = 'git';

alter table public.tenant_tracker_templates add column if not exists kind text default 'standard' not null;
alter table public.tenant_tracker_templates add column if not exists generation jsonb default '{}'::jsonb not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tenant_tracker_templates_kind_check') then
    alter table public.tenant_tracker_templates
      add constraint tenant_tracker_templates_kind_check check (kind = any (array['standard'::text, 'git'::text]));
  end if;
end $$;

create table if not exists public.tenant_git_repository_mappings (
    id uuid default gen_random_uuid() not null primary key,
    tenant_id uuid not null references public.organizations(id) on delete cascade,
    provider text not null check (provider = any (array['github'::text, 'gitlab'::text])),
    instance_url text not null,
    connection_user_id text default ''::text not null,
    repository_id bigint not null check (repository_id > 0),
    repository_path text not null check (length(repository_path) between 1 and 300),
    client_id text not null check (length(client_id) between 1 and 100),
    project_id text not null check (length(project_id) between 1 and 100),
    is_active boolean default true not null,
    created_by text default ''::text not null,
    updated_by text default ''::text not null,
    created_at timestamp with time zone default now() not null,
    updated_at timestamp with time zone default now() not null
);
-- One active mapping per repository; replaced mappings stay, inactive, for history.
create unique index if not exists tenant_git_repository_mappings_active
    on public.tenant_git_repository_mappings (tenant_id, provider, instance_url, repository_id) where is_active;

create table if not exists public.tenant_git_tracker_tickets (
    id uuid not null primary key,
    tenant_id uuid not null references public.organizations(id) on delete cascade,
    tracker_id uuid not null,
    provider text not null check (provider = any (array['github'::text, 'gitlab'::text])),
    instance_url text not null,
    repository_id bigint not null check (repository_id > 0),
    repository_path text not null,
    issue_id bigint not null check (issue_id > 0),
    issue_number integer not null check (issue_number > 0),
    issue_url text not null,
    title_snapshot text default ''::text not null,
    client_id text not null,
    project_id text not null,
    mapping_id uuid,
    template_id uuid,
    template_revision integer,
    generation_status text default 'Pending'::text not null
        check (generation_status = any (array['Pending'::text, 'Processing'::text, 'Completed'::text, 'Failed'::text])),
    generation_error text default ''::text not null,
    attempts integer default 0 not null,
    added_by text not null,
    added_by_name text default ''::text not null,
    created_at timestamp with time zone default now() not null,
    updated_at timestamp with time zone default now() not null,
    foreign key (tenant_id, tracker_id) references public.tenant_trackers(tenant_id, id) on delete cascade
);
-- A ticket is in a GIT Tracker at most once: repeated clicks and concurrent requests meet this constraint.
create unique index if not exists tenant_git_tracker_tickets_once
    on public.tenant_git_tracker_tickets (tenant_id, tracker_id, provider, instance_url, issue_id);
create index if not exists tenant_git_tracker_tickets_issue
    on public.tenant_git_tracker_tickets (tenant_id, provider, instance_url, issue_id);
create index if not exists tenant_git_tracker_tickets_tracker_client
    on public.tenant_git_tracker_tickets (tenant_id, tracker_id, client_id);

create table if not exists public.tenant_git_ticket_tasks (
    id uuid default gen_random_uuid() not null primary key,
    tenant_id uuid not null references public.organizations(id) on delete cascade,
    git_tracker_ticket_id uuid not null references public.tenant_git_tracker_tickets(id) on delete cascade,
    tracker_row_id uuid,
    rule_key text not null check (length(rule_key) between 1 and 120),
    task_id text not null,
    parent_task_id text,
    work_type text not null check (work_type = any (array['Task'::text, 'Subtask'::text])),
    template_id uuid,
    created_at timestamp with time zone default now() not null
);
-- One rule makes a given piece of work once per ticket entry, however often generation is retried.
create unique index if not exists tenant_git_ticket_tasks_once
    on public.tenant_git_ticket_tasks (git_tracker_ticket_id, rule_key);
create index if not exists tenant_git_ticket_tasks_task on public.tenant_git_ticket_tasks (tenant_id, task_id);

alter table public.user_github_issues add column if not exists repository_id bigint;
alter table public.user_gitlab_issues add column if not exists repository_id bigint;

commit;

-- ==================================================================================================================
-- Schema v43: Seeds exceptions.
--
-- Once Seeds is on, only its active employees sign in. Until now every Administrator was let in regardless; that
-- automatic pass is removed. Instead, Internal Admin can let one user sign in with a password without Seeds:
--
--   app_users.seeds_exempt   true: this user may sign in with a password even when Seeds does not list them.
--                            Sign in with Google always needs Seeds. Set only from Internal Admin.
--
-- So nobody is locked out by the change, the first run turns the exception on for each Administrator who is not in
-- their account's Seeds directory today (Seeds on, with a directory). Everyone else starts without it.
-- Until this is run, Administrators keep the old automatic pass and Internal Admin cannot set exceptions.
--
-- Safe to run again: the Administrators are granted only when the column is first added, so an exception Internal
-- Admin later turns off stays off.

begin;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'app_users' and column_name = 'seeds_exempt'
  ) then
    alter table public.app_users add column seeds_exempt boolean default false not null;

    update public.app_users u
       set seeds_exempt = true, updated_at = now()
      from public.tenant_state t
     where t.organization_id = u.organization_id
       and u.deleted_at is null
       and u.role = 'Administrator'
       and t.data->'seeds'->>'connected' = 'true'
       and jsonb_typeof(t.data->'seeds'->'people') = 'array'
       and exists (
         select 1 from jsonb_array_elements(t.data->'seeds'->'people') p
          where btrim(coalesce(p->>'email', '')) <> ''
       )
       and not exists (
         select 1 from jsonb_array_elements(t.data->'seeds'->'people') p
          where lower(btrim(coalesce(p->>'email', ''))) = lower(btrim(u.email))
            and btrim(u.email) <> ''
       );
  end if;
end
$$;

commit;

-- ==================================================================================================================
-- Schema v44: AI keys move to Internal Admin.
--
-- The BA Assistant and the Document Agent now use one key each, set by Internal Admin for every account:
--
--   platform_ai_agents   one row per agent (ba_assistant, document): provider, model and the encrypted key.
--
-- An account gets AI when Internal Admin has turned its AI module on (Internal Admin › the account › Modules).
-- The keys accounts saved before (tenant_ai_agents, and the old shared AI key in tenant_integrations) are no longer
-- used, and are left in place untouched; enter the keys again in Internal Admin › AI.
--
-- Safe to run again.

begin;

create table if not exists public.platform_ai_agents (
    agent_id text NOT NULL,
    provider text NOT NULL,
    model text NOT NULL,
    encrypted_secret text NOT NULL,
    secret_suffix text NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_ai_agents_pkey PRIMARY KEY (agent_id),
    CONSTRAINT platform_ai_agents_agent_id_check CHECK ((agent_id = ANY (ARRAY['ba_assistant'::text, 'document'::text]))),
    CONSTRAINT platform_ai_agents_model_check CHECK (((length(model) >= 1) AND (length(model) <= 100))),
    CONSTRAINT platform_ai_agents_provider_check CHECK ((provider = ANY (ARRAY['gemini'::text, 'openai'::text, 'anthropic'::text, 'deepseek'::text]))),
    CONSTRAINT platform_ai_agents_secret_suffix_check CHECK ((length(secret_suffix) = 4))
);

commit;

-- ==================================================================================================================
-- Schema v45: GIT Tracker rows follow their ticket.
--
-- A GIT Tracker's columns named after a ticket field (Title, Labels, Due date…) or a label group (Priority takes
-- High from priority::high) fill themselves from the ticket. When GitLab or GitHub is synced (sign-in, Sync in Work
-- Hub, Refresh in the GIT Tracker) they are updated to what the ticket says now, except cells a person changed by
-- hand, which are pinned.
--
--   tenant_git_tracker_tickets.follows_ticket   whether the entry's rows follow the ticket (on unless turned off)
--   tenant_git_tracker_tickets.pinned_cells     row id -> column ids changed by hand, which a refresh leaves alone
--   tenant_git_tracker_tickets.refreshed_at     when the rows were last compared with the ticket
--
-- Safe to run again. Until it is run, GIT Trackers work as before: new rows still fill from the ticket, but nothing
-- is refreshed.

begin;

alter table public.tenant_git_tracker_tickets add column if not exists follows_ticket boolean default true not null;
alter table public.tenant_git_tracker_tickets add column if not exists pinned_cells jsonb default '{}'::jsonb not null;
alter table public.tenant_git_tracker_tickets add column if not exists refreshed_at timestamp with time zone;

commit;

-- ==================================================================================================================
-- Schema v46: saves write only the records that changed.
--
-- Until now every save rewrote every row of the record tables (clients, projects, tasks, inquiries, activity,
-- planner, statuses, settings), so a one-field edit cost as much as the whole workspace. save_tenant_changes_v1 takes
-- only the rows that changed and the ids removed, under the same lock and revision check as save_tenant_state_v16.
-- Users (app_users) are still written whole. If a table's rows turn out to be out of step with the workspace (written
-- elsewhere), nothing is saved and the server saves in full instead, which puts them right.
--
-- Safe to run again. Until it is run, saves work as before (every row rewritten); the server notices within ten
-- minutes of running it, without a restart.

begin;

CREATE OR REPLACE FUNCTION public.save_tenant_changes_v1(p_organization_id uuid, p_state jsonb, p_expected_updated_at timestamp with time zone, p_changes jsonb, p_counts jsonb, p_audit_entries jsonb DEFAULT '[]'::jsonb, p_actor_id text DEFAULT NULL::text, p_reason text DEFAULT 'tracker-save'::text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $_$
-- Like save_tenant_state_v16, but writes only the record rows that changed: p_changes holds, per table, the rows to
-- add or update ("upsert") and the ids to remove ("remove"); "replace": true writes the table whole, as v6 does.
-- p_counts holds how many live rows each changed table must have afterwards. When a table does not match, its rows
-- were written elsewhere: nothing is saved (errcode BA046) and the server saves in full instead, which repairs it.
declare
  tenant_status text;
  current_updated_at timestamptz;
  table_name text;
  collection_name text;
  change jsonb;
  row_data jsonb;
  ids text[];
  removed text[];
  column_names text;
  update_columns text;
  requested integer;
  written integer;
  live integer;
  foreign_id boolean;
  counts jsonb := '{}'::jsonb;
  saved_at timestamptz := clock_timestamp();
  supported_tables text[] := array['clients','projects','tasks','inquiries','activity_logs','planner_activities','app_users','task_statuses','app_settings'];
begin
  if jsonb_typeof(p_state) is distinct from 'object' then
    raise exception 'A tracker data object is required.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_changes) is distinct from 'object' or jsonb_typeof(p_counts) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_changes) key where not (key = any(supported_tables))) then
    raise exception 'A valid list of record changes is required.' using errcode = '22023';
  end if;

  -- The same lock and revision check as v16 and v6.
  select status into tenant_status from public.organizations
  where id = p_organization_id and deleted_at is null for update;
  if not found or tenant_status <> 'Active' then
    raise exception 'The workspace is unavailable.' using errcode = '42501';
  end if;
  select updated_at into current_updated_at from public.tenant_state where organization_id = p_organization_id;
  if current_updated_at is distinct from p_expected_updated_at then
    raise exception 'This workspace changed while saving. Reload and reapply your change; nothing was overwritten.' using errcode = '40001';
  end if;

  -- Validate the JSON snapshot before any write, as v6 does.
  for table_name, collection_name in
    select * from (values
      ('clients','clients'), ('projects','projects'), ('tasks','items'),
      ('inquiries','items'), ('activity_logs','activity'),
      ('planner_activities','planner'), ('app_users','accounts')
    ) as groups(table_name, collection_name)
  loop
    row_data := coalesce(p_state->collection_name, '[]'::jsonb);
    if jsonb_typeof(row_data) <> 'array' then
      raise exception 'Invalid % collection.', collection_name using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(row_data) entry
               where jsonb_typeof(entry) <> 'object' or coalesce(entry->>'id','') = '') then
      raise exception 'Every record must have an ID.' using errcode = '22023';
    end if;
    select coalesce(array_agg(entry->>'id'), array[]::text[]) into ids from jsonb_array_elements(row_data) entry;
    if cardinality(ids) <> (select count(distinct id) from unnest(ids) id) then
      raise exception 'Duplicate record IDs are not allowed.' using errcode = '22023';
    end if;
    execute format('select exists (select 1 from public.%I where id = any($1) and organization_id <> $2)', table_name)
      into foreign_id using ids, p_organization_id;
    if foreign_id then
      raise exception 'A record ID belongs to another workspace. No changes were saved.' using errcode = '42501';
    end if;
  end loop;

  foreach table_name in array supported_tables loop
    change := p_changes->table_name;
    continue when change is null;
    row_data := coalesce(change->'upsert', '[]'::jsonb);
    if jsonb_typeof(change) <> 'object' or jsonb_typeof(row_data) <> 'array'
       or jsonb_typeof(coalesce(change->'remove', '[]'::jsonb)) <> 'array' then
      raise exception 'Invalid record changes.' using errcode = '22023';
    end if;
    requested := jsonb_array_length(row_data);
    select coalesce(array_agg(entry->>'id'), array[]::text[]) into ids from jsonb_array_elements(row_data) entry;
    if cardinality(ids) <> (select count(distinct id) from unnest(ids) id) or exists (select 1 from unnest(ids) id where coalesce(id,'') = '') then
      raise exception 'Duplicate record IDs are not allowed.' using errcode = '22023';
    end if;

    if requested > 0 then
      -- Only the privileged Node server can invoke this RPC. Its fixed record mappings select application columns;
      -- tenant ownership is assigned here.
      select string_agg(format('%I', key), ',' order by key),
             string_agg(format('%1$I = excluded.%1$I', key), ',' order by key) filter (where key <> 'id')
        into column_names, update_columns
        from jsonb_object_keys(row_data->0) key
        where key not in ('organization_id','created_at','updated_at','deleted_at','is_platform_admin');
      execute format(
        'insert into public.%1$I (%2$s,organization_id,updated_at,deleted_at)
         select %2$s,$2,$3,null from jsonb_populate_recordset(null::public.%1$I,$1)
         on conflict (id) do update set %3$s,updated_at=excluded.updated_at,deleted_at=null
         where %1$I.organization_id = excluded.organization_id',
        table_name, column_names, update_columns
      ) using row_data, p_organization_id, saved_at;
      get diagnostics written = row_count;
      if written <> requested then
        raise exception 'A record ID belongs to another workspace. No changes were saved.' using errcode = '42501';
      end if;
    end if;

    if coalesce((change->>'replace')::boolean, false) then
      execute format('update public.%I set deleted_at=$3,updated_at=$3 where organization_id=$2 and deleted_at is null and not (id = any($1))', table_name)
        using ids, p_organization_id, saved_at;
    else
      select coalesce(array_agg(value), array[]::text[]) into removed
        from jsonb_array_elements_text(coalesce(change->'remove', '[]'::jsonb)) value;
      if removed && ids then
        raise exception 'A record cannot be saved and removed at once.' using errcode = '22023';
      end if;
      if cardinality(removed) > 0 then
        execute format('update public.%I set deleted_at=$3,updated_at=$3 where organization_id=$2 and deleted_at is null and id = any($1)', table_name)
          using removed, p_organization_id, saved_at;
      end if;
    end if;

    if p_counts ? table_name then
      execute format('select count(*) from public.%I where organization_id=$1 and deleted_at is null', table_name)
        into live using p_organization_id;
      if live <> (p_counts->>table_name)::integer then
        raise exception 'The % rows are out of step with the workspace. Save every record instead.', table_name using errcode = 'BA046';
      end if;
    end if;
    counts := counts || jsonb_build_object(table_name, requested);
  end loop;

  if counts <> '{}'::jsonb then
    insert into public.data_migration_runs (id,organization_id,status,reason,started_at,completed_at,started_by,counts)
    values (gen_random_uuid(),p_organization_id,'completed',p_reason,saved_at,saved_at,p_actor_id,counts);
  end if;

  insert into public.audit_logs
    (id,organization_id,entity_type,entity_id,action,changed_fields,before_data,after_data,changed_by,changed_by_name,source)
  select id,p_organization_id,entity_type,entity_id,action,changed_fields,before_data,after_data,changed_by,changed_by_name,source
  from jsonb_populate_recordset(null::public.audit_logs,coalesce(p_audit_entries,'[]'::jsonb));

  insert into public.tenant_state (organization_id,data,updated_at)
  values (p_organization_id,p_state,saved_at)
  on conflict (organization_id) do update set data=excluded.data,updated_at=excluded.updated_at;

  if p_organization_id = '00000000-0000-0000-0000-000000000001' then
    insert into public.tracker_state (id,data,updated_at) values ('main',p_state,saved_at)
    on conflict (id) do update set data=excluded.data,updated_at=excluded.updated_at;
  end if;

  return jsonb_build_object('ready',true,'syncedAt',saved_at,'counts',counts,'changedRows',true);
end;
$_$;

commit;

-- ==================================================================================================================
-- Schema v47: sign-ins are kept in the database.
--
-- Until now sessions lived only in the server's memory, so every restart or deploy signed everyone out, and a second
-- server instance did not know the first one's sign-ins. public.app_sessions keeps them:
--
--   token_hash     SHA-256 of the session token (the token itself is never stored; a copy of this table signs no one in)
--   user_id, organization_id, account_type   whose session it is
--   user_data      the signed-in user as the server uses it (no password hash)
--   flags          marks such as a Seeds exception sign-in
--   created_at, last_seen_at, expires_at     the 8-hour and idle limits, enforced by the server as before
--
-- Safe to run again. Until it is run, sessions stay in memory as before; the server looks for the table again every
-- ten minutes, so no restart is needed.

begin;

CREATE TABLE IF NOT EXISTS public.app_sessions (
    token_hash text NOT NULL PRIMARY KEY,
    user_id text NOT NULL,
    organization_id text,
    account_type text DEFAULT 'tenant'::text NOT NULL,
    user_data jsonb NOT NULL,
    flags jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_seen_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT app_sessions_token_hash_check CHECK ((token_hash ~ '^[a-f0-9]{64}$'::text))
);

CREATE INDEX IF NOT EXISTS app_sessions_user_idx ON public.app_sessions USING btree (user_id);

CREATE INDEX IF NOT EXISTS app_sessions_expires_idx ON public.app_sessions USING btree (expires_at);

commit;

-- ==================================================================================================================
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

-- ==================================================================================================================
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

-- ==================================================================================================================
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

-- ==================================================================================================================
-- Schema v51: MCP connections.
--
-- People can connect an AI app such as Claude to their own account (Settings › Connectors in claude.ai, with this
-- app's /mcp address). The app signs them in with OAuth and keeps:
--
--   mcp_oauth_clients   apps that registered themselves (OAuth dynamic client registration); no secrets
--   mcp_oauth_codes     one-time sign-in codes, kept a few minutes until the app swaps them for tokens
--   mcp_oauth_tokens    one row per connection: the person, the app, and hashes of its current access and refresh
--                       tokens (the tokens themselves are never stored); revoked_at ends it
--
-- Safe to run again. Until it is run, the MCP address answers that this update is needed; everything else works.

begin;
CREATE TABLE IF NOT EXISTS public.mcp_oauth_clients (
    client_id text NOT NULL PRIMARY KEY,
    client_name text DEFAULT ''::text NOT NULL,
    redirect_uris jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    CONSTRAINT mcp_oauth_clients_id_check CHECK ((length(client_id) between 16 and 100)),
    CONSTRAINT mcp_oauth_clients_name_check CHECK ((length(client_name) <= 200))
);

CREATE TABLE IF NOT EXISTS public.mcp_oauth_codes (
    code_hash text NOT NULL PRIMARY KEY,
    client_id text NOT NULL REFERENCES public.mcp_oauth_clients(client_id) ON DELETE CASCADE,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    user_id text NOT NULL,
    redirect_uri text NOT NULL,
    code_challenge text NOT NULL,
    scope text DEFAULT ''::text NOT NULL,
    resource text DEFAULT ''::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mcp_oauth_codes_hash_check CHECK ((code_hash ~ '^[a-f0-9]{64}$'::text))
);

CREATE TABLE IF NOT EXISTS public.mcp_oauth_tokens (
    id uuid NOT NULL PRIMARY KEY,
    client_id text NOT NULL REFERENCES public.mcp_oauth_clients(client_id) ON DELETE CASCADE,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    user_id text NOT NULL,
    scope text DEFAULT ''::text NOT NULL,
    access_hash text NOT NULL,
    access_expires_at timestamp with time zone NOT NULL,
    refresh_hash text NOT NULL,
    refresh_expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    CONSTRAINT mcp_oauth_tokens_access_check CHECK ((access_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT mcp_oauth_tokens_refresh_check CHECK ((refresh_hash ~ '^[a-f0-9]{64}$'::text))
);
CREATE UNIQUE INDEX IF NOT EXISTS mcp_oauth_tokens_access ON public.mcp_oauth_tokens USING btree (access_hash);
CREATE UNIQUE INDEX IF NOT EXISTS mcp_oauth_tokens_refresh ON public.mcp_oauth_tokens USING btree (refresh_hash);
CREATE INDEX IF NOT EXISTS mcp_oauth_tokens_user ON public.mcp_oauth_tokens USING btree (organization_id, user_id);
commit;

select 'BA Client Ops Tracker database ready' as result, 51 as schema_version;
