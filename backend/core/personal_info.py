"""Trang "Thông tin cá nhân": SV xem hồ sơ và gửi yêu cầu cập nhật.

Mọi cụm sửa được đều CHỜ DUYỆT (kể cả khai lần đầu) — mỗi cụm thành một dòng
`hub_profile_change_requests` (source = thong_tin_ca_nhan). Nhân viên duyệt ở
Dashboard (students/personal_info_review.py); từ chối thì hồ sơ không đổi, SV
thấy lý do ở đây, sửa và gửi lại thành dòng mới.
"""
from django.db import transaction
from django.db.models import Count

from core import address_service, offcampus
from core import profile_changes as pc
from core.civic_rules import is_exchange
from students.models import (
    Nationality, ProfileChangeRequest, StudentBankAccount, VnEthnicity, VnProvince,
)

SOURCE = ProfileChangeRequest.SOURCE_PERSONAL_INFO

# key gửi lên từ frontend → target trong registry. Thứ tự = thứ tự trên trang.
GROUPS = [
    ("ethnicity", "student.ethnicity"),
    ("nationality", "student.nationality"),
    ("place_of_birth", "student.place_of_birth"),
    ("personal_email", "contact.personal_email"),
    ("mobile_phone", "contact.mobile_phone"),
    ("citizen_id", "student.citizen_id"),
    ("permanent_address", "address.permanent"),
    ("temporary_address", "address.temporary"),
    ("bank_account", "bank.account"),
    ("father", "family.father"),
    ("mother", "family.mother"),
    ("high_school", "school.high_school"),
]
GROUP_TARGETS = dict(GROUPS)

# Hai cụm bắt buộc: Lý lịch và Địa chỉ. Hồ sơ phải có giá trị đúng danh mục hiện hành, hoặc đang chờ duyệt,
# hoặc nằm trong lần gửi này; còn thiếu thì không gửi được mục nào khác.
REQUIRED_KEYS = ("ethnicity", "nationality", "place_of_birth", "permanent_address", "temporary_address")

# Ba cụm quan trọng (Lý lịch, Liên hệ và giấy tờ, Địa chỉ): còn thiếu mục nào thì Hub nhắc mỗi lần sinh viên vào.
# Chỉ nhắc; phần chặn gửi vẫn theo REQUIRED_KEYS.
IMPORTANT_KEYS = ("ethnicity", "nationality", "place_of_birth", "personal_email", "mobile_phone", "citizen_id",
                  "permanent_address", "temporary_address")
REMINDED_STATUS_GROUPS = ("ACTIVE", "SUSPENDED")   # đã tốt nghiệp thì không nhắc

CHOICE_MODELS = {"ethnicity": VnEthnicity, "nationality": Nationality, "place_of_birth": VnProvince}
PROVINCE_PREFIXES = ("Tỉnh ", "Thành phố ")

# Địa chỉ chưa theo danh mục 2025: đoán sẵn tỉnh / phường từ dòng cũ để điền trước vào form.
ADDRESS_TYPES = {"permanent_address": offcampus.PERMANENT, "temporary_address": offcampus.TEMPORARY}

FOREIGNER_ETHNICITY_CODE = "99"

SEX_LABELS = {"M": "Nam", "MALE": "Nam", "NAM": "Nam", "F": "Nữ", "FEMALE": "Nữ", "NU": "Nữ", "NỮ": "Nữ"}


class SubmitErrors(Exception):
    """{group_key: thông báo} — trả nguyên cho frontend hiện dưới từng cụm."""

    def __init__(self, errors):
        super().__init__("; ".join(errors.values()))
        self.errors = errors


def _sex_label(raw):
    raw = (raw or "").strip()
    return SEX_LABELS.get(raw.upper(), raw)


def _iso(dt):
    return dt.isoformat() if dt else None


def _latest_rows(student):
    """{target: dòng mới nhất của trang này} — để biết cụm đang chờ hay vừa bị từ chối."""
    latest = {}
    rows = (
        ProfileChangeRequest.objects
        .filter(student=student, source=SOURCE, target__in=GROUP_TARGETS.values())
        .order_by("-id")
    )
    for row in rows:
        latest.setdefault(row.target, row)
    return latest


def _is_pending(row):
    return row is not None and row.status == ProfileChangeRequest.STATUS_PENDING


def _bare_province(name):
    for prefix in PROVINCE_PREFIXES:
        if name.startswith(prefix):
            return name[len(prefix):]
    return name


def _standard_name(key, value):
    """Tên trong danh mục hiện hành ứng với `value`, "" nếu không có. Tỉnh chỉ đổi cấp (`Tỉnh Đồng Nai` →
    `Thành phố Đồng Nai`) vẫn là một; tỉnh đã sáp nhập (`Tỉnh Bình Định`) thì không, phải chọn lại."""
    if not value or (key == "place_of_birth" and value == pc.FOREIGN_PLACE):
        return value
    row = pc.catalog_row(CHOICE_MODELS[key], name=value)
    if row is not None:
        return row.name
    if key == "place_of_birth":
        for name in VnProvince.objects.filter(is_active=True).values_list("name", flat=True):
            if _bare_province(name) == _bare_province(value):
                return name
    return ""


def _current(student, key):
    """(giá trị trong hồ sơ, còn thiếu?, giá trị cũ ngoài danh mục)."""
    conf = pc.spec(GROUP_TARGETS[key])
    value = conf["read"](student)
    if key in CHOICE_MODELS:
        standard = _standard_name(key, value)
        return standard, not standard, "" if standard else value
    return value, bool(conf["is_blank"](value)), ""


def _effective(student, key, latest):
    """Giá trị đang chờ duyệt nếu có, không thì giá trị trong hồ sơ."""
    target = GROUP_TARGETS[key]
    row = latest.get(target)
    return row.new_value if _is_pending(row) else pc.spec(target)["read"](student)


def _important_keys(student, latest):
    """Quốc tịch nước ngoài không có CCCD nên không tính mục CCCD."""
    nationality = pc.catalog_row(Nationality, name=_effective(student, "nationality", latest))
    foreign = nationality is not None and nationality.code != pc.VIETNAM_CODE
    return [key for key in IMPORTANT_KEYS if not (foreign and key == "citizen_id")]


def missing_important(student):
    """Mục quan trọng hồ sơ còn thiếu và chưa gửi duyệt: [{key, label}], cho cửa sổ nhắc khi vào Hub.

    Không nhắc sinh viên trao đổi (mã EX)."""
    status = student.current_status
    if (status is None or status.status_group not in REMINDED_STATUS_GROUPS
            or is_exchange(student.current_student_code)):
        return []
    latest = _latest_rows(student)
    return [{"key": key, "label": pc.spec(GROUP_TARGETS[key])["label"]}
            for key in _important_keys(student, latest)
            if not _is_pending(latest.get(GROUP_TARGETS[key])) and _current(student, key)[1]]


def bank_suggestions(limit=40):
    """Tên ngân hàng đã có trong hồ sơ, phổ biến trước — gợi ý để SV gõ đúng một kiểu."""
    return list(
        StudentBankAccount.objects.exclude(bank_name="")
        .values("bank_name").annotate(n=Count("id"))
        .filter(n__gte=3).order_by("-n", "bank_name")
        .values_list("bank_name", flat=True)[:limit]
    )


def options():
    """Giá trị chọn được từ danh mục — cùng nguồn với phần kiểm tra lúc gửi."""
    return {
        "ethnicity": list(VnEthnicity.objects.filter(is_active=True)
                          .order_by("code").values_list("name", flat=True)),
        "nationality": list(Nationality.objects.filter(is_active=True)
                            .order_by("name").values("code", "name")),
        "place_of_birth": [*VnProvince.objects.filter(is_active=True)
                           .order_by("name").values_list("name", flat=True), pc.FOREIGN_PLACE],
    }


def build(student):
    latest = _latest_rows(student)
    important = _important_keys(student, latest)
    groups = []
    for key, target in GROUPS:
        conf = pc.spec(target)
        current, is_blank, legacy = _current(student, key)
        row = latest.get(target)
        pending = rejection = None
        if _is_pending(row):
            pending = {"value": pc.load_value(conf, row.new_value),
                       "submitted_at": _iso(row.created_at)}
        elif row is not None and row.status == ProfileChangeRequest.STATUS_REJECTED:
            rejection = {"value": pc.load_value(conf, row.new_value),
                         "note": row.review_note or "",
                         "reviewed_at": _iso(row.reviewed_at)}
        groups.append({
            "key": key,
            "label": conf["label"],
            "value": current,
            "is_blank": is_blank,
            "required": key in REQUIRED_KEYS,
            "important": key in important,
            "legacy": legacy,
            "pending": pending,
            "rejection": rejection,
        })
        if key in ADDRESS_TYPES and is_blank:
            groups[-1]["suggestion"] = offcampus.suggest_from_legacy(
                address_service.get_effective(student, ADDRESS_TYPES[key]))

    dept = student.current_department
    return {
        "readonly": {
            "full_name": student.full_name or "",
            "student_code": student.current_student_code or "",
            "sex": _sex_label(student.sex),
            "date_of_birth": student.date_of_birth.strftime("%d/%m/%Y") if student.date_of_birth else "",
            "department": (dept.name_vi if dept else "") or "",
            "university_email": pc.current_university_email(student),
        },
        "groups": groups,
        "bank_suggestions": bank_suggestions(),
        "options": options(),
        "hcmc_province_code": address_service.HCMC_PROVINCE_CODE,
    }


def _check_extra(key, cleaned):
    """Luật riêng của trang này, chặt hơn registry dùng chung."""
    if key == "citizen_id":
        if not cleaned.get("issue_date"):
            raise pc.ChangeError("Chưa nhập ngày cấp CCCD.")
        if not cleaned.get("issue_place"):
            raise pc.ChangeError("Chưa nhập nơi cấp CCCD.")
    if key in CHOICE_MODELS and not _standard_name(key, cleaned):
        # Registry cho gửi lại đúng giá trị đang có trong hồ sơ, kể cả tên ngoài danh mục.
        raise pc.ChangeError(f"{pc.spec(GROUP_TARGETS[key])['label']} không có trong danh mục.")


def _missing_required(student, groups, latest):
    """Các mục bắt buộc hồ sơ còn thiếu mà lần gửi này không có và cũng không đang chờ duyệt."""
    return [key for key in REQUIRED_KEYS
            if key not in groups and not _is_pending(latest.get(GROUP_TARGETS[key]))
            and _current(student, key)[1]]


def _check_ethnicity_nationality(student, cleaned, latest):
    """Dân tộc "Người nước ngoài" không đi với quốc tịch Việt Nam. Chiều ngược lại hợp lệ: người gốc
    Việt mang quốc tịch nước ngoài vẫn khai dân tộc Kinh. Trả về {group_key: lỗi}."""
    sent = [key for key in ("ethnicity", "nationality") if key in cleaned]
    if not sent:
        return {}

    def value(key):
        return cleaned[key] if key in cleaned else _effective(student, key, latest)

    ethnicity = pc.catalog_row(VnEthnicity, name=value("ethnicity"))
    nationality = pc.catalog_row(Nationality, name=value("nationality"))
    if (ethnicity and ethnicity.code == FOREIGNER_ETHNICITY_CODE
            and nationality and nationality.code == pc.VIETNAM_CODE):
        return {sent[0]: "Dân tộc “Người nước ngoài” không dùng cho quốc tịch Việt Nam."}
    return {}


def submit(student, groups):
    """`groups` = {group_key: giá trị}. Kiểm hết trước, lỗi cụm nào báo cụm đó;
    không lỗi mới ghi — tất cả trong một transaction, chung một group_key.
    Trả về số cụm đã gửi duyệt."""
    if not isinstance(groups, dict) or not groups:
        raise SubmitErrors({"_": "Chưa có thông tin nào để gửi."})

    latest = _latest_rows(student)
    errors, cleaned = {}, {}
    missing = _missing_required(student, groups, latest)
    for key, value in {**groups, **dict.fromkeys(missing)}.items():
        target = GROUP_TARGETS.get(key)
        if target is None:
            errors[key] = "Mục không hợp lệ."
            continue
        if _is_pending(latest.get(target)):
            errors[key] = "Mục này đang chờ duyệt."
            continue
        try:
            cleaned[key] = pc.spec(target)["clean"](value, student)
            _check_extra(key, cleaned[key])
        except pc.ChangeError as exc:
            errors[key] = str(exc)
    if missing:
        errors["_"] = "Mục bắt buộc còn thiếu: " + ", ".join(
            pc.spec(GROUP_TARGETS[key])["label"] for key in missing) + "."
    errors.update(_check_ethnicity_nationality(student, cleaned, latest))
    if errors:
        raise SubmitErrors(errors)

    sent = 0
    with transaction.atomic():
        group_key = pc.new_group_key()
        for key, value in groups.items():
            row, _ = pc.submit_change(student, GROUP_TARGETS[key], value, source=SOURCE,
                                      group_key=group_key, require_approval=True)
            if row is not None:
                sent += 1
    if not sent:
        raise SubmitErrors({"_": "Thông tin không thay đổi so với hồ sơ."})
    return sent
