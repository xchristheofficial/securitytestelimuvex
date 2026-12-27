-- Looking a student up (class, guardians, contact details) no longer opens their results, attendance, behaviour and documents.
-- The office, library, transport and finance need the first; only people responsible for the child's education or safety need the second.
create function app.student_record_ids() returns setof uuid language sql stable as $$
  select id from public.students where school_id = app.school_id() and app.has_perm('students.records')
  union select id from public.students where school_id = app.school_id() and class_id in (select app.taught_class_ids())
  union select app.own_student_ids()
$$;
-- Row security applies to this login too, so an update without a school would change nothing and say nothing.
-- Going school by school also records the change in each school's audit log.
alter table public.schools no force row level security;
do $$
declare s uuid;
begin
  for s in select id from public.schools loop
    perform set_config('app.school_id', s::text, true);
    update public.roles set permissions = array_append(permissions, 'students.records')
      where 'students.read_all' = any (permissions) and permissions && array['students.write', 'safeguarding.manage'] and not 'students.records' = any (permissions);
  end loop;
  perform set_config('app.school_id', '', true);
end $$;
alter table public.schools force row level security;
