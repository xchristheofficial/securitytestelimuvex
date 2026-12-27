import { Check, ExternalLink, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import type { Row } from '../lib/api.ts';
import { WEEKDAYS, ago, clock, date, dateTime, label, name, percent } from '../lib/format.ts';
import { useAct, useGet, useSchool } from '../lib/session.tsx';
import { toast } from '../ui/feedback.tsx';
import { FileList, UploadButton } from '../ui/files.tsx';
import { FormModal, type Field } from '../ui/form.tsx';
import { Avatar, Badge, Bar, Button, Confirm, Empty, Link, Load, PageHead, Panel, Prose, Select, Stats, Tabs, useFilters, useGo } from '../ui/kit.tsx';
import { classOptions } from './people.tsx';

export function TimetableGrid({ periods, slots, onRemove, onAdd, showClass, today }: { periods: Row[]; slots: Row[]; onRemove?: (s: Row) => void; onAdd?: (weekday: number, period: Row) => void; showClass?: boolean; today?: number }) {
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => d <= 5 || onAdd || slots.some((s) => s.weekday === d));
  return <div className="scroll" tabIndex={0} role="region" aria-label="Timetable"><table className="tt"><thead><tr><th scope="col">Time</th>{days.map((d) => <th key={d} scope="col" className={d === today ? 'today' : ''}>{WEEKDAYS[d - 1]}{d === today ? ', today' : ''}</th>)}</tr></thead><tbody>
    {periods.map((p) => p.is_break ? <tr key={p.id} className="brk"><th scope="row" className="small">{clock(p.starts_at)}</th><td colSpan={days.length}>{p.name}</td></tr> : <tr key={p.id}><th scope="row">{p.name}<span className="muted small" style={{ display: 'block', fontWeight: 400 }}>{clock(p.starts_at)} to {clock(p.ends_at)}</span></th>
      {days.map((d) => { const here = slots.filter((s) => s.weekday === d && s.period_id === p.id); return <td key={d}>
        {here.map((s) => <div key={s.id} className="slot"><Link to={`/courses/${s.course_id}`}><b>{s.subject}</b></Link><br />{showClass ? s.class_name : s.teacher ?? 'No teacher'}{s.room ? `, ${s.room}` : ''}{onRemove && <><br /><button className="btn plain sm" style={{ padding: 0, minHeight: 26 }} onClick={() => onRemove(s)} aria-label={`Remove ${s.subject} on ${WEEKDAYS[d - 1]}`}>Remove</button></>}</div>)}
        {onAdd && !here.length && <button className="btn plain sm" onClick={() => onAdd(d, p)} aria-label={`Add a lesson on ${WEEKDAYS[d - 1]}, ${p.name}`}><Plus size={15} aria-hidden />Add</button>}</td>; })}</tr>)}</tbody></table></div>;
}
export function Timetable() {
  const { can, me, isStaff, today } = useSchool(), { f, set } = useFilters({ view: me.staff || me.student || me.children.length ? 'mine' : 'class' });
  const aq = useGet('/academics'), a = aq.data, classes = classOptions(a?.classes), cls = f('class_id') || classes[0]?.[0] || '', mine = f('view') === 'mine';
  const q = useGet<Row[]>(mine ? '/timetable?mine=true' : cls ? `/timetable?class_id=${cls}` : null), weekday = ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return <div className="stack"><PageHead title="Timetable">{can('academics.manage') && <Link className="btn" to="/setup?tab=timetable">Edit timetable</Link>}</PageHead>
    {isStaff && <div className="row"><Select label="Show" value={f('view')} onChange={(v) => set('view', v)} options={[['mine', 'My lessons'], ['class', 'A class']]} />{!mine && !!classes.length && <Select label="Class" value={cls} onChange={(v) => set('class_id', v)} options={classes} />}</div>}
    <Panel flush><Load q={aq}>{(d) => !d.periods.length ? <Empty title="The school day has not been set up yet" /> : !mine && !cls ? <Empty title="No classes yet" /> : <Load q={q}>{(slots) => slots.length ? <TimetableGrid periods={d.periods} slots={slots} showClass={mine && (isStaff || me.children.length > 1)} today={weekday} /> : <Empty title={mine ? 'You have no scheduled lessons' : 'No lessons scheduled for this class'} />}</Load>}</Load></Panel></div>;
}

export function Courses() {
  const { can, isStaff, me } = useSchool(), q = useGet<Row[]>('/courses'), { f, set } = useFilters({ show: 'mine' });
  return <Load q={q}>{(l) => {
    const taught = l.filter((c) => c.teacher_id && c.teacher_id === me.staff?.id), both = taught.length > 0 && taught.length < l.length, rows = both && f('show') === 'mine' ? taught : l;
    const groups = [...new Set(rows.map((c) => c.class_name))];
    return <div className="stack"><PageHead title="Courses" note={isStaff ? 'A course is one subject taught to one class.' : undefined}>{both && <Select label="Show" value={f('show')} onChange={(v) => set('show', v)} options={[['mine', 'Courses I teach'], ['all', 'All courses']]} />}</PageHead>
      {!l.length && <Panel><Empty title="No courses yet" action={can('academics.manage') ? <Link className="btn" to="/setup?tab=courses">Set up courses</Link> : undefined}>{can('academics.manage') ? 'Give each class its subjects and teachers, and the courses appear here.' : 'Courses appear here once the school assigns them.'}</Empty></Panel>}
      {groups.map((g) => <Panel key={g} title={g} flush><ul className="list">{rows.filter((c) => c.class_name === g).map((c) => <li key={c.id}><Link to={`/courses/${c.id}`}><span className="avatar" aria-hidden>{c.code.slice(0, 3)}</span><span className="grow"><b>{c.subject}</b><span className="muted small" style={{ display: 'block' }}>{c.teacher ?? 'No teacher yet'}</span></span>{c.to_mark > 0 && <Badge kind="warn">{c.to_mark} to mark</Badge>}<span className="muted small">{c.lessons} {c.lessons === 1 ? 'lesson' : 'lessons'}</span></Link></li>)}</ul></Panel>)}</div>;
  }}</Load>;
}

export const quizFields: Field[] = [
  { name: 'title', label: 'Title', required: true }, { name: 'instructions', label: 'Instructions', type: 'textarea', rows: 3 },
  { name: 'opens_at', label: 'Opens', type: 'datetime', half: true, hint: 'Blank means as soon as it is published' }, { name: 'closes_at', label: 'Closes', type: 'datetime', half: true },
  { name: 'duration_minutes', label: 'Time limit in minutes', type: 'number', min: 1, max: 600, half: true }, { name: 'attempts_allowed', label: 'Attempts allowed', type: 'number', min: 1, max: 20, required: true, half: true },
];
const assignmentFields: Field[] = [
  { name: 'title', label: 'Title', required: true }, { name: 'instructions', label: 'Instructions', type: 'textarea', rows: 7 }, { name: 'due_at', label: 'Due', type: 'datetime', half: true, hint: 'School time' }, { name: 'max_points', label: 'Marks available', type: 'number', min: 1, max: 1000, required: true, half: true },
  { name: 'allow_late', label: 'Accept work after the due date', type: 'checkbox' }, { name: 'status', label: 'Visibility', type: 'select', required: true, options: [['draft', 'Draft, only you can see it'], ['published', 'Published to the class'], ['closed', 'Closed, no more work accepted']] },
];
const STATUS: Record<string, any> = { draft: 'warn', published: 'good', closed: undefined };
/** Text columns are stored as '' rather than null, so blank optional text is sent as ''. */
export const blankText = (b: Row) => ({ ...b, instructions: b.instructions ?? '' });

export function Course() {
  const { id = '' } = useParams(), { f, set } = useFilters({ tab: 'lessons' }), q = useGet(`/courses/${id}`), { send } = useAct(), go = useGo(), [open, setOpen] = useState('');
  return <Load q={q} rows={8}>{(c) => {
    const m = c.can_manage, tabs: [string, string][] = [['lessons', 'Lessons'], ['work', 'Assignments'], ['quizzes', 'Quizzes'], ['discussion', 'Discussion'], ...(m ? [['marks', 'Marks'], ['people', 'Students']] as [string, string][] : [])];
    return <div className="stack"><PageHead back={['/courses', 'Courses']} title={`${c.subject}, ${c.class_name}`} note={c.teacher ? `Taught by ${c.teacher}` : 'No teacher assigned yet'}>
      {m && f('tab') === 'lessons' && <Link className="btn main" to={`/courses/${id}/lessons/new`}><Plus size={17} aria-hidden />Write a lesson</Link>}{m && f('tab') === 'work' && <Button kind="main" icon={<Plus size={17} />} onClick={() => setOpen('assignment')}>Set an assignment</Button>}{m && f('tab') === 'quizzes' && <Button kind="main" icon={<Plus size={17} />} onClick={() => setOpen('quiz')}>Create a quiz</Button>}</PageHead>
      <Tabs tabs={tabs} value={f('tab')} onChange={(v) => set('tab', v)} />
      {f('tab') === 'lessons' && <Panel flush>{c.lessons.length ? <ul className="list">{c.lessons.map((l: Row) => <li key={l.id}><Link to={`/lessons/${l.id}`}><span className="grow"><b>{l.title}</b><span className="muted small" style={{ display: 'block' }}>{[l.lesson_date && date(l.lesson_date), l.summary].filter(Boolean).join(' · ')}</span></span>{l.live && <Badge kind="info">Live class</Badge>}{l.status === 'draft' ? <Badge kind="warn">Draft</Badge> : m ? <span className="muted small">{l.done_count} of {c.students.length} finished</span> : l.done && <Badge kind="good"><Check size={14} aria-hidden />Finished</Badge>}</Link></li>)}</ul> : <Empty title="No lessons yet">{m ? 'Lessons can hold text, files, a video link and a live class link.' : 'Your teacher has not published any yet.'}</Empty>}</Panel>}
      {f('tab') === 'work' && <Panel flush>{c.assignments.length ? <ul className="list">{c.assignments.map((a: Row) => { const mine = c.my_work.filter((w: Row) => w.assignment_id === a.id); return <li key={a.id}><Link to={`/assignments/${a.id}`}><span className="grow"><b>{a.title}</b><span className="muted small" style={{ display: 'block' }}>{a.due_at ? `Due ${dateTime(a.due_at)}` : 'No due date'}, {a.max_points} marks</span></span>{m ? <><span className="small">{a.graded} of {a.submitted} marked</span><Badge kind={STATUS[a.status]}>{label(a.status)}</Badge></> : mine.length ? mine.map((w: Row) => <Badge key={w.student_id} kind={w.graded_at ? 'good' : w.submitted_at ? 'info' : 'warn'}>{w.graded_at ? `${w.points} of ${a.max_points}` : w.submitted_at ? 'Handed in' : 'Draft saved'}</Badge>) : <Badge>Not started</Badge>}</Link></li>; })}</ul> : <Empty title="No assignments yet" />}</Panel>}
      {f('tab') === 'quizzes' && <Panel flush>{c.quizzes.length ? <ul className="list">{c.quizzes.map((z: Row) => <li key={z.id}><Link to={`/quizzes/${z.id}`}><span className="grow"><b>{z.title}</b><span className="muted small" style={{ display: 'block' }}>{[`${z.questions} ${z.questions === 1 ? 'question' : 'questions'}`, z.duration_minutes && `${z.duration_minutes} minutes`, z.closes_at && `closes ${dateTime(z.closes_at)}`].filter(Boolean).join(', ')}</span></span>{m ? <Badge kind={STATUS[z.status]}>{label(z.status)}</Badge> : z.my_best !== null && <Badge kind="good">Best {percent(z.my_best, 1)}</Badge>}</Link></li>)}</ul> : <Empty title="No quizzes yet" />}</Panel>}
      {f('tab') === 'discussion' && <Discussion id={id} teacher={m} />}
      {f('tab') === 'marks' && m && <Gradebook id={id} />}
      {f('tab') === 'people' && m && <Panel flush>{c.students.length ? <ul className="list">{c.students.map((s: Row) => <li key={s.id}><Link to={`/students/${s.id}`}><Avatar name={name(s)} /><b className="grow">{name(s)}</b><span className="muted small code">{s.admission_no}</span></Link></li>)}</ul> : <Empty title="No students in this class yet" />}</Panel>}
      {open === 'assignment' && <FormModal title="Set an assignment" wide fields={assignmentFields} initial={{ max_points: 100, allow_late: true, status: 'draft' }} onClose={() => setOpen('')} submit={async (b) => { const a = await send('POST', `/courses/${id}/assignments`, blankText(b), b.status === 'published' ? 'Assignment published' : 'Draft saved'); go(`/assignments/${a.id}`); }} />}
      {open === 'quiz' && <FormModal title="Create a quiz" action="Continue to questions" fields={quizFields} initial={{ attempts_allowed: 1 }} onClose={() => setOpen('')} submit={async (b) => { const z = await send('POST', `/courses/${id}/quizzes`, blankText(b)); go(`/quizzes/${z.id}`); }} />}
    </div>;
  }}</Load>;
}
function Discussion({ id, teacher }: { id: string; teacher: boolean }) {
  const { me } = useSchool(), q = useGet<Row[]>(`/courses/${id}/posts`, { every: 45_000 }), { tap } = useAct(), [text, setText] = useState(''), [reply, setReply] = useState(''), area = useRef<HTMLTextAreaElement>(null), may = teacher || !!me.student;
  const post = async (parent_id: string | null, body: string) => { if (body.trim() && await tap('POST', `/courses/${id}/posts`, { body, parent_id })) { if (parent_id) setReply(''); else setText(''); } };
  const one = (p: Row) => <div className="grow"><b>{p.author ?? 'Former member'}</b> <span className="muted small">{ago(p.created_at)}</span><p className="pre">{p.removed ? <span className="muted">This post was removed.</span> : p.body}</p>{!p.removed && <div className="row">{may && !p.parent_id && <button className="btn plain sm" onClick={() => setReply(p.id)}>Reply</button>}{(p.mine || teacher) && <Button kind="plain" sm sure run={() => tap('DELETE', `/courses/${id}/posts/${p.id}`, undefined, 'Post removed')}>Remove</Button>}</div>}</div>;
  return <Panel title="Class discussion" flush>{may && <div className="body"><div className="field"><label htmlFor="post" className="sr">Write to the class</label><textarea id="post" className="in" placeholder="Ask or share something with the whole class" maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} /><div className="row between"><span className="hint">Everyone in this course can read this, including parents.</span><Button kind="main" disabled={!text.trim()} run={() => post(null, text)}>Post</Button></div></div></div>}
    <Load q={q}>{(l) => { const top = l.filter((p) => !p.parent_id); return top.length ? <ul className="list">{top.map((p) => <li key={p.id}><div className="item" style={{ alignItems: 'flex-start' }}><Avatar name={p.author ?? '?'} /><div className="grow stack tight">{one(p)}{l.filter((r) => r.parent_id === p.id).reverse().map((r) => <div key={r.id} className="row" style={{ alignItems: 'flex-start', borderInlineStart: '3px solid var(--line)', paddingInlineStart: 12 }}>{one(r)}</div>)}{reply === p.id && <div className="field"><textarea ref={area} autoFocus className="in" aria-label={`Reply to ${p.author}`} maxLength={5000} /><div className="row"><Button sm kind="main" run={() => post(p.id, area.current?.value ?? '')}>Send reply</Button><Button sm onClick={() => setReply('')}>Cancel</Button></div></div>}</div></div></li>)}</ul> : <Empty title="Nothing posted yet" />; }}</Load></Panel>;
}
function Gradebook({ id }: { id: string }) {
  const q = useGet(`/courses/${id}/gradebook`);
  return <Load q={q}>{(d) => (!d.assignments.length && !d.quizzes.length ? <Panel><Empty title="No marks yet">Published assignments and quizzes appear as columns here.</Empty></Panel> : <Panel flush><div className="scroll" tabIndex={0} role="region" aria-label="Marks"><table>
    <thead><tr><th scope="col">Student</th>{d.assignments.map((a: Row) => <th key={a.id} scope="col" className="r"><Link to={`/assignments/${a.id}`}>{a.title}</Link><br />out of {a.max_points}</th>)}{d.quizzes.map((z: Row) => <th key={z.id} scope="col" className="r"><Link to={`/quizzes/${z.id}`}>{z.title}</Link><br />best attempt</th>)}<th scope="col" className="r">Average</th></tr></thead>
    <tbody>{d.students.map((s: Row) => {
      const got: number[] = [];
      return <tr key={s.id}><th scope="row"><Link to={`/students/${s.id}`}>{name(s)}</Link></th>
        {d.assignments.map((a: Row) => { const w = d.submissions.find((x: Row) => x.assignment_id === a.id && x.student_id === s.id); if (w?.points != null) got.push(w.points / a.max_points); return <td key={a.id} className="r">{w?.points ?? (w?.submitted_at ? <Badge kind="warn">To mark</Badge> : <span className="muted">–</span>)}</td>; })}
        {d.quizzes.map((z: Row) => { const t = d.attempts.find((x: Row) => x.quiz_id === z.id && x.student_id === s.id); if (t?.max_score) got.push(t.score / t.max_score); return <td key={z.id} className="r">{t ? percent(t.score, t.max_score) : <span className="muted">–</span>}</td>; })}
        <td className="r strong">{got.length ? percent(got.reduce((x, y) => x + y, 0), got.length) : '–'}</td></tr>;
    })}</tbody></table></div></Panel>)}</Load>;
}

export function Lesson() {
  const { id = '' } = useParams(), q = useGet(`/lessons/${id}`), { me } = useSchool(), { keep, tap } = useAct(), go = useGo(), [gone, setGone] = useState(false), [done, setDone] = useState<boolean | null>(null);
  return <Load q={q} rows={9}>{(l) => {
    const finished = done ?? l.done;
    return <article className="stack"><PageHead back={[`/courses/${l.course_id}`, `${l.subject}, ${l.class_name}`]} title={l.title} note={[l.lesson_date && date(l.lesson_date), l.summary].filter(Boolean).join(' · ')}>{l.can_manage && <>{l.status === 'draft' && <Badge kind="warn">Draft</Badge>}<Link className="btn" to={`/lessons/${id}/edit`}>Edit</Link><Button kind="bad" onClick={() => setGone(true)}>Delete</Button></>}</PageHead>
      {(l.meeting_url || l.video_url) && <div className="row">{l.meeting_url && <a className="btn main" href={l.meeting_url} target="_blank" rel="noopener noreferrer">Join live class<ExternalLink size={16} aria-hidden /></a>}{l.video_url && <a className="btn" href={l.video_url} target="_blank" rel="noopener noreferrer">Watch video<ExternalLink size={16} aria-hidden /></a>}</div>}
      <Panel>{l.body ? <Prose text={l.body} /> : <p className="muted">This lesson has no text.</p>}</Panel>
      {!!l.files.length && <Panel title="Files"><FileList files={l.files} /></Panel>}
      {me.student && !l.can_manage && <div><Button kind={finished ? undefined : 'main'} icon={<Check size={17} />} run={async () => { if (await keep('PUT', `/lessons/${id}/done`, { done: !finished }, `Lesson: ${l.title}`, finished ? 'Marked as not finished' : 'Lesson finished')) setDone(!finished); }}>{finished ? 'Finished. Undo' : 'I have finished this lesson'}</Button></div>}
      {gone && <Confirm bad title="Delete this lesson?" action="Delete lesson" onClose={() => setGone(false)} onYes={async () => { const r = await tap('DELETE', `/lessons/${id}`, undefined, 'Lesson deleted'); if (r) go(`/courses/${l.course_id}`, { replace: true }); return r; }}>“{l.title}” and the record of who finished it will be removed. This cannot be undone.</Confirm>}</article>;
  }}</Load>;
}
export function LessonEditor() {
  const { id = '' } = useParams(), editing = location.pathname.endsWith('/edit'), q = useGet(editing ? `/lessons/${id}` : `/courses/${id}`);
  return <Load q={q}>{(d) => <LessonForm key={d.id} lesson={editing ? d : null} course={editing ? { id: d.course_id, subject: d.subject, class_name: d.class_name } : d} />}</Load>;
}
function LessonForm({ lesson, course }: { lesson: Row | null; course: Row }) {
  const { today } = useSchool(), { send } = useAct(), go = useGo(), saved = useRef<string | null>(lesson?.id ?? null), files = useGet(lesson ? `/files?scope=lesson&scope_id=${lesson.id}` : null).data;
  const [v, setV] = useState<Row>(() => lesson ?? { title: '', summary: '', body: '', lesson_date: today, meeting_url: '', video_url: '', status: 'draft' }), [preview, setPreview] = useState(false), [err, setErr] = useState('');
  const set = (k: string) => (e: any) => setV((x) => ({ ...x, [k]: e.target.value }));
  const save = async (status: string, quiet?: boolean) => {
    setErr('');
    try {
      const b = { title: v.title, summary: v.summary, body: v.body, lesson_date: v.lesson_date, meeting_url: v.meeting_url, video_url: v.video_url, status };
      const l = saved.current ? await send('PUT', `/lessons/${saved.current}`, b) : await send('POST', `/courses/${course.id}/lessons`, b);
      saved.current = l.id;
      if (!quiet) { toast(status === 'published' ? 'Lesson published' : 'Draft saved'); go(`/lessons/${l.id}`, { replace: true }); }
      return l.id as string;
    } catch (e) { setErr((e as Error).message); return undefined; }
  };
  return <div className="stack"><PageHead back={[lesson ? `/lessons/${lesson.id}` : `/courses/${course.id}`, lesson ? 'Back to lesson' : `${course.subject}, ${course.class_name}`]} title={lesson ? 'Edit lesson' : 'Write a lesson'} />
    <div className="split"><Panel><div className="stack">
      <div className="field"><label htmlFor="t">Title</label><input id="t" className="in" maxLength={160} value={v.title} onChange={set('title')} /></div>
      <div className="field"><label htmlFor="s">Summary (optional)</label><input id="s" className="in" maxLength={400} value={v.summary ?? ''} onChange={set('summary')} /></div>
      <div className="field"><div className="row between"><label htmlFor="b" className="strong">Lesson</label><button className="btn plain sm" type="button" onClick={() => setPreview(!preview)}>{preview ? 'Back to writing' : 'Preview'}</button></div>{preview ? <div style={{ minHeight: 320 }}><Prose text={v.body || '*Nothing written yet.*'} /></div> : <textarea id="b" className="in" style={{ minHeight: 340 }} maxLength={100000} value={v.body} onChange={set('body')} />}<p className="hint">Use # for a heading, - for a list, **bold** and *italic*. Links work on their own.</p></div>
      {err && <p className="err" role="alert">{err}</p>}</div></Panel>
    <div className="stack"><Panel><div className="stack"><div className="field"><label htmlFor="d">Lesson date</label><input id="d" type="date" className="in" value={v.lesson_date ?? ''} onChange={set('lesson_date')} /></div><div className="field"><label htmlFor="m">Live class link (optional)</label><input id="m" type="url" className="in" placeholder="https://" value={v.meeting_url ?? ''} onChange={set('meeting_url')} /><p className="hint">From Zoom, Meet, Teams, Jitsi or similar</p></div><div className="field"><label htmlFor="vid">Video link (optional)</label><input id="vid" type="url" className="in" placeholder="https://" value={v.video_url ?? ''} onChange={set('video_url')} /></div></div></Panel>
      <Panel title="Files"><div className="stack tight"><FileList files={files ?? []} canRemove /><div><UploadButton scope="lesson" scopeId={saved.current} before={() => save(v.status, true)} onDone={() => { if (!lesson) go(`/lessons/${saved.current}/edit`, { replace: true }); }} /></div></div></Panel>
      <div className="row"><Button kind="main" run={() => save('published')}>{v.status === 'published' ? 'Save changes' : 'Publish to class'}</Button><Button run={() => save('draft')}>{v.status === 'published' ? 'Unpublish' : 'Save draft'}</Button></div></div></div></div>;
}

export function Assignment() {
  const { id = '' } = useParams(), q = useGet(`/assignments/${id}`), { send } = useAct(), [edit, setEdit] = useState(false);
  return <Load q={q} rows={8}>{(a) => {
    const own = a.submissions.filter((s: Row) => s.mine), others = a.submissions.filter((s: Row) => !s.mine);
    return <div className="stack"><PageHead back={[`/courses/${a.course_id}?tab=work`, `${a.subject}, ${a.class_name}`]} title={a.title} note={`${a.due_at ? `Due ${dateTime(a.due_at)}` : 'No due date'}. ${a.max_points} marks.`}>{a.can_manage && <><Badge kind={STATUS[a.status]}>{label(a.status)}</Badge><Button onClick={() => setEdit(true)}>Edit</Button></>}</PageHead>
      <Panel title="What to do" actions={a.can_manage && <UploadButton scope="assignment" scopeId={id} />}><div className="stack">{a.instructions ? <Prose text={a.instructions} /> : <p className="muted">No written instructions.</p>}<FileList files={a.files} canRemove={a.can_manage} /></div></Panel>
      {a.can_manage ? <Marking a={a} /> : own.map((s: Row) => <MyWork key={s.student_id} a={a} s={s} />)}
      {!a.can_manage && !own.length && others.map((s: Row) => <Panel key={s.student_id} title={name(s)} actions={<WorkState s={s} a={a} />}><div className="stack tight">{s.body && <p className="pre">{s.body}</p>}<FileList files={s.files} />{s.feedback && <><h3>Teacher’s feedback</h3><p className="pre">{s.feedback}</p></>}{!s.submitted_at && <p className="muted">Nothing handed in yet.</p>}</div></Panel>)}
      {edit && <FormModal title="Edit assignment" wide fields={assignmentFields} initial={a} onClose={() => setEdit(false)} submit={(b) => send('PUT', `/assignments/${id}`, blankText(b), 'Assignment saved')} />}</div>;
  }}</Load>;
}
const WorkState = ({ s, a }: { s: Row; a: Row }) => <Badge kind={s.graded_at ? 'good' : s.submitted_at ? (s.is_late ? 'warn' : 'info') : undefined}>{s.graded_at ? `${s.points} of ${a.max_points}` : s.submitted_at ? (s.is_late ? 'Handed in late' : 'Handed in') : 'Not handed in'}</Badge>;
function MyWork({ a, s }: { a: Row; s: Row }) {
  const { keep, send } = useAct(), [text, setText] = useState<string>(s.body ?? ''), [sid, setSid] = useState<string | null>(s.id), locked = !!s.graded_at || a.status === 'closed', key = `evx-draft-${a.id}`;
  const past = a.due_at && Date.parse(a.due_at) < Date.now();
  // Typing is not lost to a reload: unsaved text is kept for this browser session only.
  useEffect(() => { const d = sessionStorage.getItem(key); if (d && !locked) setText(d); }, []);
  const save = async (submit: boolean) => { const r = await keep('PUT', `/assignments/${a.id}/work`, { body: text, submit }, `${a.title}: ${submit ? 'handed in' : 'draft'}`, submit ? 'Handed in' : 'Draft saved'); if (r) { sessionStorage.removeItem(key); if (r.data) setSid(r.data.id); } };
  return <Panel title="Your work" actions={<WorkState s={s} a={a} />}><div className="stack">
    {s.graded_at && <div className="notice info" style={{ display: 'block' }}><b>{s.points} of {a.max_points}</b>{s.feedback && <p className="pre">{s.feedback}</p>}</div>}
    {!s.graded_at && s.feedback && !s.submitted_at && <div className="notice" style={{ display: 'block' }}><b>Your teacher returned this for changes</b><p className="pre">{s.feedback}</p></div>}
    {locked ? (text ? <p className="pre">{text}</p> : <p className="muted">No written answer.</p>) : <div className="field"><label htmlFor="work">Your answer</label><textarea id="work" className="in" style={{ minHeight: 220 }} maxLength={100000} value={text} onChange={(e) => { setText(e.target.value); sessionStorage.setItem(key, e.target.value); }} /></div>}
    <FileList files={s.files} canRemove={!locked} />
    {!locked && <><div><UploadButton scope="submission" scopeId={sid} before={async () => { const w = await send('PUT', `/assignments/${a.id}/work`, { body: text, submit: false }); setSid(w.id); return w.id; }} /></div><div className="row"><Button kind="main" run={() => save(true)}>{s.submitted_at ? 'Hand in again' : 'Hand in'}</Button><Button run={() => save(false)}>Save draft</Button>{past && <span className="muted small">{a.allow_late ? 'The due date has passed. This will be marked late.' : 'The due date has passed and late work is not accepted.'}</span>}</div></>}</div></Panel>;
}
function Marking({ a }: { a: Row }) {
  const [at, setAt] = useState<string>(() => a.submissions.find((s: Row) => s.submitted_at && !s.graded_at)?.student_id ?? ''), done = a.submissions.filter((s: Row) => s.graded_at).length, handed = a.submissions.filter((s: Row) => s.submitted_at).length;
  const s = a.submissions.find((x: Row) => x.student_id === at), next = a.submissions.find((x: Row) => x.submitted_at && !x.graded_at && x.student_id !== at);
  return <><Stats items={[{ label: 'Handed in', value: `${handed} of ${a.submissions.length}` }, { label: 'Marked', value: `${done} of ${handed}` }, { label: 'Average', value: done ? percent(a.submissions.reduce((n: number, x: Row) => n + (x.graded_at ? x.points : 0), 0), done * a.max_points) : '–' }]} />
    <div className="split"><Panel title={s ? name(s) : 'Marking'} actions={s && <WorkState s={s} a={a} />}>{s?.submitted_at ? <MarkForm key={s.id + (s.graded_at ?? '')} a={a} s={s} onNext={next ? () => setAt(next.student_id) : undefined} /> : <Empty title={s ? 'Nothing handed in yet' : handed ? 'Choose a student' : 'No work handed in yet'} />}</Panel>
      <Panel title="Students" flush><ul className="list">{a.submissions.map((x: Row) => <li key={x.student_id}><a href="#main" aria-current={x.student_id === at || undefined} style={x.student_id === at ? { background: 'var(--tint)' } : undefined} onClick={(e) => { e.preventDefault(); setAt(x.student_id); }}><b className="grow">{name(x)}</b><WorkState s={x} a={a} /></a></li>)}</ul></Panel></div></>;
}
function MarkForm({ a, s, onNext }: { a: Row; s: Row; onNext?: () => void }) {
  const { tap } = useAct(), [points, setPoints] = useState<string>(s.points === null ? '' : String(s.points)), [feedback, setFeedback] = useState<string>(s.feedback ?? '');
  return <div className="stack"><p className="muted small">Handed in {dateTime(s.submitted_at)}</p>{s.body && <div className="pre" style={{ fontSize: '1.05rem', maxWidth: '70ch' }}>{s.body}</div>}<FileList files={s.files} />
    <div className="form"><div className="field half"><label htmlFor="pts">Marks out of {a.max_points}</label><input id="pts" className="in" type="number" min={0} max={a.max_points} step="any" value={points} onChange={(e) => setPoints(e.target.value)} /></div><div className="field"><label htmlFor="fb">Feedback</label><textarea id="fb" className="in" maxLength={5000} value={feedback} onChange={(e) => setFeedback(e.target.value)} /><p className="hint">The student and their parents can read this.</p></div></div>
    {points !== '' && <Bar value={(Number(points) / a.max_points) * 100} label={percent(Number(points), a.max_points)} />}
    <div className="row"><Button kind="main" disabled={points === ''} run={async () => { if (await tap('PUT', `/submissions/${s.id}/grade`, { points: Number(points), feedback }, `${name(s)}: ${points} of ${a.max_points}`)) onNext?.(); }}>{onNext ? 'Save and mark next' : 'Save mark'}</Button>
      <Button run={async () => { if (feedback && feedback !== s.feedback && !(await tap('PUT', `/submissions/${s.id}/grade`, { points: Number(points || 0), feedback }))) return; await tap('DELETE', `/submissions/${s.id}/grade`, undefined, 'Returned to the student'); }}>Return for changes</Button></div></div>;
}
