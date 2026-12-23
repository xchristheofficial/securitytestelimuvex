-- Foundation: request context, identity, schools, memberships, roles, audit.
--
-- Three database roles are used at run time (created by scripts/migrate.ts):
--   elimuvex_owner  owns the schema and runs migrations. FORCE RLS applies to it too.
--   elimuvex_app    serves tenant requests. Cannot read password hashes or sessions.
--   elimuvex_auth   sign-in only. Cannot read any school records.
-- None of them is a superuser and none has BYPASSRLS.

create schema app;
create schema identity;
grant usage on schema app, public to elimuvex_app, elimuvex_auth;
grant usage on schema identity to elimuvex_app, elimuvex_auth;

-- ---- request context -------------------------------------------------------
-- Set with set_config(..., is_local => true) at the start of each transaction.
-- When nothing is set these return null, so every policy fails closed.
create function app.school_id() returns uuid language sql stable parallel safe as
$$ select nullif(current_setting('app.school_id', true), '')::uuid $$;
create function app.user_id() returns uuid language sql stable parallel safe as
$$ select nullif(current_setting('app.user_id', true), '')::uuid $$;
create function app.has_perm(p text) returns boolean language sql stable parallel safe as
$$ select p = any (string_to_array(coalesce(current_setting('app.permissions', true), ''), ',')) $$;

-- ---- identity (global: a person can belong to many schools) -----------------
create table identity.users (
  id uuid primary key default gen_random_uuid(),
  email text check (email = lower(email)),
  username text check (username = lower(username)),
  full_name text not null,
  password_hash text not null,
  must_change_password boolean not null default false,
  mfa_secret_enc text,
  mfa_enabled boolean not null default false,
  mfa_last_step bigint not null default 0,
  failed_logins int not null default 0,
  locked_until timestamptz,
  status text not null default 'active' check (status in ('active', 'disabled')),
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  check (email is not null or username is not null)
);
create unique index users_email on identity.users (email);
create unique index users_username on identity.users (username);

create table identity.recovery_codes (
  user_id uuid not null references identity.users on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  primary key (user_id, code_hash)
);
create table identity.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references identity.users on delete cascade,
  token_hash text not null unique,
  kind text not null check (kind in ('cookie', 'bearer')),
  user_agent text,
  ip inet,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index sessions_user on identity.sessions (user_id);
create table identity.password_resets (
  token_hash text primary key,
  user_id uuid not null references identity.users on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);
create table identity.auth_events (
  id bigint generated always as identity primary key,
  user_id uuid references identity.users on delete set null,
  event text not null,
  ip inet,
  at timestamptz not null default now()
);

-- ---- schools ---------------------------------------------------------------
create table public.schools (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name text not null,
  motto text,
  country text not null check (country ~ '^[A-Z]{2}$'),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  timezone text not null,
  locale text not null default 'en',
  brand_color text not null default '#0C5A4B' check (brand_color ~ '^#[0-9A-Fa-f]{6}$'),
  address text, phone text, email text, website text,
  logo_file_id uuid,
  admissions_open boolean not null default false,
  require_staff_mfa boolean not null default false,
  created_at timestamptz not null default now()
);
create function app.today() returns date language sql stable as
$$ select (now() at time zone coalesce((select timezone from public.schools where id = app.school_id()), 'UTC'))::date $$;

create table public.memberships (
  school_id uuid not null references public.schools,
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references identity.users,
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  primary key (school_id, id),
  unique (school_id, user_id)
);
create index memberships_user on public.memberships (user_id);
create table public.roles (
  school_id uuid not null references public.schools,
  id uuid not null default gen_random_uuid(),
  key text,                             -- set for built-in roles
  name text not null,
  description text,
  permissions text[] not null default '{}',
  created_at timestamptz not null default now(),
  primary key (school_id, id),
  unique (school_id, name),
  unique (school_id, key)
);
create table public.membership_roles (
  school_id uuid not null,
  membership_id uuid not null,
  role_id uuid not null,
  primary key (school_id, membership_id, role_id),
  foreign key (school_id, membership_id) references public.memberships on delete cascade,
  foreign key (school_id, role_id) references public.roles
);
create table public.invitations (
  school_id uuid not null references public.schools,
  id uuid not null default gen_random_uuid(),
  email text not null check (email = lower(email)),
  full_name text not null,
  role_ids uuid[] not null,
  link_type text check (link_type in ('staff', 'guardian', 'student')),
  link_id uuid,
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  invited_by uuid references identity.users,
  created_at timestamptz not null default now(),
  primary key (school_id, id)
);

-- ---- audit, idempotency, counters -------------------------------------------
create table public.audit_log (
  school_id uuid not null references public.schools,
  id bigint generated always as identity,
  at timestamptz not null default now(),
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  changed text[],                       -- column names only, never values
  details jsonb,
  request_id text,
  primary key (school_id, id)
);
create index audit_recent on public.audit_log (school_id, at desc);
create function app.audit_immutable() returns trigger language plpgsql as
$$ begin raise exception 'audit_log is append-only' using errcode = '42501'; end $$;
create trigger audit_no_change before update or delete on public.audit_log for each row execute function app.audit_immutable();
create trigger audit_no_truncate before truncate on public.audit_log for each statement execute function app.audit_immutable();

create function app.audit_row() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r jsonb := coalesce(n, o);
  cols text[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into cols from jsonb_object_keys(n) k where n -> k is distinct from o -> k;
    if cols is null then return null; end if;
  end if;
  insert into audit_log (school_id, actor_id, action, entity, entity_id, changed, request_id)
  values (coalesce(r ->> 'school_id', r ->> 'id')::uuid, app.user_id(), lower(tg_op), tg_table_name,
          coalesce(r ->> 'id', r ->> 'student_id', r ->> 'membership_id'), cols, nullif(current_setting('app.request_id', true), ''));
  return null;
end $$;

create table public.idempotency_keys (
  school_id uuid not null references public.schools,
  user_id uuid not null references identity.users,
  key text not null,
  route text not null,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (school_id, user_id, key)
);
create table public.counters (
  school_id uuid not null references public.schools,
  name text not null,
  value bigint not null,
  primary key (school_id, name)
);
create function app.next_number(n text) returns bigint language sql volatile as $$
  insert into public.counters (school_id, name, value) values (app.school_id(), n, 1)
  on conflict (school_id, name) do update set value = public.counters.value + 1 returning value
$$;

-- ---- row-level security ------------------------------------------------------
/* Turns on tenant isolation for one table. Every tenant table goes through this;
   test/isolation.test.ts fails if a table with a school_id column was missed. */
create function app.protect(t regclass, audited boolean default true) returns void language plpgsql as $$
begin
  execute format('alter table %s enable row level security', t);
  execute format('alter table %s force row level security', t);
  execute format('create policy tenant_isolation on %s to elimuvex_app, elimuvex_owner using (school_id = (select app.school_id())) with check (school_id = (select app.school_id()))', t);
  execute format('grant select, insert, update, delete on %s to elimuvex_app', t);
  if audited then
    execute format('create trigger audit after insert or update or delete on %s for each row execute function app.audit_row()', t);
  end if;
end $$;
revoke execute on function app.protect(regclass, boolean) from public;

select app.protect('public.roles'), app.protect('public.membership_roles'), app.protect('public.idempotency_keys', false), app.protect('public.counters', false);

-- memberships: a school sees its own; a person also sees which schools they belong to
alter table public.memberships enable row level security;
alter table public.memberships force row level security;
create policy tenant_isolation on public.memberships to elimuvex_app, elimuvex_owner
  using (school_id = (select app.school_id())) with check (school_id = (select app.school_id()));
create policy own_memberships on public.memberships for select to elimuvex_app using (user_id = (select app.user_id()));
grant select, insert, update, delete on public.memberships to elimuvex_app;
create trigger audit after insert or update or delete on public.memberships for each row execute function app.audit_row();

alter table public.schools enable row level security;
alter table public.schools force row level security;
create policy tenant_isolation on public.schools to elimuvex_app, elimuvex_owner
  using (id = (select app.school_id())) with check (id = (select app.school_id()));
create policy own_schools on public.schools for select to elimuvex_app
  using (exists (select 1 from public.memberships m where m.school_id = schools.id and m.user_id = (select app.user_id()) and m.status = 'active'));
create policy sign_in_lookup on public.schools for select to elimuvex_auth using (true);
grant select, insert, update on public.schools to elimuvex_app;   -- no delete: closing a school is an operator task
grant select (id, slug, name, motto, brand_color, locale, admissions_open) on public.schools to elimuvex_auth;
create trigger audit after insert or update on public.schools for each row execute function app.audit_row();

alter table public.invitations enable row level security;
alter table public.invitations force row level security;
create policy tenant_isolation on public.invitations to elimuvex_app, elimuvex_owner
  using (school_id = (select app.school_id())) with check (school_id = (select app.school_id()));
create policy token_lookup on public.invitations for select to elimuvex_auth using (true);
grant select, insert, update on public.invitations to elimuvex_app;
grant select on public.invitations to elimuvex_auth;
create trigger audit after insert or update on public.invitations for each row execute function app.audit_row();

alter table public.audit_log enable row level security;
alter table public.audit_log force row level security;
create policy tenant_isolation on public.audit_log to elimuvex_app, elimuvex_owner
  using (school_id = (select app.school_id())) with check (school_id = (select app.school_id()));
create policy safeguarding_hidden on public.audit_log as restrictive for select to elimuvex_app
  using (entity not in ('safeguarding_concerns', 'concern_actions') or app.has_perm('safeguarding.manage'));
grant select, insert on public.audit_log to elimuvex_app;

-- identity tables: only the sign-in role has full access
do $$ declare t text; begin
  foreach t in array array['users', 'recovery_codes', 'sessions', 'password_resets', 'auth_events'] loop
    execute format('alter table identity.%I enable row level security', t);
    execute format('alter table identity.%I force row level security', t);
    execute format('create policy sign_in on identity.%I to elimuvex_auth using (true) with check (true)', t);
    execute format('grant select, insert, update, delete on identity.%I to elimuvex_auth', t);
  end loop;
end $$;
-- the app role can see names of people in the current school, and nothing about their credentials
create policy people_in_school on identity.users for select to elimuvex_app
  using (id = (select app.user_id()) or exists (select 1 from public.memberships m where m.user_id = users.id and m.school_id = (select app.school_id())));
grant select (id, email, username, full_name, mfa_enabled, last_login_at, status) on identity.users to elimuvex_app;
