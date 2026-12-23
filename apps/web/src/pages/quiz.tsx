import { Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { QUESTION_KINDS } from '@elimuvex/shared';
import { Offline, write, type Row } from '../lib/api.ts';
import { dateTime, name, percent } from '../lib/format.ts';
import { useAct, useGet, useSchool } from '../lib/session.tsx';
import { toast } from '../ui/feedback.tsx';
import { FormModal } from '../ui/form.tsx';
import { Badge, Button, Confirm, Empty, Load, Modal, PageHead, Panel, Prose, Table, useGo } from '../ui/kit.tsx';
import { blankText, quizFields } from './learning.tsx';

const KIND: Record<string, string> = { single: 'One correct answer', multiple: 'Several correct answers', true_false: 'True or false', numeric: 'A number', short: 'A word or short phrase', essay: 'Written answer, marked by you' };
const TRUE_FALSE = [{ key: 'true', text: 'True' }, { key: 'false', text: 'False' }];
const STATE: Record<string, [string, any]> = { in_progress: ['Working on it', 'info'], submitted: ['Waiting for marking', 'warn'], marked: ['Marked', 'good'] };
const CHOICE = ['single', 'multiple', 'true_false'];
const optionsOf = (q: Row): Row[] => (q.kind === 'true_false' ? TRUE_FALSE : q.options);
const answerText = (q: Row) => q.kind === 'essay' ? '' : q.kind === 'numeric' ? `${q.answer[0]}${q.answer[1] ? `, give or take ${q.answer[1]}` : ''}` : q.kind === 'short' ? q.answer.join(' or ') : optionsOf(q).filter((o) => q.answer.map(String).includes(o.key)).map((o) => o.text).join(', ');

export function Quiz() {
  const { id = '' } = useParams(), q = useGet(`/quizzes/${id}`), { me } = useSchool(), { tap, send } = useAct(), go = useGo(), [open, setOpen] = useState<string | Row>('');
  return <Load q={q} rows={8}>{(z) => {
    const locked = !!z.attempts.length, mine = z.attempts.filter((t: Row) => t.mine), running = mine.find((t: Row) => t.status === 'in_progress'), closed = z.closes_at && Date.parse(z.closes_at) < Date.now(), early = z.opens_at && Date.parse(z.opens_at) > Date.now();
    const move = (status: string, done: string) => tap('PUT', `/quizzes/${id}`, { ...z, status }, done);
    return <div className="stack"><PageHead back={[`/courses/${z.course_id}?tab=quizzes`, `${z.subject}, ${z.class_name}`]} title={z.title} note={[`${z.question_count} questions, ${z.total_points} marks`, z.duration_minutes && `${z.duration_minutes} minutes`, `${z.attempts_allowed} ${z.attempts_allowed === 1 ? 'attempt' : 'attempts'}`, z.closes_at && `${closed ? 'closed' : 'closes'} ${dateTime(z.closes_at)}`].filter(Boolean).join(' · ')}>
      {z.can_manage && <><Button onClick={() => setOpen('edit')}>Settings</Button>{z.status === 'published' ? <Button run={() => move('closed', 'Quiz closed')}>Close quiz</Button> : <Button kind="main" disabled={!z.question_count} run={() => move('published', 'Quiz published')}>{z.status === 'closed' ? 'Reopen' : 'Publish'}</Button>}</>}</PageHead>
      {z.instructions && <Panel><Prose text={z.instructions} /></Panel>}
      {me.student && !z.can_manage && <Panel>{z.status === 'closed' || closed ? <p>This quiz has closed.</p> : early ? <p>This quiz opens {dateTime(z.opens_at)}.</p> : running || mine.length < z.attempts_allowed ? <div className="stack tight">{z.duration_minutes && !running && <p>You have {z.duration_minutes} minutes once you start. The clock keeps running if you leave.</p>}<div><Button kind="main" run={async () => { const r = await tap('POST', `/quizzes/${id}/attempts`); if (r) go(`/attempts/${r.id}`); }}>{running ? 'Carry on' : mine.length ? 'Try again' : 'Start quiz'}</Button></div></div> : <p>You have used all your attempts.</p>}</Panel>}
      {z.can_manage && <Panel title="Questions" actions={!locked && <Button sm onClick={() => setOpen('question')}>Add question</Button>} flush>{locked && <p className="notice info" style={{ margin: '0 16px 12px' }}>Students have started, so the questions can no longer change.</p>}
        {z.questions.length ? <ol className="list">{z.questions.map((x: Row, i: number) => <li key={x.id}><div className="item" style={{ alignItems: 'flex-start' }}><b className="num">{i + 1}.</b><div className="grow"><p className="pre">{x.prompt}</p><p className="muted small">{KIND[x.kind]}, {x.points} {x.points === 1 ? 'mark' : 'marks'}{answerText(x) ? `. Answer: ${answerText(x)}` : ''}</p></div>{!locked && <div className="row"><Button sm onClick={() => setOpen(x)}>Edit</Button><button className="iconbtn" aria-label={`Remove question ${i + 1}`} onClick={() => void tap('DELETE', `/questions/${x.id}`, undefined, 'Question removed')}><Trash2 size={17} /></button></div>}</div></li>)}</ol> : <Empty title="No questions yet" action={<Button onClick={() => setOpen('question')}>Add the first question</Button>} />}</Panel>}
      {(z.can_manage || !!z.attempts.length) && <Panel title="Attempts" flush><Table caption="Attempts" rows={z.attempts} to={(t) => `/attempts/${t.id}`} empty={<Empty title="Nobody has started yet" />} cols={[{ h: 'Student', cell: (t) => name(t) }, { h: 'Attempt', r: true, cell: (t) => t.attempt_no }, { h: 'Handed in', cell: (t) => dateTime(t.submitted_at) }, { h: 'Score', r: true, cell: (t) => (t.status === 'marked' ? `${t.score} of ${t.max_score} (${percent(t.score, t.max_score)})` : '') }, { h: 'Status', cell: (t) => <Badge kind={STATE[t.status][1]}>{STATE[t.status][0]}</Badge> }]} /></Panel>}
      {open === 'edit' && <FormModal title="Quiz settings" fields={quizFields} initial={z} onClose={() => setOpen('')} submit={(b) => send('PUT', `/quizzes/${id}`, { ...blankText(b), status: z.status }, 'Quiz saved')} />}
      {(open === 'question' || typeof open === 'object') && <QuestionForm quizId={id} q={typeof open === 'object' ? open : null} onClose={() => setOpen('')} />}</div>;
  }}</Load>;
}
function QuestionForm({ quizId, q, onClose }: { quizId: string; q: Row | null; onClose: () => void }) {
  const { send } = useAct(), [kind, setKind] = useState<string>(q?.kind ?? 'single'), [prompt, setPrompt] = useState<string>(q?.prompt ?? ''), [points, setPoints] = useState(String(q?.points ?? 1)), [err, setErr] = useState('');
  const [opts, setOpts] = useState<{ text: string; right: boolean }[]>(q?.options?.length ? q.options.map((o: Row) => ({ text: o.text, right: q.answer.includes(o.key) })) : [true, false, false, false].map((right) => ({ text: '', right })));
  const [tf, setTf] = useState(q?.kind === 'true_false' ? String(q.answer[0]) : 'true'), [num, setNum] = useState(q?.kind === 'numeric' ? String(q.answer[0]) : ''), [tol, setTol] = useState(q?.kind === 'numeric' ? String(q.answer[1] ?? '') : ''), [short, setShort] = useState<string>(q?.kind === 'short' ? q.answer.join('\n') : '');
  const pick = kind === 'single' || kind === 'multiple';
  const save = async (more: boolean) => {
    const filled = opts.filter((o) => o.text.trim()).map((o, i) => ({ ...o, key: String.fromCharCode(97 + i) }));
    const answer = pick ? filled.filter((o) => o.right).map((o) => o.key) : kind === 'true_false' ? [tf] : kind === 'numeric' ? (num.trim() === '' ? [] : [Number(num), Number(tol || 0)]) : kind === 'short' ? short.split('\n').map((s) => s.trim()).filter(Boolean) : [];
    try { await send(q ? 'PUT' : 'POST', q ? `/questions/${q.id}` : `/quizzes/${quizId}/questions`, { kind, prompt, points: Number(points), options: pick ? filled.map(({ key, text }) => ({ key, text })) : [], answer }, 'Question saved'); } catch (e) { setErr((e as Error).message); return; }
    if (!more) return onClose();
    setErr(''); setPrompt(''); setNum(''); setTol(''); setShort(''); setOpts(opts.map((_, i) => ({ text: '', right: i === 0 }))); document.getElementById('qp')?.focus();
  };
  return <Modal title={q ? 'Edit question' : 'Add question'} className="wide" onClose={onClose} footer={<><Button onClick={onClose}>Close</Button>{!q && <Button run={() => save(true)}>Save and add another</Button>}<Button kind="main" run={() => save(false)}>Save question</Button></>}><div className="form">
    <div className="field half"><label htmlFor="qk">Type</label><select id="qk" className="in" value={kind} onChange={(e) => setKind(e.target.value)}>{QUESTION_KINDS.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select></div><div className="field half"><label htmlFor="qm">Marks</label><input id="qm" className="in" type="number" min={0.5} max={100} step={0.5} value={points} onChange={(e) => setPoints(e.target.value)} /></div>
    <div className="field"><label htmlFor="qp">Question</label><textarea id="qp" className="in" maxLength={5000} value={prompt} onChange={(e) => setPrompt(e.target.value)} /></div>
    {pick && <fieldset className="field"><legend>Options. Tick the correct {kind === 'single' ? 'one' : 'ones'}.</legend>{opts.map((o, i) => <div key={i} className="row" style={{ flexWrap: 'nowrap' }}><input type={kind === 'single' ? 'radio' : 'checkbox'} name="right" checked={o.right} aria-label={`Option ${i + 1} is correct`} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, right: e.target.checked } : kind === 'single' ? { ...x, right: false } : x)))} /><input className="in" aria-label={`Option ${i + 1}`} maxLength={1000} value={o.text} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />{opts.length > 2 && <button type="button" className="iconbtn" aria-label={`Remove option ${i + 1}`} onClick={() => setOpts(opts.filter((_, j) => j !== i))}><Trash2 size={16} /></button>}</div>)}{opts.length < 10 && <div><Button sm onClick={() => setOpts([...opts, { text: '', right: false }])}>Add option</Button></div>}</fieldset>}
    {kind === 'true_false' && <fieldset className="field"><legend>Correct answer</legend>{TRUE_FALSE.map((o) => <label key={o.key} className="check"><input type="radio" name="tf" checked={tf === o.key} onChange={() => setTf(o.key)} />{o.text}</label>)}</fieldset>}
    {kind === 'numeric' && <><div className="field half"><label htmlFor="qn">Correct number</label><input id="qn" className="in" type="number" step="any" value={num} onChange={(e) => setNum(e.target.value)} /></div><div className="field half"><label htmlFor="qt">Accept answers within</label><input id="qt" className="in" type="number" step="any" min={0} placeholder="0" value={tol} onChange={(e) => setTol(e.target.value)} /></div></>}
    {kind === 'short' && <div className="field"><label htmlFor="qs">Accepted answers, one per line</label><textarea id="qs" className="in" rows={3} value={short} onChange={(e) => setShort(e.target.value)} /><p className="hint">Capital letters and extra spaces are ignored.</p></div>}
    {err && <p className="err" role="alert">{err}</p>}</div></Modal>;
}

export function Attempt() {
  const { id = '' } = useParams(), q = useGet(`/attempts/${id}`);
  return <Load q={q} rows={8}>{(a) => (a.status === 'in_progress' && a.mine ? <Sitting key={a.id} a={a} /> : <Review a={a} />)}</Load>;
}
type Resp = (string | number)[];
function Sitting({ a }: { a: Row }) {
  const { send, refresh } = useAct(), { base } = useSchool(), [ans, setAns] = useState<Record<string, Resp>>(() => Object.fromEntries(a.questions.map((q: Row) => [q.id, q.response ?? []]))), [ask, setAsk] = useState(false);
  const [unsaved, setUnsaved] = useState(0), dirty = useRef(new Map<string, Resp>()), running = useRef<Promise<void> | null>(null), offset = useRef(Date.parse(a.server_now) - Date.now()), [now, setNow] = useState(Date.now()), ended = useRef(false);
  /** Send every answer not yet saved. One that fails for lack of a connection stays in the list and is tried again. */
  const push = useCallback(async (): Promise<boolean> => {
    while (running.current) await running.current;
    running.current = (async () => {
      try {
        for (const [question_id, response] of [...dirty.current]) {
          await write('PUT', `${base}/attempts/${a.id}/answer`, { question_id, response });
          if (dirty.current.get(question_id) === response) dirty.current.delete(question_id);
        }
      } catch (e) { if (!(e instanceof Offline)) { toast((e as Error).message, 'bad'); void refresh(); } } finally { running.current = null; setUnsaved(dirty.current.size); }
    })();
    await running.current;
    return !dirty.current.size;
  }, [a.id, base]);
  const change = (id: string, r: Resp) => { setAns((x) => ({ ...x, [id]: r })); dirty.current.set(id, r); setUnsaved(dirty.current.size); };
  useEffect(() => { if (!dirty.current.size) return; const t = setTimeout(() => void push(), 700); return () => clearTimeout(t); }, [ans]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000), r = setInterval(() => { if (dirty.current.size) void push(); }, 5000); return () => { clearInterval(t); clearInterval(r); if (dirty.current.size) void push(); }; }, [push]);
  const left = a.expires_at ? Math.max(0, Math.round((Date.parse(a.expires_at) - now - offset.current) / 1000)) : null;
  const finish = async () => {
    if (!(await push())) { toast('Some answers are not saved yet. Check your connection and try again.', 'bad'); return undefined; }
    try { return await send('POST', `/attempts/${a.id}/submit`, undefined, 'Quiz handed in'); } catch (e) { toast((e as Error).message, 'bad'); void refresh(); return undefined; }
  };
  useEffect(() => { if (left === 0 && !ended.current) { ended.current = true; void finish(); } }, [left]);
  const blank = a.questions.filter((q: Row) => !ans[q.id]?.some((r) => String(r).trim())).length;
  return <div className="stack"><PageHead title={a.quiz.title} note={`${a.quiz.subject}, ${a.quiz.class_name}`} />
    <div className="timer"><span>{left === null ? 'No time limit' : <><b>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</b> left</>}</span><span role="status" className={unsaved ? 'badge warn' : 'muted small'}>{unsaved ? 'Saving answers…' : 'All answers saved'}</span></div>
    {left !== null && left <= 60 && left > 0 && <p className="sr" role="alert">One minute left</p>}
    <ol className="stack">{a.questions.map((q: Row, i: number) => <li key={q.id}><Panel><fieldset className="stack tight" disabled={left === 0}><legend className="row between" style={{ width: '100%' }}><span>Question {i + 1}</span><span className="muted small">{q.max_points} {q.max_points === 1 ? 'mark' : 'marks'}</span></legend><p className="pre" style={{ fontSize: '1.08rem' }}>{q.prompt}</p><AnswerInput q={q} value={ans[q.id] ?? []} onChange={(r) => change(q.id, r)} /></fieldset></Panel></li>)}</ol>
    <div><Button kind="main" onClick={() => setAsk(true)}>Hand in</Button></div>
    {ask && <Confirm title="Hand in your answers?" action="Hand in" onClose={() => setAsk(false)} onYes={finish}>{blank ? `${blank} ${blank === 1 ? 'question is' : 'questions are'} still blank. ` : 'Every question has an answer. '}You cannot change anything after this.</Confirm>}</div>;
}
function AnswerInput({ q, value, onChange }: { q: Row; value: Resp; onChange: (r: Resp) => void }) {
  if (CHOICE.includes(q.kind)) {
    const many = q.kind === 'multiple', has = (k: string) => value.map(String).includes(k);
    return <>{many && <p className="hint">Choose every correct answer.</p>}{optionsOf(q).map((o) => <label key={o.key} className="opt"><input type={many ? 'checkbox' : 'radio'} name={q.id} checked={has(o.key)} onChange={(e) => onChange(many ? (e.target.checked ? [...value, o.key] : value.filter((x) => x !== o.key)) : [o.key])} /><span>{o.text}</span></label>)}</>;
  }
  return q.kind === 'essay' ? <textarea className="in" style={{ minHeight: 180 }} aria-label="Your answer" maxLength={20000} value={String(value[0] ?? '')} onChange={(e) => onChange([e.target.value])} /> : <input className="in" style={{ maxWidth: 360 }} aria-label="Your answer" inputMode={q.kind === 'numeric' ? 'decimal' : undefined} maxLength={1000} value={String(value[0] ?? '')} onChange={(e) => onChange([e.target.value])} />;
}
function Review({ a }: { a: Row }) {
  const { tap } = useAct(), [marks, setMarks] = useState<Record<string, { points: string; feedback: string }>>({}), marking = a.can_manage && a.status !== 'in_progress';
  const at = (q: Row) => marks[q.id] ?? { points: q.points === null || q.points === undefined ? '' : String(q.points), feedback: q.feedback ?? '' };
  return <div className="stack"><PageHead back={[`/quizzes/${a.quiz.id}`, a.quiz.title]} title={a.mine ? 'Your answers' : name(a)} note={a.submitted_at ? `Handed in ${dateTime(a.submitted_at)}` : 'Still working on it'}>{a.status === 'marked' ? <Badge kind="good">{a.score} of {a.max_score} ({percent(a.score, a.max_score)})</Badge> : <Badge kind="warn">{STATE[a.status][0]}</Badge>}</PageHead>
    {!a.reveal && a.status !== 'in_progress' && <p className="notice info">Correct answers appear once the quiz closes or all attempts are used.</p>}
    <ol className="stack">{a.questions.map((q: Row, i: number) => <li key={q.id}><Panel><div className="stack tight"><div className="row between"><b>Question {i + 1}</b>{q.points !== undefined && <Badge kind={q.points === null ? 'warn' : q.points === q.max_points ? 'good' : q.points > 0 ? undefined : 'bad'}>{q.points === null ? 'Not marked yet' : `${q.points} of ${q.max_points}`}</Badge>}</div><p className="pre">{q.prompt}</p>
      {CHOICE.includes(q.kind) ? optionsOf(q).map((o) => { const chose = (q.response ?? []).map(String).includes(o.key), right = q.answer?.map(String).includes(o.key); return <div key={o.key} className={`opt ${q.answer ? (right ? 'right' : chose ? 'wrong' : '') : ''}`} style={{ cursor: 'default' }}><span className="grow">{o.text}</span>{chose && <span className="small strong">{a.mine ? 'Your answer' : 'Chosen'}</span>}{right && <span className="small strong">Correct</span>}</div>; }) : <><p className="opt pre" style={{ cursor: 'default' }}>{String(q.response?.[0] ?? '') || <span className="muted">No answer</span>}</p>{q.answer && q.kind !== 'essay' && <p className="small">Correct answer: <b>{answerText(q)}</b></p>}</>}
      {q.feedback && !marking && <p><b>Feedback:</b> {q.feedback}</p>}
      {marking && <div className="row"><input className="in short" style={{ width: 90 }} type="number" min={0} max={q.max_points} step="any" aria-label={`Marks for question ${i + 1}, out of ${q.max_points}`} placeholder="Marks" value={at(q).points} onChange={(e) => setMarks((m) => ({ ...m, [q.id]: { ...at(q), points: e.target.value } }))} /><input className="in grow" aria-label={`Feedback for question ${i + 1}`} placeholder="Feedback" maxLength={2000} value={at(q).feedback} onChange={(e) => setMarks((m) => ({ ...m, [q.id]: { ...at(q), feedback: e.target.value } }))} /></div>}</div></Panel></li>)}</ol>
    {marking && <div><Button kind="main" disabled={!Object.values(marks).some((m) => m.points !== '')} run={async () => { if (await tap('PUT', `/attempts/${a.id}/marks`, { marks: Object.entries(marks).filter(([, m]) => m.points !== '').map(([question_id, m]) => ({ question_id, points: Number(m.points), feedback: m.feedback })) }, 'Marks saved')) setMarks({}); }}>Save marks</Button></div>}</div>;
}
