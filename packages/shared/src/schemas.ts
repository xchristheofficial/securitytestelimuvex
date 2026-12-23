import { z } from 'zod';
import { ALL_PERMISSIONS, type Permission } from './permissions.ts';

// ---- building blocks -------------------------------------------------------
export const id = z.uuid();
const text = (max = 200) => z.string().trim().min(1, 'Required').max(max);
/** Optional text: blank input is stored as null rather than an empty string. */
const optText = (max = 200) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optId = z.union([z.uuid(), z.literal('')]).nullish().transform((v) => v || null);
export const isoDate = z.iso.date();
const optDate = z.union([z.iso.date(), z.literal('')]).nullish().transform((v) => v || null);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const optTime = z.union([time, z.literal('')]).nullish().transform((v) => v || null);
const optUrl = z.union([z.url({ protocol: /^https?$/ }), z.literal('')]).nullish().transform((v) => v || null);
const optEmail = z.union([z.email(), z.literal('')]).nullish().transform((v) => v || null);
const dateTime = z.iso.datetime({ offset: true });
const optDateTime = z.union([dateTime, z.literal('')]).nullish().transform((v) => v || null);
/** Money is always an integer count of the currency's minor unit. */
const money = z.number().int().min(0).max(1_000_000_000_000);
const positiveMoney = money.min(1, 'Enter an amount above zero');
export const password = z.string().min(12, 'Use at least 12 characters').max(200);
const permissionList = z.array(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]));

export const COUNTRY = z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter country code');
export const CURRENCY = z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code');

// ---- identity --------------------------------------------------------------
export const loginInput = z.object({ identifier: text(320), password: z.string().min(1).max(200), code: z.string().trim().max(20).optional() });
export const schoolInput = z.object({
  name: text(120),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'Use 3–40 letters, numbers and hyphens'),
  country: COUNTRY, currency: CURRENCY,
  timezone: z.string().max(60).refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'Unknown time zone'),
});
export const registerInput = z.object({ school: schoolInput, user: z.object({ full_name: text(120), email: z.email(), password }) });
export const acceptInviteInput = z.object({ full_name: text(120).optional(), password: z.string().min(1).max(200), code: z.string().trim().max(20).optional() });
export const changePasswordInput = z.object({ current_password: z.string().min(1).max(200), new_password: password });
export const schoolUpdate = z.object({
  name: text(120), motto: optText(160), country: COUNTRY, currency: CURRENCY, timezone: schoolInput.shape.timezone,
  locale: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'For example en-KE'),
  brand_color: z.string().regex(/^#[0-9a-fA-F]{6}$/), address: optText(300), phone: optText(40), email: optEmail, website: optUrl,
  admissions_open: z.boolean(), require_staff_mfa: z.boolean(),
}).partial();
export const inviteInput = z.object({
  email: z.email(), full_name: text(120), role_ids: z.array(id).min(1, 'Choose at least one role'),
  link_type: z.enum(['staff', 'guardian', 'student']).nullish(), link_id: optId,
});
export const roleInput = z.object({ name: text(60), description: optText(200), permissions: permissionList });
export const memberUpdate = z.object({ role_ids: z.array(id).min(1).optional(), status: z.enum(['active', 'suspended']).optional() });

// ---- academics -------------------------------------------------------------
export const yearInput = z.object({ name: text(40), starts_on: isoDate, ends_on: isoDate, is_current: z.boolean().default(false) });
export const termInput = z.object({ academic_year_id: id, name: text(40), starts_on: isoDate, ends_on: isoDate });
export const gradeLevelInput = z.object({ name: text(40), position: z.number().int().min(0).max(999).default(0) });
export const classInput = z.object({ name: text(40), grade_level_id: id, academic_year_id: id, class_teacher_id: optId, room: optText(40), capacity: z.number().int().min(1).max(1000).nullish() });
export const subjectInput = z.object({ name: text(80), code: text(12) });
export const courseInput = z.object({ class_id: id, subject_id: id, teacher_id: optId });
export const periodInput = z.object({ name: text(40), starts_at: time, ends_at: time, is_break: z.boolean().default(false) });
export const slotInput = z.object({ course_id: id, period_id: id, weekday: z.number().int().min(1).max(7), room: optText(40) });
export const gradeBandsInput = z.object({ bands: z.array(z.object({ label: text(10), min_percent: z.number().min(0).max(100), points: z.number().min(0).max(100), descriptor: optText(80) })).min(1).max(20) });
export const promoteInput = z.object({ to_class_id: id, student_ids: z.array(id).min(1).max(500) });

// ---- people ----------------------------------------------------------------
export const GENDERS = ['female', 'male', 'other', 'undisclosed'] as const;
export const studentInput = z.object({
  admission_no: optText(30), first_name: text(80), middle_name: optText(80), last_name: text(80), gender: z.enum(GENDERS).default('undisclosed'),
  date_of_birth: optDate, class_id: optId, enrolled_on: optDate, address: optText(300), previous_school: optText(120),
  status: z.enum(['active', 'graduated', 'transferred', 'withdrawn']).default('active'),
});
export const guardianInput = z.object({ full_name: text(120), phone: optText(40), email: optEmail, occupation: optText(80), address: optText(300), relationship: text(40), is_primary: z.boolean().default(false), can_pickup: z.boolean().default(true) });
export const linkGuardianInput = guardianInput.pick({ relationship: true, is_primary: true, can_pickup: true }).extend({ guardian_id: id });
export const healthInput = z.object({ blood_group: optText(10), allergies: optText(1000), conditions: optText(2000), medication: optText(2000), doctor: optText(300), emergency_contact: optText(300), notes: optText(4000) });
export const staffInput = z.object({
  staff_no: optText(30), full_name: text(120), email: optEmail, phone: optText(40), job_title: text(80), department: optText(80),
  employment_type: z.enum(['full_time', 'part_time', 'contract', 'volunteer']).default('full_time'), status: z.enum(['active', 'on_leave', 'left']).default('active'),
  hired_on: optDate, left_on: optDate, national_id: optText(60),
});
export const applicationInput = z.object({
  first_name: text(80), last_name: text(80), date_of_birth: isoDate, gender: z.enum(GENDERS).default('undisclosed'), grade_level_id: id,
  guardian_name: text(120), guardian_relationship: text(40), guardian_phone: text(40), guardian_email: optEmail, previous_school: optText(120), message: optText(2000),
});
export const APPLICATION_STATUSES = ['received', 'reviewing', 'offered', 'declined', 'withdrawn', 'enrolled'] as const;
export const applicationUpdate = z.object({ status: z.enum(['received', 'reviewing', 'offered', 'declined', 'withdrawn']), decision_note: optText(1000) });
export const enrolInput = z.object({ class_id: id });

// ---- attendance ------------------------------------------------------------
export const ATTENDANCE = ['present', 'absent', 'late', 'excused'] as const;
export const registerInputAttendance = z.object({
  class_id: id, on_date: isoDate, session: z.enum(['day', 'am', 'pm']).default('day'),
  marks: z.array(z.object({ student_id: id, status: z.enum(ATTENDANCE), note: optText(200) })).min(1).max(1000),
});
export const staffAttendanceInput = z.object({ on_date: isoDate, marks: z.array(z.object({ staff_id: id, status: z.enum([...ATTENDANCE, 'on_leave']) })).min(1).max(1000) });

// ---- learning --------------------------------------------------------------
export const lessonInput = z.object({ title: text(160), summary: optText(400), body: z.string().max(100_000).default(''), lesson_date: optDate, meeting_url: optUrl, video_url: optUrl, status: z.enum(['draft', 'published']).default('draft') });
export const assignmentInput = z.object({ title: text(160), instructions: z.string().max(50_000).default(''), due_at: optDateTime, max_points: z.number().min(1).max(1000).default(100), allow_late: z.boolean().default(true), status: z.enum(['draft', 'published', 'closed']).default('draft') });
export const submissionInput = z.object({ body: z.string().max(100_000).default('') });
export const gradeInput = z.object({ points: z.number().min(0).max(1000), feedback: optText(5000) });
export const quizInput = z.object({
  title: text(160), instructions: z.string().max(20_000).default(''), opens_at: optDateTime, closes_at: optDateTime,
  duration_minutes: z.number().int().min(1).max(600).nullish(), attempts_allowed: z.number().int().min(1).max(20).default(1), status: z.enum(['draft', 'published', 'closed']).default('draft'),
});
export const QUESTION_KINDS = ['single', 'multiple', 'true_false', 'numeric', 'short', 'essay'] as const;
export const questionInput = z.object({
  kind: z.enum(QUESTION_KINDS), prompt: text(5000), points: z.number().min(0.5).max(100).default(1),
  options: z.array(z.object({ key: z.string().min(1).max(4), text: text(1000) })).max(10).default([]),
  /** single/true_false: [key]; multiple: keys; numeric: [value, tolerance]; short: accepted answers; essay: [] */
  answer: z.array(z.union([z.string().max(1000), z.number()])).max(20).default([]),
}).superRefine((q, ctx) => {
  const bad = (message: string, path = 'answer') => ctx.addIssue({ code: 'custom', message, path: [path] });
  const keys = q.options.map((o) => o.key);
  if ((q.kind === 'single' || q.kind === 'multiple')) {
    if (q.options.length < 2) bad('Add at least two options', 'options');
    if (new Set(keys).size !== keys.length) bad('Option keys must be unique', 'options');
    if (!q.answer.length || !q.answer.every((a) => keys.includes(String(a)))) bad('Mark the correct option');
    if (q.kind === 'single' && q.answer.length !== 1) bad('Mark exactly one correct option');
  }
  if (q.kind === 'true_false' && !(q.answer.length === 1 && ['true', 'false'].includes(String(q.answer[0])))) bad('Choose true or false');
  if (q.kind === 'numeric' && !(q.answer.length >= 1 && q.answer.every((a) => typeof a === 'number'))) bad('Enter the correct number');
  if (q.kind === 'short' && !q.answer.some((a) => String(a).trim())) bad('Enter at least one accepted answer');
});
export const answerInput = z.object({ question_id: id, response: z.array(z.union([z.string().max(20_000), z.number()])).max(20) });
export const markAnswersInput = z.object({ marks: z.array(z.object({ question_id: id, points: z.number().min(0).max(100), feedback: optText(2000) })).min(1).max(200) });
export const postInput = z.object({ body: text(5000), parent_id: optId });

export const examInput = z.object({ name: text(120), term_id: id, starts_on: optDate, ends_on: optDate });
export const paperInput = z.object({ course_id: id, max_marks: z.number().min(1).max(1000).default(100), held_on: optDate, starts_at: optTime });
export const generatePapersInput = z.object({ class_ids: z.array(id).min(1).max(200), max_marks: z.number().min(1).max(1000).default(100) });
export const examMarksInput = z.object({ marks: z.array(z.object({ student_id: id, marks: z.number().min(0).max(1000).nullable(), is_absent: z.boolean().default(false), remark: optText(300) })).min(1).max(1000) });
export const reportCommentInput = z.object({ student_id: id, comment: text(1000) });

// ---- campus ----------------------------------------------------------------
export const feeItemInput = z.object({ name: text(120), amount_minor: positiveMoney, grade_level_id: optId, term_id: optId });
export const invoiceRunInput = z.object({ class_ids: z.array(id).max(200).default([]), student_ids: z.array(id).max(1000).default([]), fee_item_ids: z.array(id).min(1, 'Choose at least one fee'), term_id: optId, due_on: isoDate })
  .refine((v) => v.class_ids.length + v.student_ids.length > 0, { message: 'Choose classes or students to bill', path: ['class_ids'] });
export const PAYMENT_METHODS = ['cash', 'bank', 'mobile_money', 'card', 'cheque', 'other'] as const;
export const paymentInput = z.object({ invoice_id: id, amount_minor: positiveMoney, method: z.enum(PAYMENT_METHODS), reference: optText(80), paid_on: isoDate })
  .refine((p) => p.method === 'cash' || !!p.reference, { message: 'Enter the transaction reference', path: ['reference'] });
export const voidInput = z.object({ reason: text(300) });
export const expenseInput = z.object({ category: text(60), description: text(300), payee: optText(120), amount_minor: positiveMoney, spent_on: isoDate });
export const decisionInput = z.object({ decision: z.enum(['approved', 'declined']), note: optText(500) });
export const leaveTypeInput = z.object({ name: text(60), days_per_year: z.number().int().min(0).max(366) });
export const leaveInput = z.object({ leave_type_id: id, starts_on: isoDate, ends_on: isoDate, reason: optText(1000) });

export const AUDIENCES = ['everyone', 'staff', 'students', 'parents'] as const;
export const announcementInput = z.object({ title: text(160), body: text(10_000), audience: z.enum(AUDIENCES), class_id: optId, is_pinned: z.boolean().default(false) });
export const conversationInput = z.object({ subject: text(160), recipient_ids: z.array(id).min(1).max(50), body: text(10_000) });
export const messageInput = z.object({ body: text(10_000) });

export const bookInput = z.object({ title: text(200), author: text(160), isbn: optText(20), publisher: optText(120), category: optText(60), shelf: optText(40), copies: z.number().int().min(0).max(500).default(1) });
export const loanInput = z.object({ barcode: text(40), student_id: optId, staff_id: optId, due_on: isoDate }).refine((l) => !!l.student_id !== !!l.staff_id, { message: 'Choose one borrower', path: ['student_id'] });
export const vehicleInput = z.object({ registration: text(20), description: optText(120), capacity: z.number().int().min(1).max(200) });
export const routeInput = z.object({ name: text(80), vehicle_id: optId, driver_name: optText(120), driver_phone: optText(40) });
export const stopInput = z.object({ name: text(120), pickup_time: optTime, dropoff_time: optTime });
export const riderInput = z.object({ student_id: id, stop_id: id });
export const tripInput = z.object({ direction: z.enum(['pickup', 'dropoff']) });
export const boardingInput = z.object({ student_id: id, action: z.enum(['board', 'alight', 'no_show']) });
export const eventInput = z.object({ title: text(160), description: optText(5000), location: optText(160), starts_at: dateTime, ends_at: dateTime, audience: z.enum(AUDIENCES), class_id: optId })
  .refine((e) => Date.parse(e.ends_at) >= Date.parse(e.starts_at), { message: 'End must be after the start', path: ['ends_at'] });
export const rsvpInput = z.object({ response: z.enum(['yes', 'no', 'maybe']) });
export const visitorInput = z.object({ full_name: text(120), phone: optText(40), organisation: optText(120), purpose: text(200), host: optText(120), badge_no: optText(20) });
export const behaviourInput = z.object({ student_id: id, kind: z.enum(['merit', 'incident']), category: text(60), points: z.number().int().min(0).max(100).default(1), description: text(2000), action_taken: optText(1000), share_with_parents: z.boolean().default(true) });
export const CONCERN_CATEGORIES = ['physical', 'emotional', 'neglect', 'sexual', 'bullying', 'online_safety', 'self_harm', 'other'] as const;
export const concernInput = z.object({ student_id: optId, category: z.enum(CONCERN_CATEGORIES), urgency: z.enum(['routine', 'urgent', 'immediate']).default('routine'), narrative: text(10_000), occurred_on: optDate });
export const concernUpdate = z.object({ status: z.enum(['open', 'monitoring', 'referred', 'closed']).optional(), note: optText(10_000) }).refine((v) => v.status || v.note, { message: 'Add a note or change the status', path: ['note'] });

// ---- vision ----------------------------------------------------------------
export const scanInput = z.object({ code: z.string().max(200), direction: z.enum(['in', 'out']), scanned_at: optDateTime, location: optText(60) });
export const issueCardsInput = z.object({ student_ids: z.array(id).max(1000).default([]), class_id: optId, replace: z.boolean().default(false) });
export const consentInput = z.object({ student_id: id, guardian_id: id, purpose: z.enum(['photo_on_id', 'biometric_attendance']), decision: z.enum(['granted', 'refused', 'withdrawn']), evidence: text(300) });
export const capabilityInput = z.object({ enabled: z.boolean() });
