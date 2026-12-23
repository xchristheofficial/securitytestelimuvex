-- The grading scale is copied onto an exam when its results are published, so changing the
-- school's scale later cannot rewrite report cards that families already have.
alter table exams add column scale jsonb;
update exams e set scale = (select jsonb_agg(jsonb_build_object('label', b.label, 'min_percent', b.min_percent, 'points', b.points, 'descriptor', b.descriptor) order by b.min_percent desc) from grade_bands b where b.school_id = e.school_id)
  where e.status = 'published';
alter table exams add constraint published_exam_has_scale check (status <> 'published' or scale is not null);
