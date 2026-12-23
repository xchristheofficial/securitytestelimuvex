/** Fixed lists used by both the API's checks and the web app's menus. Kept apart from the schemas so the browser does not download the validator. */
export const GENDERS = ['female', 'male', 'other', 'undisclosed'] as const;
export const APPLICATION_STATUSES = ['received', 'reviewing', 'offered', 'declined', 'withdrawn', 'enrolled'] as const;
export const ATTENDANCE = ['present', 'absent', 'late', 'excused'] as const;
export const QUESTION_KINDS = ['single', 'multiple', 'true_false', 'numeric', 'short', 'essay'] as const;
export const PAYMENT_METHODS = ['cash', 'bank', 'mobile_money', 'card', 'cheque', 'other'] as const;
export const AUDIENCES = ['everyone', 'staff', 'students', 'parents'] as const;
export const CONCERN_CATEGORIES = ['physical', 'emotional', 'neglect', 'sexual', 'bullying', 'online_safety', 'self_harm', 'other'] as const;
