/**
 * The permission catalogue. The API refuses any route that does not name one of
 * these (or explicitly opts into plain membership), and the web app uses the same
 * list to decide what to show. The server is always the one that decides.
 */
export const PERMISSIONS = {
  'school.manage': ['School', 'Edit school profile, branding and settings'],
  'academics.manage': ['School', 'Set up years, terms, classes, subjects and timetable'],
  'users.manage': ['School', 'Invite people and assign roles'],
  'roles.manage': ['School', 'Create and edit roles'],
  'audit.read': ['School', 'View the audit log'],
  'data.export': ['School', 'Export all school data'],
  'leadership.dashboard': ['School', 'See whole-school figures'],
  'sync.manage': ['School', 'Register and revoke devices, review and resolve synchronization conflicts'],

  // ---- platform owner (the control centre). These are platform-level and
  // separate from school-administrator permissions. They are not granted to
  // any school role; only a platform owner holds them.
  'platform.overview': ['Platform', 'See the platform overview: schools, devices, sync and backup status'],
  'platform.schools': ['Platform', 'Register and manage schools across the platform'],
  'platform.admins': ['Platform', 'Provision school administrators and platform owners'],
  'platform.users': ['Platform', 'Manage users and their devices platform-wide'],
  'platform.permissions': ['Platform', 'Manage platform-level permissions and settings'],
  'platform.monitor': ['Platform', 'Server, database and synchronization monitoring'],
  'platform.backups': ['Platform', 'Run, verify and restore backups, manage backup destinations'],
  'platform.audit': ['Platform', 'Read the platform-level audit log'],
  'platform.ai': ['Platform', 'Manage private AI knowledge base settings'],
  'platform.settings': ['Platform', 'Change platform-wide settings'],

  'students.read_all': ['Students', 'Look up any student: class, guardians and contact details'],
  'students.records': ['Students', 'See any student’s attendance, results, behaviour and documents'],
  'students.write': ['Students', 'Add and edit students and guardians'],
  'admissions.manage': ['Students', 'Process admission applications'],
  'health.read': ['Students', 'View and edit confidential health records'],
  'behaviour.record': ['Students', 'Record merits and incidents'],
  'attendance.take': ['Students', 'Take registers for own classes'],
  'attendance.manage': ['Students', 'Take and correct any register'],

  'learning.teach': ['Learning', 'Teach: lessons, assignments and quizzes for own courses'],
  'learning.manage_all': ['Learning', 'Manage every course in the school'],
  'exams.manage': ['Learning', 'Create exams, enter any marks and publish results'],

  'finance.read': ['Finance', 'View fees, invoices, payments and expenses'],
  'finance.write': ['Finance', 'Bill students and record payments and expenses'],
  'finance.approve': ['Finance', 'Approve expenses and void transactions'],

  'staff.read': ['People', 'View the staff directory and records'],
  'staff.write': ['People', 'Add and edit staff records and staff attendance'],
  'leave.approve': ['People', 'Approve or decline leave requests'],

  'comms.announce': ['Communication', 'Publish announcements'],
  'comms.message': ['Communication', 'Start conversations'],
  'safeguarding.report': ['Safeguarding', 'Raise a safeguarding concern'],
  'safeguarding.manage': ['Safeguarding', 'Read and manage safeguarding cases'],
  'safeguarding.oversee_messages': ['Safeguarding', 'Review conversations that involve students'],

  'library.manage': ['Operations', 'Manage the catalogue, loans and returns'],
  'transport.manage': ['Operations', 'Manage vehicles, routes and trips'],
  'events.manage': ['Operations', 'Create and edit calendar events'],
  'visitors.manage': ['Operations', 'Sign visitors in and out'],

  'vision.scan': ['Vision', 'Scan ID cards at the gate or in class'],
  'vision.manage': ['Vision', 'Issue ID cards and manage Vision settings and consent'],
} as const satisfies Record<string, readonly [string, string]>;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export interface RoleTemplate {
  key: string;
  name: string;
  description: string;
  permissions: Permission[];
}

/** Created in every new school. Schools can edit all of them except `owner`. */
export const ROLE_TEMPLATES: RoleTemplate[] = [
  // The platform owner is not a school role. It is held on platform.owners
  // and carries only platform.* permissions. It is listed here so the
  // permission catalogue is complete, but it is never created inside a school.
  { key: 'platform_owner', name: 'Platform owner', description: 'Runs the whole ELIMUVEX installation: schools, devices, backups and platform settings.', permissions: ALL_PERMISSIONS.filter((p) => p.startsWith('platform.')) },
  { key: 'owner', name: 'School owner', description: 'Full control of the school. Every school keeps at least one.', permissions: ALL_PERMISSIONS },
  {
    key: 'principal', name: 'Principal', description: 'Leads the school day to day.',
    permissions: ['school.manage', 'academics.manage', 'users.manage', 'audit.read', 'leadership.dashboard', 'students.read_all', 'students.records', 'students.write',
      'admissions.manage', 'behaviour.record', 'attendance.manage', 'learning.manage_all', 'exams.manage', 'finance.read', 'finance.approve',
      'staff.read', 'staff.write', 'leave.approve', 'comms.announce', 'comms.message', 'safeguarding.report', 'events.manage', 'sync.manage'],
  },
  {
    key: 'administrator', name: 'Administrator', description: 'Runs the school office.',
    permissions: ['academics.manage', 'users.manage', 'leadership.dashboard', 'students.read_all', 'students.records', 'students.write', 'admissions.manage', 'attendance.manage',
      'staff.read', 'comms.announce', 'comms.message', 'safeguarding.report', 'events.manage', 'visitors.manage', 'vision.scan', 'vision.manage', 'sync.manage'],
  },
  {
    key: 'teacher', name: 'Teacher', description: 'Teaches courses and takes registers for own classes.',
    permissions: ['learning.teach', 'attendance.take', 'behaviour.record', 'comms.message', 'safeguarding.report', 'vision.scan'],
  },
  { key: 'bursar', name: 'Bursar', description: 'Manages school money.', permissions: ['students.read_all', 'finance.read', 'finance.write', 'comms.message', 'safeguarding.report'] },
  { key: 'hr', name: 'HR officer', description: 'Manages staff records and leave.', permissions: ['staff.read', 'staff.write', 'leave.approve', 'comms.message', 'safeguarding.report'] },
  { key: 'librarian', name: 'Librarian', description: 'Runs the library.', permissions: ['students.read_all', 'library.manage', 'comms.message', 'safeguarding.report'] },
  { key: 'transport', name: 'Transport coordinator', description: 'Runs routes and trips.', permissions: ['students.read_all', 'transport.manage', 'comms.message', 'safeguarding.report', 'vision.scan'] },
  { key: 'safeguarding_lead', name: 'Safeguarding lead', description: 'Handles child-protection concerns.', permissions: ['students.read_all', 'students.records', 'health.read', 'behaviour.record', 'comms.message', 'safeguarding.report', 'safeguarding.manage', 'safeguarding.oversee_messages'] },
  { key: 'nurse', name: 'School nurse', description: 'Maintains health records.', permissions: ['students.read_all', 'health.read', 'comms.message', 'safeguarding.report'] },
  { key: 'reception', name: 'Reception', description: 'Front office and gate.', permissions: ['students.read_all', 'admissions.manage', 'visitors.manage', 'vision.scan', 'comms.message', 'safeguarding.report'] },
  { key: 'student', name: 'Student', description: 'Learns, submits work and sees own records.', permissions: ['comms.message', 'safeguarding.report'] },
  { key: 'parent', name: 'Parent or guardian', description: 'Follows own children only.', permissions: ['comms.message', 'safeguarding.report'] },
];

/** Roles whose holders are not employees; used by the staff two-step sign-in rule. */
export const NON_STAFF_ROLE_KEYS = ['student', 'parent'];
