export type RoleName =
  | 'super_admin'
  | 'org_owner'
  | 'org_admin'
  | 'academic_admin'
  | 'accountant'
  | 'teacher'
  | 'student'
  | 'guardian'
  | 'others';

export interface AuthSubscriptionSummary {
  planName: string;
  status: string;
  computedStatus: 'active' | 'expiring_soon' | 'expired' | 'suspended';
  startDate: string;
  expiryDate: string;
  daysRemaining: number | null;
}

export interface AuthUser {
  id: number;
  organizationId: number | null;
  organizationName: string | null;
  organizationCode: string | null;
  organizationStatus: string | null;
  organizationType: string | null;
  organizationLogoUrl: string;
  organizationBrandColor: string;
  currency: string;
  fullName: string;
  email: string;
  loginUserId?: string;
  status: 'active' | 'inactive';
  emailVerified: boolean;
  pendingEmail: string | null;
  roles: RoleName[];
  primaryRole: RoleName | 'unassigned';
  canCustomizeUi: boolean;
  subscription?: AuthSubscriptionSummary | null;
}

export interface OrganizationRecord {
  id: number;
  name: string;
  code: string;
  numeric_code?: string | null;
  email: string;
  phone: string;
  address: string;
  institution_type: 'school' | 'college' | 'madrasa' | 'other';
  logo_url?: string;
  brand_color?: string;
  website?: string;
  timezone?: string;
  currency?: string;
  date_format?: string;
  approval_status?: 'pending' | 'approved' | 'rejected';
  status: 'active' | 'inactive';
  designated_admin_email?: string | null;
  designated_admin_updated_at?: string | null;
  created_at: string;
  updated_at?: string;
  user_count?: number;
  subscription_id?: number | null;
  plan_id?: number | null;
  subscription_status?: string | null;
  subscription_start?: string | null;
  subscription_expiry?: string | null;
  plan_name?: string | null;
  max_users?: number | null;
}

export interface InstitutionAdminEmailRecord {
  organization_id: number;
  organization_name: string;
  organization_code: string;
  numeric_code?: string | null;
  organization_status: 'active' | 'inactive';
  designated_admin_email: string;
  designated_admin_updated_at: string | null;
  matched_user_id: number | null;
  matched_user_name: string | null;
  matched_user_status: string | null;
  current_roles: RoleName[];
  current_role_displays: string[];
  target_role: RoleName;
  assignment_status: 'not_configured' | 'user_not_found' | 'already_assigned' | 'ready_to_assign';
}

export interface SubscriptionPlanRecord {
  id: number;
  name: string;
  description: string;
  monthly_price: number;
  yearly_price: number;
  max_users: number;
  max_students: number;
  max_teachers: number;
  duration_days: number;
  status: 'active' | 'inactive';
  created_at: string;
  active_org_count?: number;
}

export interface SubscriptionRecord {
  id?: number;
  organization_id: number;
  organization_name?: string;
  organization_code?: string;
  organization_status?: string;
  user_count?: number;
  subscription_id?: number | null;
  plan_id: number | null;
  status?: string;
  subscription_status?: string | null;
  start_date: string | null;
  expiry_date: string | null;
  updated_at?: string | null;
  plan_name: string | null;
  plan_description?: string;
  monthly_price: number | null;
  yearly_price?: number | null;
  max_users: number | null;
  max_students?: number | null;
  max_teachers?: number | null;
  duration_days?: number | null;
  computed_status?: 'active' | 'expiring_soon' | 'expired' | 'suspended';
  days_remaining?: number | null;
}

export interface PlatformUserRecord {
  id: number;
  full_name: string;
  email: string;
  login_user_id?: string | null;
  mobile?: string;
  status: 'active' | 'inactive';
  organization_id: number | null;
  organization_name?: string | null;
  organization_code?: string | null;
  role: RoleName;
  role_display: string;
  roles?: RoleName[];
  role_displays?: string[];
  email_verified?: number;
  created_at: string;
  last_login_at?: string | null;
  employee_code?: string;
  designation?: string;
  department?: string;
  qualification?: string;
  teacher_mobile?: string;
  teacher_address?: string;
  hire_date?: string;
  salary_profile_id?: number;
  basic_salary?: number;
  initial_salary?: number;
  joining_date?: string;
  employment_status?: string;
  student_code?: string;
  admission_number?: string;
  roll_number?: string;
  full_name_en?: string;
  class_id?: number | null;
  section_id?: number | null;
  class_name?: string | null;
  class_code?: string | null;
  section_name?: string | null;
  current_class_id?: number | null;
  current_section_id?: number | null;
  current_session_id?: number | null;
  current_roll_number?: string;
  current_academic_status?: string;
  enrollment_status?: string;
  group_name?: string;
  shift_name?: string;
  academic_status?: 'active' | 'inactive' | 'transferred' | 'graduated' | 'promoted' | 'repeated' | 'withdrawn' | string;
  date_of_birth?: string;
  gender?: string;
  blood_group?: string;
  religion?: string;
  nationality?: string;
  birth_reg_no?: string;
  father_name?: string;
  father_mobile?: string;
  mother_name?: string;
  mother_mobile?: string;
  guardian_name?: string;
  guardian_phone?: string;
  guardian_email?: string;
  guardian_relation?: string;
  guardian_address?: string;
  present_address?: string;
  permanent_address?: string;
  district?: string;
  upazila?: string;
  village_area?: string;
  emergency_contact?: string;
  previous_institution?: string;
  notes?: string;
  remarks?: string;
  enrollment_date?: string;
  session_id?: number | null;
  session_name?: string | null;
  admission_date?: string;
  admission_status?: string;
  photo_url?: string;
  documents_json?: string;
  is_archived?: number;
  portal_password?: string;
  password_changed_by_student?: number;
}

export interface StudentDocumentItem {
  id: string;
  name: string;
  url: string;
  uploadDate: string;
}

export interface StudentConfig {
  studentIdPrefix: string;
  admissionNumberPrefix: string;
  defaultAdmissionStatus: string;
  requiredFields: string[];
  requiredDocuments: string[];
  enableGroups?: boolean;
  availableGroups?: string[];
  enableShifts?: boolean;
  availableShifts?: string[];
}

export interface StudentDashboardStats {
  totalStudents: number;
  activeStudents: number;
  inactiveStudents: number;
  newAdmissions: number;
  maleStudents: number;
  femaleStudents: number;
  transferredStudents: number;
  totalGuardians: number;
  graduatedStudents?: number;
  pendingAdmissions: number;
}

export interface StudentDropdownOptionsPayload {
  sessions: AcademicSessionRecord[];
  classes: ClassRecord[];
  sections: SectionRecord[];
  groups: string[];
  shifts: string[];
  enableGroups: boolean;
  enableShifts: boolean;
  genders: string[];
  bloodGroups: string[];
  studentStatuses: Array<{ value: string; label: string }>;
  admissionStatuses: Array<{ value: string; label: string }>;
  studentConfig: StudentConfig;
}

export interface SuperAdminInstitutionStudentStat {
  organization_id: number;
  organization_name: string;
  organization_code: string;
  institution_type: string;
  organization_status: string;
  total_students: number;
  active_students: number;
  inactive_students: number;
  new_admissions: number;
  male_students: number;
  female_students: number;
  transferred_students: number;
  graduated_students: number;
}

export interface AcademicSessionRecord {
  id: number;
  organization_id: number;
  name: string;
  start_date: string;
  end_date: string;
  status: 'planned' | 'active' | 'closed';
  enrollment_count?: number;
}

export interface ClassRecord {
  id: number;
  organization_id: number;
  name: string;
  code: string;
  grade_level: string;
  class_order: number;
  capacity: number;
  teacher_id: number | null;
  teacher_name?: string | null;
  teacher_email?: string | null;
  schedule: string;
  room: string;
  status?: 'active' | 'inactive';
  student_count?: number;
  subject_ids?: number[];
  created_at: string;
}

export interface StudentSubjectRecord {
  id: number;
  organization_id: number;
  student_user_id: number;
  session_id: number | null;
  class_id: number;
  subject_id: number;
  subject_name?: string;
  subject_code?: string;
  subject_type?: string;
  default_full_marks?: number;
  default_pass_marks?: number;
  status: 'active' | 'dropped' | 'completed';
  created_at?: string;
}

export type AttendanceStatus = 'present' | 'absent';

export interface AttendanceStudentRecord {
  student_user_id: number;
  full_name: string;
  student_code: string;
  admission_number: string;
  login_user_id: string;
  roll_number: string;
  section_id: number | null;
  section_name: string | null;
  photo_url: string;
  status: AttendanceStatus;
  has_saved_record: boolean;
  updated_at: string | null;
  remarks: string;
}

export interface SectionRecord {
  id: number;
  organization_id: number;
  class_id: number;
  class_name?: string;
  class_code?: string;
  name: string;
  capacity: number;
  student_count?: number;
  created_at?: string;
}

export interface SubjectRecord {
  id: number;
  organization_id: number;
  name: string;
  code: string;
  subject_type?: string;
  class_id?: number | null;
  class_name?: string | null;
  class_code?: string | null;
  status?: 'active' | 'inactive';
  default_full_marks: number;
  default_pass_marks: number;
  created_at?: string;
}

export interface ClassSubjectRecord {
  id: number;
  organization_id: number;
  session_id: number | null;
  class_id: number;
  section_id?: number | null;
  subject_id: number;
  teacher_id: number | null;
  full_marks: number;
  pass_marks: number;
  weightage: number;
  class_name?: string;
  class_code?: string;
  section_name?: string | null;
  subject_name?: string;
  subject_code?: string;
  teacher_name?: string | null;
  session_name?: string | null;
}

export interface ExaminationSubjectRecord {
  id: number;
  examination_id: number;
  subject_id: number;
  subject_name: string;
  subject_code: string;
  full_marks: number;
  pass_marks: number;
  theory_full_marks?: number;
  practical_full_marks?: number;
  has_practical?: number;
  is_optional?: number | boolean;
  subject_type?: string;
  exam_date: string;
}

export interface ExaminationRecord {
  id: number;
  organization_id: number;
  session_id: number;
  class_id: number;
  section_id?: number | null;
  section_name?: string | null;
  name: string;
  category: string;
  delivery_mode?: 'offline' | 'online' | 'hybrid';
  online_duration_minutes?: number;
  online_instructions?: string;
  is_online_published?: number;
  start_date: string;
  end_date: string;
  result_publish_date: string;
  published_at?: string | null;
  weightage: number;
  status: 'active' | 'disabled';
  approval_status: 'draft' | 'submitted' | 'reviewed' | 'approved' | 'published';
  class_name?: string;
  class_code?: string;
  session_name?: string;
  subjects?: ExaminationSubjectRecord[];
}

export interface ResultSubjectMark {
  subject_id: number;
  subject_name: string;
  subject_code: string;
  obtained_marks: number;
  theory_marks?: number;
  practical_marks?: number;
  full_marks: number;
  pass_marks: number;
  theory_full_marks?: number;
  practical_full_marks?: number;
  has_practical?: number;
  is_optional?: number | boolean;
  subject_type?: string;
  source_type?: 'manual' | 'online' | 'csv' | string;
  remarks?: string;
  subject_grade?: string;
  subject_gpa?: number;
  subject_pass_fail?: 'Pass' | 'Fail';
}

export interface ResultRecord {
  id: number;
  examination_id: number;
  student_user_id: number;
  student_name: string;
  student_code: string;
  admission_number?: string;
  roll_number: string;
  generated_roll_number?: string;
  previous_roll_number?: string;
  class_id: number;
  class_name: string;
  section_id?: number | null;
  section_name?: string | null;
  session_id: number;
  session_name: string;
  examination_name: string;
  examination_category: string;
  delivery_mode?: 'offline' | 'online' | 'hybrid';
  examination_weightage: number;
  total_obtained: number;
  total_full: number;
  percentage: number;
  gpa: number;
  base_gpa?: number | null;
  optional_bonus_gpa?: number;
  grade: string;
  pass_fail: 'Pass' | 'Fail';
  failed_subject_count?: number;
  total_subjects?: number;
  merit_rank: number | null;
  status: 'draft' | 'approved' | 'published';
  published_at: string | null;
  subject_marks?: ResultSubjectMark[];
}

export interface PromotionRules {
  minGpa: number;
  minPercentage: number;
  allowWithFailedSubjects: boolean;
  maxFailedSubjects: number;
  requirePublishedExam: boolean;
}

export interface OnlineExamQuestionRecord {
  id: number;
  organization_id: number;
  examination_id: number;
  subject_id: number;
  subject_name?: string;
  question_text: string;
  question_type: 'mcq' | 'true_false' | 'short_answer';
  options_json: string;
  options?: string[];
  correct_option: string;
  marks: number;
  display_order: number;
}

export interface OnlineExamAttemptAnswerRecord {
  id: number;
  attempt_id: number;
  question_id: number;
  question_text: string;
  question_type: 'mcq' | 'true_false' | 'short_answer';
  correct_option: string;
  max_marks: number;
  selected_option: string;
  answer_text: string;
  is_correct: number | null;
  awarded_marks: number;
}

export interface OnlineExamAttemptRecord {
  id: number;
  examination_id: number;
  subject_id: number;
  subject_name?: string;
  student_user_id: number;
  student_name?: string;
  student_code?: string;
  roll_number?: string;
  started_at: string;
  submitted_at: string | null;
  auto_score: number;
  manual_score: number;
  total_score: number;
  status: 'in_progress' | 'submitted' | 'graded' | 'transferred';
  answers?: OnlineExamAttemptAnswerRecord[];
}

export interface TabulationSubjectCell {
  obtained_marks: number | null;
  theory_marks: number | null;
  practical_marks: number | null;
  source_type: string;
  grade: string;
  gpa: number;
  pass_fail: 'Pass' | 'Fail' | 'Absent';
}

export interface TabulationStudentRow {
  id: number;
  student_user_id: number;
  student_name: string;
  student_code: string;
  admission_number?: string;
  roll_number: string;
  generated_roll_number?: string;
  previous_roll_number?: string;
  section_id: number | null;
  section_name: string | null;
  total_obtained: number;
  total_full: number;
  percentage: number;
  gpa: number;
  base_gpa?: number | null;
  optional_bonus_gpa?: number;
  grade: string;
  pass_fail: 'Pass' | 'Fail';
  failed_subject_count: number;
  merit_rank: number | null;
  status: string;
  subjectMarks: Record<number, TabulationSubjectCell>;
}

export interface TabulationResponse {
  organization: OrganizationRecord | null;
  exam: ExaminationRecord;
  enableMeritRank: boolean;
  subjects: ExaminationSubjectRecord[];
  students: TabulationStudentRow[];
  summary: {
    totalStudents: number;
    appearedStudents: number;
    passedStudents: number;
    failedStudents: number;
    passPercentage: number;
    highestMarks: number;
    highestGpa: number;
  };
}

export interface StudentMarksheetResponse {
  organization: OrganizationRecord | null;
  enableMeritRank: boolean;
  student: {
    id: number;
    full_name: string;
    email?: string;
    full_name_en?: string;
    student_code: string;
    admission_number: string;
    roll_number: string;
    date_of_birth?: string;
    father_name?: string;
    mother_name?: string;
    photo_url?: string;
    current_class_name?: string;
    current_section_name?: string;
  } | null;
  availableSessions: Array<{ id: number; name: string }>;
  availableClasses: Array<{ id: number; name: string }>;
  availableSubjects?: Array<{ id: number; name: string; code: string }>;
  marksheets: ResultRecord[];
}

export interface AcademicHistoryPromotionDecision {
  id: number;
  decision: 'promoted' | 'repeated' | 'graduated' | 'transferred' | 'withdrawn' | string;
  from_session_id: number;
  from_session_name: string;
  to_session_id: number;
  to_session_name: string;
  from_class_id: number;
  from_class_name: string;
  to_class_id: number;
  to_class_name: string;
  from_section_name: string | null;
  to_section_name: string | null;
  to_roll_number: string;
  examination_id: number | null;
  examination_name: string | null;
  total_obtained: number | null;
  percentage: number | null;
  gpa: number | null;
  grade: string;
  pass_fail: string;
  is_override: number;
  override_reason: string;
  processed_by_name: string;
  decided_at: string;
}

export interface AcademicHistoryExamRecord extends ResultRecord {
  exam_approval_status?: 'draft' | 'submitted' | 'reviewed' | 'approved' | 'published' | string;
}

export interface AcademicHistoryTimelineSession {
  key: string;
  session_id: number | null;
  session_name: string;
  start_date: string;
  end_date: string;
  session_status: string;
  class_id: number | null;
  class_name: string;
  class_code: string;
  section_id: number | null;
  section_name: string | null;
  roll_number: string;
  academic_status: string;
  entry_event: string;
  is_current: boolean;
  is_initial_admission: boolean;
  promotion_decision: AcademicHistoryPromotionDecision | null;
  examinations: AcademicHistoryExamRecord[];
}

export interface AcademicHistoryStudentSummary {
  id: number;
  full_name: string;
  full_name_en?: string;
  email?: string;
  status: string;
  student_code: string;
  admission_number: string;
  roll_number: string;
  admission_date: string;
  enrollment_date: string;
  academic_status: string;
  admission_status: string;
  is_archived?: number;
  father_name?: string;
  mother_name?: string;
  guardian_name?: string;
  guardian_phone?: string;
  date_of_birth?: string;
  gender?: string;
  photo_url?: string;
  current_session_id: number | null;
  current_session_name: string;
  current_class_id: number | null;
  current_class_name: string;
  current_section_id: number | null;
  current_section_name: string | null;
  initial_admission_date: string;
  initial_session_name: string;
  initial_class_name: string;
}

export interface StudentAcademicHistoryResponse {
  organization: OrganizationRecord | null;
  enableMeritRank: boolean;
  student: AcademicHistoryStudentSummary;
  timeline: AcademicHistoryTimelineSession[];
}

export interface AdminAcademicHistorySearchItem {
  id: number;
  full_name: string;
  email: string;
  status: string;
  student_code: string;
  admission_number: string;
  roll_number: string;
  academic_status: string;
  is_archived: number;
  class_name: string | null;
  section_name: string | null;
  session_name: string | null;
  admission_date: string;
}

export interface AdminAcademicHistorySearchResponse {
  query: string;
  matches: AdminAcademicHistorySearchItem[];
  history: StudentAcademicHistoryResponse | null;
}

export interface PromotionCandidateRecord {
  user_id: number;
  student_user_id: number;
  full_name: string;
  student_code: string;
  admission_number?: string;
  roll_number: string;
  section_id: number | null;
  section_name: string | null;
  academic_status?: string;
  total_obtained: number | null;
  total_full: number | null;
  percentage: number | null;
  gpa: number | null;
  grade: string;
  passFail: string;
  failedSubjectCount: number;
  resultStatus: string;
  merit_rank?: number | null;
  generated_roll_number?: string;
  suggested_roll_number?: string;
  eligible: boolean;
  eligibilityReason: string;
  suggestedDecision: 'promoted' | 'repeated' | 'graduated' | 'transferred' | 'withdrawn';
  existingPromotion?: {
    id: number;
    decision: string;
    to_class_id: number;
    to_class_name: string;
    to_section_id: number | null;
    to_roll_number: string;
  } | null;
}

export interface PromotionBatchRecord {
  id: number;
  from_session_id: number;
  to_session_id: number;
  from_class_id: number;
  to_class_id: number;
  examination_id?: number | null;
  examination_name?: string | null;
  batch_notes?: string;
  from_session_name: string;
  to_session_name: string;
  from_class_name: string;
  to_class_name: string;
  processed_by_name?: string;
  total_promoted: number;
  total_repeated: number;
  status: string;
  created_at: string;
}

export interface PromotionHistoryRecord {
  id: number;
  batch_id: number;
  batch_status: string;
  student_user_id: number;
  student_name: string;
  student_code: string;
  from_session_id: number;
  to_session_id: number;
  from_class_id: number;
  to_class_id: number;
  from_section_id?: number | null;
  to_section_id?: number | null;
  examination_id?: number | null;
  from_session_name: string;
  to_session_name: string;
  from_class_name: string;
  to_class_name: string;
  from_section_name: string | null;
  to_section_name: string | null;
  to_roll_number: string;
  examination_name: string | null;
  total_obtained: number | null;
  percentage: number | null;
  gpa: number | null;
  grade: string;
  pass_fail: string;
  decision: string;
  is_override: number;
  override_reason: string;
  processed_by_name: string;
  created_at: string;
  updated_at?: string;
}

export interface AssignmentRecord {
  id: number;
  organization_id: number;
  session_id: number;
  class_id: number;
  subject_id: number;
  teacher_user_id: number;
  title: string;
  description: string;
  assignment_date: string;
  deadline: string;
  total_marks: number;
  attachment_name: string;
  status: 'draft' | 'published';
  class_name?: string;
  subject_name?: string;
  subject_code?: string;
  teacher_name?: string;
  session_name?: string;
  submission_count?: number;
  my_submission?: AssignmentSubmissionRecord | null;
}

export interface AssignmentSubmissionRecord {
  id: number;
  assignment_id: number;
  student_user_id: number;
  student_name?: string;
  student_code?: string;
  roll_number?: string;
  submission_text: string;
  attachment_name: string;
  submitted_at: string;
  obtained_marks: number | null;
  feedback: string;
  status: 'submitted' | 'late' | 'reviewed' | 'returned';
}

export interface FeePurposeRecord {
  id: number;
  name: string;
  code: string;
  description: string;
  frequency: string;
  is_mandatory: number;
  status: 'active' | 'inactive';
}

export interface FeeStructureRecord {
  id: number;
  session_id: number;
  class_id: number;
  fee_purpose_id: number;
  amount: number;
  due_date: string;
  late_fee: number;
  class_name?: string;
  purpose_name?: string;
  purpose_code?: string;
  frequency?: string;
  session_name?: string;
}

export interface StudentFeeDueRecord {
  id: number;
  student_user_id: number;
  student_name?: string;
  student_code?: string;
  roll_number?: string;
  class_id: number;
  class_name?: string;
  session_id: number;
  session_name?: string;
  fee_purpose_id: number;
  fee_name?: string;
  fee_code?: string;
  billing_period: string;
  amount: number;
  discount_amount: number;
  late_fee: number;
  paid_amount: number;
  status: 'due' | 'partial' | 'paid' | 'waived';
  due_date: string;
}

export type PaymentMethodType =
  | 'cash'
  | 'bkash'
  | 'nagad'
  | 'rocket'
  | 'upay'
  | 'sslcommerz'
  | 'bank_transfer'
  | 'other_mfs';

export type GatewayProviderType = 'bkash' | 'nagad' | 'rocket' | 'upay' | 'sslcommerz' | 'other_mfs';

export interface PaymentGatewayConfigRecord {
  id?: number;
  provider: GatewayProviderType;
  custom_provider_name?: string;
  merchant_name: string;
  merchant_id?: string;
  account_number?: string;
  mode: 'sandbox' | 'live';
  status: 'active' | 'inactive';
  has_credentials?: number;
  notes?: string;
  updated_at?: string;
}

export interface BankAccountRecord {
  id: number;
  organization_id: number;
  bank_name: string;
  branch_name: string;
  account_title: string;
  account_number: string;
  routing_number: string;
  swift_code: string;
  iban: string;
  notes: string;
  status: 'active' | 'inactive';
  created_at?: string;
  updated_at?: string;
}

export interface FinanceConfig {
  paymentMode: 'flexible' | 'manual_cash_only';
  allowOnlinePayments: boolean;
  allowBankTransfers: boolean;
  financeNotes: string;
}

export interface PaymentTransactionRecord {
  id: number;
  student_user_id: number;
  student_name?: string;
  student_code?: string;
  class_name?: string;
  internal_txn_id: string;
  gateway_txn_id: string;
  invoice_number: string;
  payment_method: PaymentMethodType;
  bank_account_id?: number | null;
  bank_name?: string | null;
  bank_account_number?: string | null;
  total_amount: number;
  status: 'pending' | 'paid' | 'failed' | 'verified' | 'refunded';
  notes: string;
  created_at: string;
}

export interface NoticeRecord {
  id: number;
  title: string;
  content: string;
  notice_type: string;
  target_audience: string;
  target_class_id: number | null;
  class_name?: string | null;
  author_name?: string | null;
  created_at: string;
}

export interface AuditLogRecord {
  id: number;
  organization_id?: number | null;
  organization_name?: string | null;
  organization_code?: string | null;
  actor_user_id: number | null;
  actor_name: string;
  actor_role: string;
  action_type: string;
  module: string;
  entity_type: string;
  entity_id: string;
  entity_label: string;
  field_name: string;
  previous_value: string;
  new_value: string;
  reason: string;
  correlation_id: string;
  ip_address?: string;
  created_at: string;
}

export interface ActivityLogRecord {
  id: number;
  organization_id: number | null;
  actor_user_id: number | null;
  actor_name: string;
  actor_role: string;
  action: string;
  module: string;
  details: string;
  created_at: string;
}

export interface GradingRule {
  grade: string;
  minPercent: number;
  maxPercent: number;
  gpa: number;
}

export interface FieldPermissions {
  teacherViewGuardianPhone: boolean;
  teacherViewStudentAddress: boolean;
  accountantViewGuardianPhone: boolean;
  accountantViewStudentAddress: boolean;
  accountantViewServiceBook?: boolean;
}

export interface RoleRecord {
  id: number;
  name: RoleName;
  display_name: string;
  description: string;
}

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}

export interface UiThemeConfig {
  primaryColor?: string;
  primaryHoverColor?: string;
  primaryTextColor?: string;
  selectedBgColor?: string;
  selectedTextColor?: string;
  hoverBgColor?: string;
  backgroundColor?: string;
  surfaceColor?: string;
  textColor?: string;
  mutedTextColor?: string;
  borderColor?: string;
  buttonSecondaryBg?: string;
  buttonSecondaryText?: string;
  sidebarBgColor?: string;
  sidebarTextColor?: string;
  sidebarActiveBgColor?: string;
  sidebarActiveTextColor?: string;
  sidebarIconColor?: string;
  topbarBgColor?: string;
  topbarTextColor?: string;
  topbarIconColor?: string;
  topbarMenuBgColor?: string;
  topbarMenuTextColor?: string;
  fontScale?: 'compact' | 'standard' | 'comfortable';
  borderRadius?: 'sharp' | 'standard' | 'rounded';
}

export interface AcademicAdminUiPermissionRecord {
  user_id: number;
  full_name: string;
  email: string;
  status: 'active' | 'inactive';
  organization_id: number | null;
  organization_name: string | null;
  organization_code: string | null;
  can_customize_ui: number;
  permission_updated_at: string | null;
}

export interface FinancialHeadRecord {
  id: number;
  organization_id: number;
  type: 'income' | 'expense';
  name: string;
  code: string;
  description: string;
  status: 'active' | 'inactive';
  created_at: string;
}

export interface FinancialEntryRecord {
  id: number;
  organization_id: number;
  entry_type: 'income' | 'expense';
  head_id: number | null;
  head_name?: string | null;
  head_code?: string | null;
  title: string;
  amount: number;
  entry_date: string;
  payment_method: string;
  party_name: string;
  reference_number: string;
  description: string;
  attachment_name: string;
  attachment_url: string;
  status: 'posted' | 'cancelled';
  created_by_name?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface FinancialDashboardPayload {
  kpis: {
    todayIncome: number;
    todayExpense: number;
    todayNet: number;
    monthlyIncome: number;
    monthlyExpense: number;
    monthlyNet: number;
  };
  dailySeries: Array<{ label: string; date: string; income: number; expense: number }>;
  monthlySeries: Array<{ month: string; income: number; expense: number }>;
  incomeByCategory: Array<{ category: string; total: number }>;
  expenseByCategory: Array<{ category: string; total: number }>;
  recentIncome: FinancialEntryRecord[];
  recentExpense: FinancialEntryRecord[];
}

export interface LedgerEntryRecord {
  id: number;
  source_type: string;
  source_id: number;
  entry_date: string;
  reference_number: string;
  entry_type: 'fee_payment' | 'income' | 'expense' | string;
  head_name: string;
  party_name: string;
  description: string;
  payment_method: string;
  debit_amount: number;
  credit_amount: number;
  running_balance: number;
  status: 'posted' | 'reversed';
  created_by_name?: string | null;
  created_at: string;
}

export interface PlatformAnnouncementRecord {
  id: number;
  title: string;
  message: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  display_category: 'pinned' | 'normal' | 'important' | 'warning' | 'general';
  is_pinned: number;
  is_published: number;
  target_all?: number;
  publish_date: string;
  expiry_date: string;
  created_by_name?: string | null;
  created_at: string;
  updated_at?: string;
  target_organization_ids?: number[];
  target_organizations?: Array<{ id: number; name: string; code: string }>;
}

export type LoginPageLayout = 'split' | 'centered' | 'image';
export type LoginTextAlignment = 'left' | 'center' | 'right';
export type LoginImagePlacement = 'left_panel' | 'right_panel' | 'above_form' | 'background';
export type LoginImageFit = 'contain' | 'cover' | 'fill' | 'scale-down';
export type LoginLogoAspect = 'square' | 'landscape' | 'auto';

export type LoginFeatureIconName =
  | 'shield-check'
  | 'building-2'
  | 'graduation-cap'
  | 'book-open'
  | 'users'
  | 'credit-card'
  | 'bar-chart-3'
  | 'lock'
  | 'globe'
  | 'calendar'
  | 'award'
  | 'layers'
  | 'check-circle-2'
  | 'sparkles'
  | 'file-check-2'
  | 'clock';

export interface LoginFeatureItem {
  id: string;
  title: string;
  description: string;
  icon: LoginFeatureIconName;
  iconColor?: string;
  enabled: boolean;
}

export interface LoginPageColorSettings {
  // Left / Branding Panel
  panelBgColor: string;
  headingColor: string;
  descriptionColor: string;
  featureTitleColor: string;
  featureDescriptionColor: string;
  featureIconColor: string;
  // Login Form & Page
  pageBgColor: string;
  cardBgColor: string;
  formHeadingColor: string;
  labelColor: string;
  inputBgColor: string;
  inputBorderColor: string;
  buttonBgColor: string;
  buttonTextColor: string;
  // Additional Elements
  dividerColor: string;
  linkColor: string;
  borderColor: string;
}

export interface LoginPageConfig {
  // Layout
  layout: LoginPageLayout;
  imageLayoutSide: 'left' | 'right';

  // Platform Branding
  platformName: string;
  showPlatformName: boolean;
  logoUrl: string;
  showLogo: boolean;
  logoSizePx: number;
  logoAspect: LoginLogoAspect;
  logoAlignment: LoginTextAlignment;

  // Browser Branding
  faviconUrl: string;
  loginPageTitle: string;
  platformTabTitle: string;

  // Promotional / Branding Panel Copy
  mainHeading: string;
  showMainHeading: boolean;
  headingAlignment: LoginTextAlignment;
  descriptionText: string;
  showDescriptionText: boolean;
  descriptionAlignment: LoginTextAlignment;

  // Features
  showFeatures: boolean;
  features: LoginFeatureItem[];

  // Custom Illustration / Image
  customImageUrl: string;
  showCustomImage: boolean;
  imagePlacement: LoginImagePlacement;
  imageAlignment: LoginTextAlignment;
  imageWidth: string;
  imageHeight: string;
  imageFit: LoginImageFit;
  imageContainerBg: string;

  // Login Form Labels & Footer
  formTitle: string;
  formSubtitle: string;
  emailLabel: string;
  emailPlaceholder: string;
  passwordLabel: string;
  passwordPlaceholder: string;
  submitButtonText: string;
  rememberMeText: string;
  footerText: string;
  showFooter: boolean;
  panelFooterText: string;

  // Colors
  colors: LoginPageColorSettings;
}

export type ServiceEventType =
  | 'appointment'
  | 'promotion'
  | 'salary_increment'
  | 'designation_change'
  | 'department_transfer'
  | 'other';

export type ServiceBookRecordSource = 'system' | 'manual';

export interface ServiceBookEventRecord {
  id: number;
  organization_id: number;
  employee_user_id: number;
  event_type: ServiceEventType;
  previous_designation: string;
  new_designation: string;
  previous_department: string;
  new_department: string;
  previous_salary: number | null;
  new_salary: number | null;
  effective_date: string;
  reason: string;
  comments: string;
  supporting_document: string;
  record_source: ServiceBookRecordSource;
  approval_status: 'approved' | 'recorded';
  salary_increment_id: number | null;
  salary_history_id: number | null;
  created_by: number | null;
  created_by_name?: string | null;
  approved_by: number | null;
  approved_by_name?: string | null;
  approved_at: string | null;
  created_at: string;
}

export interface ServiceBookEmployeeSummary {
  user_id: number;
  full_name: string;
  email: string;
  mobile: string;
  login_user_id: string;
  role: RoleName | string;
  role_display: string;
  employee_code: string;
  photo_url: string;
  designation: string;
  department: string;
  joining_date: string;
  initial_salary: number;
  current_salary: number;
  employment_status: string;
}

export interface EmployeeServiceBookPayload {
  organization: {
    id: number;
    name: string;
    code?: string;
    address?: string;
    phone?: string;
    email?: string;
    logo_url?: string;
    currency?: string;
  } | null;
  employee: ServiceBookEmployeeSummary;
  promotions: ServiceBookEventRecord[];
  increments: ServiceBookEventRecord[];
  timeline: ServiceBookEventRecord[];
  permissions: {
    canManage: boolean;
    isReadOnly: boolean;
    isSelf: boolean;
    accountantAuthorized: boolean;
  };
}




