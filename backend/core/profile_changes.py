"""
Registry field hồ sơ mà sinh viên được đề xuất sửa từ Hub — PHÍA GỬI.

Phần duyệt (approve/reject) nằm ở Dashboard: `students/profile_changes.py`.
Bản này cố ý chỉ có chiều gửi, Hub không được tự duyệt bất cứ thứ gì.

Ba field hiện tại (CCCD, email cá nhân, SĐT) KHÔNG cần duyệt: SV sửa là ghi thẳng.
Bản ghi trong hub_profile_change_requests khi đó đóng vai trò NHẬT KÝ — lưu
old_value → new_value cho mọi lần sửa, vì Hub không ghi AuditLog nên đó là dấu
vết duy nhất. Cơ chế duyệt (approval=True) vẫn còn cho field thêm sau này.

⚠️ Luật validate phải khớp bản Dashboard. Sửa một bên thì sửa luôn bên kia.
"""

import json
import re
import uuid
from datetime import date, datetime

from django.db import transaction
from django.utils import timezone

from core import address_service, address_validators, cccd_rules
from students.models import (
    Nationality, ProfileChangeRequest, StudentAddress, StudentBankAccount, StudentContactPoint,
    StudentFamilyMember, StudentHighSchool, StudentIdentityDocument, VnEthnicity, VnProvince,
)

CCCD_RE = re.compile(r"^\d{12}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[a-zA-Z]{2,}$")
PHONE_RE = re.compile(r"^0(3|5|7|8|9)\d{8}$")

SCHOOL_EMAIL_DOMAINS = ("student.hcmiu.edu.vn", "hcmiu.edu.vn")


class ChangeError(ValueError):
    """Lỗi hiển thị thẳng cho sinh viên."""


# ── Đọc giá trị hiện tại ──────────────────────────────────────────────────────

def _cccd_row(student):
    return (
        StudentIdentityDocument.objects
        .filter(student=student, document_type=StudentIdentityDocument.TYPE_CCCD,
                is_current=True)
        .order_by("-id").first()
    )


def _fmt_date(value):
    return value.strftime("%d/%m/%Y") if value else ""


def _parse_date(text, label):
    text = (text or "").strip()
    if not text:
        return None
    try:
        return datetime.strptime(text, "%d/%m/%Y").date()
    except ValueError:
        raise ChangeError(f"{label} phải theo dạng dd/mm/yyyy.")


def _current_cccd(student):
    """CCCD là target CÓ CẤU TRÚC: số thẻ + nơi cấp + ngày cấp nằm chung một
    dòng nên phải đi cùng nhau, tách thành 3 target riêng sẽ sinh 3 dòng lịch sử
    cho một lần sửa."""
    doc = _cccd_row(student)
    if doc is None:
        return {"number": "", "issue_place": "", "issue_date": ""}
    return {
        "number": (doc.document_number or "").strip(),
        "issue_place": (doc.issue_place or "").strip(),
        "issue_date": _fmt_date(doc.issue_date),
    }


def _current_contact(student, contact_type):
    row = (
        StudentContactPoint.objects
        .filter(student=student, contact_type=contact_type, is_current=True)
        .order_by("-id").first()
    )
    return (row.contact_value or "").strip() if row else ""


def current_university_email(student):
    """Email trường cấp — chỉ để hiển thị, SV không sửa được."""
    return _current_contact(student, StudentContactPoint.TYPE_UNIVERSITY_EMAIL)


# ── Chuẩn hóa + kiểm tra ──────────────────────────────────────────────────────

def _clean_cccd(value, student):
    """value là dict {number, issue_place, issue_date} — trả về dict đã chuẩn hóa."""
    if not isinstance(value, dict):
        value = {"number": value}

    text = re.sub(r"[\s.\-]", "", (value.get("number") or "").strip())
    if not CCCD_RE.match(text):
        raise ChangeError("Số CCCD phải gồm đúng 12 chữ số.")
    clash = (
        StudentIdentityDocument.objects
        .filter(document_type=StudentIdentityDocument.TYPE_CCCD, document_number=text)
        .exclude(student=student).order_by().exists()
    )
    if clash:
        # Không nói trùng với ai — tránh dò dữ liệu sinh viên khác.
        raise ChangeError(
            "Số CCCD này đã tồn tại trong hệ thống. Vui lòng kiểm tra lại "
            "hoặc liên hệ phòng CTSV."
        )

    place = " ".join((value.get("issue_place") or "").split())
    if len(place) > 255:
        raise ChangeError("Nơi cấp quá dài (tối đa 255 ký tự).")
    issued = _parse_date(value.get("issue_date"), "Ngày cấp")

    # Luật `cccd_rules` chỉ áp cho giá trị SV nhập MỚI — dữ liệu cũ giữ nguyên
    # không được chặn SV gửi. Cùng module với luồng giấy xác nhận: đừng đẻ ra cách
    # hiểu thứ hai cho cùng một cột.
    current = _current_cccd(student)
    try:
        if text != current["number"]:
            cccd_rules.check_number(text)
        if issued and _fmt_date(issued) != current["issue_date"]:
            cccd_rules.check_issue_date(issued)
    except ValueError as exc:
        raise ChangeError(str(exc))

    return {"number": text, "issue_place": place, "issue_date": _fmt_date(issued)}


def _clean_personal_email(value, student):
    text = (value or "").strip().lower()
    if not EMAIL_RE.match(text):
        raise ChangeError("Email không hợp lệ.")
    if text.rsplit("@", 1)[-1] in SCHOOL_EMAIL_DOMAINS:
        raise ChangeError(
            "Đây là email do trường cấp. Vui lòng nhập email cá nhân (Gmail, Outlook…)."
        )
    if len(text) > 255:
        raise ChangeError("Email quá dài (tối đa 255 ký tự).")
    return text


def clean_phone(value, student=None):
    text = re.sub(r"[\s.\-()]", "", (value or "").strip())
    if text.startswith("+84"):
        text = "0" + text[3:]
    elif text.startswith("84") and len(text) == 11:
        text = "0" + text[2:]
    if not PHONE_RE.match(text):
        raise ChangeError(
            "Số điện thoại không hợp lệ — cần 10 chữ số, bắt đầu bằng "
            "03, 05, 07, 08 hoặc 09."
        )
    return text


def current_mobile_phone(student):
    """Số di động đang dùng, đưa về dạng 10 chữ số; giá trị lưu không đúng khuôn ⇒ trả nguyên văn."""
    raw = _current_contact(student, StudentContactPoint.TYPE_MOBILE_PHONE)
    try:
        return clean_phone(raw, student)
    except ChangeError:
        return raw


# ── Ghi vào hồ sơ gốc (chỉ dùng cho trường hợp ghi thẳng) ─────────────────────

def _apply_cccd(student, value):
    """CCCD đổi thì GHI DÒNG MỚI và hạ dòng cũ xuống is_current=False.

    Không sửa đè: số CCCD cũ là giấy tờ đã từng dùng để cấp giấy xác nhận, phải
    tra lại được. Cùng quy ước con trỏ is_current của địa chỉ và thẻ BHYT.
    ⚠️ Logic này khai ở CẢ HAI repo — sửa một bên phải sửa bên kia.
    """
    olds = list(
        StudentIdentityDocument.objects
        .select_for_update()
        .filter(student=student, document_type=StudentIdentityDocument.TYPE_CCCD,
                is_current=True)
        .order_by("-id")
    )
    for row in olds:
        row.is_current = False
        row.save(update_fields=["is_current"])

    return StudentIdentityDocument.objects.create(
        student=student,
        document_type=StudentIdentityDocument.TYPE_CCCD,
        document_number=value["number"],
        issue_place=value.get("issue_place") or None,
        issue_date=_parse_date(value.get("issue_date"), "Ngày cấp"),
        is_current=True,
    )


@transaction.atomic
def set_contact(student, contact_type, value, *, is_primary=None, on_date=None):
    """ĐƯỜNG GHI DUY NHẤT cho `student_contact_points`.

    ⚠️ BẢN SAO — hàm này có ở cả hai repo, sửa một bên phải sửa luôn bên kia:
         dashboard_iuoss/students/profile_changes.py
         hub_iuoss/backend/core/profile_changes.py

    Đổi giá trị thì GHI DÒNG MỚI và hạ dòng cũ xuống `is_current=False`, y hệt
    quy ước con trỏ đang dùng cho CCCD (`_apply_cccd`), địa chỉ và thẻ BHYT.

    Trước 17/09/2026 cả hai đường ghi đều **sửa đè tại chỗ**, nên email/SĐT cũ
    mất sạch — dù bảng đã có sẵn đủ ba cột
    `is_current`/`effective_from`/`effective_to`.

    - Gửi lại đúng giá trị đang có ⇒ không đẻ dòng lịch sử rác.
    - Xoá trắng ⇒ **hạ dòng cũ, KHÔNG xoá cứng**; trả về None.
    - `is_primary=None` ⇒ giữ nguyên cờ của dòng cũ (mặc định False nếu chưa có).
    """
    today = on_date or timezone.localdate()
    value = (value or "").strip()

    olds = list(
        StudentContactPoint.objects
        .select_for_update()
        .filter(student=student, contact_type=contact_type, is_current=True)
        .order_by("-id")
    )

    if len(olds) == 1 and (olds[0].contact_value or "").strip() == value and value:
        return olds[0]

    if is_primary is None:
        is_primary = olds[0].is_primary if olds else False

    for row in olds:
        row.is_current = False
        row.effective_to = today
        row.save(update_fields=["is_current", "effective_to", "updated_at"])

    if not value:
        return None

    return StudentContactPoint.objects.create(
        student=student,
        contact_type=contact_type,
        contact_value=value,
        normalized_contact_value=value.lower(),
        is_primary=is_primary,
        is_current=True,
        effective_from=today,
    )


def _apply_contact(student, contact_type, value):
    return set_contact(student, contact_type, value)


# `approval` = True thì phải chờ nhân viên duyệt; False thì ghi thẳng và bản ghi
# chỉ còn vai trò NHẬT KÝ. Ba field hiện tại đều không cần duyệt (chốt
# 2026-08-04); cơ chế duyệt giữ nguyên cho field thêm sau này.
CHANGE_TARGETS = {
    "student.citizen_id": {
        "label": "Số CCCD",
        "approval": False,
        "shape": "json",       # {number, issue_place, issue_date}
        "read": _current_cccd,
        "clean": _clean_cccd,
        "apply": _apply_cccd,
        # CMND 9 số cũ cũng tính là "chưa có CCCD" — cùng cách hiểu với
        # validate_citizen_id trong core/documents.py.
        "is_blank": lambda current: not CCCD_RE.match((current or {}).get("number") or ""),
    },
    "contact.personal_email": {
        "label": "Email cá nhân",
        "approval": False,
        "read": lambda s: _current_contact(s, StudentContactPoint.TYPE_PERSONAL_EMAIL),
        "clean": _clean_personal_email,
        "apply": lambda s, v: _apply_contact(s, StudentContactPoint.TYPE_PERSONAL_EMAIL, v),
        "is_blank": lambda current: not (current or "").strip(),
    },
    "contact.mobile_phone": {
        "label": "Số điện thoại",
        "approval": False,
        "read": lambda s: _current_contact(s, StudentContactPoint.TYPE_MOBILE_PHONE),
        "clean": clean_phone,
        "apply": lambda s, v: _apply_contact(s, StudentContactPoint.TYPE_MOBILE_PHONE, v),
        "is_blank": lambda current: not (current or "").strip(),
    },
}


# ── Trang "Thông tin cá nhân" (Hub) ──────────────────────────────────────────
#
# Mọi cụm trên trang này đều CHỜ DUYỆT, kể cả khai lần đầu (người dùng chốt
# 06/10/2026) — trang gọi `submit_change(..., require_approval=True)`. Ba target
# ở CHANGE_TARGETS dùng chung với luồng ngoại trú / khám sức khỏe / giấy tờ, các
# luồng đó vẫn ghi thẳng như cũ. Các target dưới đây CHỈ trang này gửi.
#
# ⚠️ Bản song sinh của Dashboard (students/profile_changes.py) — read/clean phải
# giống hệt. Bên này KHÔNG có apply: Hub chỉ gửi, nhân viên duyệt bên Dashboard.

BANK_ACCOUNT_RE = re.compile(r"^\d{6,20}$")

PARENT_LABELS = {
    StudentFamilyMember.REL_FATHER: "cha",
    StudentFamilyMember.REL_MOTHER: "mẹ",
}


def _clip(text, limit, label):
    text = " ".join((text or "").split())
    if len(text) > limit:
        raise ChangeError(f"{label} quá dài (tối đa {limit} ký tự).")
    return text


def _require_dict(value, label):
    if not isinstance(value, dict):
        raise ChangeError(f"Dữ liệu {label} không hợp lệ.")
    return value


def _current_bank(student):
    row = (
        StudentBankAccount.objects
        .filter(student=student, is_current=True)
        .order_by("-updated_at", "-id").first()
    )
    if row is None:
        return {"bank_name": "", "account_number": "", "branch_address": ""}
    return {
        "bank_name": (row.bank_name or "").strip(),
        "account_number": (row.account_number or "").strip(),
        "branch_address": (row.branch_address or "").strip(),
    }


def _clean_bank(value, student):
    value = _require_dict(value, "tài khoản ngân hàng")
    name = _clip(value.get("bank_name"), 255, "Tên ngân hàng")
    number = re.sub(r"[\s.\-]", "", value.get("account_number") or "")
    branch = _clip(value.get("branch_address"), 500, "Chi nhánh")
    if not name:
        raise ChangeError("Chưa nhập tên ngân hàng.")
    if not BANK_ACCOUNT_RE.match(number):
        raise ChangeError("Số tài khoản chỉ gồm chữ số, dài 6–20 ký tự.")
    return {"bank_name": name, "account_number": number, "branch_address": branch}


PARENT_STATUSES = ("", "DECEASED", "NONE")   # "" = còn sống (NULL trong DB)


def _parent_status(value):
    """Đọc tình trạng từ payload. Payload cũ (trước khi có 2 loại) dùng `orphan`
    true/false — coi như "Đã mất" để dòng chờ duyệt cũ vẫn duyệt được."""
    status = (value.get("status") or "").strip().upper()
    if not status and value.get("orphan") is True:
        status = "DECEASED"
    return status


def _parent_row(student, relationship):
    return (
        StudentFamilyMember.objects
        .filter(student=student, relationship=relationship)
        .order_by("-id").first()
    )


def _current_parent(student, relationship):
    row = _parent_row(student, relationship)
    return {
        "status": ((row.parent_status if row else "") or ""),
        "full_name": ((row.full_name if row else "") or "").strip(),
        "phone": ((row.phone if row else "") or "").strip(),
        "email": ((row.email if row else "") or "").strip(),
        "occupation": ((row.occupation if row else "") or "").strip(),
    }


def _clean_parent(value, student, relationship):
    """`status`: "" = còn sống (bắt buộc họ tên, SĐT, nghề nghiệp) · "DECEASED" =
    đã mất (chỉ giữ họ tên nếu có) · "NONE" = không có (xoá hết). Hai trường hợp
    sau SĐT/email/nghề nghiệp bị xoá vì không còn dùng để liên hệ."""
    label = PARENT_LABELS[relationship]
    value = _require_dict(value, f"thông tin {label}")
    status = _parent_status(value)
    if status not in PARENT_STATUSES:
        raise ChangeError(f"Tình trạng của {label} không hợp lệ.")
    full_name = _clip(value.get("full_name"), 255, f"Họ tên {label}")
    if status == "NONE":
        return {"status": "NONE", "full_name": "", "phone": "", "email": "", "occupation": ""}
    if status == "DECEASED":
        return {"status": "DECEASED", "full_name": full_name, "phone": "", "email": "", "occupation": ""}

    if not full_name:
        raise ChangeError(f"Chưa nhập họ tên {label}.")
    try:
        phone = clean_phone(value.get("phone"), student)
    except ChangeError:
        raise ChangeError(
            f"Số điện thoại của {label} không hợp lệ — cần 10 chữ số, bắt đầu bằng "
            "03, 05, 07, 08 hoặc 09."
        )
    email = (value.get("email") or "").strip().lower()
    if email and (not EMAIL_RE.match(email) or len(email) > 255):
        raise ChangeError(f"Email của {label} không hợp lệ.")
    occupation = _clip(value.get("occupation"), 255, f"Nghề nghiệp của {label}")
    if not occupation:
        raise ChangeError(f"Chưa nhập nghề nghiệp của {label}.")
    return {"status": "", "full_name": full_name, "phone": phone,
            "email": email, "occupation": occupation}


def _current_high_school(student):
    row = StudentHighSchool.objects.filter(student=student).first()
    return {
        "province": ((row.province if row else "") or "").strip(),
        "school_name": ((row.school_name if row else "") or "").strip(),
    }


def _clean_high_school(value, student):
    value = _require_dict(value, "trường THPT")
    province = _clip(value.get("province"), 255, "Tỉnh/thành")
    school = _clip(value.get("school_name"), 255, "Tên trường")
    if not province:
        raise ChangeError("Chưa chọn tỉnh/thành của trường THPT.")
    if not school:
        raise ChangeError("Chưa nhập tên trường THPT.")
    return {"province": province, "school_name": school}


# ── Dân tộc, quốc tịch, nơi sinh ─────────────────────────────────────────────
# Giá trị gửi / so sánh là TÊN theo danh mục, không phải chữ thô trong hồ sơ (`01_Kinh`,
# `Viet nam`): cùng một dân tộc / quốc tịch viết khác kiểu thì không tính là thay đổi.

FOREIGN_PLACE = "Nước ngoài"            # `vn_provinces` chỉ có tỉnh/thành trong nước
PLACEHOLDERS = ("#N/A", "(Không)")      # ô rỗng của file Excel cũ, coi như chưa có


def _profile_text(value):
    text = " ".join((value or "").split())
    return "" if text in PLACEHOLDERS else text


def catalog_row(model, *, name="", code=""):
    """Tra theo TÊN trước, mã chỉ là dự phòng: từng có dòng mang mã sai (`55_Người nước
    ngoài` trong khi 55 là "Ca dong"), tra theo mã trước sẽ đổi nhầm dân tộc."""
    rows = model.objects.filter(is_active=True)
    return ((rows.filter(name=name).first() if name else None)
            or (rows.filter(code=code).first() if code else None))


def ethnicity_name(raw):
    """`students.ethnicity` (`01_Kinh`) → tên trong danh mục `vn_ethnicities` (`Kinh`)."""
    raw = _profile_text(raw)
    head, _, tail = raw.partition("_")
    row = catalog_row(VnEthnicity, name=tail or raw, code=head if head.isdigit() else "")
    return row.name if row else (tail or raw)


def _current_ethnicity(student):
    return ethnicity_name(student.ethnicity)


def _current_nationality(student):
    raw = _profile_text(student.nationality)
    row = catalog_row(Nationality, name=raw, code=student.nationality_code or "") if raw else None
    return row.name if row else raw


def _current_place_of_birth(student):
    """Giữ nguyên tên tỉnh trước sáp nhập (`Tỉnh Bình Định`) — đúng với giấy khai sinh."""
    return _profile_text(student.place_of_birth)


def _clean_choice(value, current, model, label):
    name = " ".join(value.split()) if isinstance(value, str) else ""
    if not name:
        raise ChangeError(f"Chưa chọn {label}.")
    if name == current:
        return name
    row = catalog_row(model, name=name)
    if row is None:
        raise ChangeError(f"{label.capitalize()} không có trong danh mục.")
    return row.name


def _clean_ethnicity(value, student):
    return _clean_choice(value, _current_ethnicity(student), VnEthnicity, "dân tộc")


def _clean_nationality(value, student):
    return _clean_choice(value, _current_nationality(student), Nationality, "quốc tịch")


def _clean_place_of_birth(value, student):
    if isinstance(value, str) and value.strip() == FOREIGN_PLACE:
        return FOREIGN_PLACE
    return _clean_choice(value, _current_place_of_birth(student), VnProvince, "nơi sinh")


# ── Địa chỉ thường trú, tạm trú ──────────────────────────────────────────────
# Giá trị luôn đủ các khóa ADDRESS_FIELDS, đúng thứ tự này: lúc duyệt so nguyên chuỗi JSON.
# `kind` rỗng = chưa có địa chỉ theo danh mục 2025; `legacy` khi đó là chữ của dòng cũ.

VIETNAM_CODE = "VN"
ADDRESS_FIELDS = ("kind", "street", "ward_code", "ward", "province_code", "province",
                  "country", "legacy")
IN_VIETNAM, ABROAD = "vn", "abroad"                          # thường trú
IN_HCMC, OUTSIDE_HCMC, NO_TEMPORARY = "hcmc", "other", "none"   # tạm trú

ADDRESS_KIND_LABELS = {
    IN_VIETNAM: "Tại Việt Nam",
    ABROAD: "Ở nước ngoài",
    IN_HCMC: "Tại TP. Hồ Chí Minh",
    OUTSIDE_HCMC: "Ngoài TP. Hồ Chí Minh",
    NO_TEMPORARY: "Không có tạm trú",
}


def _address_value(**fields):
    return {name: (fields.get(name) or "").strip() for name in ADDRESS_FIELDS}


def _current_address(student, address_type):
    row = address_service.get_effective(student, address_type)
    if row is None:
        return _address_value()
    permanent = address_type in address_service.PERMANENT_TYPES
    if not permanent and address_service.is_declared_empty(row):
        return _address_value(kind=NO_TEMPORARY)
    if permanent and address_service.is_abroad(row):
        return _address_value(kind=ABROAD, street=row.full_address, country=row.province)
    if row.province_code and row.ward_code and (row.full_address or "").strip():
        if permanent:
            kind = IN_VIETNAM
        else:
            kind = (IN_HCMC if row.province_code == address_service.HCMC_PROVINCE_CODE
                    else OUTSIDE_HCMC)
        return _address_value(kind=kind, street=row.full_address, ward_code=row.ward_code,
                              ward=row.ward, province_code=row.province_code, province=row.province)
    return _address_value(legacy=address_service.format_address(row))


def _clean_address(value, student, address_type, kinds, label):
    value = _require_dict({} if value is None else value, label)

    def text(key):
        return value[key].strip() if isinstance(value.get(key), str) else ""

    kind = text("kind")
    if kind not in kinds:
        raise ChangeError(f"Chưa khai {label}.")
    if kind == NO_TEMPORARY:
        return _address_value(kind=kind)
    try:
        if kind == ABROAD:
            country = catalog_row(Nationality, name=text("country"))
            if country is None or country.code == VIETNAM_CODE:
                raise ChangeError("Chưa chọn quốc gia.")
            cleaned = _address_value(kind=kind, country=country.name,
                                     street=address_validators.clean_foreign_street(text("street")))
        else:
            # "Tại TP.HCM": ép mã tỉnh ở đây, không tin giá trị trình duyệt gửi.
            province_code = (address_service.HCMC_PROVINCE_CODE if kind == IN_HCMC
                             else text("province_code"))
            if kind == OUTSIDE_HCMC and province_code == address_service.HCMC_PROVINCE_CODE:
                raise ChangeError("Tạm trú ngoài TP. Hồ Chí Minh thì chọn tỉnh/thành khác.")
            province, ward = address_service.resolve_location(province_code, text("ward_code"))
            cleaned = _address_value(
                kind=kind, ward_code=ward.code, ward=ward.name,
                province_code=province.code, province=province.name,
                street=address_validators.clean_street(
                    text("street"), province_name=province.name, ward_name=ward.name),
            )
    except (address_service.AddressError, address_validators.StreetError) as exc:
        raise ChangeError(str(exc))

    # Tên phường/tỉnh trong hồ sơ là bản chụp lúc ghi, có thể khác cách viết của danh mục hiện nay.
    current = _current_address(student, address_type)
    same = all(cleaned[key] == current[key]
               for key in ("kind", "street", "ward_code", "province_code", "country"))
    return current if same else cleaned


def _describe_bank(v):
    parts = [v.get("bank_name") or "", v.get("account_number") or ""]
    if v.get("branch_address"):
        parts.append("chi nhánh: " + v["branch_address"])
    return " · ".join(p for p in parts if p)


PARENT_STATUS_LABELS = {"DECEASED": "Đã mất", "NONE": "Không có"}


def _describe_parent(v):
    status = _parent_status(v)
    if status:
        return PARENT_STATUS_LABELS[status] + (f" · {v['full_name']}" if v.get("full_name") else "")
    parts = [v.get("full_name"), v.get("phone"), v.get("email"), v.get("occupation")]
    return " · ".join(p for p in parts if p)


def _describe_high_school(v):
    return " · ".join(p for p in (v.get("school_name"), v.get("province")) if p)


def _describe_address(v):
    if v.get("kind") == NO_TEMPORARY:
        return ADDRESS_KIND_LABELS[NO_TEMPORARY]
    return ", ".join(p for p in (v.get("street"), v.get("ward"), v.get("province"),
                                 v.get("country"), v.get("legacy")) if p)


def _address_target(address_type, kinds, label):
    return {
        "label": label,
        "shape": "json",       # ADDRESS_FIELDS
        "approval": True,
        "read": lambda s: _current_address(s, address_type),
        "clean": lambda v, s: _clean_address(v, s, address_type, kinds, label[0].lower() + label[1:]),
        "is_blank": lambda c: not (c or {}).get("kind"),
        "describe": _describe_address,
    }


def _parent_target(relationship, label):
    return {
        "label": label,
        "shape": "json",
        "approval": True,
        "read": lambda s: _current_parent(s, relationship),
        "clean": lambda v, s: _clean_parent(v, s, relationship),
        "is_blank": lambda c: not (c or {}).get("status") and not (c or {}).get("full_name"),
        "describe": _describe_parent,
    }


PERSONAL_TARGETS = {
    # Bắt buộc trên trang (`personal_info.REQUIRED_KEYS`), như hai cụm địa chỉ bên dưới.
    "student.ethnicity": {
        "label": "Dân tộc",
        "shape": "scalar",
        "approval": True,
        "read": _current_ethnicity,
        "clean": _clean_ethnicity,
        "is_blank": lambda current: not current,
    },
    "student.nationality": {
        "label": "Quốc tịch",
        "shape": "scalar",
        "approval": True,
        "read": _current_nationality,
        "clean": _clean_nationality,
        "is_blank": lambda current: not current,
    },
    "student.place_of_birth": {
        "label": "Nơi sinh",
        "shape": "scalar",
        "approval": True,
        "read": _current_place_of_birth,
        "clean": _clean_place_of_birth,
        "is_blank": lambda current: not current,
    },
    # Hai cụm bắt buộc; duyệt đủ cả hai thì tính là đã khai địa chỉ (TARGET_DECLARED).
    "address.permanent": _address_target(StudentAddress.TYPE_CURRENT_STD, (IN_VIETNAM, ABROAD),
                                         "Địa chỉ thường trú"),
    "address.temporary": _address_target(StudentAddress.TYPE_TEMPORARY_STD,
                                         (IN_HCMC, OUTSIDE_HCMC, NO_TEMPORARY), "Địa chỉ tạm trú"),
    "bank.account": {
        "label": "Tài khoản ngân hàng",
        "shape": "json",       # {bank_name, account_number, branch_address}
        "approval": True,
        "read": _current_bank,
        "clean": _clean_bank,
        "is_blank": lambda c: not (c or {}).get("account_number"),
        "describe": _describe_bank,
    },
    # {status, full_name, phone, email, occupation} — tất cả ở student_family_members
    # (status = cột parent_status); duyệt xong suy lại students.orphan_status.
    "family.father": _parent_target(StudentFamilyMember.REL_FATHER, "Thông tin cha"),
    "family.mother": _parent_target(StudentFamilyMember.REL_MOTHER, "Thông tin mẹ"),
    "school.high_school": {
        "label": "Trường THPT",
        "shape": "json",       # {province, school_name}
        "approval": True,
        "read": _current_high_school,
        "clean": _clean_high_school,
        "is_blank": lambda c: not (c or {}).get("school_name"),
        "describe": _describe_high_school,
    },
}

ALL_TARGETS = {**CHANGE_TARGETS, **PERSONAL_TARGETS}
ADDRESS_TARGETS = ("address.permanent", "address.temporary")


# Vé khai lại địa chỉ, nhân viên cấp cho toàn trường khi mở một vòng khai mới. Không phải
# một đề xuất sửa field nên KHÔNG nằm trong CHANGE_TARGETS — sinh viên không tự tạo được.
#   status='approved'  = vé còn hiệu lực
#   status='cancelled' = vé đã dùng (SV khai lại xong)
TARGET_REOPEN = "declaration.offcampus"


def active_reopen(student):
    return (
        ProfileChangeRequest.objects
        .filter(student=student, target=TARGET_REOPEN,
                status=ProfileChangeRequest.STATUS_APPROVED)
        .order_by("-id").first()
    )


def consume_reopen(student):
    """Đánh dấu vé đã dùng sau khi SV khai lại thành công."""
    return (
        ProfileChangeRequest.objects
        .filter(student=student, target=TARGET_REOPEN,
                status=ProfileChangeRequest.STATUS_APPROVED)
        .update(status=ProfileChangeRequest.STATUS_CANCELLED)
    )


def cancel_pending_addresses(student):
    """SV vừa khai thẳng địa chỉ (Khám sức khỏe): địa chỉ gửi duyệt trước đó hết ý nghĩa."""
    return (
        ProfileChangeRequest.objects
        .filter(student=student, target__in=ADDRESS_TARGETS,
                status=ProfileChangeRequest.STATUS_PENDING)
        .update(status=ProfileChangeRequest.STATUS_CANCELLED)
    )


def spec(target):
    try:
        return ALL_TARGETS[target]
    except KeyError:
        raise ChangeError(f"Không hỗ trợ sửa trường «{target}».")


def new_group_key():
    return uuid.uuid4().hex


def dump_value(conf, value):
    """Giá trị -> TEXT để lưu. Target có cấu trúc thì serialize JSON; đây là lý
    do cột old_value/new_value là TEXT chứ không phải VARCHAR."""
    if conf.get("shape") == "json":
        return json.dumps(value, ensure_ascii=False)
    return value


def load_value(conf, raw):
    """TEXT trong DB -> giá trị. Dùng khi đọc lại nhật ký để hiển thị."""
    if conf.get("shape") != "json":
        return raw or ""
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        # Dòng nhật ký ghi trước khi target chuyển sang dạng có cấu trúc:
        # giá trị là chuỗi trần. Coi như chỉ có số thẻ, đừng để mất dữ liệu cũ.
        return {"number": raw}
    return parsed if isinstance(parsed, dict) else {"number": raw}


@transaction.atomic
def cccd_missing(student):
    """Hồ sơ chưa có CCCD 12 số (CMND 9 số cũ cũng tính là chưa có)."""
    conf = spec("student.citizen_id")
    return conf["is_blank"](conf["read"](student))


def submit_change(student, target, value, *, source, group_key=None,
                  require_approval=False):
    """Trả về (ProfileChangeRequest, applied_ngay) hoặc (None, False) nếu không đổi.

    `require_approval=True` (trang "Thông tin cá nhân") ⇒ LUÔN chờ duyệt, kể cả
    target vốn ghi thẳng và kể cả khi hồ sơ đang trống.
    """
    conf = spec(target)
    current = conf["read"](student)
    cleaned = conf["clean"](value, student)

    if cleaned == current:
        return None, False

    old_raw = dump_value(conf, current) if current else None
    new_raw = dump_value(conf, cleaned)

    direct = not conf.get("approval", True) or conf["is_blank"](current)
    if direct and not require_approval:
        conf["apply"](student, cleaned)
        return ProfileChangeRequest.objects.create(
            student=student, target=target, old_value=old_raw,
            new_value=new_raw, source=source, group_key=group_key,
            status=ProfileChangeRequest.STATUS_APPROVED,
            reviewed_at=timezone.now(),   # reviewed_by_id để trống = hệ thống tự duyệt
        ), True

    # Mỗi field chỉ được có một yêu cầu chờ duyệt — giữ bằng code vì MySQL
    # không có partial unique index.
    pending = (
        ProfileChangeRequest.objects
        .select_for_update()
        .filter(student=student, target=target,
                status=ProfileChangeRequest.STATUS_PENDING)
        .order_by("-id").first()
    )
    if pending:
        pending.new_value = new_raw
        pending.old_value = old_raw
        pending.group_key = group_key or pending.group_key
        pending.save(update_fields=["new_value", "old_value", "group_key", "updated_at"])
        return pending, False

    return ProfileChangeRequest.objects.create(
        student=student, target=target, old_value=old_raw,
        new_value=new_raw, source=source, group_key=group_key,
        status=ProfileChangeRequest.STATUS_PENDING,
    ), False


def pending_map(student):
    rows = ProfileChangeRequest.objects.filter(
        student=student, status=ProfileChangeRequest.STATUS_PENDING
    ).order_by("-id")
    return {r.target: r for r in rows}


def read_profile(student):
    """Giá trị hiện tại + yêu cầu đang chờ, cho phần 'thông tin cá nhân'.

    `value` của target vô hướng là chuỗi; của target có cấu trúc là dict —
    frontend đọc theo `shape`.
    """
    pending = pending_map(student)
    out = {}
    for target, conf in CHANGE_TARGETS.items():
        req = pending.get(target)
        out[target] = {
            "label": conf["label"],
            "shape": conf.get("shape", "scalar"),
            "value": conf["read"](student),
            "editable": True,
            "pending_value": load_value(conf, req.new_value) if req else None,
        }
    return out


# ── Dấu mốc "sinh viên đã hoàn tất khai báo ngoại trú" ────────────────────────
#
# ⚠️ BẢN SAO — sửa ở đây phải sửa luôn dashboard_iuoss/students/profile_changes.py
#
# ĐỪNG suy "đã khai" từ `student_addresses.effective_from`. Cột đó nghĩa là
# "địa chỉ đã chuẩn hoá theo cơ cấu 2025", KHÔNG phải "sinh viên đã khai" —
# `freshmen_import_service` bên Dashboard cũng đặt nó, lấy từ cột "Ngày hoàn
# tất" của file tuyển sinh. Đo trên prod 17/09/2026: 203 SV trông như đã khai,
# thật ra chỉ 18; 185 SV K26 chưa từng mở form vẫn bị KHOÁ.
#
# Cũng không suy được từ trạng thái bảng địa chỉ: 2.951 SV chưa có dòng CURRENT
# nào, khai lần đầu sẽ không để lại dòng lịch sử nào để mà nhận ra.
#
# "Đã khai" là một SỰ KIỆN ⇒ ghi lại đúng lúc nó xảy ra, một dòng ở đây.
# `new_value` giữ ngày khai dạng ISO (không đọc `created_at` vì auto_now_add,
# không đặt lại được khi cần vá dữ liệu cũ).
TARGET_DECLARED = "declaration.offcampus_done"


def mark_declared(student, *, on_date=None, group_key=None, source=None):
    """Ghi dấu mốc SV vừa hoàn tất một lần khai báo ngoại trú."""
    on_date = on_date or timezone.localdate()
    return ProfileChangeRequest.objects.create(
        student=student,
        target=TARGET_DECLARED,
        old_value="",
        new_value=on_date.isoformat(),
        source=source or ProfileChangeRequest.SOURCE_OFFCAMPUS,
        group_key=group_key,
        status=ProfileChangeRequest.STATUS_APPROVED,
    )


def declared_rows(student):
    """Các lần khai của một SV, mới nhất trước."""
    return (
        ProfileChangeRequest.objects
        .filter(student=student, target=TARGET_DECLARED)
        .order_by("-id")
    )


def has_declared(student):
    """SV đã tự khai ngoại trú lần nào chưa."""
    return declared_rows(student).exists()


def declared_on(student):
    """Ngày khai gần nhất (date) hoặc None."""
    row = declared_rows(student).first()
    if row is None:
        return None
    try:
        return datetime.strptime(row.new_value, "%Y-%m-%d").date()
    except (ValueError, TypeError):
        return row.created_at.date() if row.created_at else None
