/**
 * ELIMUVEX — Comprehensive Demo Data Seeder
 *
 * Creates a realistic, interconnected multi-school demo environment across the
 * existing ELIMUVEX platform: 3 demo schools, full academic data, AuraScan,
 * LearnLive, 3D Brain Lab, School Hub, Owner Control Centre, and sync devices.
 *
 * IDEMPOTENCY: Safe to run multiple times. Checks for existing demo schools by
 * slug before inserting. Never overwrites or deletes existing data.
 *
 * SECURITY: Uses the postgres superuser connection to bypass RLS for seeding.
 * All passwords are hashed with Argon2id (same as the production auth system).
 * Generated credentials are written to .data/demo-credentials.txt (gitignored).
 *
 * USAGE: node scripts/seed-demo.mjs
 */

import pg from 'pg';
import { hash as argonHash } from '@node-rs/argon2';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

// ---- Connection (superuser bypasses RLS for seeding) ----
const ADMIN_URL = process.env.ADMIN_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5439/elimuvex';
const pool = new pg.Pool({ connectionString: ADMIN_URL, max: 4 });

// ---- Argon2 config (matches apps/api/src/crypto.ts) ----
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const hashPassword = (p) => argonHash(p, ARGON);

// ---- Demo marker ----
const DEMO_TAG = 'demo';
const DEMO_SLUGS = ['demo-coast-academy', 'demo-highlands-school', 'demo-lakeside-learning'];

// ---- Credentials collector ----
const credentials = [];

// ---- Persisted demo passwords store ----
// Stores the actual generated passwords so re-runs can show real credentials
// even when schools are idempotently skipped.
const PASSWORDS_PATH = resolve(REPO_ROOT, '.data', 'demo-passwords.json');

function loadPasswordStore() {
  try {
    if (existsSync(PASSWORDS_PATH)) {
      return JSON.parse(readFileSync(PASSWORDS_PATH, 'utf8'));
    }
  } catch { /* first run */ }
  return { schools: {} };
}

function savePasswordStore(store) {
  try {
    mkdirSync(resolve(REPO_ROOT, '.data'), { recursive: true });
    writeFileSync(PASSWORDS_PATH, JSON.stringify(store, null, 2), { mode: 0o600 });
  } catch { /* best effort */ }
}

// ---- Helpers ----
const uid = () => randomUUID();
const today = new Date();
const todayStr = today.toISOString().slice(0, 10);
const daysAgo = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
const daysAgoTs = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return d.toISOString(); };
const daysAheadTs = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return d.toISOString(); };

// Generate a deterministic-looking but unique identifier
const devId = (prefix) => `${prefix}-${randomBytes(8).toString('hex').slice(0, 16)}`;

/**
 * Run a function within a school context transaction.
 * Sets app.school_id so that app.today(), app.next_number(), etc. work.
 */
async function schoolTx(schoolId, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL app.school_id = '${schoolId}'`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/** Insert into a tenant table with school_id set from context. */
async function insertTenant(client, table, values) {
  const keys = Object.keys(values);
  const sql = `INSERT INTO ${table} (school_id, ${keys.join(', ')}) VALUES (app.school_id(), ${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`;
  return (await client.query(sql, keys.map((k) => values[k]))).rows[0];
}

/** Check if demo data already exists for a specific school slug. */
async function demoSchoolExists(slug) {
  const r = await pool.query('SELECT 1 FROM schools WHERE slug = $1', [slug]);
  return r.rows.length > 0;
}

/** Insert a user into identity.users (superuser bypasses RLS). */
async function createUser(client, { email, username, fullName, password, mustChangePassword = false }) {
  const id = uid();
  const hash = await hashPassword(password);
  await client.query(
    'INSERT INTO identity.users (id, email, username, full_name, password_hash, must_change_password) VALUES ($1, $2, $3, $4, $5, $6)',
    [id, email ?? null, username ?? null, fullName, hash, mustChangePassword]
  );
  return id;
}

/** Create a membership + role assignment for a user in a school. */
async function createMembership(client, schoolId, userId, roleKey) {
  const m = await client.query(
    'INSERT INTO memberships (school_id, user_id, status) VALUES ($1, $2, \'active\') RETURNING id',
    [schoolId, userId]
  );
  const membershipId = m.rows[0].id;
  // Find the role by key
  const role = await client.query(
    'SELECT id FROM roles WHERE school_id = $1 AND key = $2',
    [schoolId, roleKey]
  );
  if (role.rows[0]) {
    await client.query(
      'INSERT INTO membership_roles (school_id, membership_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [schoolId, membershipId, role.rows[0].id]
    );
  }
  return membershipId;
}

/** Add a platform owner. */
async function addPlatformOwner(client, userId, displayName, grantedBy) {
  await client.query(
    'INSERT INTO platform.owners (user_id, display_name, granted_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [userId, displayName, grantedBy]
  );
}

// ============================================================================
// FICTITIOUS DATA SETS
// ============================================================================

const SCHOOLS = [
  {
    slug: 'demo-coast-academy',
    name: 'DEMO Coast Academy',
    motto: 'Excellence by the Sea',
    country: 'KE',
    currency: 'KES',
    timezone: 'Africa/Nairobi',
    locale: 'en-KE',
    brand_color: '#0C5A4B',
    address: '12 Ocean Drive, Nyali, Mombasa',
    phone: '+254 41 234 5678',
    email: 'office@democoastacademy.edu.ke',
    website: 'https://democoastacademy.example.edu.ke',
    admissions_open: true,
    require_staff_mfa: false,
  },
  {
    slug: 'demo-highlands-school',
    name: 'DEMO Highlands School',
    motto: 'Rising Above the Rest',
    country: 'KE',
    currency: 'KES',
    timezone: 'Africa/Nairobi',
    locale: 'en-KE',
    brand_color: '#1a5276',
    address: '88 Ridgeway Avenue, Parklands, Nairobi',
    phone: '+254 20 789 0123',
    email: 'admin@demohighlands.edu.ke',
    website: 'https://demohighlands.example.edu.ke',
    admissions_open: true,
    require_staff_mfa: false,
  },
  {
    slug: 'demo-lakeside-learning',
    name: 'DEMO Lakeside Learning Centre',
    motto: 'Knowledge by the Waters',
    country: 'KE',
    currency: 'KES',
    timezone: 'Africa/Nairobi',
    locale: 'en-KE',
    brand_color: '#2e86c1',
    address: '5 Lake View Road, Migongo, Kisumu',
    phone: '+254 57 345 6789',
    email: 'info@demolakeside.edu.ke',
    website: 'https://demolakeside.example.edu.ke',
    admissions_open: false,
    require_staff_mfa: false,
  },
];

const SUBJECTS = [
  { name: 'Mathematics', code: 'MATH' },
  { name: 'English', code: 'ENG' },
  { name: 'Kiswahili', code: 'KISW' },
  { name: 'Science', code: 'SCI' },
  { name: 'Social Studies', code: 'SST' },
  { name: 'History', code: 'HIS' },
  { name: 'Geography', code: 'GEO' },
  { name: 'Christian Religious Education', code: 'CRE' },
  { name: 'Agriculture', code: 'AGR' },
  { name: 'Physical Education', code: 'PE' },
  { name: 'Computer Studies', code: 'CST' },
  { name: 'Business Studies', code: 'BST' },
];

const GRADE_LEVELS = [
  { name: 'Grade 9', position: 1 },
  { name: 'Grade 10', position: 2 },
  { name: 'Grade 11', position: 3 },
  { name: 'Grade 12', position: 4 },
];

// Kenyan first names
const FIRST_NAMES_M = ['Brian', 'Kevin', 'David', 'Peter', 'James', 'Daniel', 'Michael', 'Joseph', 'Andrew', 'Paul', 'Evan', 'Marcus', 'Felix', 'Caleb', 'Nathan', 'Isaac', 'Jacob', 'Liam', 'Ethan', 'Oliver'];
const FIRST_NAMES_F = ['Grace', 'Faith', 'Aisha', 'Naomi', 'Cynthia', 'Denise', 'Purity', 'Amanda', 'Brenda', 'Halima', 'Gladys', 'Rose', 'Nadia', 'Charity', 'Bernice', 'Susan', 'Millicent', 'Denise', 'Helen', 'Pamela'];
const LAST_NAMES = ['Omondi', 'Achieng', 'Njoroge', 'Mwangi', 'Kamau', 'Otieno', 'Wafula', 'Cherono', 'Mutua', 'Barasa', 'Owino', 'Mutiso', 'Ndeto', 'Mwende', 'Kariuki', 'Mwangi', 'Okumu', 'Awuor', 'Oduor', 'Okello'];

const JOB_TITLES = ['Teacher', 'Deputy Principal', 'Principal', 'Bursar', 'HR Officer', 'Librarian', 'Transport Coordinator', 'School Nurse', 'Receptionist', 'Safeguarding Lead', 'Lab Technician', 'Counsellor'];
const DEPARTMENTS = ['Sciences', 'Languages', 'Humanities', 'Sports', 'Administration', 'Finance', 'Operations', 'Wellbeing'];

const ACADEMIC_YEARS = [
  { name: '2025/2026', starts_on: '2025-01-15', ends_on: '2025-12-15', is_current: false },
  { name: '2026/2027', starts_on: '2026-01-15', ends_on: '2026-12-15', is_current: true },
];

const TERMS = [
  { name: 'Term 1', starts_on: '2026-01-15', ends_on: '2026-04-03' },
  { name: 'Term 2', starts_on: '2026-05-05', ends_on: '2026-07-24' },
  { name: 'Term 3', starts_on: '2026-08-10', ends_on: '2026-11-13' },
];

const PERIODS = [
  { name: 'Period 1', starts_at: '08:00', ends_at: '08:40', is_break: false },
  { name: 'Period 2', starts_at: '08:40', ends_at: '09:20', is_break: false },
  { name: 'Break', starts_at: '09:20', ends_at: '09:40', is_break: true },
  { name: 'Period 3', starts_at: '09:40', ends_at: '10:20', is_break: false },
  { name: 'Period 4', starts_at: '10:20', ends_at: '11:00', is_break: false },
  { name: 'Lunch', starts_at: '11:00', ends_at: '12:00', is_break: true },
  { name: 'Period 5', starts_at: '12:00', ends_at: '12:40', is_break: false },
  { name: 'Period 6', starts_at: '12:40', ends_at: '13:20', is_break: false },
  { name: 'Period 7', starts_at: '13:20', ends_at: '14:00', is_break: false },
];

/** Fetch existing demo school data from the DB for the credentials file. */
async function fetchSchoolDataForCredentials() {
  const passwordStore = loadPasswordStore();
  const results = [];
  for (const [origIndex, s] of SCHOOLS.entries()) {
    const sc = await pool.query('SELECT * FROM schools WHERE slug = $1', [s.slug]);
    if (!sc.rows[0]) continue;
    const schoolId = sc.rows[0].id;
    const schoolPasswords = passwordStore.schools[s.slug] || {};

    // Reconstruct deterministic passwords if not in store
    const adminPwd = schoolPasswords.admin ?? `DemoAdmin#${origIndex + 1}!Secure`;

    // Fetch admin
    const admin = await pool.query(`
      SELECT u.email, m.id as membership_id
      FROM memberships m
      JOIN identity.users u ON u.id = m.user_id
      JOIN membership_roles mr ON mr.school_id = m.school_id AND mr.membership_id = m.id
      JOIN roles r ON r.school_id = mr.school_id AND r.id = mr.role_id
      WHERE m.school_id = $1 AND m.status = 'active' AND r.key = 'owner'
    `, [schoolId]);

    // Fetch teachers
    const teachersRaw = await pool.query(`
      SELECT st.id, st.full_name, st.email, u.id as user_id, co.subject_id
      FROM staff st
      JOIN identity.users u ON u.id = st.user_id
      LEFT JOIN courses co ON co.school_id = st.school_id AND co.teacher_id = st.id
      WHERE st.school_id = $1 AND st.status = 'active'
      LIMIT 20
    `, [schoolId]);
    const subjectIds = await pool.query('SELECT id, name FROM subjects WHERE school_id = $1', [schoolId]);
    const subjectMap = {};
    for (const sid of subjectIds.rows) subjectMap[sid.id] = sid.name;
    const teachers = teachersRaw.rows.map((t, i) => ({
      id: t.id, userId: t.user_id, full_name: t.full_name, email: t.email,
      subject: subjectMap[t.subject_id] ?? 'Various',
      password: schoolPasswords.teachers?.[i] ?? `DemoTeacher#${origIndex + 1}${i + 1}!`
    }));

    // Fetch a few students
    const studentsRaw = await pool.query(`
      SELECT s.id, s.first_name, s.last_name, s.admission_no, s.user_id, u.email
      FROM students s
      JOIN identity.users u ON u.id = s.user_id
      WHERE s.school_id = $1 AND s.status = 'active' ORDER BY s.admission_no LIMIT 5
    `, [schoolId]);
    const students = studentsRaw.rows.map((s, i) => ({
      id: s.id, first_name: s.first_name, last_name: s.last_name,
      admission_no: s.admission_no, email: s.email,
      password: schoolPasswords.students?.[i] ?? `DemoStudent#${origIndex + 1}!${i + 1}`
    }));

    // Fetch parents
    const parentsRaw = await pool.query(`
      SELECT id, full_name, email, user_id FROM guardians WHERE school_id = $1 LIMIT 3
    `, [schoolId]);
    const parents = parentsRaw.rows.map((p, i) => ({
      id: p.id, userId: p.user_id, full_name: p.full_name, email: p.email,
      password: schoolPasswords.parents?.[i] ?? `DemoParent#${origIndex + 1}!${i + 1}`
    }));

    // Fetch classes
    const classesRaw = await pool.query('SELECT id, name FROM classes WHERE school_id = $1', [schoolId]);

    results.push({
      school: sc.rows[0],
      schoolId,
      admin: { email: admin.rows[0]?.email ?? '(see DB)', password: adminPwd },
      teachers,
      students,
      parents,
      classes: classesRaw.rows,
    });
  }
  return results;
}

// ============================================================================
// MAIN SEED FUNCTION
// ============================================================================

async function main() {
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║         ELIMUVEX — Demo Data Seeder                         ║');
  console.log('╚══════════════════════════════════════════════════════════════╝');

  // Check idempotency per-school — skip schools that are already seeded
  const seededSchools = [];
  const skippedSchools = [];
  for (const s of SCHOOLS) {
    if (await demoSchoolExists(s.slug)) {
      skippedSchools.push(s.slug);
    } else {
      seededSchools.push(s);
    }
  }

  if (skippedSchools.length) {
    console.log('\n⚠  Already seeded (skipped): ' + skippedSchools.join(', '));
  }
  if (seededSchools.length === 0) {
    console.log('   All demo schools already seeded. Running platform-level idempotency check...\n');
  } else {
    console.log('\n▶ Seeding ' + seededSchools.length + ' demo school(s) with full interconnected data...\n');
  }

  const allSchoolData = [];

  for (const school of seededSchools) {
    const origIndex = SCHOOLS.indexOf(school);
    console.log(`\n────────────────────────────────────────────────────────────────────`);
    console.log(`  School ${origIndex + 1}/${SCHOOLS.length}: ${school.name}`);
    console.log(`────────────────────────────────────────────────────────────────────`);

    const schoolData = await seedSchool(school, origIndex);
    allSchoolData.push(schoolData);

    // Save generated passwords to the store for re-runs
    const passwordStore = loadPasswordStore();
    passwordStore.schools[school.slug] = {
      admin: schoolData.admin.password,
      teachers: schoolData.teachers.map(t => t.password),
      students: schoolData.students.slice(0, 5).map(s => s.password),
      parents: schoolData.parents.slice(0, 3).map(p => p.password),
    };
    savePasswordStore(passwordStore);
  }

  // ---- Platform-level data (always runs, idempotent) ----
  console.log('\n────────────────────────────────────────────────────────────────────');
  console.log('  Platform-level data');
  console.log('────────────────────────────────────────────────────────────────────');

  // If schools were skipped, fetch their data first so platform-level audit
  // logging has the school IDs to reference.
  if (skippedSchools.length > 0 && allSchoolData.length < SCHOOLS.length) {
    const fetchedData = await fetchSchoolDataForCredentials();
    allSchoolData.push(...fetchedData);
  }

  await seedPlatformLevel(allSchoolData);

  // ---- Write credentials ----
  const credPath = resolve(REPO_ROOT, '.data', 'demo-credentials.txt');
  mkdirSync(resolve(REPO_ROOT, '.data'), { recursive: true });
  const credContent = `ELIMUVEX — DEMO CREDENTIALS (DEVELOPMENT ONLY — DO NOT USE IN PRODUCTION)
Generated: ${new Date().toISOString()}
================================================================================

PLATFORM OWNER:
  Email:     demo.owner@elimuvex.dev
  Password:  DemoOwner#2026!

SCHOOL ADMINISTRATORS (each school):
${allSchoolData.map(s => `  ${s.school.name}:
    Email:     ${s.admin.email}
    Password:  ${s.admin.password}`).join('\n')}

TEACHERS:
${allSchoolData.map(s => `  ${s.school.name}:
${s.teachers.map(t => `    ${t.full_name} (${t.subject}):
      Email:     ${t.email}
      Password:  ${t.password}`).join('\n')}`).join('\n')}

STUDENTS (sample — see DB for all):
${allSchoolData.map(s => `  ${s.school.name}:
${s.students.slice(0, 5).map(st => `    ${st.first_name} ${st.last_name} (${st.admission_no}):
      Email:     ${st.email}
      Password:  ${st.password}`).join('\n')}`).join('\n')}

PARENTS (sample — see DB for all):
${allSchoolData.map(s => `  ${s.school.name}:
${s.parents.slice(0, 3).map(p => `    ${p.full_name}:
      Email:     ${p.email}
      Password:  ${p.password}`).join('\n')}`).join('\n')}

================================================================================
All demo accounts use fictional data. Passwords are Argon2id-hashed in the DB.
Retrieve this file from: .data/demo-credentials.txt (gitignored, local only).
`;
  writeFileSync(credPath, credContent, { mode: 0o600 });
  console.log(`\n✓ Demo credentials written to: ${credPath}`);

  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║  DEMO DATA SEEDING COMPLETE                                  ║');
  console.log('╚══════════════════════════════════════════════════════════════╝');
  const sum = (arr, key) => arr.reduce((a, s) => a + (s[key]?.length ?? 0), 0);
  console.log(`  Schools:       ${allSchoolData.length}`);
  console.log(`  Teachers:      ${sum(allSchoolData, 'teachers')}`);
  console.log(`  Students:      ${sum(allSchoolData, 'students')}`);
  console.log(`  Parents:       ${sum(allSchoolData, 'parents')}`);
  console.log(`  Classes:       ${sum(allSchoolData, 'classes')}`);
  console.log(`  Subjects:      ${sum(allSchoolData, 'subjects')}`);
  console.log('\n  Note: When schools are re-seeded (idempotent skip), sample counts');
  console.log('  above reflect only sample records fetched for credentials.');
  console.log('  Full counts are in the database — query directly for totals.\n');
}

async function seedSchool(school, schoolIndex) {
  const schoolId = uid();

  // ---- 1. Create school ----
  const client = await pool.connect();
  await client.query('BEGIN');
  await client.query(`SET LOCAL app.school_id = '${schoolId}'`);

  const schoolRow = await client.query(
    `INSERT INTO schools (id, slug, name, motto, country, currency, timezone, locale, brand_color, address, phone, email, website, admissions_open, require_staff_mfa)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING *`,
    [schoolId, school.slug, school.name, school.motto, school.country, school.currency, school.timezone, school.locale, school.brand_color, school.address, school.phone, school.email, school.website, school.admissions_open, school.require_staff_mfa]
  );
  console.log(`  ✓ School created: ${school.name} (${schoolId.slice(0, 8)})`);

  // ---- 2. Create roles from templates ----
  // Roles are defined in packages/shared/src/permissions.ts. We hardcode the
  // template list here to avoid importing TS in an ESM script.
  const ROLE_TEMPLATES = [
    { key: 'owner', name: 'School owner', description: 'Full control of the school. Every school keeps at least one.', permissions: ['school.manage','academics.manage','users.manage','roles.manage','audit.read','data.export','leadership.dashboard','sync.manage','platform.overview','platform.schools','platform.admins','platform.users','platform.permissions','platform.monitor','platform.backups','platform.audit','platform.ai','platform.settings','students.read_all','students.records','students.write','admissions.manage','health.read','behaviour.record','attendance.take','attendance.manage','learning.teach','learning.manage_all','exams.manage','finance.read','finance.write','finance.approve','staff.read','staff.write','leave.approve','comms.announce','comms.message','safeguarding.report','safeguarding.manage','safeguarding.oversee_messages','library.manage','transport.manage','events.manage','visitors.manage','vision.scan','vision.manage'] },
    { key: 'principal', name: 'Principal', description: 'Leads the school day to day.', permissions: ['school.manage','academics.manage','users.manage','audit.read','leadership.dashboard','students.read_all','students.records','students.write','admissions.manage','behaviour.record','attendance.manage','learning.manage_all','exams.manage','finance.read','finance.approve','staff.read','staff.write','leave.approve','comms.announce','comms.message','safeguarding.report','events.manage','sync.manage'] },
    { key: 'administrator', name: 'Administrator', description: 'Runs the school office.', permissions: ['academics.manage','users.manage','leadership.dashboard','students.read_all','students.records','students.write','admissions.manage','attendance.manage','staff.read','comms.announce','comms.message','safeguarding.report','events.manage','visitors.manage','vision.scan','vision.manage','sync.manage'] },
    { key: 'teacher', name: 'Teacher', description: 'Teaches courses and takes registers for own classes.', permissions: ['learning.teach','attendance.take','behaviour.record','comms.message','safeguarding.report','vision.scan'] },
    { key: 'bursar', name: 'Bursar', description: 'Manages school money.', permissions: ['students.read_all','finance.read','finance.write','comms.message','safeguarding.report'] },
    { key: 'hr', name: 'HR officer', description: 'Manages staff records and leave.', permissions: ['staff.read','staff.write','leave.approve','comms.message','safeguarding.report'] },
    { key: 'librarian', name: 'Librarian', description: 'Runs the library.', permissions: ['students.read_all','library.manage','comms.message','safeguarding.report'] },
    { key: 'transport', name: 'Transport coordinator', description: 'Runs routes and trips.', permissions: ['students.read_all','transport.manage','comms.message','safeguarding.report','vision.scan'] },
    { key: 'safeguarding_lead', name: 'Safeguarding lead', description: 'Handles child-protection concerns.', permissions: ['students.read_all','students.records','health.read','behaviour.record','comms.message','safeguarding.report','safeguarding.manage','safeguarding.oversee_messages'] },
    { key: 'nurse', name: 'School nurse', description: 'Maintains health records.', permissions: ['students.read_all','health.read','comms.message','safeguarding.report'] },
    { key: 'reception', name: 'Reception', description: 'Front office and gate.', permissions: ['students.read_all','admissions.manage','visitors.manage','vision.scan','comms.message','safeguarding.report'] },
    { key: 'student', name: 'Student', description: 'Learns, submits work and sees own records.', permissions: ['comms.message','safeguarding.report'] },
    { key: 'parent', name: 'Parent or guardian', description: 'Follows own children only.', permissions: ['comms.message','safeguarding.report'] },
  ];
  for (const rt of ROLE_TEMPLATES) {
    await client.query(
      'INSERT INTO roles (school_id, key, name, description, permissions) VALUES (app.school_id(), $1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [rt.key, rt.name, rt.description, rt.permissions]
    );
  }
  console.log(`  ✓ Roles created: ${ROLE_TEMPLATES.length} role templates`);

  // ---- 3. Create grade bands ----
  const bands = [['A', 80, 12, 'Excellent'], ['B', 65, 9, 'Good'], ['C', 50, 6, 'Satisfactory'], ['D', 35, 3, 'Needs support'], ['E', 0, 1, 'Not yet achieved']];
  for (const [label, min_percent, points, descriptor] of bands) {
    await client.query(
      'INSERT INTO grade_bands (school_id, label, min_percent, points, descriptor) VALUES (app.school_id(), $1, $2, $3, $4)',
      [label, min_percent, points, descriptor]
    );
  }

  // ---- 4. Create leave types ----
  const leaveTypes = [['Annual leave', 21], ['Sick leave', 14], ['Compassionate leave', 5]];
  const leaveTypeIds = [];
  for (const [name, days] of leaveTypes) {
    const r = await client.query(
      'INSERT INTO leave_types (school_id, name, days_per_year) VALUES (app.school_id(), $1, $2) RETURNING id',
      [name, days]
    );
    leaveTypeIds.push(r.rows[0].id);
  }

  // ---- 5. Create Vision capabilities ----
  for (const id of ['qr_attendance', 'biometric_attendance']) {
    await client.query(
      'INSERT INTO vision.capabilities (school_id, id, enabled) VALUES (app.school_id(), $1, $2) ON CONFLICT DO NOTHING',
      [id, id === 'qr_attendance' ? true : false]
    );
  }

  // ---- 6. Create academic years, terms, periods ----
  const yearIds = [];
  for (const y of ACADEMIC_YEARS) {
    const r = await client.query(
      'INSERT INTO academic_years (school_id, name, starts_on, ends_on, is_current) VALUES (app.school_id(), $1, $2, $3, $4) RETURNING id',
      [y.name, y.starts_on, y.ends_on, y.is_current]
    );
    yearIds.push(r.rows[0].id);
  }
  const currentYearId = yearIds[1];

  const termIds = [];
  for (const t of TERMS) {
    const r = await client.query(
      'INSERT INTO terms (school_id, academic_year_id, name, starts_on, ends_on) VALUES (app.school_id(), $1, $2, $3, $4) RETURNING id',
      [currentYearId, t.name, t.starts_on, t.ends_on]
    );
    termIds.push(r.rows[0].id);
  }
  console.log(`  ✓ Academic years: ${ACADEMIC_YEARS.length}, Terms: ${TERMS.length}, Periods: ${PERIODS.length}`);

  for (const p of PERIODS) {
    await client.query(
      'INSERT INTO periods (school_id, name, starts_at, ends_at, is_break) VALUES (app.school_id(), $1, $2, $3, $4)',
      [p.name, p.starts_at, p.ends_at, p.is_break]
    );
  }
  const allPeriods = await client.query('SELECT * FROM periods WHERE school_id = app.school_id() ORDER BY starts_at');
  const breakPeriods = allPeriods.rows.filter(p => p.is_break);
  const teachPeriods = allPeriods.rows.filter(p => !p.is_break);

  // ---- 7. Create subjects ----
  const subjectIds = [];
  for (const s of SUBJECTS) {
    const r = await client.query(
      'INSERT INTO subjects (school_id, name, code) VALUES (app.school_id(), $1, $2) RETURNING id',
      [s.name, s.code]
    );
    subjectIds.push({ ...s, id: r.rows[0].id });
  }
  console.log(`  ✓ Subjects created: ${SUBJECTS.length}`);

  // ---- 8. Create grade levels and classes (streams) ----
  const gradeLevelIds = [];
  for (const g of GRADE_LEVELS) {
    const r = await client.query(
      'INSERT INTO grade_levels (school_id, name, position) VALUES (app.school_id(), $1, $2) RETURNING id',
      [g.name, g.position]
    );
    gradeLevelIds.push({ ...g, id: r.rows[0].id });
  }

  // Create classes/streams per grade level
  const classData = [];
  let classCounter = 0;
  for (const gl of gradeLevelIds) {
    const streamCount = 3; // 3 streams per grade
    for (let s = 0; s < streamCount; s++) {
      const streamLetter = String.fromCharCode(65 + s);
      classCounter++;
      const r = await client.query(
        'INSERT INTO classes (school_id, name, grade_level_id, academic_year_id, room, capacity) VALUES (app.school_id(), $1, $2, $3, $4, $5) RETURNING *',
        [`${gl.name} - Stream ${streamLetter}`, gl.id, currentYearId, `Room ${100 + classCounter}`, 40]
      );
      classData.push(r.rows[0]);
    }
  }
  console.log(`  ✓ Grade levels: ${GRADE_LEVELS.length}, Classes/streams: ${classData.length}`);

  // ---- 9. Create school admin user ----
  const adminPassword = `DemoAdmin#${schoolIndex + 1}!Secure`;
  const adminEmail = `admin@${school.slug.replace('demo-', '')}.demo.edu.ke`;
  const adminUserId = await createUser(client, {
    email: adminEmail,
    fullName: `${school.name.replace('DEMO ', '')} Admin`,
    password: adminPassword,
  });
  await createMembership(client, schoolId, adminUserId, 'owner');
  console.log(`  ✓ School admin: ${adminEmail}`);

  // ---- 10. Create teachers ----
  const teachers = [];
  const teacherCount = 12;
  for (let i = 0; i < teacherCount; i++) {
    const firstName = i % 2 === 0 ? FIRST_NAMES_M[i % FIRST_NAMES_M.length] : FIRST_NAMES_F[i % FIRST_NAMES_F.length];
    const lastName = LAST_NAMES[(i + schoolIndex * 5) % LAST_NAMES.length];
    const fullName = `${firstName} ${lastName}`;
    const password = `DemoTeacher#${schoolIndex + 1}${i + 1}!`;
    const email = `${firstName.toLowerCase()}.${lastName.toLowerCase()}@${school.slug.replace('demo-', '')}.demo.edu.ke`;

    const userId = await createUser(client, { email, fullName, password });
    const staffNo = `T${String(i + 1).padStart(3, '0')}`;
    const staffR = await client.query(
      'INSERT INTO staff (school_id, user_id, staff_no, full_name, email, phone, job_title, department, employment_type, status, hired_on) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *',
      [userId, staffNo, fullName, email, `+254 7${String(10000000 + i * 111111).slice(0, 8)}`, JOB_TITLES[i % JOB_TITLES.length], DEPARTMENTS[i % DEPARTMENTS.length], 'full_time', 'active', '2024-01-15']
    );
    const staffId = staffR.rows[0].id;
    await createMembership(client, schoolId, userId, 'teacher');

    teachers.push({ id: staffId, userId, fullName, email, password, subject: SUBJECTS[i % SUBJECTS.length] });
  }
  console.log(`  ✓ Teachers created: ${teacherCount}`);

  // ---- 11. Assign teachers to classes (courses) ----
  const courseData = [];
  for (let ci = 0; ci < classData.length; ci++) {
    const cls = classData[ci];
    // Assign 4 subjects per class
    for (let subj = 0; subj < 4; subj++) {
      const teacherIdx = (ci * 4 + subj) % teachers.length;
      const teacher = teachers[teacherIdx];
      const subjectIdx = (ci * 4 + subj) % SUBJECTS.length;
      const r = await client.query(
        'INSERT INTO courses (school_id, class_id, subject_id, teacher_id) VALUES (app.school_id(), $1, $2, $3) RETURNING *',
        [cls.id, subjectIds[subjectIdx].id, teacher.id]
      );
      courseData.push(r.rows[0]);
    }
    // Set class teacher
    await client.query(
      'UPDATE classes SET class_teacher_id = $1 WHERE school_id = app.school_id() AND id = $2',
      [teachers[ci % teachers.length].id, cls.id]
    );
  }
  console.log(`  ✓ Courses created: ${courseData.length}`);

  // ---- 12. Create timetable slots ----
  // Each course gets 3 slots across the week. Use ON CONFLICT DO NOTHING since
  // the unique constraint is (school_id, class_id, weekday, period_id).
  for (let ci = 0; ci < courseData.length; ci++) {
    const course = courseData[ci];
    const slots = 3;
    for (let s = 0; s < slots; s++) {
      const wd = ((ci + s) % 5) + 1;
      const periodIdx = (ci + s * 2) % teachPeriods.length;
      const period = teachPeriods[periodIdx];
      await client.query(
        'INSERT INTO timetable_slots (school_id, course_id, class_id, period_id, weekday) VALUES (app.school_id(), $1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [course.id, course.class_id, period.id, wd]
      );
    }
  }
  console.log(`  ✓ Timetable slots created (unique constraint respected)`);

  // ---- 13. Create students ----
  const students = [];
  const studentsPerClass = 25;
  let studentGlobalCounter = 0;
  for (let ci = 0; ci < classData.length; ci++) {
    const cls = classData[ci];
    for (let s = 0; s < studentsPerClass; s++) {
      const firstName = s % 2 === 0 ? FIRST_NAMES_M[(s + ci) % FIRST_NAMES_M.length] : FIRST_NAMES_F[(s + ci) % FIRST_NAMES_F.length];
      const lastName = LAST_NAMES[(s + ci * 3 + schoolIndex * 7) % LAST_NAMES.length];
      const fullName = `${firstName} ${lastName}`;
      const password = `DemoStudent#${schoolIndex + 1}!${s + 1}`;
      studentGlobalCounter++;
      const email = `${firstName.toLowerCase()}.${lastName.toLowerCase()}${String(studentGlobalCounter).padStart(4, '0')}@${school.slug.replace('demo-', '')}.demo.edu.ke`;
      const admissionNo = `${schoolIndex + 1}${String(ci + 1).padStart(2, '0')}/${String(s + 1).padStart(3, '0')}`;
      const dob = `20${10 + Math.floor(s / 10)}-${String((s % 12) + 1).padStart(2, '0')}-${String((s % 28) + 1).padStart(2, '0')}`;

      const userId = await createUser(client, { email, fullName, password });
      const r = await client.query(
        'INSERT INTO students (school_id, user_id, admission_no, first_name, middle_name, last_name, gender, date_of_birth, class_id, enrolled_on, address, status) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *',
        [userId, admissionNo, firstName, null, lastName, s % 2 === 0 ? 'male' : 'female', dob, cls.id, '2026-01-15', `Plot ${100 + s}, ${school.slug.replace('demo-', '')} Area`, 'active']
      );
      students.push({ ...r.rows[0], email, password });
    }
  }
  console.log(`  ✓ Students created: ${students.length}`);

  // ---- 14. Create parents/guardians ----
  const parents = [];
  // Create ~15 parents, some with multiple children
  const parentCount = 15;
  for (let i = 0; i < parentCount; i++) {
    const firstName = i % 2 === 0 ? FIRST_NAMES_M[i % FIRST_NAMES_M.length] : FIRST_NAMES_F[i % FIRST_NAMES_F.length];
    const lastName = LAST_NAMES[(i + schoolIndex * 3) % LAST_NAMES.length];
    const fullName = `${firstName} ${lastName}`;
    const password = `DemoParent#${schoolIndex + 1}!${i + 1}`;
    const email = `parent.${firstName.toLowerCase()}.${lastName.toLowerCase()}@${school.slug.replace('demo-', '')}.demo.edu.ke`;

    const userId = await createUser(client, { email, fullName, password });
    const r = await client.query(
      'INSERT INTO guardians (school_id, user_id, full_name, phone, email, occupation, address) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6) RETURNING *',
      [userId, fullName, `+254 7${String(20000000 + i * 222222).slice(0, 8)}`, email, ['Businessman', 'Teacher', 'Nurse', 'Civil Servant', 'Entrepreneur', 'Accountant'][i % 6], `Plot ${200 + i}, ${school.slug.replace('demo-', '')} Area`]
    );
    const guardianId = r.rows[0].id;
    await createMembership(client, schoolId, userId, 'parent');

    // Link to 1-3 students
    const childCount = i % 3 === 0 ? 3 : (i % 2 === 0 ? 2 : 1);
    for (let c = 0; c < childCount && (i * childCount + c) < students.length; c++) {
      const student = students[i * childCount + c];
      await client.query(
        'INSERT INTO student_guardians (school_id, student_id, guardian_id, relationship, is_primary, can_pickup) VALUES (app.school_id(), $1, $2, $3, $4, $5)',
        [student.id, guardianId, c === 0 ? 'Parent' : 'Guardian', c === 0, true]
      );
    }
    parents.push({ id: guardianId, userId, fullName, email, password });
  }
  console.log(`  ✓ Parents/guardians created: ${parentCount}`);

  // ---- 15. Create assignments ----
  const assignmentData = [];
  const assignmentTitles = [
    'Term 1 Assessment', 'Class Exercise 1', 'Group Project', 'Reading Assignment',
    'Practice Paper', 'Homework Chapter 5', 'Term Paper', 'Lab Report',
    'Essay Writing', 'Revision Exercise', 'Mid-term Test', 'End of Term Exam'
  ];

  for (let ci = 0; ci < courseData.length; ci++) {
    const course = courseData[ci];
    const assignmentCount = 3;
    for (let a = 0; a < assignmentCount; a++) {
      const title = assignmentTitles[(ci + a) % assignmentTitles.length];
      const dueOffset = a * 7 - 5; // some past, some future
      const dueAt = dueOffset < 0 ? daysAgoTs(Math.abs(dueOffset)) : daysAheadTs(dueOffset);
      const status = a === 0 ? 'published' : (a === 1 ? 'published' : 'published');
      const maxPoints = a % 3 === 0 ? 100 : (a % 3 === 1 ? 50 : 20);
      const r = await client.query(
        'INSERT INTO assignments (school_id, course_id, title, instructions, due_at, max_points, allow_late, status, created_by, created_at) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *',
        [course.id, `${title} - ${course.class_id.slice(0, 4)}`, `Complete all questions in this ${title.toLowerCase()}. Show all working where applicable.`, dueAt, maxPoints, true, status, teachers[ci % teachers.length].userId, daysAgoTs(10 - a)]
      );
      assignmentData.push({ ...r.rows[0], course });
    }
  }
  console.log(`  ✓ Assignments created: ${assignmentData.length}`);

  // ---- 16. Create submissions ----
  for (const assignment of assignmentData) {
    // Get students in this class
    const classStudents = students.filter(s => s.class_id === assignment.course.class_id);
    const submitCount = Math.floor(classStudents.length * 0.8); // 80% submitted
    // Compute offset in days from today based on due_at date
    const dueDate = new Date(assignment.due_at);
    const dueDaysFromNow = Math.floor((dueDate.getTime() - Date.now()) / 86400000);
    for (let si = 0; si < submitCount; si++) {
      const student = classStudents[si];
      const isLate = si > classStudents.length * 0.6;
      // Submitted either 1 day before or 1 day after the due date
      const submittedDaysFromNow = isLate ? dueDaysFromNow + 1 : dueDaysFromNow - 1;
      const submittedAt = submittedDaysFromNow < 0 ? daysAgoTs(Math.abs(submittedDaysFromNow)) : daysAheadTs(submittedDaysFromNow);
      const hasGrade = si < submitCount * 0.7; // 70% graded
      const points = hasGrade ? Math.round(assignment.max_points * (0.5 + Math.random() * 0.5)) : null;
      const teacherUserId = teachers.find(t => t.id === assignment.course.teacher_id)?.userId ?? null;
      await client.query(
        'INSERT INTO submissions (school_id, assignment_id, student_id, body, submitted_at, is_late, points, feedback, graded_at, graded_by) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [assignment.id, student.id, `Here is my submission for ${assignment.title}. I have completed all the required work.`, submittedAt, isLate, points, hasGrade ? 'Well done. Good effort.' : null, hasGrade ? daysAgoTs(1) : null, hasGrade ? teacherUserId : null]
      );
    }
  }
  console.log(`  ✓ Submissions created: ~${assignmentData.length * 20}`);

  // ---- 17. Create exams ----
  const examData = [];
  const examNames = ['Term 1 Exams', 'Mid-term Exams', 'End of Term Exams'];
  for (let t = 0; t < TERMS.length; t++) {
    for (const course of courseData.slice(0, 6)) { // 6 exams per term
      // Create exam in 'marking' status so we can insert marks, then publish
      const subjectName = SUBJECTS[courseData.indexOf(course) % SUBJECTS.length].name;
      const r = await client.query(
        'INSERT INTO exams (school_id, name, term_id, starts_on, ends_on, status, published_at, created_at, scale) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING *',
        [`${examNames[t]} - ${subjectName}`, termIds[t], daysAgoTs(30 - t * 10), daysAgoTs(28 - t * 10), 'marking', null, daysAgoTs(35), { A: 80, B: 65, C: 50, D: 35, E: 0 }]
      );
      const exam = r.rows[0];
      // Create exam paper
      const paperR = await client.query(
        'INSERT INTO exam_papers (school_id, exam_id, course_id, max_marks, held_on, starts_at) VALUES (app.school_id(), $1, $2, $3, $4, $5) RETURNING *',
        [exam.id, course.id, 100, daysAgoTs(30 - t * 10).slice(0, 10), '09:00']
      );
      const paper = paperR.rows[0];
      // Create exam marks for all students in the class
      const classStudents = students.filter(s => s.class_id === course.class_id);
      const teacherUserId = teachers.find(t2 => t2.id === course.teacher_id)?.userId ?? null;
      for (const student of classStudents) {
        const isAbsent = Math.random() < 0.05;
        const marks = isAbsent ? null : Math.round(Math.random() * 100);
        const hasMark = t === 0; // only term 1 fully marked
        await client.query(
          'INSERT INTO exam_marks (school_id, paper_id, student_id, marks, is_absent, remark, entered_by) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6)',
          [paper.id, student.id, hasMark ? marks : null, isAbsent, isAbsent ? 'Absent' : null, hasMark ? teacherUserId : null]
        );
        // Create report comments for marked exams
        if (hasMark && !isAbsent) {
          const grade = marks >= 80 ? 'Excellent progress. Keep it up.' : marks >= 65 ? 'Good work. A little more effort will help.' : marks >= 50 ? 'Satisfactory. Needs improvement in key areas.' : marks >= 35 ? 'Needs support. Extra revision recommended.' : 'Not yet achieved. Please seek additional help.';
          await client.query(
            'INSERT INTO report_comments (school_id, exam_id, student_id, comment, author_id) VALUES (app.school_id(), $1, $2, $3, $4)',
            [exam.id, student.id, grade, teacherUserId]
          );
        }
      }
      // Publish the exam (term 1 and partially term 2)
      if (t === 0) {
        await client.query('UPDATE exams SET status = \'published\', published_at = $1 WHERE school_id = app.school_id() AND id = $2', [daysAgoTs(25), exam.id]);
      }
      examData.push({ exam, paper });
    }
  }
  console.log(`  ✓ Exams created: ${examData.length}, Exam papers: ${examData.length}, Exam marks: ${examData.length * 25}`);

  // ---- 18. Create attendance registers and marks ----
  // Create attendance for the last 14 school days
  const registerCount = 0;
  for (let d = 0; d < 14; d++) {
    const date = daysAgo(d);
    for (const cls of classData) {
      const registerR = await client.query(
        'INSERT INTO attendance_registers (school_id, class_id, on_date, session, taken_by, taken_at) VALUES (app.school_id(), $1, $2, $3, $4, $5) RETURNING *',
        [cls.id, date, d < 7 ? 'day' : (d % 2 === 0 ? 'am' : 'pm'), cls.class_teacher_id, daysAgoTs(d) + 'T08:30:00Z']
      );
      const register = registerR.rows[0];
      const classStudents = students.filter(s => s.class_id === cls.id);
      for (const student of classStudents) {
        const r = Math.random();
        const status = r < 0.88 ? 'present' : r < 0.94 ? 'late' : r < 0.97 ? 'absent' : 'excused';
        await client.query(
          'INSERT INTO attendance_marks (school_id, register_id, student_id, status, note) VALUES (app.school_id(), $1, $2, $3, $4)',
          [register.id, student.id, status, status === 'excused' ? 'Medical appointment' : null]
        );
      }
    }
  }
  console.log(`  ✓ Attendance registers: ${14 * classData.length}, Attendance marks: ${14 * classData.length * studentsPerClass}`);

  // ---- 19. Create announcements ----
  const announcementData = [
    { title: 'Welcome to the New Term', body: 'Welcome back to all students. Let us work hard and make this term productive.', audience: 'everyone', is_pinned: true },
    { title: 'Exam Schedule Released', body: 'The exam schedule for the current term has been published. Please check your class notice boards.', audience: 'everyone', is_pinned: false },
    { title: 'Parent-Teacher Meeting', body: 'A parent-teacher meeting will be held on Friday. All parents are requested to attend.', audience: 'parents', is_pinned: false },
    { title: 'Sports Day Reminder', body: 'Sports Day is next Wednesday. All students are expected to participate in their assigned activities.', audience: 'students', is_pinned: false },
    { title: 'Library Restock', body: 'The school library has received new books. Students are encouraged to borrow and read.', audience: 'everyone', is_pinned: false },
    { title: 'Holiday Schedule', body: 'Please note the upcoming holiday schedule. Classes will resume on the announced date.', audience: 'everyone', is_pinned: false },
  ];

  for (const ann of announcementData) {
    await client.query(
      'INSERT INTO announcements (school_id, title, body, audience, class_id, is_pinned, author_id, created_at) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7)',
      [ann.title, ann.body, ann.audience, null, ann.is_pinned, teachers[0].userId, daysAgoTs(Math.floor(Math.random() * 10) + 1)]
    );
  }
  // Class-specific announcements
  for (let ci = 0; ci < classData.length; ci += 2) {
    await client.query(
      'INSERT INTO announcements (school_id, title, body, audience, class_id, is_pinned, author_id, created_at) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7)',
      [`${classData[ci].name} Update`, `Important updates for ${classData[ci].name}. Please read carefully and share with your parents.`, 'students', classData[ci].id, false, teachers[ci % teachers.length].userId, daysAgoTs(3)]
    );
  }
  console.log(`  ✓ Announcements created: ${announcementData.length + Math.floor(classData.length / 2)}`);

  // ---- 20. Create events ----
  const events = [
    { title: 'Parent-Teacher Meeting', description: 'Annual parent-teacher meeting to discuss student progress.', location: 'School Hall', audience: 'parents', daysAhead: 3 },
    { title: 'Sports Day', description: 'Inter-class sports competition.', location: 'School Field', audience: 'everyone', daysAhead: 7 },
    { title: 'Science Fair', description: 'Annual science fair showcasing student projects.', location: 'Science Lab', audience: 'everyone', daysAhead: 14 },
    { title: 'Prize Giving Day', description: 'Celebrating academic and co-curricular achievements.', location: 'School Hall', audience: 'everyone', daysAhead: 21 },
    { title: 'Teachers Day Celebration', description: 'Celebrating the contribution of teachers.', location: 'School Hall', audience: 'staff', daysAhead: 10 },
  ];
  for (const e of events) {
    const start = daysAheadTs(e.daysAhead) + 'T10:00:00Z';
    const end = daysAheadTs(e.daysAhead) + 'T12:00:00Z';
    await client.query(
      'INSERT INTO events (school_id, title, description, location, starts_at, ends_at, audience, class_id, created_by) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8)',
      [e.title, e.description, e.location, start, end, e.audience, null, teachers[0].userId]
    );
  }
  console.log(`  ✓ Events created: ${events.length}`);

  // ---- 21. Create lessons (LearnLive) ----
  const lessonTitles = [
    'Introduction to Algebra', 'Linear Equations', 'Quadratic Equations',
    'Reading Comprehension', 'Essay Writing', 'Grammar Basics',
    'Cell Structure', 'Human Body Systems', 'Photosynthesis',
    'Kenyan History', 'Physical Geography', 'Social Responsibility'
  ];
  const lessonLessons = [];
  for (let ci = 0; ci < courseData.length; ci++) {
    const course = courseData[ci];
    const lessonCount = 3;
    for (let l = 0; l < lessonCount; l++) {
      const title = lessonTitles[(ci + l) % lessonTitles.length];
      const r = await client.query(
        'INSERT INTO lessons (school_id, course_id, title, summary, body, lesson_date, status, created_by, created_at) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING *',
        [course.id, title, `A comprehensive lesson on ${title.toLowerCase()}.`, `## ${title}\n\nThis lesson covers the key concepts of ${title.toLowerCase()}. Students will work through examples and complete practice exercises.\n\n### Learning Objectives\n- Understand the core concepts\n- Apply the knowledge in practical scenarios\n- Complete the associated exercises`, daysAgo(l * 3), l < 2 ? 'published' : 'draft', teachers[ci % teachers.length].userId, daysAgoTs(10)]
      );
      lessonLessons.push(r.rows[0]);

      // Mark some students as having completed some lessons
      if (l < 2) {
        const classStudents = students.filter(s => s.class_id === course.class_id);
        const completed = Math.floor(classStudents.length * (0.5 + Math.random() * 0.4));
        for (let s = 0; s < completed; s++) {
          await client.query(
            'INSERT INTO lesson_progress (school_id, lesson_id, student_id, completed_at) VALUES (app.school_id(), $1, $2, $3) ON CONFLICT DO NOTHING',
            [r.rows[0].id, classStudents[s].id, daysAgoTs(l)]
          );
        }
      }
    }
  }
  console.log(`  ✓ Lessons created: ${lessonLessons.length} (LearnLive)`);

  // ---- 22. Create quizzes (3D Brain Lab / assessments) ----
  const quizTitles = ['Quick Check', 'Knowledge Test', 'Understanding Check', 'Review Quiz', 'Practice Test'];
  const quizData = [];
  for (let ci = 0; ci < courseData.length; ci += 2) {
    const course = courseData[ci];
    const r = await client.query(
      'INSERT INTO quizzes (school_id, course_id, title, instructions, opens_at, closes_at, duration_minutes, attempts_allowed, status, created_by, created_at) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *',
      [course.id, quizTitles[ci % quizTitles.length], `A short quiz to check your understanding. You have ${15} minutes.`, daysAgoTs(5), daysAheadTs(7), 15, 1, 'published', teachers[ci % teachers.length].userId, daysAgoTs(7)]
    );
    const quiz = r.rows[0];
    quizData.push(quiz);

    // Create questions
    const questionCount = 3;
    for (let q = 0; q < questionCount; q++) {
      const kind = ['single', 'true_false', 'multiple'][q % 3];
      const prompt = `Question ${q + 1} for ${quizTitles[ci % quizTitles.length]}`;
      const options = kind === 'single' ? JSON.stringify(['Option A', 'Option B', 'Option C', 'Option D']) : kind === 'multiple' ? JSON.stringify(['Option A', 'Option B', 'Option C']) : JSON.stringify(['True', 'False']);
      const answer = kind === 'single' ? JSON.stringify([q % 4]) : kind === 'multiple' ? JSON.stringify([0]) : JSON.stringify([q % 2 === 0]);
      await client.query(
        'INSERT INTO questions (school_id, quiz_id, position, kind, prompt, options, answer, points) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7)',
        [quiz.id, q + 1, kind, prompt, options, answer, 1]
      );
    }

    // Create attempts for some students
    const classStudents = students.filter(s => s.class_id === course.class_id);
    const attemptCount = Math.floor(classStudents.length * 0.6);
    for (let a = 0; a < attemptCount; a++) {
      const student = classStudents[a];
      const score = Math.round(Math.random() * 3);
      await client.query(
        'INSERT INTO attempts (school_id, quiz_id, student_id, attempt_no, started_at, expires_at, submitted_at, status, score, max_score) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [quiz.id, student.id, 1, daysAgoTs(3), daysAgoTs(3) + 'T00:15:00Z', daysAgoTs(2), 'marked', score, 3]
      );
    }
  }
  console.log(`  ✓ Quizzes created: ${quizData.length} (3D Brain Lab)`);

  // ---- 23. Create fee items, invoices, and payments ----
  const feeItems = [
    { name: 'Tuition Fee', amount: 45000 },
    { name: 'Lab Fee', amount: 8000 },
    { name: 'Library Fee', amount: 3000 },
    { name: 'Sports Fee', amount: 5000 },
  ];
  const feeItemIds = [];
  for (const f of feeItems) {
    const r = await client.query(
      'INSERT INTO fee_items (school_id, name, amount_minor) VALUES (app.school_id(), $1, $2) RETURNING id',
      [f.name, f.amount]
    );
    feeItemIds.push(r.rows[0].id);
  }

  // Create invoices for first 30 students
  const invoiceCount = 0;
  for (let s = 0; s < Math.min(students.length, 30); s++) {
    const student = students[s];
    const invoiceNo = `INV/${schoolIndex + 1}/${String(s + 1).padStart(4, '0')}`;
    const total = feeItems.reduce((a, f) => a + f.amount, 0);
    const r = await client.query(
      'INSERT INTO invoices (school_id, number, student_id, term_id, issued_on, due_on, total_minor, created_by) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7) RETURNING *',
      [invoiceNo, student.id, termIds[0], daysAgo(60), daysAgo(30), total, teachers[0].userId]
    );
    const invoice = r.rows[0];
    // Create invoice lines
    for (let f = 0; f < feeItems.length; f++) {
      await client.query(
        'INSERT INTO invoice_lines (school_id, invoice_id, fee_item_id, description, amount_minor) VALUES (app.school_id(), $1, $2, $3, $4)',
        [invoice.id, feeItemIds[f], feeItems[f].name, feeItems[f].amount]
      );
    }
    // Create payment (80% paid)
    if (s % 5 !== 4) {
      const receiptNo = `PAY/${schoolIndex + 1}/${String(s + 1).padStart(4, '0')}`;
      const methods = ['mobile_money', 'bank', 'cash', 'card'];
      await client.query(
        'INSERT INTO payments (school_id, receipt_no, invoice_id, amount_minor, method, reference, paid_on, received_by) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7)',
        [receiptNo, invoice.id, total, methods[s % methods.length], `REF${Date.now()}${s}`, daysAgo(45), teachers[0].userId]
      );
    }
  }
  console.log(`  ✓ Fee items: ${feeItems.length}, Invoices: 30, Payments: ~24`);

  // ---- 24. Create conversations and messages (School Hub) ----
  // Teacher-parent conversations
  for (let i = 0; i < 8; i++) {
    const teacher = teachers[i % teachers.length];
    const parent = parents[i % parents.length];
    const convR = await client.query(
      'INSERT INTO conversations (school_id, subject, involves_student, created_by, last_message_at) VALUES (app.school_id(), $1, $2, $3, $4) RETURNING *',
      [`Progress discussion - ${students[i].first_name} ${students[i].last_name}`, true, teacher.userId, daysAgoTs(5)]
    );
    const conv = convR.rows[0];
    await client.query(
      'INSERT INTO conversation_members (school_id, conversation_id, user_id) VALUES (app.school_id(), $1, $2), (app.school_id(), $1, $3)',
      [conv.id, teacher.userId, parent.userId]
    );
    await client.query(
      'INSERT INTO messages (school_id, conversation_id, sender_id, body, created_at) VALUES (app.school_id(), $1, $2, $3, $4)',
      [conv.id, teacher.userId, `Hello, I wanted to discuss ${students[i].first_name}\u0027s progress this term.`, daysAgoTs(5)]
    );
    await client.query(
      'INSERT INTO messages (school_id, conversation_id, sender_id, body, created_at) VALUES (app.school_id(), $1, $2, $3, $4)',
      [conv.id, parent.userId, `Thank you for reaching out. I appreciate the update.`, daysAgoTs(4)]
    );
  }
  console.log(`  ✓ Conversations created: 8 (School Hub chats)`);

  // ---- 25. Create behaviour records ----
  for (let i = 0; i < 10; i++) {
    const student = students[i * 3 % students.length];
    const kinds = ['merit', 'incident', 'merit', 'incident'];
    const r = await client.query(
      'INSERT INTO behaviour_records (school_id, student_id, kind, category, points, description, action_taken, share_with_parents, recorded_by, on_date) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [student.id, kinds[i % kinds.length], i % 2 === 0 ? 'Classwork' : 'Conduct', kinds[i % kinds.length] === 'merit' ? 2 : -1, kinds[i % kinds.length] === 'merit' ? 'Excellent class participation and homework completion.' : 'Late to class and disruptive behavior.', kinds[i % kinds.length] === 'merit' ? 'Praise and house points awarded.' : 'Counseled and parents notified.', true, teachers[i % teachers.length].userId, daysAgo(i)]
    );
    void r;
  }
  console.log(`  ✓ Behaviour records created: 10`);

  // ---- 26. Create leave requests ----
  const annualLeaveId = leaveTypeIds[0];
  for (let i = 0; i < 5; i++) {
    const teacher = teachers[i % teachers.length];
    const statuses = ['approved', 'pending', 'declined'];
    // decided_by references identity.users.id, not staff.id
    const decidedByUserId = statuses[i % 3] !== 'pending' ? teachers[0].userId : null;
    await client.query(
      'INSERT INTO leave_requests (school_id, staff_id, leave_type_id, starts_on, ends_on, days, reason, status, decided_by, decision_note, created_at) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
      [teacher.id, annualLeaveId, daysAgo(i * 2), daysAgo(i * 2 - 1), 2, `Personal matters requiring leave.`, statuses[i % 3], decidedByUserId, statuses[i % 3] === 'approved' ? 'Approved. Cover arranged.' : statuses[i % 3] === 'declined' ? 'Declined due to staffing constraints.' : null, daysAgoTs(i + 1)]
    );
  }
  console.log(`  ✓ Leave requests created: 5`);

  // ---- 27. Create staff attendance ----
  for (let d = 0; d < 7; d++) {
    for (const teacher of teachers) {
      const r = Math.random();
      const status = r < 0.9 ? 'present' : r < 0.95 ? 'late' : 'absent';
      await client.query(
        'INSERT INTO staff_attendance (school_id, staff_id, on_date, status, recorded_by) VALUES (app.school_id(), $1, $2, $3, $4)',
        [teacher.id, daysAgo(d), status, teachers[0].userId]
      );
    }
  }
  console.log(`  ✓ Staff attendance records: ${7 * teachers.length}`);

  // ---- 28. Create library books and loans ----
  const booksData = [
    { title: 'Weep Not, Child', author: 'Ngugi wa Thiong\'o', isbn: '9780140177238', publisher: 'Penguin', category: 'Fiction', shelf: 'A-1' },
    { title: 'The River Between', author: 'Ngugi wa Thiong\'o', isbn: '9780140177245', publisher: 'Penguin', category: 'Fiction', shelf: 'A-1' },
    { title: 'Science for Class 8', author: 'Kenya Publishing', isbn: '9789966001234', publisher: 'Kenya Publishing', category: 'Textbook', shelf: 'B-2' },
    { title: 'Mathematics for Class 10', author: 'Kenya Publishing', isbn: '9789966001241', publisher: 'Kenya Publishing', category: 'Textbook', shelf: 'B-2' },
    { title: 'A History of Kenya', author: 'M. Mutua', isbn: '9789966001258', publisher: 'East African Publishers', category: 'History', shelf: 'C-3' },
    { title: 'Grammar and Composition', author: 'Longman', isbn: '9789966001265', publisher: 'Longman', category: 'Language', shelf: 'D-4' },
  ];
  const bookIds = [];
  const allCopyIds = [];
  for (const b of booksData) {
    const r = await client.query(
      'INSERT INTO books (school_id, title, author, isbn, publisher, category, shelf) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6) RETURNING id',
      [b.title, b.author, b.isbn, b.publisher, b.category, b.shelf]
    );
    bookIds.push(r.rows[0].id);
    // Create 3 copies each
    for (let c = 0; c < 3; c++) {
      const cr = await client.query(
        'INSERT INTO book_copies (school_id, book_id, barcode, status) VALUES (app.school_id(), $1, $2, $3) RETURNING id',
        [r.rows[0].id, `BK${String(bookIds.length).padStart(4, '0')}-${c}`, 'available']
      );
      allCopyIds.push(cr.rows[0].id);
    }
  }
  // Create some loans
  for (let i = 0; i < 5; i++) {
    const student = students[i * 5 % students.length];
    await client.query(
      'INSERT INTO loans (school_id, copy_id, student_id, loaned_on, due_on, returned_on, issued_by) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6)',
      [allCopyIds[i % allCopyIds.length], student.id, daysAgo(10), daysAgo(3), i < 3 ? daysAgo(5) : null, teachers[0].userId]
    );
  }
  console.log(`  ✓ Books: ${booksData.length}, Book copies: ${booksData.length * 3}, Loans: 5`);

  // ---- 29. Create transport (routes, vehicles) ----
  if (schoolIndex < 2) { // Only 2 schools get transport
    const v1R = await client.query(
      'INSERT INTO vehicles (school_id, registration, description, capacity) VALUES (app.school_id(), $1, $2, $3) RETURNING id',
      ['KXY 123X', 'School minibus', 20]
    );
    const vehicle1Id = v1R.rows[0].id;
    await client.query(
      'INSERT INTO vehicles (school_id, registration, description, capacity) VALUES (app.school_id(), $1, $2, $3)',
      ['KXY 456Y', 'School van', 15]
    );
    const routeR = await client.query(
      'INSERT INTO routes (school_id, name, vehicle_id, driver_name, driver_phone) VALUES (app.school_id(), $1, $2, $3, $4) RETURNING *',
      ['Route 1 - City Centre', vehicle1Id, 'John Mwangi', '+254 712345678']
    );
    const routeId = routeR.rows[0].id;
    await client.query(
      'INSERT INTO route_stops (school_id, route_id, name, pickup_time, dropoff_time, position) VALUES (app.school_id(), $1, $2, $3, $4, $5)',
      [routeId, 'School Gate', '07:30:00', '15:30:00', 1]
    );
    await client.query(
      'INSERT INTO route_stops (school_id, route_id, name, pickup_time, dropoff_time, position) VALUES (app.school_id(), $1, $2, $3, $4, $5)',
      [routeId, 'City Centre Stop', '07:45:00', '15:15:00', 2]
    );
  }
  console.log(`  ✓ Transport data created for school ${schoolIndex + 1}`);

  // ---- 30. Create visitors ----
  for (let i = 0; i < 4; i++) {
    await client.query(
      'INSERT INTO visitors (school_id, full_name, phone, organisation, purpose, host, badge_no, signed_in_at, signed_out_at, recorded_by) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [`Visitor ${i + 1}`, `+254 7${String(30000000 + i * 111111).slice(0, 8)}`, i % 2 === 0 ? 'Ministry of Education' : 'Parent Company', i % 2 === 0 ? 'Inspection' : 'Meeting', teachers[i % teachers.length].fullName, `V${String(i + 1).padStart(3, '0')}`, daysAgoTs(i) + 'T10:00:00Z', i < 2 ? daysAgoTs(i) + 'T12:00:00Z' : null, teachers[0].userId]
    );
  }
  console.log(`  ✓ Visitor records created: 4`);

  // ---- 31. Create safeguarding concerns ----
  for (let i = 0; i < 3; i++) {
    const student = students[i * 7 % students.length];
    await client.query(
      'INSERT INTO safeguarding_concerns (school_id, reference, student_id, category, urgency, narrative_enc, occurred_on, status, reported_by, created_at) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [`SC/${schoolIndex + 1}/${String(i + 1).padStart(3, '0')}`, student.id, ['bullying', 'emotional', 'other'][i % 3], ['medium', 'high', 'low'][i % 3], 'ENCRYPTED_PLACEHOLDER', daysAgo(i * 5), i < 2 ? 'open' : 'closed', teachers[i % teachers.length].userId, daysAgoTs(i * 5)]
    );
  }
  console.log(`  ✓ Safeguarding concerns created: 3`);

  // ---- 32. Create expenses ----
  for (let i = 0; i < 4; i++) {
    await client.query(
      'INSERT INTO expenses (school_id, category, description, payee, amount_minor, spent_on, status, requested_by, decided_by, decision_note) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [['Maintenance', 'Supplies', 'Utilities', 'Software'][i % 4], ['School furniture repair', 'Stationery and textbooks', 'Electricity bill', 'School management software license'][i % 4], ['Mechfix KE', 'Bookstore KE', 'KPLC', 'ELIMUVEX'][i % 4], [50000, 75000, 120000, 30000][i % 4], daysAgo(i * 10), i < 2 ? 'approved' : 'pending', teachers[0].userId, i < 2 ? teachers[0].userId : null, i < 2 ? 'Approved for payment.' : null]
    );
  }
  console.log(`  ✓ Expense records created: 4`);

  // ---- 33. Create notifications ----
  for (let i = 0; i < 10; i++) {
    const recipient = i < 5 ? students[i].user_id : parents[i - 5].userId;
    const notifications = [
      { title: 'New Assignment', body: 'A new assignment has been posted for your class.', link: '/learning' },
      { title: 'Exam Schedule', body: 'The exam schedule has been updated.', link: '/exams' },
      { title: 'Attendance Reminder', body: 'Please ensure your attendance is up to date.', link: '/attendance' },
      { title: 'Announcement', body: 'A new announcement has been posted.', link: '/home' },
    ];
    const n = notifications[i % notifications.length];
    await client.query(
      'INSERT INTO notifications (school_id, user_id, title, body, link, created_at) VALUES (app.school_id(), $1, $2, $3, $4, $5)',
      [recipient, n.title, n.body, n.link, daysAgoTs(i)]
    );
  }
  console.log(`  ✓ Notifications created: 10`);

  // ---- 34. Create Vision (AuraScan) data ----
  // Issue ID cards for first 20 students
  const visionCards = [];
  for (let i = 0; i < 20 && i < students.length; i++) {
    const student = students[i];
    const cardR = await client.query(
      'INSERT INTO vision.id_cards (school_id, student_id, issued_by, issued_at) VALUES (app.school_id(), $1, $2, $3) RETURNING *',
      [student.id, teachers[0].userId, daysAgo(30)]
    );
    visionCards.push(cardR.rows[0]);
  }
  // Create gate events for the last 5 days
  for (let d = 0; d < 5; d++) {
    for (let i = 0; i < 10 && i < visionCards.length; i++) {
      const card = visionCards[i];
      const direction = i % 3 === 0 ? 'out' : 'in';
      await client.query(
        'INSERT INTO vision.gate_events (school_id, student_id, card_id, direction, at, location, recorded_by) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6)',
        [card.student_id, card.id, direction, daysAgoTs(d) + 'T07:30:00Z', 'Main Gate', teachers[0].userId]
      );
    }
  }
  // Create biometric consents — must use student/guardian pairs that exist in student_guardians
  const sgRows = await client.query('SELECT student_id, guardian_id FROM student_guardians WHERE school_id = app.school_id() LIMIT 5');
  for (let i = 0; i < sgRows.rows.length; i++) {
    const { student_id, guardian_id } = sgRows.rows[i];
    await client.query(
      'INSERT INTO biometric.consents (school_id, student_id, guardian_id, purpose, decision, evidence, recorded_by, recorded_at) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7)',
      [student_id, guardian_id, 'biometric_attendance', 'granted', 'Signed consent form on file', teachers[0].userId, daysAgo(20)]
    );
  }
  console.log(`  ✓ Vision ID cards: 20, Gate events: 50, Biometric consents: 5 (AuraScan)`);

  // ---- 35. Create sync devices ----
  for (let i = 0; i < 3; i++) {
    await client.query(
      'INSERT INTO sync_devices (school_id, user_id, device_id, kind, name, app_version, last_seen, registered_at) VALUES (app.school_id(), $1, $2, $3, $4, $5, $6, $7)',
      [teachers[i].userId, `DEV-${schoolIndex + 1}-${String(i + 1).padStart(3, '0')}`, i === 2 ? 'school-server' : 'android', `${school.name.split(' ')[1]} Device ${i + 1}`, '1.2.0', daysAgoTs(Math.floor(Math.random() * 3)), daysAgoTs(60)]
    );
  }
  console.log(`  ✓ Sync devices created: 3`);

  // ---- 36. Create counters ----
  await client.query(
    'INSERT INTO counters (school_id, name, value) VALUES (app.school_id(), \'admissions\', $1) ON CONFLICT (school_id, name) DO NOTHING',
    [students.length + 100]
  );

  // Commit
  await client.query('COMMIT');
  client.release();

  // Collect data for return
  return {
    school: schoolRow.rows[0],
    schoolId,
    admin: { email: adminEmail, password: adminPassword },
    teachers,
    students,
    parents,
    classes: classData,
    subjects: subjectIds,
  };
}

async function seedPlatformLevel(allSchoolData) {
  const client = await pool.connect();

  // ---- Platform owner (idempotent — check if already exists) ----
  const ownerPassword = 'DemoOwner#2026!';
  const existingOwner = await client.query('SELECT id FROM identity.users WHERE email = $1', ['demo.owner@elimuvex.dev']);
  let ownerUserId;
  if (existingOwner.rows[0]) {
    ownerUserId = existingOwner.rows[0].id;
    console.log(`  ✓ Platform owner already exists: demo.owner@elimuvex.dev (skipped)`);
  } else {
    ownerUserId = await createUser(client, {
      email: 'demo.owner@elimuvex.dev',
      fullName: 'Platform Administrator',
      password: ownerPassword,
    });
    console.log(`  ✓ Platform owner created: demo.owner@elimuvex.dev`);
  }
  await addPlatformOwner(client, ownerUserId, 'Platform Administrator', ownerUserId);
  credentials.push({ role: 'Platform Owner', email: 'demo.owner@elimuvex.dev', password: ownerPassword });

  // ---- Platform settings ----
  const settings = [
    { key: 'platform_name', value: JSON.stringify({ name: 'ELIMUVEX Demo Platform', version: '1.0.0' }) },
    { key: 'ai_model', value: JSON.stringify({ model: 'local-demo', provider: 'none' }) },
    { key: 'backup_enabled', value: JSON.stringify({ enabled: true }) },
  ];
  for (const s of settings) {
    await client.query(
      'INSERT INTO platform.settings (key, value, updated_by) VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING',
      [s.key, s.value, ownerUserId]
    );
  }
  console.log(`  ✓ Platform settings: ${settings.length}`);

  // ---- Backup schedule (DEMO) ----
  await client.query(
    `INSERT INTO platform.backup_schedule (id, enabled, interval_minutes, keep_generations, next_run_at, last_run_at, last_success_at, updated_at)
     VALUES (1, true, 1440, 7, $1, $2, $2, $3)
     ON CONFLICT (id) DO NOTHING`,
    [daysAheadTs(1), daysAgoTs(1), new Date().toISOString()]
  );
  console.log(`  ✓ Backup schedule created (DEMO: daily, keep 7 generations)`);

  // ---- Backup destinations (DEMO — clearly marked) ----
  await client.query(
    `INSERT INTO platform.backup_destinations (id, kind, path, enabled, last_used_at, created_at)
     VALUES ($1, 'local', '.data/demo-backups', true, $2, $3)
     ON CONFLICT (id) DO NOTHING`,
    ['demo-local', daysAgoTs(1), new Date().toISOString()]
  );
  console.log(`  ✓ Backup destination created (DEMO: local, clearly marked)`);

  // ---- Demo backup runs (DEMO — clearly marked as simulated) ----
  // The backup_runs.status check constraint only allows 'running','success','failed','restored','restore_test'.
  // We use 'success' so the overview shows a recent backup, but the file names, trigger,
  // and destination are all clearly marked 'demo' so nobody mistakes them for real backups.
  // The actual backup engine and its real records are fully preserved.
  // Idempotent: skip if demo backup runs already exist.
  const existingBackupRuns = await client.query("SELECT count(*) as n FROM platform.backup_runs WHERE trigger = 'demo_seed'");
  if (Number(existingBackupRuns.rows[0].n) === 0) {
    for (let i = 0; i < 5; i++) {
      await client.query(
        `INSERT INTO platform.backup_runs (status, trigger, destination, file_name, size_bytes, tables, files, started_at, finished_at, duration_ms, error, actor_id)
         VALUES ('success', 'demo_seed', 'demo-local', $1, $2, $3, $4, $5, $6, $7, NULL, $8)`,
        [`demo-backup-${daysAgo(i)}.dump`, 1024 * 1024 * (50 + i * 10), 76, 1, daysAgoTs(i) + 'T02:00:00Z', daysAgoTs(i) + 'T02:01:30Z', 90000, ownerUserId]
      );
    }
    console.log(`  ✓ Demo backup runs created: 5 (trigger='demo_seed', clearly simulated — real backup engine preserved)`);
  } else {
    console.log(`  ✓ Demo backup runs already exist: ${existingBackupRuns.rows[0].n} (skipped)`);
  }

  // ---- Platform audit log ----
  const auditActions = [
    { action: 'school.registered', entity: 'schools', entityId: allSchoolData[0].schoolId, details: JSON.stringify({ name: allSchoolData[0].school.name, slug: allSchoolData[0].school.slug, demo: true }) },
    { action: 'school.registered', entity: 'schools', entityId: allSchoolData[1].schoolId, details: JSON.stringify({ name: allSchoolData[1].school.name, slug: allSchoolData[1].school.slug, demo: true }) },
    { action: 'school.registered', entity: 'schools', entityId: allSchoolData[2].schoolId, details: JSON.stringify({ name: allSchoolData[2].school.name, slug: allSchoolData[2].school.slug, demo: true }) },
    { action: 'owner.granted', entity: 'owners', entityId: ownerUserId, details: JSON.stringify({ display_name: 'Platform Administrator', demo: true }) },
    { action: 'backup.demo_run', entity: 'backup_runs', entityId: null, details: JSON.stringify({ note: 'Demo seed data — not a real backup', demo: true }) },
    { action: 'settings.updated', entity: 'settings', entityId: null, details: JSON.stringify({ key: 'platform_name', demo: true }) },
  ];
  for (const a of auditActions) {
    await client.query(
      `INSERT INTO platform.audit_log (at, actor_id, action, entity, entity_id, details, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [daysAgoTs(a === auditActions[0] ? 60 : 0), ownerUserId, a.action, a.entity, a.entityId, a.details, null]
    );
  }
  console.log(`  ✓ Platform audit log entries: ${auditActions.length}`);

  // ---- Demo restore tests (DEMO — marked as simulated) ----
  // restore_tests.status allows 'pending','running','passed','failed'. Use 'passed' but
  // the detail field clearly states this is a simulated demo test.
  const existingRestoreTests = await client.query("SELECT count(*) as n FROM platform.restore_tests WHERE backup_file = 'demo-backup-restore-test.dump'");
  if (Number(existingRestoreTests.rows[0].n) === 0) {
    // Get a real backup run ID for the FK
    const demoBackupRun = await client.query("SELECT id FROM platform.backup_runs WHERE trigger = 'demo_seed' ORDER BY started_at DESC LIMIT 1");
    const sourceRunId = demoBackupRun.rows[0]?.id || '00000000-0000-0000-0000-000000000000';
    await client.query(
      `INSERT INTO platform.restore_tests (backup_file, source_run_id, status, database_name, schools, students, detail, started_at, finished_at, triggered_by)
       VALUES ($1, $2, 'passed', 'elimuvex', 3, 180, $3, $4, $5, $6)`,
      ['demo-backup-restore-test.dump', sourceRunId, 'DEMO restore test — simulated, no actual restore performed', daysAgoTs(2) + 'T03:00:00Z', daysAgoTs(2) + 'T03:05:00Z', ownerUserId]
    );
    console.log(`  ✓ Demo restore test created: 1 (status='passed', simulated, clearly marked DEMO)`);
  } else {
    console.log(`  ✓ Demo restore test already exists (skipped)`);
  }

  client.release();
}

// ---- Run ----
try {
  await main();
} catch (e) {
  console.error('\n✗ SEEDING FAILED:', e.message);
  console.error(e.stack);
  process.exit(1);
} finally {
  await pool.end();
}
