-- ELIMUVEX Vision.
-- What runs: QR identity cards. A card holds a signed random id, no personal data and no biometrics.
-- What does not run: face recognition or any other biometric identification. There is deliberately
-- no template table. The capability row exists so it can be shown as locked, and the trigger below
-- refuses to enable it without an operator-recorded validation that the app role cannot write.
create schema vision;
create schema biometric;
grant usage on schema vision, biometric to elimuvex_app;

create table vision.id_cards (
  school_id uuid not null, id uuid not null default gen_random_uuid(), student_id uuid not null, issued_at timestamptz not null default now(), issued_by uuid references identity.users, revoked_at timestamptz,
  primary key (school_id, id), foreign key (school_id, student_id) references public.students on delete cascade
);
create unique index one_live_card on vision.id_cards (school_id, student_id) where revoked_at is null;
create table vision.gate_events (
  school_id uuid not null, id uuid not null default gen_random_uuid(), student_id uuid not null, card_id uuid not null, direction text not null check (direction in ('in', 'out')),
  at timestamptz not null default now(), location text, recorded_by uuid references identity.users,
  primary key (school_id, id), foreign key (school_id, student_id) references public.students on delete cascade, foreign key (school_id, card_id) references vision.id_cards on delete cascade
);
create index gate_recent on vision.gate_events (school_id, at desc);
create table vision.capabilities (
  school_id uuid not null references public.schools, id text not null check (id in ('qr_attendance', 'biometric_attendance')), enabled boolean not null default false,
  primary key (school_id, id)
);

create table biometric.validations (  -- platform-wide evidence that a method was independently validated; operators only
  id uuid primary key default gen_random_uuid(), method text not null, report_reference text not null, approved_by text not null, approved_at timestamptz not null default now(), expires_at timestamptz not null
);
create table biometric.consents (
  school_id uuid not null, id uuid not null default gen_random_uuid(), student_id uuid not null, guardian_id uuid not null, purpose text not null check (purpose in ('photo_on_id', 'biometric_attendance')),
  decision text not null check (decision in ('granted', 'refused', 'withdrawn')), evidence text not null, recorded_by uuid references identity.users, recorded_at timestamptz not null default now(),
  primary key (school_id, id), foreign key (school_id, student_id, guardian_id) references public.student_guardians on delete cascade
);

create function vision.guard_capability() returns trigger language plpgsql as $$
begin
  if new.id = 'biometric_attendance' and new.enabled and not exists (select 1 from biometric.validations where method = 'biometric_attendance' and expires_at > now()) then
    raise exception 'Biometric attendance is locked: no current independent validation is on record.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard before insert or update on vision.capabilities for each row execute function vision.guard_capability();

select app.protect('vision.id_cards'), app.protect('vision.gate_events'), app.protect('vision.capabilities'), app.protect('biometric.consents');
create policy consent_managers on biometric.consents as restrictive to elimuvex_app using (app.has_perm('vision.manage')) with check (app.has_perm('vision.manage'));
revoke update, delete on biometric.consents from elimuvex_app;  -- history: a change of mind is a new row
alter table biometric.validations enable row level security;
alter table biometric.validations force row level security;
create policy read_only on biometric.validations for select to elimuvex_app using (true);
grant select on biometric.validations to elimuvex_app;
