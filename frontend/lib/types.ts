import type { InsurancePeriod } from './insurance-periods';

export interface StudentSession {
  ldap_uid: string;
  student_id: number | null;
  student_code: string;
  full_name: string;
  /** Học viên cao học: chỉ dùng phần Bảo hiểm y tế (claim `bhyt_only` trong JWT). */
  bhyt_only?: boolean;
}

export interface Department {
  id: number;
  code: string;
  name_vi: string;
}

export interface DegreeLevel {
  id: number;
  code: string;
  name: string;
}

export interface StudentStatus {
  id: number;
  code: string;
  name_vi: string;
  status_group: string;
}

export interface Student {
  id: number;
  current_student_code: string;
  full_name: string;
  date_of_birth: string | null;
  academic_entry_year: number | null;
  current_department: Department | null;
  current_degree_level: DegreeLevel | null;
  current_status: StudentStatus | null;
}

export interface HealthInsuranceCard {
  id: number;
  /** Mã số BHXH (10 chữ số chuẩn, dữ liệu thật còn ngoại lệ). */
  social_insurance_code: string | null;
  medical_insurance_code: string | null;
  /** Mã nơi đăng ký KCB. */
  hospital_code: string | null;
  /** Tên cơ sở KCB tra từ danh mục `hospitals`; null nếu mã không có trong danh mục. */
  hospital_name: string | null;
  /** Tên diện đăng ký (đã phẳng hoá từ danh mục). */
  registration_type: string | null;
  registration_type_code: string | null;
  registration_year: number | null;
  valid_from: string | null;
  valid_until: string | null;
  /** "Thẻ đang dùng" — KHÔNG phải "còn hiệu lực". */
  is_current: boolean;
}

export interface HealthInsuranceRegistration {
  id: number;
  registration_year: number;
  registration_period: string;
  created_at: string;
  status: 'iu_processing' | 'waiting_bhxh' | 'issued' | 'rejected';
  rejection_reason: string | null;
}

export interface ExternalInsuranceDeclaration {
  id: number;
  medical_insurance_code: string;
  social_insurance_code: string;
  hospital_code: string;
  hospital_name: string | null;
  valid_from: string;
  valid_until: string;
  registration_year: number;
  status: 'pending' | 'confirmed' | 'rejected';
  review_note: string | null;
  created_at: string;
  reviewed_at: string | null;
}

/** Loại biểu mẫu dùng chung `InsuranceRegistrationForm`. */
export type InsuranceFormMode = 'registration' | 'external' | 'hospital-change';

export interface HospitalChangeRequestRow {
  id: number;
  old_hospital_code: string;
  old_hospital_name: string | null;
  hospital_code: string;
  hospital_name: string | null;
  intake_year: number;
  intake_period: string;
  status: 'iu_processing' | 'waiting_bhxh' | 'issued' | 'rejected';
  review_note: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface InsuranceRegistrationPrefill {
  full_name: string;
  student_code: string;
  gender: string;
  dob: string;
  ethnicity: string;
  phone_number: string;
  social_insurance_number: string;
  citizen_id: string;
  permanent_province: string;
  permanent_ward: string;
  permanent_street: string;
  config: {
    description: string;
    insurance_fee: number;
    bank_name: string;
    bank_bin: string;
    bank_account_number: string;
    bank_account_name: string;
  };
  is_eligible: boolean;
  existing_registration_id: number | null;
}

export interface HealthInsuranceData {
  current: HealthInsuranceCard | null;
  history: HealthInsuranceCard[];
  registrations: HealthInsuranceRegistration[];
  external_declarations: ExternalInsuranceDeclaration[];
  /** Đợt nhận yêu cầu đổi nơi KCB đang mở (nếu có) + các yêu cầu đã gửi. */
  hospital_change?: { config: InsurancePeriodConfig | null; has_source: boolean; requests: HospitalChangeRequestRow[] };
  periods: InsurancePeriod[];
  is_eligible: boolean;
}

export interface InsurancePeriodConfig extends InsurancePeriod {
  description: string;
  /** Link danh sách bệnh viện do staff cập nhật trên Dashboard; rỗng = ẩn dòng link. */
  hospital_lookup_url?: string;
  insurance_fee: number;
  bank_name: string;
  bank_bin: string;
  bank_account_number: string;
  bank_account_name: string;
}

// ── Sinh hoạt công dân (core/civic.py) ──
export type CivicComponent = 'DK' | 'GK1' | 'GK2' | 'CK';
export type CivicStatus = 'registered' | 'cancelled' | 'completed' | 'absent' | 'failed';
export type CivicMethod = 'attendance' | 'quiz' | 'evidence';

export interface CivicCompletionItem {
  method: CivicMethod;
  label: string;
  state: string;
  state_label: string;
  /** Bài kiểm tra / minh chứng: SV chưa được điểm danh Có mặt ⇒ chưa làm / nộp được (điểm danh bắt buộc). */
  locked?: boolean;
  window?: 'unset' | 'upcoming' | 'open' | 'closed';
  ready?: boolean;
  opens_at?: string | null;
  closes_at?: string | null;
  questions?: number;
  max_score?: string;
  pass_score?: string;
  score?: string;
  instructions?: string;
  accept?: 'any' | 'image' | 'pdf';
  accept_label?: string;
  max_files?: number;
  files?: { name: string; size: number }[];
  note?: string;
  passed?: number;
  total?: number;
  /** Số bài kiểm tra Phòng CTSV chưa công khai (vẫn tính vào điều kiện hoàn thành). */
  /** Minh chứng: false = chưa công khai nơi nộp. */
  published?: boolean;
  quizzes?: CivicQuizSummary[];
}

export interface CivicQuizSummary {
  id: string;
  title: string;
  ready: boolean;
  window: 'unset' | 'upcoming' | 'open' | 'closed';
  opens_at: string | null;
  closes_at: string | null;
  questions: number;
  max_score: string;
  pass_score: string;
  /** Phút làm bài (null = không giới hạn); started / expired: lượt làm bài đã bắt đầu / đã quá giờ mà chưa nộp. */
  time_limit: number | null;
  started: boolean;
  expired: boolean;
  state: string;
  state_label: string;
  score: string;
}

export interface CivicQuizQuestion {
  id: string;
  type: 'short_text' | 'long_text' | 'single' | 'multi' | 'date' | 'number';
  title: string;
  required: boolean;
  note: string;
  note_image_url: string | null;
  points: string;
  options?: { id: string; label: string }[];
  min?: string | number | null;
  max?: string | number | null;
  integer?: boolean;
}

export interface CivicQuiz {
  id: string;
  title: string;
  session_title: string;
  quiz_count: number;
  window: 'unset' | 'upcoming' | 'open' | 'closed';
  opens_at: string | null;
  closes_at: string | null;
  max_score: string;
  pass_score: string;
  ready: boolean;
  /** Chưa được điểm danh Có mặt ⇒ chưa có đề, chưa làm được. */
  need_attendance: boolean;
  /** Có giới hạn thời gian: đề (`questions`) chỉ có sau khi bắt đầu và còn giờ. Giờ tính theo máy chủ (`server_now`). */
  time_limit: number | null;
  started: boolean;
  expired: boolean;
  started_at: string | null;
  deadline: string | null;
  server_now: string;
  question_count: number;
  questions: CivicQuizQuestion[];
  registered: boolean;
  /** Đã nộp ⇒ `questions` rỗng, chỉ còn kết quả + điểm. */
  submitted_at: string | null;
  state: string;
  state_label: string;
  score: string;
}

export interface CivicProgress {
  track: string | null;
  track_label: string;
  requirement: string;
  result: 'done' | 'missing' | 'unknown' | 'not_applicable';
  result_label: string;
  missing_groups: string[];
  items: {
    component: CivicComponent;
    label: string;
    required: boolean;
    done: boolean;
    missing: boolean;
    sessions: { title: string; date: string | null }[];
  }[];
}

export interface CivicSlot {
  id: string;
  label: string;
  starts_at: string;
  ends_at: string;
  location: string;
  /** Đã đủ chỗ — máy chủ không trả sức chứa / số đã đăng ký. */
  full: boolean;
}

export interface CivicSessionSummary {
  id: number;
  title: string;
  component: CivicComponent;
  component_label: string;
  location: string;
  starts_at: string | null;
  ends_at: string | null;
  ended: boolean;
  registration_state: 'unset' | 'upcoming' | 'open' | 'closed';
  registration_opens_at: string | null;
  registration_closes_at: string | null;
  slot_count: number;
  /** Status `absent` nhưng Phòng CTSV ghi rõ: `excused` Vắng, có phép · `partial` Điểm danh thiếu (không đủ số lần trong buổi). */
  my: { status: CivicStatus; status_label: string; excused?: boolean; partial?: boolean; slot_id: string | null; slot_label: string; note: string } | null;
  eligible: boolean;
  reason: string;
  /** Nhóm đang mở đợt bổ sung "chỉ nhận đăng ký mới" mà SV đã đăng ký ⇒ câu giải thích (không hủy / đổi buổi được). */
  locked_note: string;
}

/** Trang công khai của đợt (link / QR chia sẻ) — không có kết quả, bài kiểm tra, minh chứng, số đã đăng ký. */
export interface CivicSessionPublic {
  id: number;
  title: string;
  component: string;
  component_label: string;
  description: string;
  location: string;
  starts_at: string | null;
  ends_at: string | null;
  ended: boolean;
  registration_state: 'unset' | 'upcoming' | 'open' | 'closed';
  registration_opens_at: string | null;
  registration_closes_at: string | null;
  audience: 'all' | 'filter' | 'list' | null;
  /** Nhóm đăng ký (đối tượng Theo bộ lọc): tiêu chí + thời gian đăng ký / hủy riêng; `slots` = tên buổi riêng của nhóm
   *  (trống = mọi buổi). */
  groups: { label: string; criteria: string; slots: string[]; registration_opens_at: string | null; registration_closes_at: string | null;
    registration_state: 'unset' | 'upcoming' | 'open' | 'closed' }[];
  slots: { label: string; starts_at: string; ends_at: string; location: string }[];
}

export interface CivicSessionDetail extends CivicSessionSummary {
  description: string;
  slots: CivicSlot[];
  /** Nhóm đăng ký của SV (đối tượng Theo bộ lọc): thời gian ở registration_* là của nhóm; `full` = nhóm hết suất. */
  group: { label: string; capacity: number | null; taken: number; full: boolean } | null;
  completion: { methods: CivicMethod[]; items: CivicCompletionItem[] };
}

export type RequestType = 'enrollment' | 'graduation' | 'deferment' | 'thuong_binh' | 'bank_loan' | 'english_form' | 'conduct_score' | 'other';
export type RequestStatus = 'pending' | 'processing' | 'awaiting_info' | 'done' | 'returned' | 'rejected';

export interface ConfirmationRequest {
  id: number;
  /** Mã yêu cầu hiển thị `GT-YYMM-XXXXX` — dùng thay cho id khi hiện cho sinh viên. */
  code: string;
  request_type: RequestType;
  purpose: string;
  note: string | null;
  payload: Record<string, unknown> | null;
  status: RequestStatus;
  /** Mã hồ sơ portal — sinh viên trình mã này khi tới nhận giấy. */
  portal_code: string | null;
  comment_count: number;
  student_can_comment: boolean;
  /** Chờ bổ sung thông tin ⇒ mở lại form để sửa (`?edit=<id>`). */
  student_can_edit: boolean;
  /** Bảng điểm RL nhận bản mềm: PDF Phòng CTSV tải lên — chỉ có khi đã Hoàn thành. */
  soft_copy: { filename: string; size: number; sent_at?: string } | null;
  created_at: string;
  updated_at: string;
}

/** Một lượt trao đổi trên yêu cầu. `event` khác null = đi kèm một lần đổi trạng thái. */
export interface RequestComment {
  id: number;
  author_role: 'student' | 'staff';
  author_name: string;
  body: string;
  event: string | null;
  created_at: string;
}

export interface ConfirmationRequestDetail extends ConfirmationRequest {
  comments: RequestComment[];
}

export interface PurposeChoice {
  code: string;
  label: string;
}

export interface OtherRequestPrefill {
  student_name: string;
  student_id: string;
  department: string;
  cur_status_vi: string;
  course_year: string;
  max_year: string;
  dob: string;
  citizen_id: string;
}

export interface OtherRequestFormData {
  purpose_choices: PurposeChoice[];
  program_purpose_code: string;
  prefill: OtherRequestPrefill;
}

export interface DefermentPrefill {
  student_name: string;
  student_id: string;
  department: string;
  cur_status_vi: string;
  dob: string;
  start_label: string;
  graduation_label: string;
  max_label: string;
  /** Đã có bản thường trú chuẩn hóa 2 cấp (CURRENT_STD) — dữ liệu đáng tin, khóa sẵn. */
  address_standardized: boolean;
  // Địa chỉ tách riêng 3 phần; chưa chuẩn hóa thì đây là giá trị ĐOÁN từ dữ liệu cũ
  // (có thể rỗng nếu đoán không ra).
  province_code: string;
  province_name: string;
  ward_code: string;
  ward_name: string;
  street: string;
}

export interface DefermentFormData {
  prefill: DefermentPrefill;
}

export interface ThuongBinhPrefill {
  student_name: string;
  student_id: string;
  department: string;
  study_year: string;
  current_semester: string;
  current_academic_year: string;
  course_year: string;
  course_year_number: string;
  max_year_number: string;
  /** Hồ sơ đã có CCCD 12 số ⇒ ô khóa sẵn, bấm "Yêu cầu chỉnh sửa" mới mở. false ⇒ bắt buộc nhập. */
  cccd_valid: boolean;
  citizen_id: string;
  citizen_id_issue_date: string;
}

export interface ThuongBinhFormData {
  prefill: ThuongBinhPrefill;
}

export interface BankLoanPrefill {
  student_name: string;
  student_id: string;
  sex: string;
  department: string;
  /** Tên ngành (đã bỏ chữ "Ngành" đầu) — đúng chuỗi in trên giấy. */
  major_name: string;
  cur_status_vi: string;
  course_year: string;
  start_label: string;
  graduation_label: string;
  dob: string;
  /** Hồ sơ đã có CCCD 12 số ⇒ ô khóa sẵn, bấm "Yêu cầu chỉnh sửa" mới mở. false ⇒ bắt buộc nhập. */
  cccd_valid: boolean;
  citizen_id: string;
  citizen_id_issue_date: string;
  /** Nơi cấp CCCD đã chuẩn hoá về 1 trong `issue_place_choices` — đúng chuỗi in trên giấy. */
  citizen_id_issue_place: string;
  /** Mã lớp hồ sơ; rỗng ⇒ ô mở sẵn, bắt buộc nhập. SV sửa thì chuyên viên duyệt. */
  class_code: string;
  /** Số di động trong hồ sơ; rỗng / sai khuôn ⇒ ô mở sẵn, bắt buộc nhập. SV sửa thì chuyên viên duyệt. */
  phone_number: string;
}

export interface BankLoanFormData {
  prefill: BankLoanPrefill;
  /** 3 cơ quan cấp thẻ căn cước (backend core/cccd_rules.py::ISSUE_PLACES). */
  issue_place_choices: string[];
}

export interface EnglishPrefill {
  student_name: string;
  student_id: string;
  cur_status_en: string;
  academic_unit_label: string;
  start_label: string;
  graduation_label: string;
  dob: string;
}

export interface EnglishFormData {
  purpose_choices: PurposeChoice[];
  program_purpose_code: string;
  prefill: EnglishPrefill;
}

// Bảng điểm rèn luyện — ngày sinh / CCCD + ngày cấp / địa chỉ là ô xin sửa.
export interface ConductScorePrefill {
  student_name: string;
  student_id: string;
  department: string;
  course_year: string;
  dob: string;
  cccd_valid: boolean;
  citizen_id: string;
  citizen_id_issue_date: string;
  address_standardized: boolean;
  province_code: string;
  province_name: string;
  ward_code: string;
  ward_name: string;
  street: string;
}

/** Mã `YYYYN` = cả năm học (kind 'year'). Từ 09/10/2026 chỉ còn năm học, SV tích được nhiều năm;
 *  `YYYYS` (học kỳ lẻ) chỉ còn ở yêu cầu cũ. */
export interface ConductSemesterChoice extends PurposeChoice {
  kind: 'semester' | 'year';
}

/** Điểm rèn luyện HK1/HK2 của một năm học, đúng như Phòng CTSV nhập — KHÔNG có điểm cả năm
 *  tự tính. `score` null = học kỳ chưa có điểm. */
export interface ConductYearScore {
  semesters: { semester: number; score: number | null; rank: string }[];
  semester_count: number;
}

export interface ConductScoreFormData {
  semester_choices: ConductSemesterChoice[];
  /** Theo mã năm học `YYYYN`. */
  conduct_scores?: Record<string, ConductYearScore>;
  /** Hình thức nhận: online = bản mềm, paper = bản cứng. */
  delivery_choices: PurposeChoice[];
  prefill: ConductScorePrefill;
}

// Đơn vị hành chính (cơ cấu 2025)
export interface Province {
  code: string;
  name: string;
  unit_type: string;
}

export interface Ward {
  code: string;
  name: string;
  unit_type: string;
}

// ── Khai báo thông tin ngoại trú ────────────────────────────────────────────

/** EMPTY = chưa có gì · LEGACY = dữ liệu cũ trước 2025 · STANDARD = đã khai lại */
export type AddressState = 'EMPTY' | 'LEGACY' | 'STANDARD';

export interface OffCampusAddressBlock {
  state: AddressState;
  display: string;
  legacy_display: string;
  declared_on: string | null;
  prefill: { province_code: string; ward_code: string; street: string };
}

/** CCCD gồm 3 phần nằm chung một dòng hồ sơ nên đi cùng nhau */
export interface CccdValue {
  number: string;
  issue_place: string;
  issue_date: string;
}

export interface OffCampusField {
  label: string;
  shape: 'scalar' | 'json';
  value: string | CccdValue;
  editable: boolean;
  pending_value: string | CccdValue | null;
}

export interface OffCampusForm {
  /** Đã khai rồi → form chỉ xem; sửa ở trang Thông tin cá nhân */
  locked: boolean;
  declared_on: string | null;
  /** Đang có vé mở lại → khai được thêm một lần */
  reopened: boolean;
  student: {
    full_name: string;
    student_code: string;
    sex: string;
    department: string;
    university_email: string;
  };
  fields: Record<string, OffCampusField>;
  permanent: OffCampusAddressBlock;
  temporary: OffCampusAddressBlock;
  temporary_in_hcmc: boolean | null;
  /** Đã khai "không có tạm trú" — chỉ hợp lệ khi thường trú ở TP.HCM. */
  temporary_none: boolean;
  hcmc_province_code: string;
}

export interface OffCampusAddressInput {
  province_code?: string;
  ward_code: string;
  street: string;
}

export interface OffCampusSubmit {
  citizen_id?: CccdValue;
  personal_email?: string;
  mobile_phone?: string;
  permanent: OffCampusAddressInput;
  temporary_in_hcmc: boolean | null;
  temporary_none?: boolean;
  temporary?: OffCampusAddressInput;
  /** Luồng khám sức khỏe: chặn nếu hồ sơ chưa có CCCD mà không nhập. */
  require_citizen_id?: boolean;
}

export interface OffCampusResult {
  ok: boolean;
  group_key: string;
  fields: Record<string, 'applied' | 'pending'>;
  warnings: Record<string, string[]>;
}

// Cờ bật/tắt tính năng — backend quyết định (settings.FEATURE_*), mặc định tắt
// trên production. Xem lib/features.ts.
export interface FeatureFlags {
  document_requests: boolean;
  civic_activities: boolean;
  health_check: boolean;
  tuition_waiver: boolean;
  support_tickets: boolean;
  personal_info: boolean;
  diploma: boolean;
  direct_submissions: boolean;
  volunteer_events: boolean;
}

/**
 * Toàn bộ payload của `GET /api/features/`: cờ menu (FeatureFlags) + cờ hạ tầng
 * không lên menu. Tách ra vì `FeatureKey = keyof FeatureFlags` điều khiển
 * FEATURE_META — thêm thẳng vào FeatureFlags sẽ bắt khai báo một mục menu không
 * hề tồn tại.
 */
export interface FeaturesResponse extends FeatureFlags {
  /** Backend đã cấu hình app registration Microsoft chưa (suy ra, không bật tay). */
  microsoft_login: boolean;
  /** Khai báo ngoại trú — tạm đóng, thay bằng Khai báo địa chỉ. Không lên menu. */
  offcampus: boolean;
}

export interface DashboardData {
  student: Student | null;
  health_insurance: HealthInsuranceCard | null;
  confirmation_requests: ConfirmationRequest[];
  features: FeatureFlags;
}

export interface LoginResponse {
  access: string;
  refresh: string;
  student_session: StudentSession;
}

export interface ApiError {
  detail?: string;
  non_field_errors?: string[];
  [key: string]: unknown;
}

export const REQUEST_TYPE_LABELS: Record<RequestType, string> = {
  enrollment: 'Xác nhận đang học',
  graduation: 'Xác nhận tốt nghiệp',
  deferment: 'Hoãn nghĩa vụ quân sự',
  thuong_binh: 'Ưu đãi giáo dục (thương binh)',
  bank_loan: 'Vay vốn ngân hàng',
  english_form: 'Xác nhận (mẫu tiếng Anh)',
  conduct_score: 'Bảng điểm rèn luyện',
  other: 'Khác',
};

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  pending: 'Chờ xử lý',
  processing: 'Đang xử lý',
  awaiting_info: 'Chờ bổ sung thông tin',
  done: 'Hoàn thành',
  returned: 'Đã trả giấy',
  rejected: 'Từ chối',
};

// Màu trạng thái theo hệ thống (semantic tokens, dùng với `badge.base`)
export const REQUEST_STATUS_STYLES: Record<RequestStatus, string> = {
  pending:    'bg-warning-soft text-warning-text border-warning-line',
  processing: 'bg-primary-soft text-primary-text border-primary-line',
  // Cố ý KHÁC hẳn 'pending': đây là trạng thái việc đang nằm ở phía sinh viên,
  // phải nhìn ra ngay giữa một danh sách toàn màu vàng "chờ xử lý".
  awaiting_info: 'bg-attention-soft text-attention-text border-attention-line',
  done:       'bg-success-soft text-success-text border-success-line',
  // Bước cuối (đã nhận giấy) — xanh ngọc, khác xanh lá "Hoàn thành"; cùng màu với Dashboard.
  returned:   'bg-teal-50 text-teal-700 border-teal-200',
  rejected:   'bg-danger-soft text-danger-text border-danger-line',
};

export interface InsuranceEvidence { id:number; filename:string; url:string; }
export interface InsuranceAssessment { required_amount_vnd:number; confirmed_paid_total_vnd:number; missing_amount_vnd:number; }
export interface HospitalSnapshot { hospital_code:string; hospital_name:string; province_code:string; province_name:string; }
export interface InsuranceTimelineItem {
  id:number; label:string; created_at:string; source_app:string; from_status:string|null; to_status:string|null;
  reason_label:string; reason_text:string|null; assessment:InsuranceAssessment|null; evidences:InsuranceEvidence[];
  event_type:string;
  payload:{before?:HospitalSnapshot; after?:HospitalSnapshot; previous_rejection?:string; changes?:Record<string,{before:unknown;after:unknown}>; images?:string[]};
}
export interface SubmittedInsurance {
  legacy_changes?:Record<string,{from:unknown;to:unknown}>;
  id?:number; row_version?:number; status?:string; can_edit?:boolean; can_resubmit?:boolean;
  prefill: InsuranceRegistrationPrefill & Record<string,string>;
  display?:Record<string,string>;
  config: InsurancePeriodConfig | null;
  registration_year?:number; registration_period?:string;
  window?:{start_date:string|null; end_date:string|null; status:string; can_edit:boolean};
  created_at?:string; updated_at?:string; edited_at?:string|null; review_note?:string|null;
  history?:{event_type:string; created_at:string; source_app:string; payload:{changes?:Record<string,{before:unknown;after:unknown}>;images?:string[];previous_rejection?:string}}[];
  images?:{field:string; filename:string; url:string}[];
  /** Yêu cầu đổi nơi KCB: nơi KCB trước khi đổi. */
  old_hospital?:{code:string; name:string};
  /** Yêu cầu đổi nơi KCB chưa gửi: đơn đăng ký tại trường làm nguồn. */
  // id null = nguồn là thẻ diện ĐHQT còn hạn không có đơn (card_id).
  source?:{id:number|null; card_id?:number; registration_year:number|null; registration_period:string; status:string; hospital_code:string; hospital_name:string};
}
export interface InsuranceDetail extends SubmittedInsurance {
  hospital_code: string;
  id:number; status:string; row_version:number; reason_code:string|null; reason_label:string; reason_text:string|null;
  timeline:InsuranceTimelineItem[];
  payment:(InsuranceAssessment & {qr_url:string|null; bank_name:string; bank_account_number:string; bank_account_name:string; reference:string})|null;
}

// ── Khám sức khỏe định kỳ (/api/health-check/) ──────────────────────────────

export type HealthCheckRoundState = 'upcoming' | 'open' | 'closed';

export interface HealthCheckRound {
  id: number;
  academic_year: string;
  title: string;
  opens_at: string;
  closes_at: string;
  state: HealthCheckRoundState;
  /** Từng lựa chọn có thời hạn + công tắc riêng; không mở thì ô làm mờ kèm `label`. */
  options: Record<'examined' | 'register' | 'other', HealthCheckOptionState>;
  package_name: string;
  /** Dòng `bullet` là gạch đầu dòng con của dòng thường đứng trước nó. */
  package_lines: { bullet: boolean; text: string }[];
  schedule_note: string;
}

export interface HealthCheckOptionState {
  open: boolean;
  status: 'open' | 'upcoming' | 'disabled' | 'expired' | 'paused';
  /** "Hết thời hạn đăng ký" · "Chưa mở đăng ký" · "Tạm đóng đăng ký" — rỗng khi đang mở. */
  label: string;
}

export interface HealthCheckResidence {
  eligible: boolean;
  permanent_hcm: boolean;
  temporary_hcm: boolean;
  permanent: string;
  temporary: string;
  declared_with_registration?: boolean;
}

export type HealthCheckStatus =
  | 'pending' | 'approved' | 'rejected'        // choice = examined
  | 'registered' | 'attended' | 'absent'       // choice = register
  | 'not_examined'                             // register: bệnh viện ghi nhận chưa khám
  | 'outside_exam' | 'enterprise'             // register: theo DS lỗi bệnh viện (khám ngoài / diện DN)
  | 'card_ineligible'                          // register: thẻ BHYT DQ, HC, TK… bệnh viện trả về
  | 'cancelled';                               // đã hủy (Hub coi như chưa trả lời, không trả về)

export interface HealthCheckResponse {
  id: number;
  choice: 'examined' | 'register' | 'other';
  status: HealthCheckStatus;
  status_label: string;
  submitted_at: string;
  submit_count: number;
  consent_at: string | null;
  review_note: string;
  reviewed_at: string | null;
  evidence: { index: number; name: string }[];
  /** Kết quả khám SV tự khai (nhánh "Đã khám rồi"). */
  result: Record<string, string>;
  /** Thời điểm tích cam kết + đồng ý cung cấp thông tin. */
  data_consent_at: string | null;
  residence: HealthCheckResidence | null;
  /** Ca khám tại trường đã chọn (nhánh "Chưa khám", đợt có chia ca). */
  exam_slot: HealthCheckSlot | null;
  exam_slot_label: string;
  /** Đã chuyển từ khai "đã khám" sang đăng ký: khai báo cũ được lưu lại, không dùng nữa. */
  superseded: { at: string | null; label: string; previous_status_label: string } | null;
  /** Yêu cầu hủy đăng ký khám tại trường: chờ duyệt / bị từ chối. Duyệt ⇒ đăng ký bị hủy (lưu lịch sử). */
  cancel_request: HealthCheckCancelRequest | null;
  /** Các đăng ký trước đó trong năm học (đợt khám trước chưa khám, đã hủy…), cũ trước. */
  history: HealthCheckHistoryItem[];
}

export interface HealthCheckHistoryItem {
  kind: 'reregister' | 'cancel' | 'reset' | 'supplement' | string;
  label: string;
  at: string | null;
  choice: string;
  status_label: string;
  exam_slot_label: string;
  exam_code: string;
}

export interface HealthCheckCancelRequest {
  status: 'pending' | 'rejected';
  reason: string;
  requested_at: string | null;
  review_note: string;
  reviewed_at: string | null;
}

/** Một ca khám = ngày + giờ; `key` dạng "2026-10-27 07:30". */
export interface HealthCheckSlot {
  key: string;
  date: string;
  start: string;
  end: string;
  label: string;
}

export interface HealthCheckSlotOption extends HealthCheckSlot {
  /** null = đợt không giới hạn chỗ. */
  remaining: number | null;
  available: boolean;
  reason: string;
}

export interface HealthCheckSlotOptions {
  capacity: number | null;
  /** "Đợt 2"… — rỗng khi năm học chỉ có một đợt khám. */
  phase_label: string;
  days: { date: string; label: string; shifts: HealthCheckSlotOption[] }[];
}

/** Danh mục trường kết quả khám — backend `core/health_check_result.py` là nguồn duy nhất. */
export interface ResultField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'class' | 'choice' | 'computed' | 'pressure' | 'vision';
  col: string | null;
  default: string;
  required: boolean;
  unit: string;
  min: number | null;
  max: number | null;
  choices: string[] | null;
  placeholder: string;
  hint: string;
  female_default: string | null;
}

export interface ResultOrgan {
  key: string;
  label: string;
  result: ResultField;
  class: ResultField;
}

export interface ResultGroup {
  title: string;
  layout: 'grid' | 'organ';
  cols?: number;
  collapsible?: boolean;
  fields?: ResultField[];
  organs?: ResultOrgan[];
}

export interface ResultSection {
  key: string;
  title: string;
  desc: string;
  /** Thông báo nhỏ hiển thị đầu bước (nếu có). */
  note?: string;
  groups: ResultGroup[];
}

/** Phiếu khám — backend `health_check.exam_ticket`; null khi chưa được gán mã. */
export interface HealthCheckTicket {
  code: string;
  /** Số phiếu — phần STT trước dấu "-" của mã. */
  number: string;
  /** Tuổi tròn tại ngày khám; null khi hồ sơ thiếu ngày sinh. */
  age: number | null;
  date_label: string;
  slot_label: string;
  slot_time: string;
  issued_at: string | null;
  student: {
    full_name: string;
    student_code: string;
    date_of_birth: string;
    sex: string;
    citizen_id: string;
    class_code: string;
    department: string;
    phone: string;
    health_insurance_code: string;
  };
}

export interface HealthCheckState {
  round: HealthCheckRound | null;
  response: HealthCheckResponse | null;
  exam_ticket: HealthCheckTicket | null;
  can_submit: boolean;
  can_resubmit: boolean;
  /** Luồng "Dành cho đối tượng khác" đang mở (thời hạn/công tắc riêng) và SV chưa trả lời. */
  can_submit_other: boolean;
  can_submit_examined: boolean;
  can_submit_register: boolean;
  /** Đã khai "đã khám" (chờ xác nhận / từ chối), đợt còn mở → được chuyển sang đăng ký khám. */
  can_switch_to_register: boolean;
  /** Đăng ký đợt khám trước chưa được ghi nhận đã khám, đang nhận đăng ký → đăng ký đợt khám mới. */
  can_reregister: boolean;
  /** Đăng ký thuộc đợt khám trước, chưa khám — phiếu khám cũ không còn dùng (đã ẩn). */
  previous_phase_registration: boolean;
  /** Đăng ký đợt khám trước chưa khám, lựa chọn khai kết quả đang mở → tự hủy đăng ký để khai kết quả khám nơi khác. */
  can_replace_with_result: boolean;
  /** Đã khám ở đợt khám trước — phiếu khám cũ đã ẩn. */
  attended_previous_phase: boolean;
  /** Đăng ký khám tại trường (kể cả đã khám), chưa có yêu cầu hủy đang chờ duyệt. */
  can_request_cancel: boolean;
  max_evidence_files: number;
  result_schema: ResultSection[];
  result_defaults: Record<string, string>;
  female: boolean;
  /** Hồ sơ chưa có CCCD 12 số — luồng khám sức khỏe bắt buộc bổ sung. */
  cccd_missing: boolean;
  /** Câu cam kết + đồng ý cung cấp thông tin ở cuối form, theo từng lựa chọn. */
  data_consent_text: { examined: string; register: string; other: string };
  /** Đối tượng khám tập trung tại trường (nhánh "Chưa khám"). */
  exam_eligibility: { intro: string; items: string[] };
  /** false: đợt khám nhận SV mọi nơi cư trú — phần 2 không khóa theo địa chỉ TP.HCM. */
  register_requires_hcm: boolean;
  offcampus: OffCampusForm;
  residence: HealthCheckResidence;
  /** Ngày + ca khám tại trường; null khi đợt không chia ca (hoặc không còn nhận đăng ký). */
  exam_slots: HealthCheckSlotOptions | null;
}

// ── Hỏi đáp (ticket) ─────────────────────────────────────────────────────────
// Trạng thái = "đang chờ ai": open → chờ Phòng CTSV · answered → Phòng CTSV đã trả lời.

export type TicketStatus = 'open' | 'answered' | 'closed';

export const TICKET_STATUS_STYLES: Record<TicketStatus, string> = {
  open: 'bg-warning-soft text-warning-text border-warning-line',
  answered: 'bg-primary-soft text-primary-text border-primary-line',
  closed: 'bg-slate-50 text-slate-600 border-slate-200',
};

export interface TicketSubtopic {
  id: number;
  name: string;
  description: string;
}

/** Mảng công việc; `children` rỗng = chọn thẳng mảng, có mục con = bắt buộc chọn một mục con. */
export interface TicketTopic extends TicketSubtopic {
  children: TicketSubtopic[];
}

export interface TicketAttachment {
  id: number;
  name: string;
  size: number;
  mime_type: string;
  is_pdf: boolean;
}

export interface TicketMessage {
  id: number;
  author_role: 'student' | 'staff' | 'system';
  author_name: string;
  body: string;
  /** Chỉ tin chuyên viên: HTML đã được server lọc (đậm/nghiêng/link/danh sách/trích dẫn). */
  body_html: string;
  created_at: string;
  attachments: TicketAttachment[];
}

export interface TicketSummary {
  id: number;
  subject: string;
  topic: { id: number; name: string };
  status: TicketStatus;
  status_label: string;
  unread: boolean;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  message_count?: number;
}

export interface TicketDetail extends TicketSummary {
  can_reply: boolean;
  messages: TicketMessage[];
  max_files: number;
}

// ── Hạn mức xin giấy tờ (1 lần / loại / học kỳ) ─────────────────────────────

export interface QuotaBlocking {
  request_id: number;
  code: string;
  status: RequestStatus;
  status_label: string;
  created_at: string;
  term: string;
  /** Chỉ conduct_score: học kỳ / năm học của yêu cầu đang chiếm lượt. */
  semester_label?: string;
}

export interface QuotaTypeState {
  blocked: boolean;
  reason: string;
  blocking: QuotaBlocking | null;
  /** GXN "Khác" + tiếng Anh: lượt tính theo mục đích — chỉ liệt kê mục đích đã hết lượt. */
  purposes?: Record<string, QuotaTypeState>;
}

export interface RequestAvailability {
  term: { key: string; label: string };
  contact_email: string;
  types: Record<string, QuotaTypeState>;
}

// ── Miễn giảm học phí (MGHP) ─────────────────────────────────────────────────
// Khớp `core/tuition_exemption.py` (build_state / build_plan / serialize_application).

/** Cùng khuôn BHYT: Đang xử lý → Chờ kết quả → Hoàn thành; Từ chối kèm lý do. */
export type TuitionExemptionStatus = 'processing' | 'awaiting_supplement' | 'waiting_result' | 'done' | 'rejected';

export type TuitionCategoryReview = 'pending' | 'approved' | 'rejected';

/** Việc SV phải làm với một diện: xác nhận gia hạn / bổ sung giấy tờ / đăng ký mới. */
export type TuitionCategoryMode = 'confirm' | 'supplement' | 'new';

export interface TuitionExemptionRound {
  id: number;
  title: string;
  description: string;
  term_code: string;
  term_label: string;
  opens_at: string;
  closes_at: string;
}

export interface TuitionRequiredDocument {
  doc_type: string;
  label: string;
  required: boolean;
  has_expiry: boolean;
  /** Phải nộp lại khi gia hạn (diện nộp lại mỗi kỳ/năm). */
  renewal_required?: boolean;
  /** Lý do cán bộ đánh dấu Không hợp lệ (chỉ có ở khu nộp lại giấy). */
  invalid_note?: string;
}

/** Ô thông tin riêng của một đối tượng (contract.CATEGORY_FIELDS) — gửi lên dạng `detail_<name>`. */
export interface TuitionCategoryField {
  name: string;
  type: 'text' | 'textarea' | 'checkbox' | 'select' | 'date' | 'percent';
  label: string;
  required?: boolean;
  max?: number;
  /** Dòng hướng dẫn dưới nhãn. */
  help?: string;
  /** Danh sách chọn của ô `select`. */
  options?: { value: string; label: string }[];
}

export interface TuitionExemptionCategory {
  id: number;
  code: string;
  name: string;
  description: string;
  resubmit_policy: string;
  resubmit_label: string;
  /** Giấy phải nộp THEO CHẾ ĐỘ (gia hạn có bổ sung chỉ còn giấy phải nộp lại). */
  documents: TuitionRequiredDocument[];
  fields: TuitionCategoryField[];
  /** Đối tượng chỉ dành cho người dân tộc thiểu số (theo hồ sơ). */
  requires_ethnic_minority: boolean;
  /** Đối tượng vùng ĐBKK: hệ thống tra xã thường trú trong hồ sơ với danh sách xã ĐBKK. */
  requires_special_area: boolean;
  /** Đối tượng dân tộc rất ít người: dân tộc theo hồ sơ phải nằm trong danh sách cán bộ nhập. */
  requires_rare_ethnic: boolean;
  /** % miễn giảm theo kỳ của đợt; null = không có mức cố định (CVC theo thời gian công tác, KHAC do cán bộ xét). */
  percent: number | null;
  mode: TuitionCategoryMode;
  mode_label: string;
  /** Kỳ gần nhất được xác nhận (chỉ có với diện đang hưởng). */
  last_verified: string | null;
}

export interface TuitionExemptionPlan {
  submission_kind: 'first_time' | 'previously_reviewed';
  submission_kind_label: string;
  /** submit = chưa từng hưởng; confirm = chỉ xác nhận gia hạn; supplement = có diện phải bổ sung. */
  action: 'submit' | 'confirm' | 'supplement';
  action_label: string;
  renewals: TuitionExemptionCategory[];
  others: TuitionExemptionCategory[];
  /** Luôn 1: SV tự chọn đúng một đối tượng, hệ thống không chọn sẵn. */
  max_categories: number;
  /** Dân tộc theo hồ sơ ("Kinh", "Mường"…), rỗng nếu chưa có. */
  ethnicity: string;
  /** null = hồ sơ chưa có thông tin dân tộc. */
  is_ethnic_minority: boolean | null;
  /** Xã thường trú theo hồ sơ có thuộc danh sách xã ĐBKK không — in_list null = hồ sơ chưa có xã. */
  special_area: { in_list: boolean | null; ward: string };
  /** Dân tộc theo hồ sơ có trong danh sách dân tộc rất ít người không. */
  is_rare_ethnic: boolean;
  /** Ngành suy từ MSSV (rỗng nếu không suy được). */
  major: { code: string; name: string };
  /** Diện SV từng hưởng nhưng nay bị tắt — không gia hạn được. */
  inactive_history: { code: string; name: string }[];
  /** Câu báo cho `inactive_history` (backend soạn); rỗng nếu không có. */
  inactive_notice: string;
}

export interface TuitionExemptionApplication {
  id: number;
  round_id: number;
  round_title: string;
  /** Kỳ của đợt — khớp `TuitionExemptionAward.term_code`. */
  term_code: string;
  /** "HK1 năm học 2027-2028" — nhãn gọn thay tên đợt dài ở bảng lịch sử. */
  term_label: string;
  submission_kind: string;
  submission_kind_label: string;
  /** Ngành suy từ MSSV. */
  major_name?: string;
  status: TuitionExemptionStatus;
  status_label: string;
  submitted_at: string;
  review_note: string;
  /** SV vừa bổ sung, cán bộ chưa xác nhận. */
  supplement_pending: boolean;
  row_version: number;
  categories: {
    code: string;
    name: string;
    review_status: TuitionCategoryReview;
    review_note: string;
    mode: TuitionCategoryMode | null;
    mode_label: string;
  }[];
  /** Chỉ có ở API chi tiết. */
  timeline?: { kind: string; label: string; at: string; note: string }[];
  documents?: { id: number; doc_type: string; doc_label: string; category_code: string;
                original_filename: string; mime_type: string; expires_at: string | null }[];
  /** Thông tin SV theo hồ sơ hiện tại (đơn không lưu ảnh chụp). */
  profile?: Record<string, string>;
  /** Ô đang chờ Phòng CTSV duyệt — `profile` hiện giá trị SV vừa gửi. */
  profile_pending?: string[];
  /** Đơn Chờ sinh viên bổ sung, hoặc Từ chối vì thiếu / sai / hết hạn giấy và đợt còn mở — hiện khu bổ sung. */
  can_supplement: boolean;
  /** Giấy cán bộ đánh dấu Không hợp lệ (đơn Chờ sinh viên bổ sung) — phải nộp lại. */
  invalid_documents: { category_code: string; doc_type: string; label: string; original_filename: string; note: string }[];
  /** Như trên nhưng đợt đã đóng. */
  supplement_overdue: boolean;
  /** Hạn bổ sung = giờ đóng đợt. */
  supplement_closes_at: string;
  /** Đối tượng trong đơn kèm danh sách giấy tờ để bổ sung. */
  supplement_targets?: (TuitionExemptionCategory & { link_id: number; review_note: string })[];
  rejection_reason: string;
  /** Thông tin riêng theo đối tượng đã khai (nhãn + giá trị chữ). */
  category_details?: { label: string; value: string }[];
}

export interface TuitionExemptionPrefill {
  student_code: string;
  full_name: string;
  date_of_birth: string | null;
  class_code: string;
  department_name: string;
  major_name: string;
  /** Thông tin theo hồ sơ SV — ô sửa được có tên trùng tên trường gửi lên. */
  fields: Record<string, string>;
  /** Ô đang chờ duyệt — `fields` hiện giá trị SV vừa gửi. */
  pending: string[];
  /** Thông tin riêng đã khai ở đơn trước — chỉ điền lại khi SV chọn đúng đối tượng `code`. */
  category_details: { code: string; values: Record<string, string | boolean> } | null;
}

/** Kết quả MGHP một kỳ — Phòng CTSV nạp từ danh sách kèm quyết định. Số tiền: VND. */
export interface TuitionExemptionAward {
  id: number;
  term_code: string;
  term_label: string;
  /** Căn cứ suy từ mục trong danh sách, VD "Nghị định 238/2025/NĐ-CP"; rỗng nếu không rõ. */
  basis: string;
  category: string;
  /** 0–100. */
  percent: number | null;
  first_fee_vnd: number | null;
  /** 0 khi không học lại / cải thiện. */
  retake_fee_vnd: number;
  /** Học phí xét miễn giảm. */
  base_fee_vnd: number | null;
  /** Học phí môn học lần đầu hiển thị cho SV — backend đã chọn (xét MG, không có thì lần đầu). */
  fee_vnd: number | null;
  /** Nhà nước chi trả (NĐ 238) / Trường ĐHQT hỗ trợ (QĐ 181) — 0 khi không có. */
  decree_amount_vnd: number;
  school_support_vnd: number;
  received_vnd: number;
  /** Học phí còn phải đóng sau miễn giảm (HP − được giảm); null khi không rõ học phí. */
  payable_vnd: number | null;
  /** Mức trần chưa căn cứ HP = 5 tháng × mức trần × % (đối tượng nhà nước chi trả). */
  ceiling_vnd: number | null;
  /** Được giảm thấp hơn HP × % vì chạm mức trần nhà nước hỗ trợ. */
  capped_by_ceiling: boolean;
  payment_status: 'paid' | 'unpaid' | null;
  payment_label: string;
  note: string;
  /** Đã che, chỉ còn 4 số cuối. */
  bank_account: string;
  bank_name: string;
  updated_at: string;
}

/** Đợt hiển thị cho SV (đợt đang mở / vừa đóng + đợt kế tiếp) — như đợt BHYT. */
export interface TuitionExemptionRoundSlot extends TuitionExemptionRound {
  status: 'open' | 'expired' | 'upcoming';
  /** Đơn của SV trong đợt này, nếu có. */
  application_id: number | null;
}

export interface TuitionExemptionState {
  round: TuitionExemptionRound | null;
  rounds: TuitionExemptionRoundSlot[];
  plan: TuitionExemptionPlan | null;
  application: TuitionExemptionApplication | null;
  history: TuitionExemptionApplication[];
  /** Kết quả theo kỳ, kỳ mới nhất trước. */
  awards: TuitionExemptionAward[];
  prefill: TuitionExemptionPrefill;
  limits: { max_files: number; max_pdf_mb: number; max_image_mb: number };
  /** Chỉ có trong phản hồi POST nộp đơn. */
  submitted_id?: number;
}

// ── Thông tin cá nhân (GET/POST /api/personal-info/) ─────────────────────────

export interface CitizenIdValue { number: string; issue_place: string; issue_date: string }
export interface BankAccountValue { bank_name: string; account_number: string; branch_address: string }
/** Tình trạng cha/mẹ: '' = còn sống · DECEASED = đã mất · NONE = không có. */
export type ParentStatus = '' | 'DECEASED' | 'NONE';
export interface ParentValue {
  status: ParentStatus; full_name: string; phone: string; email: string; occupation: string;
}
export interface HighSchoolValue { province: string; school_name: string }

export type PersonalInfoKey =
  | 'ethnicity' | 'nationality' | 'place_of_birth'
  | 'personal_email' | 'mobile_phone' | 'citizen_id' | 'bank_account'
  | 'father' | 'mother' | 'high_school' | 'permanent_address' | 'temporary_address';

/** Thường trú: `vn` | `abroad`; tạm trú: `hcmc` | `other` | `none`. Rỗng = chưa có địa chỉ theo danh mục 2025. */
export type AddressKind = '' | 'vn' | 'abroad' | 'hcmc' | 'other' | 'none';

export interface PersonalAddressValue {
  kind: AddressKind;
  street: string;
  ward_code: string;
  ward: string;
  province_code: string;
  province: string;
  /** Tên quốc gia theo danh mục quốc tịch — chỉ khi `kind` = `abroad`. */
  country: string;
  /** Chữ của địa chỉ cũ (trước 2025), chỉ để đối chiếu. */
  legacy: string;
}

/** Chuỗi với ô đơn (dân tộc, quốc tịch, nơi sinh, email, SĐT), object với cụm nhiều ô. */
export type PersonalInfoValue =
  string | CitizenIdValue | BankAccountValue | ParentValue | HighSchoolValue | PersonalAddressValue;

export interface PersonalInfoGroup {
  key: PersonalInfoKey;
  label: string;
  value: PersonalInfoValue;
  /** Hồ sơ chưa có, hoặc (mục bắt buộc) có nhưng không theo danh mục hiện hành. */
  is_blank: boolean;
  /** Thuộc hai cụm bắt buộc Lý lịch / Địa chỉ: còn thiếu thì không gửi được mục nào khác. */
  required: boolean;
  /** Thuộc ba cụm quan trọng và áp dụng cho sinh viên này (quốc tịch nước ngoài không tính CCCD). */
  important: boolean;
  /** Dân tộc / quốc tịch / nơi sinh đang ghi trong hồ sơ nhưng ngoài danh mục hiện hành. */
  legacy: string;
  /** Đang chờ duyệt ⇒ cụm khóa, hiện giá trị đã gửi. */
  pending: { value: PersonalInfoValue; submitted_at: string } | null;
  /** Lần gửi gần nhất bị từ chối ⇒ cụm mở sẵn với giá trị đã gửi để sửa lại. */
  rejection: { value: PersonalInfoValue; note: string; reviewed_at: string | null } | null;
  /** Hai mục địa chỉ khi hồ sơ chưa có: tỉnh / phường / số nhà đoán từ địa chỉ cũ, để điền trước. */
  suggestion?: { province_code: string; ward_code: string; street: string };
}

export interface PersonalInfoData {
  readonly: {
    full_name: string; student_code: string; sex: string; date_of_birth: string;
    department: string; university_email: string;
  };
  groups: PersonalInfoGroup[];
  bank_suggestions: string[];
  /** Giá trị chọn được từ danh mục; gửi lên đúng `name`. */
  options: { ethnicity: string[]; nationality: { code: string; name: string }[]; place_of_birth: string[] };
  hcmc_province_code: string;
  sent?: number;
}

// ── Nộp bằng tốt nghiệp THPT — backend `core/diploma.py` ──────────────────────

export interface DiplomaLine { bullet: boolean; text: string }

export interface DiplomaRound {
  id: number;
  title: string;
  /** Các khóa (năm nhập học) được nộp trong đợt. */
  intake_years: number[];
  opens_at: string;
  closes_at: string;
  state: 'open' | 'upcoming' | 'closed';
  description_lines: DiplomaLine[];
  /** Thời gian, địa điểm nộp bản gốc. */
  original_note_lines: DiplomaLine[];
}

/** pending → approved → notified → received; pending ⇄ returned. `imported` = nhập từ hệ thống. */
export type DiplomaStatus = 'pending' | 'returned' | 'approved' | 'notified' | 'received' | 'imported';

/** Chỉ thông tin văn bằng — thông tin cá nhân không lưu trong hồ sơ, đọc ở `profile`. */
export interface DiplomaSubmission {
  id: number;
  source: 'hub' | 'import';
  status: DiplomaStatus;
  status_label: string;
  row_version: number;
  diploma_number: string;
  issued_by: string;
  issued_on: string;
  exam_session: string;
  cccd_front_url: string | null;
  diploma_pdf_url: string | null;
  diploma_pdf_name: string;
  review_note: string;
  notified_at: string | null;
  received_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Hồ sơ sinh viên — chỉ để xem, sinh viên không sửa được. */
export interface DiplomaProfile {
  full_name: string;
  student_code: string;
  intake_year: number | null;
  university_email: string;
  phone_number: string;
  citizen_id: string;
}

export interface DiplomaState {
  /** imported: chỉ hiện văn bằng · submitted: hiện đơn đã nộp · form: được nộp · blocked: không có đợt cho khóa. */
  mode: 'imported' | 'submitted' | 'form' | 'blocked';
  round: DiplomaRound | null;
  submission: DiplomaSubmission | null;
  profile: DiplomaProfile;
  /** Ảnh CCCD mặt trước đang có trong kho ảnh (chỉ khi chưa nộp); null = SV phải tải lên. */
  cccd_image: { id: number; url: string; label: string } | null;
  /** Đơn bị trả về → được sửa và gửi lại. */
  can_edit: boolean;
  consent_text: string;
  blocked_message: string;
}

// ── Nạp giấy tờ trực tiếp (backend core/direct_submissions.py) ─────────────────

export interface SubmissionPrefill {
  student_name: string;
  student_id: string;
  department: string;
  major: string;
  class_code: string;
  cur_status_group: string;
  cur_status_vi: string;
  dob: string;
  phone: string;
  email: string;
  cccd_valid: boolean;
  citizen_id: string;
  citizen_id_issue_date: string;
}

export interface SubmissionLimits {
  max_files: number;
  image_max_bytes: number;
  pdf_max_bytes: number;
  total_max_bytes: number;
  document_name_max: number;
  note_max: number;
  copies_max: number;
}

export interface SubmissionFormData {
  prefill: SubmissionPrefill;
  limits: SubmissionLimits;
}

export interface SubmissionSummary {
  id: number;
  code: string;
  document_name: string;
  copies: number;
  status: RequestStatus;
  status_label: string;
  return_code: string | null;
  created_at: string;
  updated_at: string;
  file_count: number;
  comment_count: number;
}

export interface SubmissionFile {
  id: number;
  name: string;
  size: number;
  mime_type: string;
  is_pdf: boolean;
  created_at: string;
}

export interface SubmissionDetail extends SubmissionSummary {
  contact_phone: string | null;
  note: string | null;
  consented_at: string;
  payload: {
    snapshot?: Partial<SubmissionPrefill>;
    editable?: Record<string, { original: string; proposed: string; changed: boolean; review: string | null }>;
  };
  files: SubmissionFile[];
  comments: RequestComment[];
  student_can_comment: boolean;
  student_can_edit: boolean;
  returned_at: string | null;
}

// ── Sự kiện phòng CTSV — backend `core/volunteer_events.py` ──────────────────
export type VolunteerRegState = 'unset' | 'upcoming' | 'open' | 'closed';
export type VolunteerStatus = 'pending' | 'approved' | 'waitlist' | 'rejected' | 'cancelled';
export type VolunteerQuestionType = 'short_text' | 'long_text' | 'yes_no' | 'single' | 'multi' | 'dropdown' | 'date' | 'number' | 'file';

export interface VolunteerEventSummary {
  id: number;
  title: string;
  location: string;
  starts_at: string;
  ends_at: string;
  day_count: number;
  registration_opens_at: string | null;
  registration_closes_at: string | null;
  registration_state: VolunteerRegState;
  ended: boolean;
  capacity: number | null;
  /** Tự động duyệt: gửi là Được chọn (trong giới hạn), hết chỗ ⇒ Danh sách chờ, tự chọn bổ sung khi có người hủy. */
  auto_approve: boolean;
  cover_url: string | null;
  my_status: VolunteerStatus | null;
  my_status_label: string | null;
}

/** Kết quả một sự kiện đã tham gia (tab Lịch sử tham gia). todo = SV còn tự làm được (nộp / nộp lại minh chứng,
 *  làm / sửa bài) · pending = đã nộp, chờ Phòng CTSV xét · untracked = sự kiện không xét hoàn thành. */
export type VolunteerOutcome = 'done' | 'todo' | 'pending' | 'not_done' | 'untracked';

export interface VolunteerHistoryItem extends VolunteerEventSummary {
  result: {
    outcome: VolunteerOutcome;
    finalized: boolean;
    attendance: { mode: 'in_out' | 'in_only'; checkin_at: string | null; checkout_at: string | null; completed: boolean } | null;
    proof: { state: 'submitted' | 'rejected' | 'passed' | null; state_label: string } | null;
    report: { state: 'submitted' | 'revise' | 'passed' | 'failed' | null; state_label: string;
      score: number | null; max_score: number | null } | null;
  };
}

export interface VolunteerQuestion {
  id: string;
  type: VolunteerQuestionType;
  title: string;
  required: boolean;
  note: string;
  note_image_url: string | null;
  options?: { id: string; label: string }[];
  other?: boolean;
  min?: number | null;
  max?: number | null;
  integer?: boolean;
  format?: 'text' | 'email' | 'phone';
  accept?: 'image' | 'pdf' | 'any';
  max_files?: number;
  /** Có / Không: nhãn ô lý do (không bắt buộc) hiện khi chọn Không. */
  reason_label?: string;
  /** Id phần chứa câu (form cũ: phần ngầm định). */
  section: string;
  /** Rẽ nhánh: câu trả lời (id lựa chọn / yes / no / __other__) → id phần | "__submit__" | "" (theo phần). */
  goto?: Record<string, string>;
  /** Câu rẽ nhánh: xong nhánh thì đi tới phần này ("" = tự động: sau phần đích cuối; "__submit__" = gửi). */
  merge?: string;
}

/** Một phần (trang) của form — như Google Forms. `next`: "" = phần kế tiếp, id phần, "__submit__" = gửi. */
export interface VolunteerSection { id: string; title: string; description: string; next: string }

export interface VolunteerFile { idx: number; name: string; size: number; mime: string }

export interface VolunteerRegistration {
  status: VolunteerStatus;
  /** Phòng CTSV hủy hộ (lý do ở review_note). */
  cancelled_by_staff?: boolean;
  status_label: string;
  review_note: string;
  submitted_at: string;
  answers: Record<string, unknown>;
  can_edit: boolean;
  can_cancel: boolean;
  can_reregister: boolean;
  /** Hết hạn đăng ký, sự kiện chưa bắt đầu ⇒ gửi yêu cầu hủy cho Phòng CTSV xét. */
  can_request_cancel?: boolean;
  cancel_request?: VolunteerCancelRequest | null;
  /** Điểm danh — chỉ có khi SV Được chọn (hoặc đã có lượt điểm danh). */
  attendance?: VolunteerAttendance | null;
  /** Ghi nhận hoàn thành (Điểm danh / Bài thu hoạch / Ảnh minh chứng) — null khi sự kiện không xét. */
  completion?: VolunteerCompletion | null;
}

export interface VolunteerCancelRequest {
  state: 'pending' | 'approved' | 'rejected';
  state_label: string;
  reason: string;
  at: string;
  note: string;
  decided_at: string;
}

export interface VolunteerCompletion {
  methods: ('attendance' | 'report' | 'proof')[];
  done: boolean;
  /** Phòng CTSV đã chốt kết quả ⇒ `done` theo danh sách đã chốt, không làm bài / quét thêm. */
  finalized?: boolean;
  attendance_done: boolean | null;
  report: VolunteerReport | null;
  proof?: VolunteerProof | null;
}

/** Ảnh minh chứng — staff đặt nội dung (hiện tại khung tải ảnh), nhắc nhở (popup mỗi lần bấm chọn ảnh), giờ mở / đóng,
 * giới hạn số ảnh. */
export interface VolunteerProof {
  content: string;
  reminder: string;
  opens_at: string | null;
  closes_at: string | null;
  max_files: number;
  max_file_bytes: number;
  /** Vì sao chưa nộp / sửa được (null = được). */
  blocker: string | null;
  can_submit: boolean;
  submission: {
    state: 'submitted' | 'rejected' | 'passed';
    state_label: string;
    /** Lý do từ chối (chỉ khi bị từ chối). */
    note: string;
    submitted_at: string | null;
    reviewed_at: string | null;
    rounds: number;
    files: { idx: number; name: string; size: number; mime: string; url: string | null }[];
  } | null;
}

export interface VolunteerReport {
  mode: 'review' | 'score';
  instructions: string;
  opens_at: string | null;
  closes_at: string | null;
  max_score: number | null;
  pass_score: number | null;
  questions: (VolunteerQuestion & { points?: number })[];
  /** Vì sao chưa làm được (null = làm được). */
  blocker: string | null;
  can_submit: boolean;
  submission: {
    state: 'submitted' | 'revise' | 'passed' | 'failed' | null;
    state_label: string;
    score: number | null;
    pending: number;
    note: string;
    submitted_at: string | null;
    rounds: number;
    answers: Record<string, unknown>;
  } | null;
}

export interface VolunteerAttendance {
  mode: 'in_out' | 'in_only';
  /** Nội dung mã QR (staff quét ở Dashboard); null khi không còn được chọn. */
  qr: string | null;
  checkin_at: string | null;
  checkout_at: string | null;
  completed: boolean;
}

export interface VolunteerEventDetail extends VolunteerEventSummary {
  description: string;
  eligible: boolean;
  form: {
    profile: { key: string; label: string; value: string; editable: boolean }[];
    sections: VolunteerSection[];
    questions: VolunteerQuestion[];
    max_file_bytes: number;
  };
  registration: VolunteerRegistration | null;
}

/** Trang công khai (chưa đăng nhập): thông tin chung, không câu hỏi, không trạng thái của SV. */
export interface VolunteerEventPublic extends Omit<VolunteerEventSummary, 'my_status' | 'my_status_label'> {
  description: string;
  audience: 'all' | 'list' | null;
}
