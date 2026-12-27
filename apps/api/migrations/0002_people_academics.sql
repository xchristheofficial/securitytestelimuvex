-- Academic structure and people. Primary keys are (school_id, id) and foreign keys
-- carry school_id, so a row can never point at another school's row.

create table academic_years (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(),
  name text not null, starts_on date not null, ends_on date not null, is_current boolean not null default false,
  primary key (school_id, id), unique (school_id, name), check (ends_on > starts_on)
);
create unique index one_current_year on academic_years (school_id) where is_current;
create table terms (
  school_id uuid not null, id uuid not null default gen_random_uuid(), academic_year_id uuid not null,
  name text not null, starts_on date not null, ends_on date not null,
  primary key (school_id, id), unique (school_id, academic_year_id, name), check (ends_on > starts_on),
  foreign key (school_id, academic_year_id) references academic_years
);
create table grade_levels (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(),
  name text not null, position int not null default 0, primary key (school_id, id), unique (school_id, name)
);
create table subjects (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(),
  name text not null, code text not null, primary key (school_id, id), unique (school_id, code)
);
create table staff (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(),
  user_id uuid references identity.users, staff_no text not null, full_name text not null, email text, phone text,
  job_title text not null, department text,
  employment_type text not null default 'full_time' check (employment_type in ('full_time', 'part_time', 'contract', 'volunteer')),
  status text not null default 'active' check (status in ('active', 'on_leave', 'left')),
  hired_on date, left_on date, national_id_enc text, created_at timestamptz not null default now(),
  primary key (school_id, id), unique (school_id, staff_no), unique (school_id, user_id)
);
create table classes (
  school_id uuid not null, id uuid not null default gen_random_uuid(),
  name text not null, grade_level_id uuid not null, academic_year_id uuid not null, class_teacher_id uuid, room text, capacity int,
  primary key (school_id, id), unique (school_id, academic_year_id, name),
  foreign key (school_id, grade_level_id) references grade_levels,
  foreign key (school_id, academic_year_id) references academic_years,
  foreign key (school_id, class_teacher_id) references staff on delete set null (class_teacher_id)
);
create table students (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(),
  user_id uuid references identity.users, admission_no text not null,
  first_name text not null, middle_name text, last_name text not null, gender text not null default 'undisclosed',
  date_of_birth date, class_id uuid, enrolled_on date, address text, previous_school text,
  status text not null default 'active' check (status in ('active', 'graduated', 'transferred', 'withdrawn')),
  created_at timestamptz not null default now(),
  primary key (school_id, id), unique (school_id, admission_no), unique (school_id, user_id),
  foreign key (school_id, class_id) references classes on delete set null (class_id)
);
create index students_class on students (school_id, class_id);
create table enrolments (  -- class history
  school_id uuid not null, id uuid not null default gen_random_uuid(), student_id uuid not null, class_id uuid not null,
  from_date date not null, to_date date, primary key (school_id, id),
  foreign key (school_id, student_id) references students on delete cascade,
  foreign key (school_id, class_id) references classes
);
create unique index one_open_enrolment on enrolments (school_id, student_id) where to_date is null;
create function app.track_enrolment() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.class_id is not distinct from old.class_id and new.status = old.status then return null; end if;
  update enrolments set to_date = app.today() where school_id = new.school_id and student_id = new.id and to_date is null;
  if new.class_id is not null and new.status = 'active' then
    insert into enrolments (school_id, student_id, class_id, from_date) values (new.school_id, new.id, new.class_id, app.today());
  end if;
  return null;
end $$;
create trigger enrolment_history after insert or update on students for each row execute function app.track_enrolment();

create table guardians (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(),
  user_id uuid references identity.users, full_name text not null, phone text, email text, occupation text, address text,
  primary key (school_id, id), unique (school_id, user_id)
);
create table student_guardians (
  school_id uuid not null, student_id uuid not null, guardian_id uuid not null,
  relationship text not null, is_primary boolean not null default false, can_pickup boolean not null default true,
  primary key (school_id, student_id, guardian_id),
  foreign key (school_id, student_id) references students on delete cascade,
  foreign key (school_id, guardian_id) references guardians on delete cascade
);
create index guardians_students on student_guardians (school_id, guardian_id);
create table student_health (  -- AES-256-GCM ciphertext; see src/crypto.ts
  school_id uuid not null, student_id uuid not null, data_enc text not null, updated_by uuid references identity.users, updated_at timestamptz not null default now(),
  primary key (school_id, student_id), foreign key (school_id, student_id) references students on delete cascade
);
create table files (  -- metadata; content is encrypted in the file store
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(),
  scope text not null check (scope in ('school', 'student', 'lesson', 'assignment', 'submission')), scope_id uuid not null,
  name text not null, mime text not null, size bigint not null, sha256 text not null, uploaded_by uuid references identity.users,
  created_at timestamptz not null default now(), primary key (school_id, id)
);
create index files_scope on files (school_id, scope, scope_id);

create table applications (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), reference text not null,
  first_name text not null, last_name text not null, date_of_birth date not null, gender text not null, grade_level_id uuid not null,
  guardian_name text not null, guardian_relationship text not null, guardian_phone text not null, guardian_email text,
  previous_school text, message text, source text not null default 'online' check (source in ('online', 'office')),
  status text not null default 'received' check (status in ('received', 'reviewing', 'offered', 'declined', 'withdrawn', 'enrolled')),
  decision_note text, decided_by uuid references identity.users, student_id uuid, created_at timestamptz not null default now(),
  primary key (school_id, id), unique (school_id, reference),
  foreign key (school_id, grade_level_id) references grade_levels, foreign key (school_id, student_id) references students
);

-- timetable
create table courses (  -- a subject taught to a class
  school_id uuid not null, id uuid not null default gen_random_uuid(), class_id uuid not null, subject_id uuid not null, teacher_id uuid,
  primary key (school_id, id), unique (school_id, class_id, subject_id), unique (school_id, id, class_id),
  foreign key (school_id, class_id) references classes on delete cascade, foreign key (school_id, subject_id) references subjects,
  foreign key (school_id, teacher_id) references staff on delete set null (teacher_id)
);
create index courses_teacher on courses (school_id, teacher_id);
create table periods (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(),
  name text not null, starts_at time not null, ends_at time not null, is_break boolean not null default false,
  primary key (school_id, id), unique (school_id, name), check (ends_at > starts_at)
);
create table timetable_slots (
  school_id uuid not null, id uuid not null default gen_random_uuid(), course_id uuid not null, class_id uuid not null, period_id uuid not null,
  weekday int not null check (weekday between 1 and 7), room text,
  primary key (school_id, id), unique (school_id, class_id, weekday, period_id),
  foreign key (school_id, course_id, class_id) references courses (school_id, id, class_id) on delete cascade,
  foreign key (school_id, period_id) references periods
);

select app.protect(t) from unnest(array['academic_years','terms','grade_levels','subjects','staff','classes','students','enrolments','guardians',
  'student_guardians','student_health','files','applications','courses','periods','timetable_slots']::regclass[]) t;

create policy health_only on student_health as restrictive to elimuvex_app using (app.has_perm('health.read')) with check (app.has_perm('health.read'));

-- ---- who can see whom --------------------------------------------------------
-- These run with the caller's rights, so RLS still applies inside them.
create function app.my_staff_id() returns uuid language sql stable as
$$ select id from public.staff where school_id = app.school_id() and user_id = app.user_id() $$;
create function app.own_student_ids() returns setof uuid language sql stable as $$  -- self, or own children
  select id from public.students where school_id = app.school_id() and user_id = app.user_id()
  union
  select sg.student_id from public.student_guardians sg join public.guardians g on g.school_id = sg.school_id and g.id = sg.guardian_id
  where g.school_id = app.school_id() and g.user_id = app.user_id()
$$;
create function app.taught_class_ids() returns setof uuid language sql stable as $$
  select id from public.classes where school_id = app.school_id() and class_teacher_id = app.my_staff_id()
  union select class_id from public.courses where school_id = app.school_id() and teacher_id = app.my_staff_id()
$$;
create function app.visible_student_ids() returns setof uuid language sql stable as $$
  select id from public.students where school_id = app.school_id() and app.has_perm('students.read_all')
  union select id from public.students where school_id = app.school_id() and class_id in (select app.taught_class_ids())
  union select app.own_student_ids()
$$;
create function app.manages_course(c uuid) returns boolean language sql stable as $$
  select app.has_perm('learning.manage_all') or (app.has_perm('learning.teach') and exists (
    select 1 from public.courses where school_id = app.school_id() and id = c and teacher_id = app.my_staff_id()))
$$;
create function app.visible_course_ids() returns setof uuid language sql stable as $$
  select id from public.courses where school_id = app.school_id() and (app.has_perm('learning.manage_all') or teacher_id = app.my_staff_id())
  union select c.id from public.courses c join public.students s on s.school_id = c.school_id and s.class_id = c.class_id
  where c.school_id = app.school_id() and s.id in (select app.own_student_ids())
$$;
