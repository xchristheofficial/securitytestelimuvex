create table lessons (
  school_id uuid not null, id uuid not null default gen_random_uuid(), course_id uuid not null, title text not null, summary text, body text not null default '',
  lesson_date date, meeting_url text, video_url text, status text not null default 'draft' check (status in ('draft', 'published')),
  created_by uuid references identity.users, created_at timestamptz not null default now(),
  primary key (school_id, id), foreign key (school_id, course_id) references courses on delete cascade
);
create index lessons_course on lessons (school_id, course_id);
create table lesson_progress (
  school_id uuid not null, lesson_id uuid not null, student_id uuid not null, completed_at timestamptz not null default now(),
  primary key (school_id, lesson_id, student_id), foreign key (school_id, lesson_id) references lessons on delete cascade, foreign key (school_id, student_id) references students on delete cascade
);
create table assignments (
  school_id uuid not null, id uuid not null default gen_random_uuid(), course_id uuid not null, title text not null, instructions text not null default '',
  due_at timestamptz, max_points numeric(6,2) not null check (max_points > 0), allow_late boolean not null default true,
  status text not null default 'draft' check (status in ('draft', 'published', 'closed')), created_by uuid references identity.users, created_at timestamptz not null default now(),
  primary key (school_id, id), foreign key (school_id, course_id) references courses on delete cascade
);
create index assignments_course on assignments (school_id, course_id);
create table submissions (
  school_id uuid not null, id uuid not null default gen_random_uuid(), assignment_id uuid not null, student_id uuid not null, body text not null default '',
  submitted_at timestamptz, is_late boolean not null default false, points numeric(6,2), feedback text, graded_at timestamptz, graded_by uuid references identity.users,
  primary key (school_id, id), unique (school_id, assignment_id, student_id),
  foreign key (school_id, assignment_id) references assignments on delete cascade, foreign key (school_id, student_id) references students on delete cascade
);
create table quizzes (
  school_id uuid not null, id uuid not null default gen_random_uuid(), course_id uuid not null, title text not null, instructions text not null default '',
  opens_at timestamptz, closes_at timestamptz, duration_minutes int, attempts_allowed int not null default 1,
  status text not null default 'draft' check (status in ('draft', 'published', 'closed')), created_by uuid references identity.users, created_at timestamptz not null default now(),
  primary key (school_id, id), foreign key (school_id, course_id) references courses on delete cascade
);
create table questions (
  school_id uuid not null, id uuid not null default gen_random_uuid(), quiz_id uuid not null, position int not null,
  kind text not null, prompt text not null, options jsonb not null default '[]', answer jsonb not null default '[]', points numeric(5,2) not null default 1,
  primary key (school_id, id), foreign key (school_id, quiz_id) references quizzes on delete cascade
);
create table attempts (
  school_id uuid not null, id uuid not null default gen_random_uuid(), quiz_id uuid not null, student_id uuid not null, attempt_no int not null,
  started_at timestamptz not null default now(), expires_at timestamptz, submitted_at timestamptz,
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted', 'marked')), score numeric(7,2), max_score numeric(7,2),
  primary key (school_id, id), unique (school_id, quiz_id, student_id, attempt_no),
  foreign key (school_id, quiz_id) references quizzes on delete cascade, foreign key (school_id, student_id) references students on delete cascade
);
create unique index one_open_attempt on attempts (school_id, quiz_id, student_id) where status = 'in_progress';
create table attempt_answers (
  school_id uuid not null, attempt_id uuid not null, question_id uuid not null, response jsonb not null, points numeric(5,2), auto_marked boolean not null default false, feedback text,
  primary key (school_id, attempt_id, question_id),
  foreign key (school_id, attempt_id) references attempts on delete cascade, foreign key (school_id, question_id) references questions on delete cascade
);
create table course_posts (
  school_id uuid not null, id uuid not null default gen_random_uuid(), course_id uuid not null, parent_id uuid, author_id uuid not null references identity.users,
  body text not null, removed_at timestamptz, created_at timestamptz not null default now(),
  primary key (school_id, id), foreign key (school_id, course_id) references courses on delete cascade, foreign key (school_id, parent_id) references course_posts on delete cascade
);

create table grade_bands (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), label text not null, min_percent numeric(5,2) not null, points numeric(5,2) not null default 0, descriptor text,
  primary key (school_id, id), unique (school_id, label), unique (school_id, min_percent)
);
create table exams (
  school_id uuid not null, id uuid not null default gen_random_uuid(), name text not null, term_id uuid not null, starts_on date, ends_on date,
  status text not null default 'marking' check (status in ('marking', 'published')), published_at timestamptz, created_at timestamptz not null default now(),
  primary key (school_id, id), unique (school_id, term_id, name), foreign key (school_id, term_id) references terms
);
create table exam_papers (
  school_id uuid not null, id uuid not null default gen_random_uuid(), exam_id uuid not null, course_id uuid not null, max_marks numeric(6,2) not null default 100, held_on date, starts_at time,
  primary key (school_id, id), unique (school_id, exam_id, course_id),
  foreign key (school_id, exam_id) references exams on delete cascade, foreign key (school_id, course_id) references courses
);
create table exam_marks (
  school_id uuid not null, paper_id uuid not null, student_id uuid not null, marks numeric(6,2), is_absent boolean not null default false, remark text, entered_by uuid references identity.users,
  primary key (school_id, paper_id, student_id), check (not (is_absent and marks is not null)),
  foreign key (school_id, paper_id) references exam_papers on delete cascade, foreign key (school_id, student_id) references students on delete cascade
);
create table report_comments (
  school_id uuid not null, exam_id uuid not null, student_id uuid not null, comment text not null, author_id uuid references identity.users,
  primary key (school_id, exam_id, student_id), foreign key (school_id, exam_id) references exams on delete cascade, foreign key (school_id, student_id) references students on delete cascade
);
-- published results are frozen in the database, not only in the user interface
create function app.marks_frozen() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from exam_papers p join exams e on e.school_id = p.school_id and e.id = p.exam_id
             where p.school_id = coalesce(new.school_id, old.school_id) and p.id = coalesce(new.paper_id, old.paper_id) and e.status = 'published') then
    raise exception 'Results are published. Reopen the exam before changing marks.' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;
create trigger frozen before insert or update or delete on exam_marks for each row execute function app.marks_frozen();

select app.protect(t) from unnest(array['lessons','assignments','submissions','quizzes','questions','attempts','course_posts','grade_bands','exams','exam_papers','exam_marks','report_comments']::regclass[]) t;
select app.protect('lesson_progress', false), app.protect('attempt_answers', false);
