-- attendance
create table attendance_registers (
  school_id uuid not null, id uuid not null default gen_random_uuid(), class_id uuid not null, on_date date not null, session text not null default 'day' check (session in ('day', 'am', 'pm')),
  taken_by uuid references identity.users, taken_at timestamptz not null default now(),
  primary key (school_id, id), unique (school_id, class_id, on_date, session), foreign key (school_id, class_id) references classes
);
create index registers_date on attendance_registers (school_id, on_date);
create table attendance_marks (
  school_id uuid not null, register_id uuid not null, student_id uuid not null, status text not null check (status in ('present', 'absent', 'late', 'excused')), note text,
  primary key (school_id, register_id, student_id),
  foreign key (school_id, register_id) references attendance_registers on delete cascade, foreign key (school_id, student_id) references students on delete cascade
);
create index marks_student on attendance_marks (school_id, student_id);
create table staff_attendance (
  school_id uuid not null, staff_id uuid not null, on_date date not null, status text not null check (status in ('present', 'absent', 'late', 'excused', 'on_leave')), recorded_by uuid references identity.users,
  primary key (school_id, staff_id, on_date), foreign key (school_id, staff_id) references staff on delete cascade
);

-- finance: money is stored as integer minor units in the school's currency
create table fee_items (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), name text not null, amount_minor bigint not null check (amount_minor > 0),
  grade_level_id uuid, term_id uuid, archived boolean not null default false, primary key (school_id, id),
  foreign key (school_id, grade_level_id) references grade_levels, foreign key (school_id, term_id) references terms
);
create table invoices (
  school_id uuid not null, id uuid not null default gen_random_uuid(), number text not null, student_id uuid not null, term_id uuid, issued_on date not null, due_on date not null,
  total_minor bigint not null check (total_minor >= 0), voided_at timestamptz, void_reason text, created_by uuid references identity.users,
  primary key (school_id, id), unique (school_id, number), foreign key (school_id, student_id) references students, foreign key (school_id, term_id) references terms
);
create index invoices_student on invoices (school_id, student_id);
create table invoice_lines (
  school_id uuid not null, id uuid not null default gen_random_uuid(), invoice_id uuid not null, fee_item_id uuid, description text not null, amount_minor bigint not null check (amount_minor > 0),
  primary key (school_id, id), foreign key (school_id, invoice_id) references invoices on delete cascade, foreign key (school_id, fee_item_id) references fee_items
);
create table payments (
  school_id uuid not null, id uuid not null default gen_random_uuid(), receipt_no text not null, invoice_id uuid not null, amount_minor bigint not null check (amount_minor > 0),
  method text not null, reference text, paid_on date not null, received_by uuid references identity.users, voided_at timestamptz, void_reason text, created_at timestamptz not null default now(),
  primary key (school_id, id), unique (school_id, receipt_no), foreign key (school_id, invoice_id) references invoices
);
create index payments_invoice on payments (school_id, invoice_id);
create unique index payment_reference_once on payments (school_id, method, lower(reference)) where reference is not null and voided_at is null;
create view invoice_balances with (security_invoker = true) as
  select i.*, coalesce(p.paid, 0)::bigint as paid_minor, case when i.voided_at is null then i.total_minor - coalesce(p.paid, 0) else 0 end::bigint as balance_minor
  from invoices i left join lateral (select sum(amount_minor) paid from payments where school_id = i.school_id and invoice_id = i.id and voided_at is null) p on true;
grant select on invoice_balances to elimuvex_app;
create table expenses (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), category text not null, description text not null, payee text, amount_minor bigint not null check (amount_minor > 0),
  spent_on date not null, status text not null default 'pending' check (status in ('pending', 'approved', 'declined')), requested_by uuid references identity.users, decided_by uuid references identity.users, decision_note text,
  primary key (school_id, id)
);

-- HR
create table leave_types (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), name text not null, days_per_year int not null, primary key (school_id, id), unique (school_id, name)
);
create table leave_requests (
  school_id uuid not null, id uuid not null default gen_random_uuid(), staff_id uuid not null, leave_type_id uuid not null, starts_on date not null, ends_on date not null, days int not null check (days > 0),
  reason text, status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')), decided_by uuid references identity.users, decision_note text, created_at timestamptz not null default now(),
  primary key (school_id, id), check (ends_on >= starts_on), foreign key (school_id, staff_id) references staff on delete cascade, foreign key (school_id, leave_type_id) references leave_types
);

-- communication
create table announcements (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), title text not null, body text not null,
  audience text not null check (audience in ('everyone', 'staff', 'students', 'parents')), class_id uuid, is_pinned boolean not null default false, author_id uuid references identity.users, created_at timestamptz not null default now(),
  primary key (school_id, id), foreign key (school_id, class_id) references classes on delete cascade
);
create table conversations (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), subject text not null, involves_student boolean not null default false, created_by uuid references identity.users, last_message_at timestamptz not null default now(),
  primary key (school_id, id)
);
create table conversation_members (
  school_id uuid not null, conversation_id uuid not null, user_id uuid not null references identity.users, last_read_at timestamptz,
  primary key (school_id, conversation_id, user_id), foreign key (school_id, conversation_id) references conversations on delete cascade
);
create table messages (
  school_id uuid not null, id uuid not null default gen_random_uuid(), conversation_id uuid not null, sender_id uuid not null references identity.users, body text not null, created_at timestamptz not null default now(),
  primary key (school_id, id), foreign key (school_id, conversation_id) references conversations on delete cascade
);
create index messages_thread on messages (school_id, conversation_id, created_at);
create table notifications (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), user_id uuid not null references identity.users, title text not null, body text, link text, read_at timestamptz, created_at timestamptz not null default now(),
  primary key (school_id, id)
);
create index notifications_user on notifications (school_id, user_id, created_at desc);

-- library
create table books (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), title text not null, author text not null, isbn text, publisher text, category text, shelf text, primary key (school_id, id)
);
create table book_copies (
  school_id uuid not null, id uuid not null default gen_random_uuid(), book_id uuid not null, barcode text not null, status text not null default 'available' check (status in ('available', 'lost', 'withdrawn')),
  primary key (school_id, id), unique (school_id, barcode), foreign key (school_id, book_id) references books on delete cascade
);
create table loans (
  school_id uuid not null, id uuid not null default gen_random_uuid(), copy_id uuid not null, student_id uuid, staff_id uuid, loaned_on date not null, due_on date not null, returned_on date, issued_by uuid references identity.users,
  primary key (school_id, id), check (num_nonnulls(student_id, staff_id) = 1),
  foreign key (school_id, copy_id) references book_copies, foreign key (school_id, student_id) references students, foreign key (school_id, staff_id) references staff
);
create unique index one_loan_per_copy on loans (school_id, copy_id) where returned_on is null;

-- transport
create table vehicles (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), registration text not null, description text, capacity int not null, primary key (school_id, id), unique (school_id, registration)
);
create table routes (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), name text not null, vehicle_id uuid, driver_name text, driver_phone text,
  primary key (school_id, id), unique (school_id, name), foreign key (school_id, vehicle_id) references vehicles on delete set null (vehicle_id)
);
create table route_stops (
  school_id uuid not null, id uuid not null default gen_random_uuid(), route_id uuid not null, name text not null, pickup_time time, dropoff_time time, position int not null,
  primary key (school_id, id), unique (school_id, id, route_id), foreign key (school_id, route_id) references routes on delete cascade
);
create table route_riders (
  school_id uuid not null, student_id uuid not null, route_id uuid not null, stop_id uuid not null, primary key (school_id, student_id),
  foreign key (school_id, student_id) references students on delete cascade, foreign key (school_id, stop_id, route_id) references route_stops (school_id, id, route_id) on delete cascade
);
create table trips (
  school_id uuid not null, id uuid not null default gen_random_uuid(), route_id uuid not null, on_date date not null, direction text not null check (direction in ('pickup', 'dropoff')),
  started_at timestamptz not null default now(), ended_at timestamptz, started_by uuid references identity.users,
  primary key (school_id, id), unique (school_id, route_id, on_date, direction), foreign key (school_id, route_id) references routes
);
create table trip_riders (
  school_id uuid not null, trip_id uuid not null, student_id uuid not null, boarded_at timestamptz, alighted_at timestamptz, no_show boolean not null default false,
  primary key (school_id, trip_id, student_id), foreign key (school_id, trip_id) references trips on delete cascade, foreign key (school_id, student_id) references students on delete cascade
);

-- events, visitors, behaviour, safeguarding
create table events (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), title text not null, description text, location text, starts_at timestamptz not null, ends_at timestamptz not null,
  audience text not null check (audience in ('everyone', 'staff', 'students', 'parents')), class_id uuid, created_by uuid references identity.users,
  primary key (school_id, id), check (ends_at >= starts_at), foreign key (school_id, class_id) references classes on delete cascade
);
create table event_rsvps (
  school_id uuid not null, event_id uuid not null, user_id uuid not null references identity.users, response text not null check (response in ('yes', 'no', 'maybe')),
  primary key (school_id, event_id, user_id), foreign key (school_id, event_id) references events on delete cascade
);
create table visitors (
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), full_name text not null, phone text, organisation text, purpose text not null, host text, badge_no text,
  signed_in_at timestamptz not null default now(), signed_out_at timestamptz, recorded_by uuid references identity.users, primary key (school_id, id)
);
create table behaviour_records (
  school_id uuid not null, id uuid not null default gen_random_uuid(), student_id uuid not null, kind text not null check (kind in ('merit', 'incident')), category text not null, points int not null default 1,
  description text not null, action_taken text, share_with_parents boolean not null default true, recorded_by uuid references identity.users, on_date date not null default app.today(),
  primary key (school_id, id), foreign key (school_id, student_id) references students on delete cascade
);
create table safeguarding_concerns (  -- narratives are encrypted; reading needs safeguarding.manage in the database itself
  school_id uuid not null references schools, id uuid not null default gen_random_uuid(), reference text not null, student_id uuid, category text not null, urgency text not null, narrative_enc text not null, occurred_on date,
  status text not null default 'open' check (status in ('open', 'monitoring', 'referred', 'closed')), reported_by uuid references identity.users, created_at timestamptz not null default now(),
  primary key (school_id, id), unique (school_id, reference), foreign key (school_id, student_id) references students
);
create table concern_actions (
  school_id uuid not null, id uuid not null default gen_random_uuid(), concern_id uuid not null, note_enc text, new_status text, author_id uuid references identity.users, created_at timestamptz not null default now(),
  primary key (school_id, id), foreign key (school_id, concern_id) references safeguarding_concerns
);

select app.protect(t) from unnest(array['attendance_registers','attendance_marks','staff_attendance','fee_items','invoices','invoice_lines','payments','expenses','leave_types','leave_requests',
  'announcements','conversations','books','book_copies','loans','vehicles','routes','route_stops','route_riders','trips','events','visitors','behaviour_records','safeguarding_concerns','concern_actions']::regclass[]) t;
select app.protect(t, false) from unnest(array['conversation_members','messages','notifications','trip_riders','event_rsvps']::regclass[]) t;

create policy concern_read on safeguarding_concerns as restrictive for select to elimuvex_app using (app.has_perm('safeguarding.manage'));
create policy concern_update on safeguarding_concerns as restrictive for update to elimuvex_app using (app.has_perm('safeguarding.manage'));
create policy concern_report on safeguarding_concerns as restrictive for insert to elimuvex_app with check (app.has_perm('safeguarding.report') or app.has_perm('safeguarding.manage'));
create policy action_manage on concern_actions as restrictive to elimuvex_app using (app.has_perm('safeguarding.manage')) with check (app.has_perm('safeguarding.manage'));
revoke delete on safeguarding_concerns, concern_actions, invoices, invoice_lines, payments from elimuvex_app;  -- void or close, never erase
-- a notification is readable only by the person it is for
create policy own_notifications on notifications as restrictive for select to elimuvex_app using (user_id = (select app.user_id()));
