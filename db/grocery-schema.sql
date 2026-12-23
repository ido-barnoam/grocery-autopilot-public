-- Grocery Autopilot's storage in Supabase (DESIGN.md D5).
--
-- Everything goes in its own schema, grocery, and the app logs in as its own role, grocery_app,
-- which can read and write the grocery tables and nothing else.
--
-- How to run: Supabase dashboard > SQL Editor > New query > paste this whole file > Run.
-- The result at the bottom is grocery_app's new password. It goes into GROCERY_DATABASE_URL in
-- secrets.env (GUIDE.md). It is not stored anywhere else, so copy it before closing.
-- Running the file again is safe: nothing is deleted, and grocery_app gets a new password
-- (then GROCERY_DATABASE_URL must be updated with it, on the laptop and in Vercel).

create schema if not exists grocery;

-- Small saved values by name: the remembered choices, one row each.
create table if not exists grocery.kv (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

-- One row per fill: lines, candidates for needs_choice, errors (DESIGN.md 4.4).
create table if not exists grocery.runs (
  id text primary key,
  started_at timestamptz not null default now(),
  report jsonb not null
);

-- Locks, e.g. "fill". Taken by inserting a row, or by replacing one whose time has run out.
create table if not exists grocery.locks (
  name text primary key,
  expires_at timestamptz not null
);

-- The app's own login, with a new random password.
select set_config('grocery.new_password', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), false);
do $$
begin
  if exists (select from pg_roles where rolname = 'grocery_app') then
    execute format('alter role grocery_app with login password %L', current_setting('grocery.new_password'));
  else
    execute format('create role grocery_app with login password %L', current_setting('grocery.new_password'));
  end if;
end
$$;

-- grocery_app may use the grocery tables, including ones added later, and nothing else.
grant usage on schema grocery to grocery_app;
grant select, insert, update, delete on all tables in schema grocery to grocery_app;
alter default privileges in schema grocery grant select, insert, update, delete on tables to grocery_app;
alter role grocery_app set search_path = grocery;

-- The password, for GROCERY_DATABASE_URL. Copy it now.
select current_setting('grocery.new_password') as grocery_app_password;
