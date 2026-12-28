import pg from 'pg';

const c = new pg.Client({ connectionString: 'postgres://postgres:postgres@127.0.0.1:5439/elimuvex' });
await c.connect();

console.log('═══════════════════════════════════════════════════════════════');
console.log('  ELIMUVEX DEMO DATA — FULL DATABASE VERIFICATION');
console.log('═══════════════════════════════════════════════════════════════');

const tables = [
  'schools', 'identity.users', 'staff', 'students', 'guardians',
  'classes', 'grade_levels', 'subjects', 'academic_years', 'terms',
  'periods', 'timetable_slots', 'courses', 'assignments', 'submissions',
  'exams', 'exam_papers', 'exam_marks', 'announcements',
  'attendance_registers', 'attendance_marks', 'invoices', 'payments',
  'events', 'conversations', 'messages', 'lessons', 'lesson_progress',
  'quizzes', 'attempts', 'attempt_answers', 'questions',
  'books', 'book_copies', 'loans', 'routes', 'vehicles', 'route_stops',
  'staff_attendance', 'visitors', 'behaviour_records', 'leave_requests',
  'leave_types', 'files', 'notifications', 'memberships', 'roles',
  'membership_roles', 'invitations', 'counters', 'report_comments',
  'student_guardians', 'grade_bands', 'fee_items', 'invoice_lines',
  'expenses', 'conversation_members', 'course_posts',
  'sync_devices', 'sync_changes',
  'vision.capabilities', 'vision.id_cards', 'vision.gate_events',
  'biometric.consents',
  'platform.owners', 'platform.settings', 'platform.backup_runs',
  'platform.backup_schedule', 'platform.backup_destinations',
  'platform.restore_tests', 'platform.audit_log',
];

console.log('\n── Tenant Tables ──\n');
let total = 0;
for (const t of tables) {
  try {
    const r = await c.query(`SELECT count(*) as n FROM ${t}`);
    const n = r.rows[0].n;
    total += n;
    console.log(`  ${t.padEnd(40)} ${String(n).padStart(6)}`);
  } catch (e) {
    console.log(`  ${t.padEnd(40)} ERROR`);
  }
}
console.log(`\n  TOTAL ROWS: ${total}`);

console.log('\n── Demo Schools ──\n');
const schools = await c.query("SELECT slug, name, country, currency FROM schools WHERE slug LIKE 'demo-%' ORDER BY slug");
for (const s of schools.rows) {
  console.log(`  ${s.slug} — ${s.name} (${s.country}, ${s.currency})`);
}

console.log('\n── Platform Overview ──\n');
const owners = await c.query("SELECT count(*) as n FROM platform.owners WHERE revoked_at IS NULL");
const auditLog = await c.query("SELECT count(*) as n FROM platform.audit_log");
const backupRuns = await c.query("SELECT count(*) as n FROM platform.backup_runs WHERE trigger = 'demo_seed'");
console.log(`  Platform owners:        ${owners.rows[0].n}`);
console.log(`  Platform audit entries: ${auditLog.rows[0].n}`);
console.log(`  Demo backup runs:       ${backupRuns.rows[0].n}`);

await c.end();
