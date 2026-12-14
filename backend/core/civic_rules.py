"""Luật Sinh hoạt công dân (SHCD): hệ của SV, các đợt bắt buộc, đối tượng theo bộ lọc.

BẢN SONG SINH — giống hệt `hub_iuoss/backend/core/civic_rules.py` (Hub có test so nội dung).
Không import Django: chỉ nhận giá trị thuần, hai app tự đọc hồ sơ rồi gọi vào đây.
Nghiệp vụ: dashboard_iuoss/docs/CIVIC_ACTIVITIES.md.

Luật lấy từ công thức file "Tình trạng SHCD toàn trường" (21/10/2026) của Phòng CTSV:
- Hệ suy từ mã ngành chi tiết (`students.detailed_major_code`): IU… → IU; AD… → LK-4; WE… có số n ở cuối →
  LK-n; còn lại → LK-2. Mã không theo luật tiền tố khai ở TRACK_OVERRIDES.
- Đợt bắt buộc theo hệ × khóa (năm vào học). Một nhóm nhiều loại = chỉ cần MỘT loại trong nhóm
  (vd LK-2 khóa 2025: Đầu khóa + Giữa khóa 1 hoặc 2). Quy chế đổi ⇒ THÊM mốc khóa, không sửa mốc cũ.
- Không bắt buộc thứ tự: chưa có Đầu khóa vẫn được học Giữa / Cuối khóa nếu đang thiếu.
- SV trao đổi (MSSV dạng BA26EX023) không phải học SHCD ⇒ "Không áp dụng" (người dùng chốt 09/12/2026).
"""
import re

DK, GK1, GK2, CK = "DK", "GK1", "GK2", "CK"
COMPONENTS = (DK, GK1, GK2, CK)
COMPONENT_LABELS = {DK: "Đầu khóa", GK1: "Giữa khóa 1", GK2: "Giữa khóa 2", CK: "Cuối khóa"}

IU, LK2, LK3, LK4 = "IU", "LK-2", "LK-3", "LK-4"
TRACKS = (IU, LK2, LK3, LK4)
TRACK_LABELS = {IU: "IU", LK2: "Liên kết 2+2", LK3: "Liên kết 3+1", LK4: "Liên kết 4+0"}
UNKNOWN_TRACK = "UNKNOWN"

# Mã ngành chi tiết không theo luật tiền tố → hệ. Chờ Phòng CTSV xác nhận (UHBA, SYBA, NSBA, WEBA…).
TRACK_OVERRIDES = {}

_ALL4 = ((DK,), (GK1,), (GK2,), (CK,))
# hệ → [(từ khóa, nhóm bắt buộc)], mốc tăng dần; khóa SV dùng mốc lớn nhất ≤ khóa.
REQUIREMENTS = {
    IU: ((0, _ALL4),),
    LK2: ((0, ((DK,),)),
          (2025, ((DK,), (GK1, GK2)))),
    LK3: ((0, ((DK,),)),
          (2024, ((DK,), (GK1, GK2))),
          (2025, ((DK,), (GK1, GK2), (CK,)))),
    LK4: ((0, ((DK,),)),
          (2023, ((DK,), (CK,))),
          (2024, ((DK,), (GK1, GK2), (CK,))),
          (2025, _ALL4)),
}

RESULT_DONE, RESULT_MISSING = "done", "missing"
RESULT_UNKNOWN, RESULT_NA = "unknown", "not_applicable"
RESULT_LABELS = {
    RESULT_DONE: "Hoàn thành chương trình", RESULT_MISSING: "Chưa hoàn thành",
    RESULT_UNKNOWN: "Chưa xác định hệ", RESULT_NA: "Không áp dụng",
}

BACHELOR = "BACHELOR"
# MSSV SV trao đổi: <2–4 chữ><2 số khóa>EX<số> (BA26EX023, BABA10EX01). Dùng cả ở SQL (`__regex`) nên chỉ cú pháp chung.
EXCHANGE_CODE_RE = r"^[A-Z]{2,4}[0-9]{2}EX[0-9]+$"


def is_exchange(student_code):
    return bool(re.match(EXCHANGE_CODE_RE, (student_code or "").strip().upper()))


def track_for(detailed_major_code):
    """Hệ SHCD từ mã ngành chi tiết; None nếu chưa có mã."""
    code = (detailed_major_code or "").strip().upper()
    if not code:
        return None
    if code in TRACK_OVERRIDES:
        return TRACK_OVERRIDES[code]
    prefix = code[:2]
    if prefix == "IU":
        return IU
    if prefix == "AD":
        return LK4
    if prefix == "WE" and code[-1] in "234":
        return "LK-" + code[-1]
    return LK2


def required_groups(track, entry_year):
    """Các nhóm bắt buộc (tuple các tuple loại); None nếu không xác định được."""
    steps = REQUIREMENTS.get(track)
    if not steps or not entry_year:
        return None
    groups = None
    for since, g in steps:
        if entry_year >= since:
            groups = g
    return groups


def group_label(group):
    if group == (GK1, GK2):
        return "Giữa khóa 1 hoặc 2"
    return " hoặc ".join(COMPONENT_LABELS[c] for c in group)


def requirement_text(groups):
    """'04 đợt: Đầu khóa · Giữa khóa 1 · Giữa khóa 2 · Cuối khóa'."""
    if not groups:
        return ""
    return f"{len(groups):02d} đợt: " + " · ".join(group_label(g) for g in groups)


def evaluate(degree_code, detailed_major_code, entry_year, done, student_code=None):
    """Tình trạng SHCD của một SV. Bậc khác đại học hoặc SV trao đổi (`student_code`) ⇒ Không áp dụng.

    `done`: tập loại đã hoàn thành. Trả dict: track, groups, requirement, met (từng nhóm đã đạt chưa),
    missing (loại còn được học — mọi loại thuộc nhóm chưa đạt), missing_count (số nhóm chưa đạt), result.
    """
    done = set(done or ())
    out = {"track": None, "groups": (), "requirement": "", "met": (), "missing": (), "missing_count": 0}
    if degree_code != BACHELOR or is_exchange(student_code):
        out["result"] = RESULT_NA
        return out
    track = track_for(detailed_major_code)
    groups = required_groups(track, entry_year) if track else None
    out["track"] = track
    if not groups:
        out["result"] = RESULT_UNKNOWN
        return out
    met = tuple(any(c in done for c in g) for g in groups)
    missing = tuple(c for g, ok in zip(groups, met) if not ok for c in g)
    out.update(groups=groups, requirement=requirement_text(groups), met=met, missing=missing,
               missing_count=sum(1 for ok in met if not ok),
               result=RESULT_DONE if all(met) else RESULT_MISSING)
    return out


# ── Đối tượng theo bộ lọc ───────────────────────────────────────────────────
# filter = {"status_groups": [...], "years": [...], "department_ids": [...], "tracks": [...]}; khóa trống = mọi giá trị.
# Luôn chỉ SV bậc đại học.
#
# Chế độ Theo bộ lọc chia NHÓM ĐĂNG KÝ (`civic_sessions.audience_filter`):
#   {"groups": [{"id": "g_…", "label": "Nhóm 1", <4 khóa lọc>, "opens_at": iso, "closes_at": iso, "capacity": 120|null,
#               "slot_ids": ["s_…"], "new_only": false}]}
# Mỗi nhóm có thời gian đăng ký / hủy + số lượng + buổi / ca được chọn riêng (`slot_ids` trống = mọi buổi,
# `group_slot_ids`); các nhóm KHÔNG được trùng SV (kiểm theo tiêu chí, `groups_overlap`). `new_only` (đợt đăng ký bổ
# sung): trong thời gian của nhóm chỉ SV chưa đăng ký / đã hủy được đăng ký, SV đang có đăng ký không hủy / đổi buổi được.
# SV thuộc nhóm nào lưu ở `civic_participants.progress.group` lúc đăng ký. Danh sách bổ sung dùng thời gian chung của đợt.
# Bộ lọc kiểu cũ (một bộ lọc, chưa có "groups") = một nhóm `LEGACY_GROUP` dùng thời gian chung, không giới hạn số lượng.

FILTER_KEYS = ("status_groups", "years", "department_ids", "tracks")


def clean_filter(raw):
    raw = raw or {}
    out = {}
    for key in FILTER_KEYS:
        values = raw.get(key) or []
        if key in ("years", "department_ids"):
            values = sorted({int(v) for v in values if str(v).strip().lstrip("-").isdigit()})
        else:
            values = sorted({str(v).strip() for v in values if str(v).strip()})
        out[key] = values
    return out


def matches_filter(flt, degree_code, status_group, entry_year, department_id, track):
    if degree_code != BACHELOR:
        return False
    flt = flt or {}
    checks = (
        ("status_groups", status_group), ("years", entry_year),
        ("department_ids", department_id), ("tracks", track or UNKNOWN_TRACK),
    )
    return all(not flt.get(key) or value in flt[key] for key, value in checks)


LEGACY_GROUP = "g_all"
MAX_GROUPS = 20


def audience_groups(audience_filter):
    """Các nhóm đăng ký của chế độ Theo bộ lọc (xem chú thích đầu mục)."""
    af = audience_filter or {}
    if "groups" in af:
        return [dict(g) for g in af.get("groups") or []]
    flt = clean_filter(af)
    if not any(flt.values()):
        return []
    return [{"id": LEGACY_GROUP, "label": "", **flt, "opens_at": None, "closes_at": None, "capacity": None}]


def group_by_id(audience_filter, gid):
    return next((g for g in audience_groups(audience_filter) if g["id"] == gid), None) if gid else None


def group_for(audience_filter, degree_code, status_group, entry_year, department_id, track):
    """Nhóm SV thuộc về (các nhóm không trùng nhau ⇒ tối đa một), None nếu không thuộc nhóm nào."""
    return next((g for g in audience_groups(audience_filter)
                 if matches_filter(g, degree_code, status_group, entry_year, department_id, track)), None)


def group_slot_ids(group, slots):
    """Buổi / ca SV của nhóm được chọn khi tự đăng ký / đổi buổi: `slot_ids` của nhóm (bỏ buổi đã xoá), để trống = mọi
    buổi. Không có nhóm (danh sách bổ sung, staff thêm ngoài nhóm) ⇒ mọi buổi. Bản đối ứng: hub core/civic_rules.py."""
    ids = [s["id"] for s in slots or []]
    chosen = [i for i in (group or {}).get("slot_ids") or [] if i in ids]
    return chosen or ids


def groups_overlap(a, b):
    """Hai nhóm CÓ THỂ cùng chứa một SV: mọi tiêu chí đều giao nhau (để trống = mọi giá trị).

    Xét theo tiêu chí chứ không theo dữ liệu hiện tại ⇒ SV nhập sau / đổi khoa cũng không rơi vào hai nhóm."""
    for key in FILTER_KEYS:
        va, vb = a.get(key) or [], b.get(key) or []
        if va and vb and not set(va) & set(vb):
            return False
    return True


def _as_dt(value):
    from datetime import datetime
    if not value:
        return None
    return value if isinstance(value, datetime) else datetime.fromisoformat(str(value))


def window_state(opens_at, closes_at, now):
    """unset | upcoming | open | closed — mốc là datetime có múi giờ hoặc chuỗi ISO có múi giờ."""
    opens, closes = _as_dt(opens_at), _as_dt(closes_at)
    if not opens or not closes:
        return "unset"
    if now < opens:
        return "upcoming"
    if now >= closes:
        return "closed"
    return "open"


def combined_state(states):
    """Trạng thái chung của đợt từ trạng thái các khung giờ: có khung đang mở ⇒ open, rồi upcoming, closed, unset."""
    states = set(states)
    for st in ("open", "upcoming", "closed"):
        if st in states:
            return st
    return "unset"
