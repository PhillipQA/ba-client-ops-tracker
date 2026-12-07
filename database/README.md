# Database

The app uses **PostgreSQL** (on Northflank in production), reached through `DATABASE_URL`.

Two files:

- [`schema.sql`](schema.sql) creates everything the app needs on an **empty** database, at the latest schema version (the number in its last line), plus the two starting sign-ins. It contains no data and no passwords.
- [`migrations.sql`](migrations.sql) brings an **existing** database up to that same version. It holds every database update, oldest first.

## Set up a new database

Run `schema.sql` once, as the same database user the app connects with, so that user owns the tables:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/schema.sql
```

It should end with `BA Client Ops Tracker database ready` and that version number. No `psql`? Open the file in DBeaver (or any SQL client) connected to the database and run the whole script.

`schema.sql` stops without changing anything if the app's tables already exist, so running it against the live database by mistake is harmless. **Never run it to "reset" a database**: it does not copy, keep or remove data.

On Northflank, the database is reachable only inside the project. To run the script from your computer, forward the addon first (Northflank CLI: `northflank forward addon --projectId <project> --addonId <addon>`), then use the forwarded connection string.

## The live database

The live Northflank database was moved from Supabase, so it still carries a few Supabase leftovers that `schema.sql` no longer creates: disabled row-level security policies, the `request_organization_id()` helper, and possibly the `pgcrypto` extension. They are not used and do no harm; leave them, or drop them at a quiet time:

```sql
-- Optional tidy-up on the live database (as the table owner). The app does not use any of these.
do $$ declare r record; begin
  for r in select schemaname, tablename, policyname from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;
drop function if exists public.request_organization_id();
```

## Updating an existing database

When a release changes the database, [CHANGELOG.md](../CHANGELOG.md) says "Database update needed: schema vNN". Before deploying that release, back up the database and run the whole of `migrations.sql`, as the database user the app connects with:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations.sql
```

There is no need to know which version the database is on: every update in the file is safe to run again, and an update that is already applied changes nothing. Each update runs in its own transaction, so if one fails, the ones before it are kept. Fix the cause and run the file again. It ends with `BA Client Ops Tracker database ready` and the latest version.

In DBeaver, open the file connected to the database and run it with **Execute SQL Script** (Alt+X). If DBeaver shows `25P02 current transaction is aborted`, run `rollback;` and then the script again.

`migrations.sql` starts at schema v36. A database older than that needs the older update files from the Git history first.

## Changing the schema

1. Add a section at the end of `migrations.sql`, before its last line: a `-- Schema v<next>: what it does` header, a short note on what changes, then the SQL in `begin; … commit;`. Write it so it can run again (`create table if not exists`, `add column if not exists`, `create or replace function`…).
2. Make the same change in `schema.sql`, so a new install gets it too.
3. Raise the version in the last line of both files.
4. Note it in [CHANGELOG.md](../CHANGELOG.md): "Database update needed: schema v<next>", run `database/migrations.sql`.
5. Run `migrations.sql` on every existing database (the live one and any test copies) before deploying.

## Backups

Use Northflank's addon backups (or `pg_dump`) before running `migrations.sql`. Task evidence, test evidence, email attachments and signed documents are kept in the shared Google Drive, not in the database, so back up Drive separately. The exception is older evidence files that haven't been moved to Drive yet: they are still in `tracker_evidence_files` (Settings › Integrations › Google Drive shows how many).
