// Fills a development database with a believable school, entirely through the real API, so every rule applies.
// Usage: npm run db:demo      Refuses to run in production or twice.
export {};
process.env.RATE_LIMIT = 'off';
process.env.ALLOW_SCHOOL_SIGNUP = 'true';
const { config } = await import('../src/config.ts');
const { buildApp } = await import('../src/app.ts');
const { appPool, authPool } = await import('../src/db.ts');
const { Client, PASSWORD, join, registerSchool } = await import('../src/client.ts');
if (config.isProd) throw new Error('The demo school is for development only. It uses a published password.');

const app = await buildApp();
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pick = <T>(l: T[]) => l[Math.floor(rnd() * l.length)], between = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const day = (n: number, from = new Date()) => new Date(from.getTime() + n * 86_400_000).toISOString().slice(0, 10), weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const at = (d: string, hhmm: string) => `${d}T${hhmm}:00+03:00`;

let owner: InstanceType<typeof Client>;
try {
  owner = await registerSchool(app, { name: 'Baobab Ridge School', slug: 'baobab-ridge', owner: 'Grace Wanjiru', email: 'grace@baobab.example' });
} catch (e: any) { console.error(e.status === 409 ? 'The demo school already exists. Nothing was changed.' : e); await app.close(); process.exit(e.status === 409 ? 0 : 1); }
await owner.patch('', { motto: 'Deep roots, wide branches', address: 'Ngong Road, Nairobi', phone: '+254 20 555 0100', email: 'office@baobab.example', brand_color: '#8A3B12', admissions_open: true });

// ---- the academic year always contains today, whenever this is run
const y0 = day(-215), yName = `${y0.slice(0, 4)}/${day(149).slice(2, 4)}`;
const year = await owner.post('/years', { name: yName, starts_on: y0, ends_on: day(149), is_current: true });
const terms = [];
for (const [name, a, b] of [['Term 1', -215, -105], ['Term 2', -90, 32], ['Term 3', 45, 149]] as const) terms.push(await owner.post('/terms', { academic_year_id: year.id, name, starts_on: day(a), ends_on: day(b) }));
const levels: any[] = [];
for (const n of [7, 8, 9]) levels.push(await owner.post('/grade-levels', { name: `Grade ${n}`, position: n }));
const subjects: any[] = [];
for (const [name, code] of [['Mathematics', 'MAT'], ['English', 'ENG'], ['Kiswahili', 'KIS'], ['Integrated Science', 'SCI'], ['Social Studies', 'SST'], ['Creative Arts', 'ART'], ['Agriculture', 'AGR']]) subjects.push(await owner.post('/subjects', { name, code }));

const people = [['Daniel Otieno', 'Mathematics teacher', 'Sciences'], ['Faith Chebet', 'English teacher', 'Languages'], ['Hassan Omar', 'Kiswahili teacher', 'Languages'], ['Mercy Njeri', 'Science teacher', 'Sciences'], ['Peter Kamau', 'Social Studies teacher', 'Humanities'], ['Ruth Achieng', 'Arts teacher', 'Humanities'], ['Samuel Kiprop', 'Agriculture teacher', 'Sciences'], ['Joyce Mwende', 'Bursar', 'Office'], ['Ali Mwinyi', 'Librarian', 'Library'], ['Esther Wambui', 'Receptionist', 'Office'], ['Lucy Atieno', 'Deputy head, safeguarding lead', 'Leadership']];
const staff: any[] = [];
for (const [i, [full_name, job_title, department]] of people.entries()) staff.push(await owner.post('/staff', { full_name, job_title, department, email: `${full_name.split(' ')[0].toLowerCase()}@baobab.example`, phone: `+254 7${between(10, 29)} 555 ${String(100 + i)}`, hired_on: day(-between(300, 2500)) }));
const classes: any[] = [];
for (const [i, name] of ['7 Acacia', '7 Mango', '8 Acacia', '9 Acacia'].entries()) classes.push(await owner.post('/classes', { name, grade_level_id: levels[[0, 0, 1, 2][i]].id, academic_year_id: year.id, class_teacher_id: staff[i].id, room: `Room ${i + 1}`, capacity: 30 }));
const courses: any[] = [];
for (const c of classes) for (const [i, s] of subjects.entries()) courses.push({ ...(await owner.post('/courses', { class_id: c.id, subject_id: s.id, teacher_id: staff[i].id })), subject: s.name });

const periods: any[] = [];
for (const [name, starts_at, ends_at, is_break] of [['Period 1', '08:00', '08:40'], ['Period 2', '08:40', '09:20'], ['Period 3', '09:20', '10:00'], ['Tea break', '10:00', '10:30', true], ['Period 4', '10:30', '11:10'], ['Period 5', '11:10', '11:50'], ['Lunch', '11:50', '12:40', true], ['Period 6', '12:40', '13:20'], ['Period 7', '13:20', '14:00']] as [string, string, string, boolean?][]) periods.push(await owner.post('/periods', { name, starts_at, ends_at, is_break: !!is_break }));
const lessonsAt = periods.filter((p) => !p.is_break);
// A rotation gives every class a different subject, and so a different teacher, in each period.
for (let d = 1; d <= 5; d++) for (const [p, period] of lessonsAt.entries()) for (const [c] of classes.entries()) await owner.post('/timetable', { course_id: courses[c * 7 + ((p + c * 2 + d * 3) % 7)].id, period_id: period.id, weekday: d });

// ---- students and families
const girls = ['Amina', 'Wanjiku', 'Akinyi', 'Zawadi', 'Neema', 'Chebet', 'Halima', 'Mumbi', 'Naliaka', 'Sifa', 'Imani', 'Nyambura'], boys = ['Brian', 'Kiptoo', 'Juma', 'Baraka', 'Omondi', 'Mutua', 'Yusuf', 'Kamau', 'Wekesa', 'Tumaini', 'Githinji', 'Ouma'], last = ['Mwangi', 'Odhiambo', 'Hassan', 'Cherono', 'Mutiso', 'Wafula', 'Njoroge', 'Achieng', 'Barasa', 'Kilonzo', 'Kariuki', 'Mohamed'];
const students: any[] = [];
for (const [c, cls] of classes.entries()) for (let i = 0; i < 14; i++) {
  const girl = i % 2 === 0, s = await owner.post('/students', { first_name: (girl ? girls : boys)[(c * 5 + i) % 12], last_name: last[(c * 7 + i * 5) % 12], gender: girl ? 'female' : 'male', class_id: cls.id, date_of_birth: `${new Date().getUTCFullYear() - 12 - levels.findIndex((l) => l.id === cls.grade_level_id)}-0${between(1, 9)}-${between(10, 28)}`, enrolled_on: day(-between(100, 900)) });
  students.push({ ...s, c });
}
const mother = await owner.post(`/students/${students[0].id}/guardians`, { full_name: `Fatuma ${students[0].last_name}`, relationship: 'Mother', phone: '+254 722 555 010', email: 'fatuma@family.example', is_primary: true, can_pickup: true });
await owner.post(`/students/${students[28].id}/guardians/link`, { guardian_id: mother.id, relationship: 'Mother', is_primary: true, can_pickup: true });
for (const s of students) if (s !== students[0] && s !== students[28]) await owner.post(`/students/${s.id}/guardians`, { full_name: `${pick(['Joseph', 'Mary', 'Ibrahim', 'Beatrice', 'Paul', 'Agnes'])} ${s.last_name}`, relationship: pick(['Mother', 'Father', 'Guardian']), phone: `+254 7${between(10, 29)} ${between(100, 999)} ${between(100, 999)}`, is_primary: true, can_pickup: true });

// ---- accounts
const link = (i: number) => ({ type: 'staff' as const, id: staff[i].id });
const daniel = await join(owner, { email: 'daniel@baobab.example', name: people[0][0], role: 'teacher', link: link(0) }), faith = await join(owner, { email: 'faith@baobab.example', name: people[1][0], role: 'teacher', link: link(1) });
const joyce = await join(owner, { email: 'joyce@baobab.example', name: people[7][0], role: 'bursar', link: link(7) });
await join(owner, { email: 'ali@baobab.example', name: people[8][0], role: 'librarian', link: link(8) }); await join(owner, { email: 'esther@baobab.example', name: people[9][0], role: 'reception', link: link(9) });
const lucy = await join(owner, { email: 'lucy@baobab.example', name: people[10][0], role: 'safeguarding_lead', link: link(10) }), parent = await join(owner, { email: 'fatuma@family.example', name: mother.full_name, role: 'parent', link: { type: 'guardian', id: mother.id } });
async function pupil(s: any) { const r = await owner!.post(`/students/${s.id}/login`), c = await new Client(app).login(r.username, r.temporary_password); await c.call('POST', '/api/v1/auth/password', { current_password: r.temporary_password, new_password: PASSWORD }); return Object.assign(c.as(owner!.schoolId), { username: r.username as string }); }
const amina = await pupil(students[0]), brian = await pupil(students[1]);

// ---- learning
const maths = courses[0], english = courses[1];
const lesson = await daniel.post(`/courses/${maths.id}/lessons`, { title: 'Adding fractions with different denominators', summary: 'Find a common denominator, then add.', status: 'published', lesson_date: day(-3), body: '# What you will learn\n\nHow to add fractions when the bottom numbers are different.\n\n## Steps\n\n1. Find a number both denominators divide into.\n2. Rewrite each fraction with that denominator.\n3. Add the top numbers.\n4. Simplify.\n\n## Example\n\n**1/3 + 1/4** becomes 4/12 + 3/12, which is **7/12**.\n\n- Check: 7/12 is a little more than a half, which makes sense.' });
await daniel.post(`/courses/${maths.id}/lessons`, { title: 'Fractions of an amount', summary: 'Two fifths of 200 shillings, and other everyday sums.', status: 'published', lesson_date: day(-1), body: '# Fractions of an amount\n\nDivide by the bottom, then multiply by the top.\n\n> Two fifths of 200: 200 ÷ 5 = 40, then 40 × 2 = **80**.' });
await daniel.post(`/courses/${maths.id}/lessons`, { title: 'Multiplying fractions', status: 'draft', lesson_date: day(2), body: '# Draft' });
await faith.post(`/courses/${english.id}/lessons`, { title: 'Writing a strong opening', status: 'published', lesson_date: day(-2), body: '# A strong opening\n\nStart with something the reader can see, hear or smell.' });
await amina.put(`/lessons/${lesson.id}/done`, { done: true });
const work = await daniel.post(`/courses/${maths.id}/assignments`, { title: 'Fractions worksheet', instructions: 'Answer questions 1 to 10 on page 42. **Show your working.**', max_points: 20, status: 'published', due_at: at(day(2), '17:00') });
await daniel.post(`/courses/${maths.id}/assignments`, { title: 'Measure your classroom', instructions: 'Measure the length and width of your classroom in metres. Work out the area.', max_points: 10, status: 'published', due_at: at(day(6), '17:00') });
await faith.post(`/courses/${english.id}/assignments`, { title: 'My journey to school', instructions: 'Write one page about your journey to school.', max_points: 30, status: 'published', due_at: at(day(4), '17:00') });
await amina.put(`/assignments/${work.id}/work`, { body: '1) 7/12\n2) 11/15\n3) 5/6\n4) 13/20\n5) 1 1/12', submit: true });
await brian.put(`/assignments/${work.id}/work`, { body: '1) 7/12\n2) 2/8\n3) 5/6', submit: true });
const handed = (await daniel.get(`/assignments/${work.id}`)).submissions.find((x: any) => x.student_id === students[1].id);
await daniel.put(`/submissions/${handed.id}/grade`, { points: 12, feedback: 'Good start. For question 2, find a common denominator before you add.' });
const quiz = await daniel.post(`/courses/${maths.id}/quizzes`, { title: 'Fractions check', instructions: 'Ten minutes. You can use paper.', duration_minutes: 10, attempts_allowed: 2, status: 'draft' });
for (const q of [
  { kind: 'single', prompt: 'What is 1/2 + 1/4?', points: 2, options: [{ key: 'a', text: '2/6' }, { key: 'b', text: '3/4' }, { key: 'c', text: '1/8' }], answer: ['b'] },
  { kind: 'multiple', prompt: 'Which of these equal one half?', points: 2, options: [{ key: 'a', text: '3/6' }, { key: 'b', text: '4/10' }, { key: 'c', text: '50/100' }], answer: ['a', 'c'] },
  { kind: 'true_false', prompt: '2/3 is greater than 3/5.', points: 1, options: [], answer: ['true'] },
  { kind: 'numeric', prompt: 'What is 3/4 of 60?', points: 2, options: [], answer: [45, 0] },
  { kind: 'essay', prompt: 'Explain why 1/3 + 1/4 is not 2/7.', points: 3, options: [], answer: [] },
]) await daniel.post(`/quizzes/${quiz.id}/questions`, q);
await daniel.put(`/quizzes/${quiz.id}`, { title: quiz.title, instructions: quiz.instructions, duration_minutes: 10, attempts_allowed: 2, status: 'published' });
await brian.post(`/courses/${maths.id}/posts`, { body: 'For question 7, do we simplify the answer?' });
await daniel.post(`/courses/${maths.id}/posts`, { body: 'Yes, always give the simplest form.' });

// ---- exams: one published, one being marked
for (const [i, name] of ['End of Term 1', 'Mid-term'].entries()) {
  const exam = await owner.post('/exams', { name, term_id: terms[i].id, starts_on: day(i ? -9 : -112), ends_on: day(i ? -5 : -107) });
  await owner.post(`/exams/${exam.id}/papers/generate`, { class_ids: classes.map((c) => c.id), max_marks: 100 });
  for (const [n, p] of (await owner.get(`/exams/${exam.id}`)).papers.entries()) {
    if (i && n % 3 === 0) continue;
    const c = classes.findIndex((x) => x.id === p.class_id);
    await owner.put(`/papers/${p.id}/marks`, { marks: students.filter((s) => s.c === c).map((s, k) => ({ student_id: s.id, marks: Math.max(22, Math.min(97, 62 + ((k * 13) % 31) - 14 + between(-12, 12))) })) });
  }
  if (!i) await owner.post(`/exams/${exam.id}/publish`, {});
}

// ---- attendance: the last fifteen school days, and most classes today
for (let n = -21; n <= 0; n++) { const d = day(n); if (weekday(d) % 6 === 0) continue; for (const [c, cls] of classes.entries()) { if (n === 0 && c === 0) continue; await owner.put('/attendance/register', { class_id: cls.id, on_date: d, session: 'day', marks: students.filter((s) => s.c === c).map((s) => { const r = rnd(); return { student_id: s.id, status: r < .92 ? 'present' : r < .95 ? 'late' : r < .98 ? 'absent' : 'excused' }; }) }); } }

// ---- money
const tuition = await owner.post('/fee-items', { name: 'Tuition', amount_minor: 2_850_000 }), lunch = await owner.post('/fee-items', { name: 'Lunch', amount_minor: 680_000 });
await joyce.post('/invoices/run', { class_ids: classes.map((c) => c.id), fee_item_ids: [tuition.id, lunch.id], term_id: terms[1].id, due_on: day(12) });
for (const [i, inv] of (await joyce.get('/invoices?size=100')).items.entries()) { if (i % 6 === 5) continue; await joyce.post('/payments', { invoice_id: inv.id, amount_minor: i % 3 === 1 ? 2_000_000 : inv.total_minor, method: i % 4 ? 'mobile_money' : 'bank', reference: `RX${between(10000, 99999)}K`, paid_on: day(-between(1, 60)) }); }
const chairs = await joyce.post('/expenses', { category: 'Furniture', description: 'Twelve replacement desks', payee: 'Kikuyu Joinery', amount_minor: 5_400_000, spent_on: day(-8) }); await owner.post(`/expenses/${chairs.id}/decide`, { decision: 'approved' });
await joyce.post('/expenses', { category: 'Supplies', description: 'Science lab glassware', payee: 'Labtech Supplies', amount_minor: 1_875_000, spent_on: day(-1) });

// ---- everyday campus
await owner.post('/announcements', { title: 'Parents’ evening this week', body: 'Teachers will be in their classrooms from 4 pm. Please bring your child’s last report.', audience: 'everyone', is_pinned: true });
await owner.post('/announcements', { title: 'Staff briefing moved', body: 'This week’s briefing starts at 7:30 am in the staffroom.', audience: 'staff' });
await owner.post('/events', { title: 'Parents’ evening', location: 'Main hall', starts_at: at(day(2), '16:00'), ends_at: at(day(2), '18:30'), audience: 'everyone' });
await owner.post('/events', { title: 'Inter-house athletics', location: 'Sports field', description: 'Bring a hat and a water bottle.', starts_at: at(day(8), '09:00'), ends_at: at(day(8), '14:00'), audience: 'everyone' });
const teacherId = (await parent.get('/contacts')).find((p: any) => p.full_name === people[0][0]).user_id;
const talk = await parent.post('/conversations', { subject: `${students[0].first_name}’s maths homework`, recipient_ids: [teacherId], body: 'Good morning. She was unsure about question 7 last night. Could you go over it with her?' });
await daniel.post(`/conversations/${talk.id}/messages`, { body: 'Good morning. Of course, I will sit with her during tea break.' });
for (const [title, author, category, shelf, copies] of [['The River and the Source', 'Margaret A. Ogola', 'Fiction', 'F-OGO', 6], ['Weep Not, Child', 'Ngũgĩ wa Thiong’o', 'Fiction', 'F-NGU', 4], ['Things Fall Apart', 'Chinua Achebe', 'Fiction', 'F-ACH', 5], ['Kamusi ya Kiswahili Sanifu', 'TUKI', 'Reference', 'R-01', 3], ['A Long Walk to Water', 'Linda Sue Park', 'Fiction', 'F-PAR', 3]] as const) await owner.post('/library/books', { title, author, category, shelf, copies });
for (const [i, s] of [students[0], students[1], students[30]].entries()) await owner.post('/library/loans', { barcode: `B${String(i * 6 + 1).padStart(6, '0')}`, student_id: s.id, due_on: day(i === 1 ? 0 : 9) }).catch(() => {});
const bus = await owner.post('/transport/vehicles', { registration: 'KDL 482B', description: '33-seat bus', capacity: 33 }), route = await owner.post('/transport/routes', { name: 'Ngong Road', vehicle_id: bus.id, driver_name: 'Josphat Maina', driver_phone: '+254 733 555 021' });
for (const [i, [name, pickup_time, dropoff_time]] of [['Dagoretti Corner', '06:45', '15:50'], ['Junction Mall', '07:00', '15:35'], ['Adams Arcade', '07:12', '15:20']].entries()) { const st = await owner.post(`/transport/routes/${route.id}/stops`, { name, pickup_time, dropoff_time }); for (const s of students.filter((_, k) => k % 14 === i)) await owner.put(`/transport/routes/${route.id}/riders`, { student_id: s.id, stop_id: st.id }); }
await owner.post('/visitors', { full_name: 'Martin Kosgei', organisation: 'County Education Office', purpose: 'Meeting with the head', host: 'Grace Wanjiru', badge_no: 'V-04' });
await daniel.post('/behaviour', { student_id: students[0].id, kind: 'merit', category: 'Helping others', points: 2, description: 'Explained fractions to two classmates who had been away.' });
await faith.post('/behaviour', { student_id: students[1].id, kind: 'incident', category: 'Lateness', points: 0, description: 'Arrived ten minutes late after break, twice this week.', action_taken: 'Spoke with him about it.' });
await daniel.post('/concerns', { student_id: students[5].id, category: 'neglect', urgency: 'urgent', narrative: 'Came to school without food for the third day this week and was very tired.', occurred_on: day(-1) }); void lucy;
const leave = await daniel.get('/leave-types'); await daniel.post('/leave', { leave_type_id: leave[0].id, starts_on: day(20), ends_on: day(21), reason: 'Family wedding' }).catch(() => {});
await owner.patch('/vision/capabilities/qr_attendance', { enabled: true }); await owner.post('/vision/cards', { class_id: classes[0].id });
for (const c of (await owner.get(`/vision/cards?class_id=${classes[0].id}`)).slice(0, 5)) await owner.post('/vision/scan', { code: c.code, direction: 'in', location: 'Main gate' });
const pub = await new Client(app).call('GET', '/api/v1/public/schools/baobab-ridge');
for (const [first_name, last_name] of [['Leila', 'Abdi'], ['Kevin', 'Rotich']]) await new Client(app).call('POST', '/api/v1/public/schools/baobab-ridge/applications', { first_name, last_name, date_of_birth: '2014-05-11', gender: 'undisclosed', grade_level_id: pub.grade_levels[0].id, guardian_name: `Parent of ${first_name}`, guardian_relationship: 'Guardian', guardian_phone: '+254 700 555 090' });

// ---- a second, unrelated school, in another country and currency. Daniel also teaches there.
const second = await registerSchool(app, { name: 'Collège Les Palmiers', slug: 'les-palmiers', owner: 'Awa Koné', email: 'awa@palmiers.example', country: 'CI', currency: 'XOF', timezone: 'Africa/Abidjan' });
await second.patch('', { locale: 'fr-CI', brand_color: '#1F5FA8' });
const teacherRole = (await second.get('/roles')).find((r: any) => r.key === 'teacher'), invite = await second.post('/invitations', { email: 'daniel@baobab.example', full_name: people[0][0], role_ids: [teacherRole.id] });
await new Client(app).call('POST', `/api/v1/auth/invitations/${invite.path.split('/').pop()}/accept`, { password: PASSWORD });

console.log(`\nDemo schools are ready. Everyone's password is: ${PASSWORD}\n`);
console.table({ 'School owner': 'grace@baobab.example', 'Teacher (two schools)': 'daniel@baobab.example', Bursar: 'joyce@baobab.example', Librarian: 'ali@baobab.example', Reception: 'esther@baobab.example', 'Safeguarding lead': 'lucy@baobab.example', 'Parent of two': 'fatuma@family.example', Student: amina.username, 'Owner of the second school': 'awa@palmiers.example' });
await app.close(); await Promise.all([appPool.end(), authPool.end()]);
