"""Hợp đồng nghiệp vụ Miễn giảm học phí (MGHP): trạng thái, event, lý do, validate.

BẢN SONG SINH, SỬA CẢ HAI NƠI — giữ GIỐNG HỆT nhau:
  dashboard_iuoss/tuition/tuition_exemption_contract.py
  hub_iuoss/backend/core/tuition_exemption_contract.py
Kiểm nhanh: diff hai file phải rỗng. Vì vậy file này KHÔNG import Django hay module
nào của app — chỉ thư viện chuẩn.

Hình dạng đơn: một SV nộp MỘT đơn mỗi đợt, chọn ĐÚNG MỘT đối tượng (từ 01/10/2026 —
bảng application_categories vẫn N–N để không đổi schema). Cán bộ xét đối tượng
(REVIEW_*), trạng thái đơn (STATUS_*) là tổng kết của cả đơn.
"""
import hashlib
import json
import re
from datetime import date, datetime

# ── Trạng thái đơn — cùng khuôn BHYT (ĐHQT xử lý → Chờ BHXH → Phát hành / Từ chối) ──
STATUS_LABELS = {
    'processing': 'Đang xử lý',
    # Cán bộ đánh dấu một giấy tờ Không hợp lệ → đơn tự chuyển sang đây, thư báo SV; SV
    # nộp lại giấy đó trên Hub → về Đang xử lý kèm cờ "SV đã bổ sung" (từ 05/11/2026).
    'awaiting_supplement': 'Chờ sinh viên bổ sung',
    'waiting_result': 'Chờ kết quả',
    'done': 'Hoàn thành',
    'rejected': 'Từ chối',
}
TRANSITIONS = {
    'processing': {'waiting_result', 'rejected', 'awaiting_supplement'},
    'awaiting_supplement': {'processing', 'rejected'},  # SV nộp lại / hết giấy không hợp lệ · từ chối
    'waiting_result': {'done', 'rejected', 'awaiting_supplement'},
    'rejected': {'processing'},   # SV bổ sung (RESUBMITTED) hoặc cán bộ mở lại (REOPENED)
    'done': {'processing'},       # superuser mở lại, bắt buộc lý do
}
# Đơn đã chốt (trên danh sách hiện mờ, như BHYT).
FINAL_STATUSES = {'done', 'rejected'}

# ── Kết quả của đối tượng trong đơn (cột review_status — Dashboard ghi theo trạng thái đơn) ──
REVIEW_LABELS = {
    'pending': 'Chờ xét',
    'approved': 'Đạt',
    'rejected': 'Không đạt',
}

# ── Lý do từ chối ────────────────────────────────────────────────────────────
REASONS = {
    'MISSING_DOCUMENTS': 'Thiếu giấy tờ',
    'INVALID_DOCUMENTS': 'Giấy tờ sai / không hợp lệ',
    'EXPIRED_DOCUMENTS': 'Giấy tờ hết hạn',
    'NOT_ELIGIBLE': 'Không thuộc đối tượng được miễn giảm',
    'OTHER': 'Lý do khác',
}
# Lý do SV tự sửa được: bổ sung giấy trên Hub khi đợt còn mở → đơn về Đang xử lý kèm cờ
# "SV đã bổ sung" (như BHYT). Lý do khác: SV liên hệ Phòng CTSV, cán bộ mở lại đơn.
RESUBMITTABLE_REASONS = {'MISSING_DOCUMENTS', 'INVALID_DOCUMENTS', 'EXPIRED_DOCUMENTS'}

# ── Timeline (hub_tuition_exemption_events.event_type) ───────────────────────
EVENT_LABELS = {
    'SUBMITTED': 'Nộp đơn',
    'STUDENT_UPDATED': 'Sinh viên chỉnh sửa',
    'DOCUMENT_REPLACED': 'Thay giấy tờ',
    'SUPPLEMENTED': 'Sinh viên bổ sung',
    'SUPPLEMENT_REVIEWED': 'Đã kiểm tra bổ sung',
    'DOCUMENT_VERIFIED': 'Xác minh giấy tờ',
    'SENT_TO_RESULT': 'Chuyển chờ kết quả',
    'COMPLETED': 'Hoàn thành',
    'REJECTED': 'Từ chối',
    'REOPENED': 'Mở lại đơn',
    'BANK_SYNCED': 'Cập nhật tài khoản vào hồ sơ',
    # Event của bộ trạng thái cũ (trước 06/10/2026) — giữ nhãn để timeline đơn cũ đọc được.
    'REVIEW_STARTED': 'Bắt đầu xét',
    'CATEGORY_REVIEWED': 'Xét đối tượng',
    'SUPPLEMENT_REQUESTED': 'Yêu cầu bổ sung',
    'APPROVED': 'Duyệt đơn',
}

# Hệ thống tự xác định (SV không chọn): chưa từng hưởng → first_time; có trong danh
# sách đang hưởng (tuition_exemption_beneficiaries) hoặc có đơn được duyệt → gia hạn.
SUBMISSION_KINDS = {
    'first_time': 'Nộp lần đầu',
    'previously_reviewed': 'Gia hạn',
}
# Việc SV phải làm với từng diện trong đơn (xem `renewal_mode`).
RENEWAL_MODES = {
    'confirm': 'Xác nhận gia hạn',
    'supplement': 'Bổ sung hồ sơ',
    'new': 'Đăng ký mới',
}

RESUBMIT_POLICIES = {
    'every_term': 'Nộp lại mỗi học kỳ',
    'every_year': 'Nộp lại mỗi năm học',
    'once': 'Nộp một lần cho cả khóa',
}

# Giấy tờ: giới hạn upload dùng chung cho cả kiểm tra phía Hub lẫn hiển thị Dashboard.
MAX_FILES_PER_APPLICATION = 20
MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024
# MIME SAU khi kiểm nội dung: ảnh HEIC/MPO được đổi sang JPEG lúc nhận.
ALLOWED_MIME_TYPES = {'application/pdf', 'image/jpeg', 'image/png', 'image/webp'}
MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024   # ảnh đi qua insurance_files.inspect_upload


class WorkflowError(ValueError):
    pass


class Conflict(WorkflowError):
    pass


def status_label(status):
    return STATUS_LABELS.get(status, status)


def validate_transition(old, new, transitions=TRANSITIONS):
    if new not in transitions.get(old, set()):
        raise Conflict(f'Không thể chuyển {old} → {new}. Hãy tải lại đơn.')


def request_key(value):
    """Khóa chống gửi trùng do trình duyệt sinh — cùng quy ước với BHYT."""
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_-]{16,80}', value):
        raise WorkflowError('Thiếu hoặc sai request key. Hãy tải lại trang.')
    return value


def fingerprint(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False,
                                     separators=(',', ':'), default=str).encode()).hexdigest()


def validate_reason(code, text):
    """Kiểm mã lý do + nội dung khi từ chối. `OTHER` bắt buộc
    nội dung; tối đa 2.000 ký tự. Trả (code, text đã strip)."""
    if code not in REASONS:
        raise WorkflowError('Chọn lý do hợp lệ.')
    text = (text or '').strip()
    if code == 'OTHER' and not text:
        raise WorkflowError('Lý do khác cần ghi nội dung.')
    if len(text) > 2000:
        raise WorkflowError('Nội dung lý do tối đa 2.000 ký tự.')
    return code, text


# ── Kiểm dữ liệu form nộp đơn ────────────────────────────────────────────────
PHONE_RE = re.compile(r'0\d{9}')
CITIZEN_ID_RE = re.compile(r'\d{12}')
BANK_ACCOUNT_RE = re.compile(r'[0-9A-Za-z]{4,30}')

TEXT_FIELDS = (
    'full_name', 'student_code', 'citizen_id', 'class_code', 'department_code',
    'phone_number', 'bank_account_number', 'bank_account_holder', 'bank_name',
    'father_full_name', 'father_phone', 'mother_full_name', 'mother_phone',
    'guardian_full_name', 'guardian_phone', 'guardian_relationship',
    'permanent_address', 'permanent_ward_code', 'previous_review_note',
)
REQUIRED_FIELDS = {   # tên ô viết như trong câu "Nhập …"
    'full_name': 'họ và tên',
    'student_code': 'MSSV',
    'citizen_id': 'số CCCD',
    'phone_number': 'số điện thoại',
    'bank_account_number': 'số tài khoản',
    'bank_account_holder': 'tên chủ tài khoản',
    'bank_name': 'tên ngân hàng',
    'permanent_address': 'địa chỉ thường trú',
}


def _digits(value):
    return re.sub(r'[\s.\-]', '', value or '')


def validate_application(data, today):
    """Kiểm + chuẩn hóa dữ liệu form nộp đơn. `today` (date, giờ VN) do app truyền vì
    file này không phụ thuộc Django.

    Trả dict đã chuẩn hóa. Lỗi → WorkflowError có thuộc tính `errors` =
    {field: [thông báo]} để form tô đỏ đúng ô.
    """
    out, errors = {}, {}
    for field in TEXT_FIELDS:
        value = data.get(field)
        out[field] = ' '.join(str(value).split()) if value not in (None, '') else ''
    for field, label in REQUIRED_FIELDS.items():
        if not out[field]:
            errors[field] = [f'Nhập {label}.']

    out['citizen_id'] = _digits(out['citizen_id'])
    if out['citizen_id'] and not CITIZEN_ID_RE.fullmatch(out['citizen_id']):
        errors['citizen_id'] = ['Số CCCD gồm đúng 12 chữ số.']
    for field in ('phone_number', 'father_phone', 'mother_phone', 'guardian_phone'):
        out[field] = _digits(out[field])
        if out[field] and not PHONE_RE.fullmatch(out[field]):
            errors[field] = ['Số điện thoại gồm 10 chữ số, bắt đầu bằng 0.']
    out['bank_account_number'] = _digits(out['bank_account_number'])
    if out['bank_account_number'] and not BANK_ACCOUNT_RE.fullmatch(out['bank_account_number']):
        errors['bank_account_number'] = ['Số tài khoản chỉ gồm chữ và số (4–30 ký tự).']
    out['bank_account_holder'] = out['bank_account_holder'].upper()

    issued = data.get('citizen_id_issued_on')
    if not issued:
        errors['citizen_id_issued_on'] = ['Nhập ngày cấp CCCD.']
    elif issued > today:
        errors['citizen_id_issued_on'] = ['Ngày cấp CCCD không được sau hôm nay.']
    out['citizen_id_issued_on'] = issued
    out['date_of_birth'] = data.get('date_of_birth')

    if not any(out[f] for f in ('father_full_name', 'mother_full_name', 'guardian_full_name')):
        errors['father_full_name'] = ['Nhập họ tên cha, mẹ hoặc người giám hộ.']
    for name, phone in (('father_full_name', 'father_phone'), ('mother_full_name', 'mother_phone'),
                        ('guardian_full_name', 'guardian_phone')):
        if out[name] and not out[phone] and phone not in errors:
            errors[phone] = ['Nhập số điện thoại đi kèm họ tên.']
    if out['guardian_full_name'] and not out['guardian_relationship']:
        errors['guardian_relationship'] = ['Ghi quan hệ của người giám hộ với sinh viên.']

    if errors:
        exc = WorkflowError('Thông tin chưa hợp lệ, kiểm tra các ô được đánh dấu.')
        exc.errors = errors
        raise exc
    return out


MAX_CATEGORIES_PER_APPLICATION = 1


def validate_categories(selected_codes, active_codes):
    """Đối tượng SV chọn: ĐÚNG MỘT, đang active. SV tự chọn — hệ thống không chọn sẵn.
    Trả list một mã (giữ kiểu list để bảng application_categories không phải đổi)."""
    codes = [str(c).strip() for c in selected_codes or [] if str(c).strip()]
    if not codes:
        raise WorkflowError('Chọn một đối tượng miễn giảm.')
    if len(set(codes)) > MAX_CATEGORIES_PER_APPLICATION:
        raise WorkflowError('Mỗi sinh viên chỉ được chọn một đối tượng miễn giảm.')
    codes = codes[:1]
    unknown = [c for c in codes if c not in set(active_codes)]
    if unknown:
        raise WorkflowError(f'Đối tượng không còn nhận hồ sơ: {", ".join(unknown)}. Hãy tải lại trang.')
    return codes


# ── Thông tin riêng theo đối tượng (cột category_details) ────────────────────
# Frontend Hub dựng ô nhập từ đây; Dashboard hiển thị nhãn từ đây. Thêm trường cho một
# đối tượng = thêm vào dict này (không phải ALTER — cột là JSON).
#   type: text | textarea | checkbox | select | date | percent
#   required: bắt buộc nhập ; max: độ dài tối đa ; help: dòng hướng dẫn dưới nhãn
#   options: [{value, label}] cho select (giá trị gửi lên PHẢI nằm trong danh sách)
#   format: 'phone' | 'citizen_id' — kiểm định dạng như form chính
#   system: True — HỆ THỐNG điền (không hiện ô cho SV, bỏ qua giá trị SV gửi lên), chỉ để
#           lưu lại căn cứ và hiển thị cho cán bộ.
PARENT_OPTIONS = [{'value': 'father', 'label': 'Cha'}, {'value': 'mother', 'label': 'Mẹ'}]

# Nhóm người có công theo Pháp lệnh Ưu đãi người có công với cách mạng (đối chiếu giấy tờ khi xét).
NCC_TYPE_OPTIONS = [{'value': v, 'label': v} for v in (
    'Người hoạt động cách mạng trước ngày 01/01/1945',
    'Người hoạt động cách mạng từ ngày 01/01/1945 đến Tổng khởi nghĩa tháng Tám 1945',
    'Liệt sĩ',
    'Bà mẹ Việt Nam anh hùng',
    'Anh hùng lực lượng vũ trang nhân dân, Anh hùng lao động trong thời kỳ kháng chiến',
    'Thương binh, người hưởng chính sách như thương binh',
    'Bệnh binh',
    'Người hoạt động kháng chiến bị nhiễm chất độc hóa học',
    'Người hoạt động cách mạng, kháng chiến bị địch bắt tù, đày',
    'Người hoạt động kháng chiến giải phóng dân tộc, bảo vệ Tổ quốc, làm nghĩa vụ quốc tế',
    'Người có công giúp đỡ cách mạng',
    'Khác (ghi rõ ở phần giấy tờ)',
)]

# Dạng khuyết tật theo Luật Người khuyết tật 2010 (Điều 3).
DISABILITY_OPTIONS = [{'value': v, 'label': v} for v in (
    'Khuyết tật vận động', 'Khuyết tật nghe, nói', 'Khuyết tật nhìn',
    'Khuyết tật thần kinh, tâm thần', 'Khuyết tật trí tuệ', 'Khuyết tật khác',
)]

POVERTY_OPTIONS = [{'value': 'poor', 'label': 'Hộ nghèo'}, {'value': 'near_poor', 'label': 'Hộ cận nghèo'}]

CATEGORY_FIELDS = {
    'NCC': [
        {'name': 'ncc_relative', 'type': 'select', 'required': True, 'options': PARENT_OPTIONS,
         'label': 'Người có công là'},
        {'name': 'ncc_type', 'type': 'select', 'required': True, 'options': NCC_TYPE_OPTIONS,
         'label': 'Thuộc loại người có công'},
    ],
    'SVKT': [
        {'name': 'disability_type', 'type': 'select', 'required': True, 'options': DISABILITY_OPTIONS,
         'label': 'Dạng khuyết tật'},
    ],
    'TSHN': [
        {'name': 'poverty_status', 'type': 'select', 'required': True, 'options': POVERTY_OPTIONS,
         'label': 'Diện hộ nghèo / cận nghèo'},
    ],
    'MC1': [
        {'name': 'mc1_deceased_parent', 'type': 'select', 'required': True, 'options': PARENT_OPTIONS,
         'label': 'Cha hoặc mẹ đã mất'},
    ],
    'ACE': [
        {'name': 'ace_full_name', 'type': 'text', 'required': True, 'max': 255,
         'label': 'Họ và tên anh, chị, em ruột đang học tại trường'},
        {'name': 'ace_student_code', 'type': 'text', 'required': True, 'max': 20,
         'label': 'MSSV của anh, chị, em'},
        {'name': 'ace_phone', 'type': 'text', 'required': True, 'format': 'phone',
         'label': 'Số điện thoại của anh, chị, em'},
        {'name': 'ace_citizen_id', 'type': 'text', 'required': True, 'format': 'citizen_id',
         'label': 'Số CCCD của anh, chị, em'},
        {'name': 'ace_birth_date', 'type': 'date', 'required': True,
         'label': 'Ngày tháng năm sinh của anh, chị, em'},
    ],
    'CVC': [
        {'name': 'cvc_parent_name', 'type': 'text', 'required': True, 'max': 255,
         'label': 'Họ và tên cha hoặc mẹ là cán bộ viên chức của trường'},
        {'name': 'cvc_staff_code', 'type': 'text', 'required': True, 'max': 30,
         'label': 'Mã số cán bộ'},
        {'name': 'cvc_start_date', 'type': 'date', 'required': True,
         'label': 'Thời gian bắt đầu công tác tại trường (dd/mm/yyyy)',
         'help': 'Dưới 1 năm: chưa đủ điều kiện · từ 1 đến dưới 3 năm: hỗ trợ 20% · từ 3 năm trở lên: hỗ trợ 30%.'},
        # Hệ thống tính từ ngày bắt đầu công tác lúc nộp đơn (cvc_percent) — Dashboard dùng làm
        # mức % của đơn vì đối tượng CVC không có mức cố định.
        {'name': 'cvc_tenure', 'type': 'text', 'system': True, 'label': 'Thời gian công tác tính đến lúc nộp đơn'},
        {'name': 'cvc_percent', 'type': 'percent', 'system': True, 'label': 'Mức hỗ trợ theo thời gian công tác'},
    ],
    'TSKK': [
        # Từ 05/11/2026: tra xã thường trú trong hồ sơ SV với danh sách xã ĐBKK
        # (tuition_special_area_wards) — SV không tự khai nữa.
        {'name': 'self_special_area', 'type': 'checkbox', 'system': True,
         'label': 'Nơi thường trú của sinh viên (theo hồ sơ) thuộc xã đặc biệt khó khăn hoặc xã biên giới'},
        {'name': 'self_permanent_ward', 'type': 'text', 'system': True,
         'label': 'Xã/phường thường trú theo hồ sơ'},
        {'name': 'father_permanent_address', 'type': 'text', 'max': 500,
         'label': 'Địa chỉ thường trú của cha (số nhà/thôn, xã/phường, tỉnh/thành)'},
        {'name': 'father_special_area', 'type': 'checkbox',
         'label': 'Nơi thường trú của cha thuộc xã, thôn đặc biệt khó khăn hoặc xã biên giới'},
        {'name': 'mother_permanent_address', 'type': 'text', 'max': 500,
         'label': 'Địa chỉ thường trú của mẹ (số nhà/thôn, xã/phường, tỉnh/thành)'},
        {'name': 'mother_special_area', 'type': 'checkbox',
         'label': 'Nơi thường trú của mẹ thuộc xã, thôn đặc biệt khó khăn hoặc xã biên giới'},
    ],
    'KHAC': [
        {'name': 'circumstance', 'type': 'textarea', 'required': True, 'max': 2000,
         'label': 'Mô tả chi tiết hoàn cảnh gia đình',
         'help': 'Chép lại nội dung phần mô tả hoàn cảnh gia đình trong đơn giấy bạn nộp '
                 '(hồ sơ giấy cũng yêu cầu khai phần này) — chỉ cần copy lại vào ô này.'},
    ],
}
# Đối tượng bắt buộc là người dân tộc thiểu số (theo hồ sơ SV — students.ethnicity).
ETHNIC_MINORITY_CATEGORIES = {'TSKK', 'TSHN'}
# Đối tượng vùng đặc biệt khó khăn: hệ thống loại SV có xã thường trú (hồ sơ) không thuộc
# danh sách xã ĐBKK / biên giới (tuition_special_area_wards).
SPECIAL_AREA_CATEGORIES = {'TSKK'}
# Đối tượng dân tộc thiểu số RẤT ÍT NGƯỜI: dân tộc trong hồ sơ SV phải nằm trong danh sách do
# cán bộ nhập (tuition_rare_ethnicities, khóa là mã dân tộc 2 ký tự).
RARE_ETHNIC_CATEGORIES = {'TSIN'}
KINH_CODE = '01'

# Con CBVC: mức hỗ trợ theo thời gian công tác của cha/mẹ tại trường.
CVC_MIN_YEARS = 1
CVC_TIERS = ((3, 30), (1, 20))   # (số năm tối thiểu, %) — xét từ cao xuống thấp


def parse_date(value):
    """'2024-09-01' hoặc '01/09/2024' (hoặc date/datetime) → date; không hiểu được → None."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value or '').strip()
    if len(text) > 10 and text[10] in ' T':   # '2024-09-01 00:00:00' (ô ngày của Excel)
        text = text[:10]
    for fmt in ('%Y-%m-%d', '%d/%m/%Y'):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def full_years_between(start, today):
    """Số năm TRÒN từ `start` đến `today` theo ngày kỷ niệm (không chia ngày cho 365)."""
    years = today.year - start.year
    if (today.month, today.day) < (start.month, start.day):
        years -= 1
    return years


def cvc_percent(start, today):
    """% hỗ trợ của con CBVC theo thời gian công tác: dưới 1 năm → None (chưa đủ điều kiện),
    1 đến dưới 3 năm → 20, từ 3 năm → 30."""
    years = full_years_between(start, today)
    for min_years, percent in CVC_TIERS:
        if years >= min_years:
            return percent
    return None


def cvc_tenure_label(start, today):
    months = (today.year - start.year) * 12 + today.month - start.month - (1 if today.day < start.day else 0)
    years, months = divmod(max(months, 0), 12)
    return f'{years} năm {months} tháng'


def ethnicity_code(ethnicity):
    """'01_Kinh' → '01'; '' nếu hồ sơ chưa có."""
    return (ethnicity or '').split('_', 1)[0].strip()


def ethnicity_name(ethnicity):
    value = (ethnicity or '').strip()
    return value.split('_', 1)[1] if '_' in value else value


def is_ethnic_minority(ethnicity):
    """True/False theo hồ sơ; None nếu hồ sơ chưa có dân tộc."""
    code = ethnicity_code(ethnicity)
    if not code:
        return None
    return code != KINH_CODE


def _truthy(value):
    return value in (True, 1, '1', 'true', 'True', 'on', 'yes')


def system_fields(code):
    return [f for f in CATEGORY_FIELDS.get(code, []) if f.get('system')]


def student_fields(code):
    """Ô SV tự nhập trên Hub (bỏ các trường hệ thống điền)."""
    return [f for f in CATEGORY_FIELDS.get(code, []) if not f.get('system')]


def special_area_reason(in_list, ward_label):
    """Lý do không đủ điều kiện vùng ĐBKK theo xã thường trú trong hồ sơ — None nếu đạt.
    `in_list`: True/False theo danh sách xã ĐBKK; None khi hồ sơ chưa có xã thường trú."""
    if in_list is None:
        return 'hồ sơ chưa có xã/phường thường trú theo địa giới hành chính mới (liên hệ Phòng CTSV để cập nhật)'
    if not in_list:
        return ('bản thân không thường trú tại xã, thôn đặc biệt khó khăn hoặc xã biên giới'
                + (f' (thường trú theo hồ sơ: {ward_label})' if ward_label else ''))
    return None


def clean_category_details(code, raw, ethnicity, special_area=None, ward_label='', rare_ethnic=None, today=None):
    """Kiểm thông tin riêng của đối tượng `code`.

    `special_area` / `ward_label`: xã thường trú của SV (bảng student_addresses) có trong
    danh sách xã ĐBKK không, và tên xã đó — app tra rồi truyền vào (file này không đụng DB).
    Chỉ dùng cho đối tượng thuộc SPECIAL_AREA_CATEGORIES.
    `rare_ethnic`: dân tộc trong hồ sơ có nằm trong danh sách dân tộc rất ít người không
    (chỉ dùng cho RARE_ETHNIC_CATEGORIES). `today`: ngày tính thời gian công tác của CVC.

    Trả (details, errors, ineligible):
      details    — dict đã chuẩn hóa để lưu (rỗng nếu đối tượng không có trường riêng)
      errors     — {field: [thông báo]} lỗi nhập liệu (tô đỏ ô)
      ineligible — [lý do] SV KHÔNG đủ điều kiện → chặn nộp, hiện pop-up
    """
    raw = raw or {}
    details, errors, ineligible = {}, {}, []
    for f in CATEGORY_FIELDS.get(code, []):
        name = f['name']
        if f.get('system'):
            continue
        if f['type'] == 'checkbox':
            details[name] = _truthy(raw.get(name))
            continue
        value = str(raw.get(name) or '').strip()
        if f['type'] == 'text':
            value = ' '.join(value.split())
        if f['type'] == 'select':
            # Nhận cả nhãn (file Excel nạp danh sách đang hưởng ghi chữ, không ghi mã).
            by_label = {o['label'].casefold(): o['value'] for o in f['options']}
            value = by_label.get(value.casefold(), value)
        if f.get('format') in ('phone', 'citizen_id'):
            value = _digits(value)
        if f.get('max') and len(value) > f['max']:
            errors[name] = [f'Tối đa {f["max"]} ký tự.']
        elif f.get('required') and not value:
            errors[name] = ['Vui lòng nhập thông tin này.' if f['type'] != 'select' else 'Vui lòng chọn một mục.']
        elif value and f['type'] == 'select' and value not in {o['value'] for o in f['options']}:
            errors[name] = ['Lựa chọn không hợp lệ.']
        elif value and f.get('format') == 'phone' and not PHONE_RE.fullmatch(value):
            errors[name] = ['Số điện thoại gồm 10 chữ số, bắt đầu bằng 0.']
        elif value and f.get('format') == 'citizen_id' and not CITIZEN_ID_RE.fullmatch(value):
            errors[name] = ['Số CCCD gồm đúng 12 chữ số.']
        elif value and f['type'] == 'date':
            parsed = parse_date(value)
            if parsed is None:
                errors[name] = ['Nhập ngày theo định dạng dd/mm/yyyy.']
            elif parsed > (today or date.today()):
                errors[name] = ['Ngày không được sau hôm nay.']
            else:
                value = parsed.isoformat()
        details[name] = value

    if code in ETHNIC_MINORITY_CATEGORIES:
        minority = is_ethnic_minority(ethnicity)
        if minority is None:
            ineligible.append('hồ sơ chưa có thông tin dân tộc (liên hệ Phòng CTSV để cập nhật)')
        elif not minority:
            ineligible.append(f'không thuộc dân tộc thiểu số (hồ sơ ghi: {ethnicity_name(ethnicity) or "Kinh"})')

    if code in RARE_ETHNIC_CATEGORIES:
        if not ethnicity_code(ethnicity):
            ineligible.append('hồ sơ chưa có thông tin dân tộc (liên hệ Phòng CTSV để cập nhật)')
        elif not rare_ethnic:
            ineligible.append(f'dân tộc {ethnicity_name(ethnicity)} không nằm trong danh sách dân tộc '
                              'thiểu số rất ít người của Nhà trường')

    if code == 'CVC':
        start = parse_date(details.get('cvc_start_date'))
        if start is not None and 'cvc_start_date' not in errors:
            now = today or date.today()
            percent = cvc_percent(start, now)
            details['cvc_tenure'] = cvc_tenure_label(start, now)
            details['cvc_percent'] = percent
            if percent is None:
                ineligible.append(f'thời gian công tác của cha/mẹ tại trường chưa đủ {CVC_MIN_YEARS} năm '
                                  f'(tính đến {now.strftime("%d/%m/%Y")}: {details["cvc_tenure"]})')

    if code in SPECIAL_AREA_CATEGORIES:
        details['self_special_area'] = bool(special_area)
        details['self_permanent_ward'] = ward_label or ''
        reason = special_area_reason(special_area, ward_label)
        if reason:
            ineligible.append(reason)

    if code == 'TSKK':
        if not (details['father_permanent_address'] or details['mother_permanent_address']):
            errors['father_permanent_address'] = ['Nhập địa chỉ thường trú của cha hoặc mẹ.']
        for parent in ('father', 'mother'):
            if details[f'{parent}_special_area'] and not details[f'{parent}_permanent_address']:
                errors[f'{parent}_permanent_address'] = ['Nhập địa chỉ thường trú tương ứng.']
        if not (details['father_special_area'] or details['mother_special_area']):
            ineligible.append('cả cha và mẹ đều không thường trú tại xã, thôn đặc biệt khó khăn hoặc xã biên giới')
    return details, errors, ineligible


def ineligible_message(code, reasons):
    return f'Sinh viên không đủ điều kiện hưởng đối tượng {code} do ' + '; '.join(reasons) + '.'


def inactive_category_message(names):
    """Diện SV từng hưởng nhưng cán bộ đã tắt — không gia hạn được (Hub chặn, báo SV)."""
    return (f'Diện {", ".join(f"“{n}”" for n in names)} không còn được hưởng, vui lòng liên hệ '
            f'Phòng Công tác Sinh viên.')


def submission_kind_for(mode):
    """Loại đơn theo chế độ của diện SV chọn: diện chưa từng hưởng ('new') là nộp lần đầu,
    kể cả khi SV đang hưởng diện khác; 'confirm' / 'supplement' là gia hạn."""
    return 'first_time' if mode in (None, 'new') else 'previously_reviewed'


def details_display(code, details):
    """[(nhãn, giá trị chữ)] để hiển thị thông tin riêng (Dashboard, Hub, Excel)."""
    rows = []
    for f in CATEGORY_FIELDS.get(code, []):
        value = (details or {}).get(f['name'])
        if f['type'] == 'checkbox':
            value = 'Có' if value else 'Không'
        elif f['type'] == 'select':
            value = {o['value']: o['label'] for o in f['options']}.get(value, value)
        elif f['type'] == 'date' and value:
            parsed = parse_date(value)
            value = parsed.strftime('%d/%m/%Y') if parsed else value
        elif f['type'] == 'percent' and value not in (None, ''):
            value = f'{value}%'
        if value not in (None, ''):
            rows.append((f['label'], value))
    return rows


def documents_for_mode(required_documents, mode):
    """Giấy tờ SV phải nộp theo chế độ: 'new' → toàn bộ; 'supplement' (gia hạn có bổ sung)
    → chỉ giấy đánh dấu renewal_required (không đánh dấu giấy nào → toàn bộ);
    'confirm' → không giấy nào."""
    docs = list(required_documents or [])
    if mode == 'confirm':
        return []
    if mode == 'supplement':
        flagged = [d for d in docs if d.get('renewal_required')]
        return flagged or docs
    return docs


def document_types(required_documents):
    """doc_type hợp lệ của một diện. Diện chưa khai giấy tờ nhận một ô chung 'general'."""
    types = [d.get('doc_type') for d in required_documents or [] if d.get('doc_type')]
    return types or ['general']


def required_documents_missing(required_documents, uploaded_doc_types):
    """Nhãn các giấy tờ BẮT BUỘC mà SV chưa nộp, theo `required_documents` của diện
    ([{doc_type, label, required, has_expiry}]). Diện chưa khai giấy tờ: bắt buộc ít
    nhất một file ở ô chung 'general'."""
    uploaded = set(uploaded_doc_types)
    if not required_documents:
        return [] if 'general' in uploaded else ['Giấy tờ chứng minh thuộc diện']
    return [d.get('label') or d.get('doc_type') for d in required_documents
            if d.get('required') and d.get('doc_type') not in uploaded]


def renewal_mode(policy, last_verified, current):
    """Diện SV ĐÃ được hưởng thì ở kỳ `current` cần làm gì. `last_verified` và
    `current` là (academic_year, semester) — so theo năm học/học kỳ, KHÔNG theo id.

    'confirm'    — chỉ xác nhận gia hạn, không nộp giấy
    'supplement' — phải bổ sung giấy tờ
    """
    if policy == 'once' or last_verified >= current:
        return 'confirm'
    if policy == 'every_year':
        return 'confirm' if last_verified[0] == current[0] else 'supplement'
    return 'supplement'


def can_resubmit(status, reason_code, round_open):
    """SV được bổ sung từ Hub:
    - đơn Chờ sinh viên bổ sung (có giấy Không hợp lệ): luôn được, kể cả khi đợt đã đóng —
      giấy có thể bị phát hiện sai sau giờ đóng đợt;
    - đơn Từ chối vì lý do sửa được: chỉ khi đợt còn mở (hạn = giờ đóng đợt, như BHYT)."""
    if status == 'awaiting_supplement':
        return True
    return status == 'rejected' and reason_code in RESUBMITTABLE_REASONS and bool(round_open)
