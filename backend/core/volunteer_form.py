"""Form đăng ký sự kiện phòng CTSV — cấu trúc câu hỏi + kiểm câu trả lời.

⚠️ BẢN SAO GIỐNG HỆT: Dashboard `volunteers/form_schema.py` ⇄ Hub `core/volunteer_form.py`.
Dashboard dùng `clean_schema` (staff lưu form) + `format_answer` (xem / xuất Excel);
Hub dùng `clean_answers` (SV gửi). Sửa một bên phải chép sang bên kia.

Form lưu ở `volunteer_events.form_schema`:

    {"profile": {"fields": ["class_code", "phone", ...], "editable": ["phone"]},
     "sections": [{"id": "s_5e6f7a8b", "title": "...", "description": "...", "next": "" | "s_.." | "__submit__"}],
     "questions": [{"id": "q_1a2b3c4d", "type": "single", "title": "...", "required": true, "section": "s_5e6f7a8b",
                    "note": "...", "note_image": "volunteer_events/5/note-<uuid>.jpg",
                    "options": [{"id": "o_9f8e7d6c", "label": "..."}], "other": false,
                    "goto": {"o_9f8e7d6c": "s_.." | "__submit__" | ""}, "merge": "" | "s_.." | "__submit__", ...}]}

Phần (section) như Google Forms: mỗi phần là một trang; hết phần đi tiếp theo `next` của phần, hoặc theo `goto`
của câu rẽ nhánh (Chọn một / Thả xuống / Có–Không; tối đa MỘT câu mỗi phần; "" = theo phần). Chỉ nhảy TỚI PHÍA
SAU ⇒ không bao giờ lặp. Câu ở phần SV không đi qua: không bắt buộc, câu trả lời bị bỏ (`clean_answers`). Form cũ
chưa có "sections" = một phần ngầm định `FIRST_SECTION`.

NHÁNH TỰ HỢP LẠI (khác Google Forms — chốt 13/12/2026): các phần đích của một câu rẽ nhánh là các NHÁNH ANH EM
(nhánh i = từ đích i tới trước đích kế). "Tiếp tục" (`next` = "") ở cuối một nhánh KHÔNG đi lạc sang nhánh anh em
mà nhảy tới ĐIỂM HỢP NHÁNH = `merge` của câu rẽ nhánh ("" = tự động: phần ngay sau phần đích cuối cùng;
"__submit__" = xong nhánh thì gửi). Lồng nhau được (ngăn xếp nhánh). `next` đặt tay luôn thắng.

Câu trả lời lưu ở `volunteer_registrations.answers` THEO ID câu hỏi (cách Google Forms /
Typeform làm): đổi nhãn, đổi thứ tự, thêm câu không làm lệch dữ liệu đã có; câu bị xoá thì
câu trả lời cũ vẫn nằm đó, chỉ không hiện nữa.

    {"profile": {"phone": "...", "email": "..."},
     "q_..": "chữ" | "o_.." | ["o_..", "__other__"] | "2026-11-24" | "12.5" | [{"key", "name", "size", "mime"}],
     "q_..:other": "chữ của lựa chọn Khác",
     "q_..": "yes" | "no", "q_..:reason": "lý do khi chọn Không"}
"""
import re
import secrets
from datetime import date

QUESTION_TYPES = {
    "short_text": "Trả lời ngắn",
    "long_text": "Đoạn văn",
    "yes_no": "Có / Không",
    "single": "Chọn một",
    "multi": "Chọn nhiều",
    "dropdown": "Danh sách thả xuống",
    "date": "Ngày",
    "number": "Số",
    "file": "Tải file lên",
}
CHOICE_TYPES = ("single", "multi", "dropdown")
TEXT_FORMATS = {"text": "Chữ tự do", "email": "Email", "phone": "Số điện thoại"}
FILE_ACCEPT = {"image": "Ảnh", "pdf": "PDF", "any": "Ảnh hoặc PDF"}
OTHER = "__other__"
YES, NO = "yes", "no"
YES_NO_LABELS = {YES: "Có", NO: "Không"}
DEFAULT_REASON_LABEL = "Lý do không tham gia"

# Thông tin lấy sẵn từ hồ sơ — MSSV + họ tên luôn hiện; SV chỉ sửa được ô trong EDITABLE_PROFILE
# và giá trị sửa chỉ lưu vào câu trả lời, KHÔNG ghi ngược hồ sơ.
PROFILE_FIELDS = {
    "student_code": "MSSV",
    "full_name": "Họ và tên",
    "date_of_birth": "Ngày sinh",
    "sex": "Giới tính",
    "class_code": "Lớp",
    "department": "Khoa",
    "phone": "Số điện thoại",
    "email": "Email",
}
FIXED_PROFILE = ("student_code", "full_name")
EDITABLE_PROFILE = ("phone", "email")
DEFAULT_PROFILE = {"fields": ["class_code", "department", "phone", "email"], "editable": ["phone", "email"]}

SUBMIT = "__submit__"                     # đích "Gửi form"
BRANCH_TYPES = ("single", "dropdown", "yes_no")
FIRST_SECTION = "s_00000000"              # phần ngầm định của form chưa chia phần

MAX_QUESTIONS = 100
MAX_SECTIONS = 20
MAX_SECTION_TITLE = 200
MAX_SECTION_DESC = 2000
MAX_OPTIONS = 60
MAX_TITLE = 300
MAX_NOTE = 2000
MAX_OPTION = 200
MAX_SHORT = 500
MAX_LONG = 5000
MAX_FILES = 5
MAX_FILE_BYTES = 10 * 1024 * 1024

_ID = re.compile(r"^[qos]_[0-9a-f]{8}$")
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE = re.compile(r"^(\+?84|0)[0-9]{9,10}$")
_NUMBER = re.compile(r"^-?\d{1,12}([.,]\d{1,4})?$")


def new_id(prefix):
    return f"{prefix}_{secrets.token_hex(4)}"


def _text(value, limit):
    return re.sub(r"[ \t]+", " ", str(value or "")).strip()[:limit]


def _int(value, lo, hi, default):
    try:
        n = int(value)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, n))


def _num(value):
    s = str(value if value is not None else "").strip().replace(",", ".")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


# ── Staff lưu form ───────────────────────────────────────────────────────────

def clean_profile(raw):
    raw = raw if isinstance(raw, dict) else {}
    fields = [f for f in raw.get("fields") or [] if f in PROFILE_FIELDS and f not in FIXED_PROFILE]
    fields = list(dict.fromkeys(fields))
    editable = [f for f in raw.get("editable") or [] if f in EDITABLE_PROFILE and f in fields]
    return {"fields": fields, "editable": list(dict.fromkeys(editable))}


def clean_question(raw, used_ids):
    """Một câu hỏi → (câu hỏi đã chuẩn hoá, lỗi | None)."""
    if not isinstance(raw, dict):
        return None, "Câu hỏi không hợp lệ."
    qtype = raw.get("type")
    if qtype not in QUESTION_TYPES:
        return None, "Loại câu hỏi không hợp lệ."
    qid = raw.get("id") if isinstance(raw.get("id"), str) and _ID.match(raw.get("id")) else ""
    if not qid or qid in used_ids or not qid.startswith("q_"):
        qid = new_id("q")
    used_ids.add(qid)
    title = _text(raw.get("title"), MAX_TITLE)
    q = {
        "id": qid, "type": qtype, "title": title, "required": bool(raw.get("required")),
        "note": str(raw.get("note") or "").strip()[:MAX_NOTE],
    }
    image = str(raw.get("note_image") or "").strip()
    if image:
        q["note_image"] = image[:255]
    if not title:
        return q, "Câu hỏi chưa có nội dung."
    if qtype in CHOICE_TYPES:
        options, seen = [], set()
        for opt in raw.get("options") or []:
            label = _text(opt.get("label") if isinstance(opt, dict) else opt, MAX_OPTION)
            if not label or label.lower() in seen:
                continue
            seen.add(label.lower())
            oid = opt.get("id") if isinstance(opt, dict) else ""
            if not (isinstance(oid, str) and _ID.match(oid) and oid.startswith("o_")) or oid in used_ids:
                oid = new_id("o")
            used_ids.add(oid)
            options.append({"id": oid, "label": label})
        q["options"] = options[:MAX_OPTIONS]
        q["other"] = bool(raw.get("other")) and qtype != "dropdown"
        if not options:
            return q, f"Câu \"{title}\" chưa có lựa chọn."
        if qtype == "multi":
            q["min"] = _int(raw.get("min"), 0, len(options), 0)
            q["max"] = _int(raw.get("max"), 0, len(options), 0)
            if q["max"] and q["min"] > q["max"]:
                return q, f"Câu \"{title}\": số lựa chọn tối thiểu lớn hơn tối đa."
    elif qtype == "yes_no":
        # Hai lựa chọn cố định; chọn "Không" thì hiện ô lý do — KHÔNG bắt buộc (nhãn ô staff sửa được).
        q["reason_label"] = _text(raw.get("reason_label"), MAX_OPTION) or DEFAULT_REASON_LABEL
    elif qtype == "short_text":
        q["format"] = raw.get("format") if raw.get("format") in TEXT_FORMATS else "text"
    elif qtype == "number":
        lo, hi = _num(raw.get("min")), _num(raw.get("max"))
        q["min"], q["max"] = lo, hi
        q["integer"] = bool(raw.get("integer"))
        if lo is not None and hi is not None and lo > hi:
            return q, f"Câu \"{title}\": giá trị nhỏ nhất lớn hơn lớn nhất."
    elif qtype == "file":
        q["accept"] = raw.get("accept") if raw.get("accept") in FILE_ACCEPT else "any"
        q["max_files"] = _int(raw.get("max_files"), 1, MAX_FILES, 1)
    return q, None


def _default_section():
    return {"id": FIRST_SECTION, "title": "", "description": "", "next": ""}


def branch_keys(q):
    """Các câu trả lời có thể rẽ nhánh của câu `q` (id lựa chọn / Khác / Có–Không)."""
    if q.get("type") == "yes_no":
        return [YES, NO]
    keys = [o["id"] for o in q.get("options") or []]
    return keys + ([OTHER] if q.get("other") else [])


def clean_schema(raw):
    """Form staff gửi lên → (form đã chuẩn hoá, [lỗi]). Lỗi ⇒ không lưu."""
    raw = raw if isinstance(raw, dict) else {}
    questions, errors, used = [], [], set()

    sections = []
    raw_sections = [s for s in raw.get("sections") or [] if isinstance(s, dict)]
    if len(raw_sections) > MAX_SECTIONS:
        errors.append(f"Tối đa {MAX_SECTIONS} phần.")
    for s in raw_sections[:MAX_SECTIONS]:
        sid = s.get("id") if isinstance(s.get("id"), str) and _ID.match(s.get("id")) else ""
        if not sid.startswith("s_") or sid in used:
            sid = new_id("s")
        used.add(sid)
        sections.append({"id": sid, "title": _text(s.get("title"), MAX_SECTION_TITLE),
                         "description": str(s.get("description") or "").strip()[:MAX_SECTION_DESC],
                         "next": s.get("next") if isinstance(s.get("next"), str) else ""})
    if not sections:
        sections = [_default_section()]
    index = {s["id"]: i for i, s in enumerate(sections)}

    def target(value, from_idx, where):
        v = value if isinstance(value, str) else ""
        if v in ("", SUBMIT):
            return v
        if v not in index:
            errors.append(f"{where}: phần được chọn để đi tới không còn trong form.")
            return ""
        if index[v] <= from_idx:
            errors.append(f"{where}: chỉ đi tới được phần phía sau (tránh vòng lặp).")
            return ""
        return v

    items = raw.get("questions") or []
    if len(items) > MAX_QUESTIONS:
        errors.append(f"Tối đa {MAX_QUESTIONS} câu hỏi.")
    pairs, current = [], sections[0]["id"]
    for i, item in enumerate(items[:MAX_QUESTIONS], start=1):
        q, err = clean_question(item, used)
        if err:
            errors.append(f"Câu {i}: {err}")
        if q:
            sec = item.get("section")
            current = sec if sec in index else current      # thiếu / sai phần ⇒ theo câu đứng trước
            q["section"] = current
            pairs.append((q, item))
    pairs.sort(key=lambda p: index[p[0]["section"]])         # câu của một phần luôn liền nhau, theo thứ tự phần

    for i, s in enumerate(sections):
        s["next"] = target(s["next"], i, f"Phần {i + 1}")
    branching = {}
    for n, (q, item) in enumerate(pairs, start=1):
        questions.append(q)
        goto = item.get("goto")
        if q["type"] not in BRANCH_TYPES or not isinstance(goto, dict) or len(sections) < 2:
            continue
        sec_idx = index[q["section"]]
        if q["section"] in branching:
            errors.append(f"Câu {n}: mỗi phần chỉ một câu được rẽ nhánh theo câu trả lời "
                          f"(phần {sec_idx + 1} đã có câu {branching[q['section']]}).")
            continue
        branching[q["section"]] = n
        q["goto"] = {k: target(goto.get(k), sec_idx, f"Câu {n}") for k in branch_keys(q)}
        merge = target(item.get("merge"), sec_idx, f"Câu {n} (đi tiếp sau các nhánh)")
        last = max([index[v] for v in q["goto"].values() if v in index], default=-1)
        if merge in index and index[merge] <= last:
            errors.append(f"Câu {n}: phần đi tiếp sau các nhánh phải nằm sau mọi phần đích của câu này.")
            merge = ""
        q["merge"] = merge
    return {"profile": clean_profile(raw.get("profile")), "sections": sections, "questions": questions}, errors


def auto_approve(schema):
    """Sự kiện TỰ ĐỘNG DUYỆT? Cài ở bước Thông tin, lưu `form_schema.auto_approve` (không thêm cột). Bật ⇒ SV gửi là
    Được chọn tới khi đủ giới hạn, sau đó Danh sách chờ; SV được chọn tự hủy ⇒ người chờ lâu nhất được chọn bổ sung.
    `clean_schema` KHÔNG giữ khoá này — Dashboard `save_form` chép lại từ bản đang lưu."""
    return bool((schema or {}).get("auto_approve"))


# ── Điểm danh (check-in / check-out) ────────────────────────────────────────
# Chế độ ở `form_schema.attendance` (cài ở tab Điểm danh, như auto_approve — `save_form` chép lại). Dữ liệu điểm danh
# của từng SV ở `volunteer_registrations.answers["_attendance"]` (khoá "_" = hệ thống, không phải câu trả lời; Hub
# `submit` giữ nguyên khi SV sửa đăng ký):
#     {"token": "<ngẫu nhiên>", "in": "<iso>", "in_by": <user id>, "out": "<iso>", "out_by": <user id>}
# QR trên Hub = "IUEV|<id sự kiện>|<id đăng ký>|<token>" — token do Hub sinh (`secrets`), không suy ra được từ MSSV.
ATTENDANCE_KEY = "_attendance"
ATT_IN_OUT, ATT_IN_ONLY = "in_out", "in_only"
ATTENDANCE_MODES = {ATT_IN_OUT: "Check-in + Check-out", ATT_IN_ONLY: "Chỉ check-in"}
QR_PREFIX = "IUEV"
EVENT_SETTINGS = ("auto_approve", "attendance", "completion")   # khoá cài đặt sự kiện nằm chung form_schema


def attendance_mode(schema):
    mode = completion_of(schema).get("attendance") or (schema or {}).get("attendance")   # khoá cũ (sandbox 16/12)
    return mode if mode in ATTENDANCE_MODES else ATT_IN_OUT


def attendance_of(answers):
    att = (answers or {}).get(ATTENDANCE_KEY)
    return att if isinstance(att, dict) else {}


def attendance_done(schema, answers):
    """SV hoàn thành? Chỉ check-in: đã check-in. Check-in + Check-out: đủ cả hai."""
    att = attendance_of(answers)
    if not att.get("in"):
        return False
    return attendance_mode(schema) == ATT_IN_ONLY or bool(att.get("out"))


# ── Ghi nhận hoàn thành: Điểm danh và / hoặc Bài thu hoạch (chốt 16/12/2026) ──
# Cấu hình `form_schema.completion`:
#     {"methods": ["attendance", "report"],                   # [] = sự kiện không xét hoàn thành
#      "attendance": "in_out" | "in_only",
#      "report": {"mode": "review" | "score", "opens_at": iso, "closes_at": iso, "pass_score": 5,
#                 "instructions": "…", "questions": [câu như form + "points": 2, "correct": [...]]}}
# Bài làm `answers["_report"]`:
#     {"answers": {qid: …}, "submitted_at": iso, "state": "submitted|revise|passed|failed", "rounds": 1,
#      "scores": {qid: điểm}, "score": tổng, "note": "…", "reviewed_by": id, "reviewed_at": iso}
# Cách thứ ba "proof" (Ảnh minh chứng) — xem khối "Ảnh minh chứng" bên dưới.
# SV hoàn thành = đạt MỌI cách đã chọn. Cả hai cách ⇒ phải xong điểm danh mới làm bài (và trong giờ mở bài staff đặt).
# Nộp là khoá; staff trả "Cần sửa" ⇒ SV nộp lại. Chấm điểm: câu có `correct` TỰ chấm (đúng hết = đủ điểm, sai = 0),
# câu còn lại chấm tay; chấm đủ ⇒ Đạt khi tổng ≥ pass_score. TÍNH khi đọc ⇒ đổi cấu hình không phải sửa dữ liệu.
M_ATTENDANCE, M_REPORT, M_PROOF = "attendance", "report", "proof"
COMPLETION_METHODS = {M_ATTENDANCE: "Điểm danh", M_REPORT: "Bài thu hoạch", M_PROOF: "Ảnh minh chứng"}
REPORT_KEY = "_report"
R_REVIEW, R_SCORE = "review", "score"
REPORT_MODES = {R_REVIEW: "Duyệt Đạt / Không đạt", R_SCORE: "Chấm điểm"}
RS_SUBMITTED, RS_REVISE, RS_PASSED, RS_FAILED = "submitted", "revise", "passed", "failed"
REPORT_STATES = {RS_SUBMITTED: "Chờ duyệt", RS_REVISE: "Cần sửa", RS_PASSED: "Đạt", RS_FAILED: "Không đạt"}
AUTO_TYPES = ("single", "dropdown", "yes_no", "multi", "short_text", "number", "date")   # có thể nhập đáp án
MAX_POINTS = 100


def completion_of(schema):
    c = (schema or {}).get("completion")
    return c if isinstance(c, dict) else {}


def methods_of(schema):
    return [m for m in completion_of(schema).get("methods") or [] if m in COMPLETION_METHODS]


def report_of(schema):
    r = completion_of(schema).get("report")
    return r if isinstance(r, dict) else {}


def report_sub(answers):
    rep = (answers or {}).get(REPORT_KEY)
    return rep if isinstance(rep, dict) else {}


# ── Yêu cầu hủy sau hạn đăng ký (chốt 17/12/2026) ──
# Còn hạn đăng ký: SV tự hủy ngay trên Hub. Hết hạn đăng ký và sự kiện CHƯA bắt đầu: SV gửi "Yêu cầu hủy" (lý do bắt
# buộc), Phòng CTSV xét ở Dashboard — Chấp thuận ⇒ Đã hủy (như hủy hộ), Không chấp thuận ⇒ giữ đăng ký, ghi chú hiện cho
# SV (không gửi lại được). Sự kiện đã bắt đầu / kết thúc, SV đã check-in, đã chốt hoàn thành ⇒ không gửi yêu cầu được nữa.
# `answers["_cancel_req"]`:
#     {"state": "pending|approved|rejected|withdrawn", "reason": "…", "at": iso,
#      "note": "…", "by": <user id>, "decided_at": iso}
CANCEL_REQ_KEY = "_cancel_req"
CR_PENDING, CR_APPROVED, CR_REJECTED, CR_WITHDRAWN = "pending", "approved", "rejected", "withdrawn"
CANCEL_REQ_STATES = {CR_PENDING: "Chờ xét hủy", CR_APPROVED: "Đã chấp thuận hủy", CR_REJECTED: "Không chấp thuận hủy",
                     CR_WITHDRAWN: "Sinh viên đã rút yêu cầu"}
CANCEL_REASON_MAX = 500
PROOF_KEY = "_proof"
PROOF_EXT_KEY = "_proof_ext"            # hạn nộp minh chứng bổ sung riêng — xem khối "Ảnh minh chứng"
# Staff thêm tay vào danh sách (ca ngoài — SV không tự gửi form; chốt 23/12/2026): {"by": <user id>, "at": iso, "reason"}.
# Lý do là ghi chú NỘI BỘ — Hub không trả ra (nằm trong SYSTEM_KEYS).
MANUAL_KEY = "_added"
SYSTEM_KEYS = (ATTENDANCE_KEY, REPORT_KEY, CANCEL_REQ_KEY, PROOF_KEY, MANUAL_KEY, PROOF_EXT_KEY)


def manual_of(answers):
    m = (answers or {}).get(MANUAL_KEY)
    return m if isinstance(m, dict) else {}      # khoá "_" của hệ thống trong answers


def cancel_req_of(answers):
    req = (answers or {}).get(CANCEL_REQ_KEY)
    return req if isinstance(req, dict) else {}


def cancel_req_pending(answers):
    return cancel_req_of(answers).get("state") == CR_PENDING


def report_questions(schema):
    return [q for q in report_of(schema).get("questions") or [] if isinstance(q, dict) and q.get("id")]


def report_max(schema):
    return round(sum(float(q.get("points") or 0) for q in report_questions(schema)), 2)


def is_auto(q):
    """Câu tự chấm được: loại có đáp án và staff đã nhập đáp án."""
    return q.get("type") in AUTO_TYPES and bool(q.get("correct"))


def _dt(value):
    from datetime import datetime
    try:
        return datetime.fromisoformat(str(value)) if value else None
    except ValueError:
        return None


def clean_report(raw, old=None, locked=False):
    """Bài thu hoạch từ trình soạn → (cấu hình, [lỗi]). `locked` (đã có bài nộp): giữ nguyên câu, loại câu, lựa chọn —
    chỉ đổi chữ, ghi chú, điểm, đáp án, điểm đạt, giờ."""
    raw = raw if isinstance(raw, dict) else {}
    errors, used = [], set()
    mode = raw.get("mode") if raw.get("mode") in REPORT_MODES else R_REVIEW
    out = {"mode": mode, "instructions": str(raw.get("instructions") or "").strip()[:MAX_NOTE],
           "opens_at": raw.get("opens_at") or None, "closes_at": raw.get("closes_at") or None}
    a, b = _dt(out["opens_at"]), _dt(out["closes_at"])
    if (out["opens_at"] and not a) or (out["closes_at"] and not b):
        errors.append("Thời gian mở / đóng bài không hợp lệ.")
    elif a and b and b <= a:
        errors.append("Giờ đóng bài phải sau giờ mở bài.")
    questions = []
    items = raw.get("questions") or []
    if len(items) > MAX_QUESTIONS:
        errors.append(f"Tối đa {MAX_QUESTIONS} câu hỏi.")
    for i, item in enumerate(items[:MAX_QUESTIONS], start=1):
        q, err = clean_question(item, used)
        if err:
            errors.append(f"Câu {i}: {err}")
        if not q:
            continue
        q.pop("section", None)
        if mode == R_SCORE:
            try:
                pts = float(str(item.get("points", 1)).replace(",", "."))
            except ValueError:
                pts = -1
            if not 0 <= pts <= MAX_POINTS:
                errors.append(f"Câu {i}: điểm phải từ 0 đến {MAX_POINTS}.")
                pts = 0
            q["points"] = int(pts) if pts == int(pts) else round(pts, 2)
            correct = _clean_correct(q, item.get("correct"))
            if correct:
                q["correct"] = correct
        questions.append(q)
    if not questions:
        errors.append("Bài thu hoạch chưa có câu hỏi.")
    out["questions"] = questions
    if mode == R_SCORE:
        total = round(sum(float(q.get("points") or 0) for q in questions), 2)
        try:
            pass_score = float(str(raw.get("pass_score", "")).replace(",", "."))
        except ValueError:
            pass_score = -1
        if total <= 0:
            errors.append("Tổng điểm các câu phải lớn hơn 0.")
        elif not 0 < pass_score <= total:
            errors.append(f"Điểm đạt phải lớn hơn 0 và không quá tổng điểm ({_fmt_num(total)}).")
        out["pass_score"] = int(pass_score) if pass_score == int(pass_score) else round(pass_score, 2)
    if locked and old:
        before = {q["id"]: q for q in old.get("questions") or []}
        now = {q["id"]: q for q in questions}
        if set(before) != set(now) or any(before[k]["type"] != now[k]["type"] for k in now) or any(
                [o["id"] for o in before[k].get("options") or []] != [o["id"] for o in now[k].get("options") or []]
                for k in now):
            errors.append("Đã có sinh viên nộp bài — không thêm / xoá câu, đổi loại câu hay thêm / xoá lựa chọn được; "
                          "chỉ sửa chữ, ghi chú, điểm, đáp án.")
        if old.get("mode") != mode:
            errors.append("Đã có sinh viên nộp bài — không đổi cách đánh giá được.")
    return out, errors


def _clean_correct(q, raw):
    raw = raw if isinstance(raw, list) else ([raw] if raw not in (None, "") else [])
    t = q["type"]
    if t in ("single", "dropdown", "multi"):
        ids = {o["id"] for o in q.get("options") or []}
        got = [v for v in dict.fromkeys(str(x) for x in raw) if v in ids]
        return got[:1] if t != "multi" else got
    if t == "yes_no":
        return [v for v in raw if v in YES_NO_LABELS][:1]
    if t == "short_text":
        return [s for s in dict.fromkeys(_text(x, MAX_SHORT) for x in raw) if s][:20]
    if t == "number":
        return [str(n) for n in (_num(x) for x in raw) if n is not None][:5]
    if t == "date":
        out = []
        for x in raw:
            try:
                out.append(date.fromisoformat(str(x).strip()).isoformat())
            except ValueError:
                pass
        return out[:5]
    return []


def _norm(s):
    return re.sub(r"\s+", " ", str(s or "")).strip().lower()


def is_correct(q, value):
    c = q.get("correct") or []
    if value in (None, "", []):
        return False
    t = q["type"]
    if t == "multi":
        picked = value if isinstance(value, list) else [value]
        return set(picked) == set(c)
    if t == "short_text":
        return _norm(value) in {_norm(x) for x in c}
    if t == "number":
        n = _num(value)
        return n is not None and any(abs(n - float(x)) < 1e-9 for x in c)
    return str(value) in c


def auto_scores(schema, answers):
    """Điểm các câu tự chấm → {qid: điểm}."""
    return {q["id"]: (float(q.get("points") or 0) if is_correct(q, (answers or {}).get(q["id"])) else 0.0)
            for q in report_questions(schema) if is_auto(q)}


def report_outcome(schema, rep):
    """Bài làm → (trạng thái, tổng điểm | None, số câu chờ chấm). Chế độ Duyệt: trạng thái staff đặt.
    Chế độ Chấm điểm: còn câu chưa chấm ⇒ Chờ chấm; chấm đủ ⇒ Đạt / Không đạt theo điểm đạt (trừ khi staff trả Cần sửa)."""
    if not rep.get("submitted_at"):
        return None, None, 0
    state = rep.get("state") or RS_SUBMITTED
    cfg = report_of(schema)
    if cfg.get("mode") != R_SCORE:
        return state, None, 0
    answers = rep.get("answers") or {}
    scores = {**(rep.get("scores") or {}), **auto_scores(schema, answers)}
    qs = report_questions(schema)
    for q in qs:                                       # câu chấm tay SV bỏ trống ⇒ 0 điểm, không bắt staff chấm
        if q["id"] not in scores and _blank(answers.get(q["id"])):
            scores[q["id"]] = 0.0
    pending = sum(1 for q in qs if q["id"] not in scores)
    total = round(sum(float(scores.get(q["id"]) or 0) for q in qs), 2)
    if state == RS_REVISE:
        return state, total, pending
    if pending:
        return RS_SUBMITTED, total, pending
    return (RS_PASSED if total >= float(cfg.get("pass_score") or 0) else RS_FAILED), total, 0


def report_state_label(schema, state):
    """Nhãn trạng thái bài: chế độ Chấm điểm thì bài vừa nộp là "Chờ chấm"."""
    if state == RS_SUBMITTED and report_of(schema).get("mode") == R_SCORE:
        return "Chờ chấm"
    return REPORT_STATES.get(state, "Chưa nộp")


def report_window(schema, now):
    """→ "upcoming" | "open" | "closed" | "unset" theo giờ staff đặt (thiếu giờ mở ⇒ chưa mở)."""
    cfg = report_of(schema)
    a, b = _dt(cfg.get("opens_at")), _dt(cfg.get("closes_at"))
    if not a or not report_questions(schema):
        return "unset"
    if now < a:
        return "upcoming"
    if b and now >= b:
        return "closed"
    return "open"


# ── Ảnh minh chứng (chốt 23/12/2026) ──
# Cấu hình `form_schema.completion.proof`:
#     {"content": "nội dung — Hub hiện ngay tại khung tải ảnh", "reminder": "nhắc nhở — Hub hiện popup MỖI lần SV bấm
#      chọn ảnh", "opens_at": iso, "closes_at": iso, "max_files": 3 (giới hạn số ảnh 1–10)}
# (Bản đầu 23/12 chỉ có "note" = nhắc nhở; `proof_reminder` vẫn đọc khoá cũ.)
# Bài nộp `answers["_proof"]`:
#     {"files": [{"key", "name", "size", "mime"}], "submitted_at": iso, "state": "submitted|rejected|passed",
#      "rounds": 1, "note": "lý do từ chối", "reviewed_by": id, "reviewed_at": iso}
# SV Được chọn nộp ảnh trong giờ staff đặt (thiếu giờ mở / đóng ⇒ chưa mở). Trong giờ: còn Chờ duyệt thì thay ảnh
# được; bị Từ chối (lý do bắt buộc, gửi mail báo SV) thì nộp lại; Đạt là khoá. Hết giờ ⇒ đóng hẳn, kể cả bài bị từ
# chối — trừ SV được mở nộp bổ sung riêng (khối dưới). Không phụ thuộc điểm danh / bài thu hoạch.
PS_SUBMITTED, PS_REJECTED, PS_PASSED = "submitted", "rejected", "passed"
PROOF_STATES = {PS_SUBMITTED: "Chờ duyệt", PS_REJECTED: "Bị từ chối", PS_PASSED: "Đạt"}
PROOF_MAX_FILES, PROOF_DEFAULT_FILES = 10, 3


def proof_of(schema):
    p = completion_of(schema).get("proof")
    return p if isinstance(p, dict) else {}


def proof_sub(answers):
    sub = (answers or {}).get(PROOF_KEY)
    return sub if isinstance(sub, dict) else {}


def proof_state(answers):
    """Trạng thái minh chứng của SV (None = chưa nộp)."""
    sub = proof_sub(answers)
    if not sub.get("submitted_at"):
        return None
    return sub.get("state") if sub.get("state") in PROOF_STATES else PS_SUBMITTED


def proof_state_label(state):
    return PROOF_STATES.get(state, "Chưa nộp")


def proof_content(schema):
    return str(proof_of(schema).get("content") or "")


def proof_reminder(schema):
    cfg = proof_of(schema)
    return str(cfg.get("reminder") or cfg.get("note") or "")


def proof_max_files(schema):
    return _int(proof_of(schema).get("max_files"), 1, PROOF_MAX_FILES, PROOF_DEFAULT_FILES)


def clean_proof(raw):
    """Cài đặt ảnh minh chứng từ Dashboard → (cấu hình, [lỗi]). Bắt buộc giờ mở + giờ đóng."""
    raw = raw if isinstance(raw, dict) else {}
    out = {"content": str(raw.get("content") or "").strip()[:MAX_NOTE],
           "reminder": str(raw.get("reminder") or "").strip()[:MAX_NOTE],
           "opens_at": raw.get("opens_at") or None, "closes_at": raw.get("closes_at") or None,
           "max_files": _int(raw.get("max_files"), 1, PROOF_MAX_FILES, PROOF_DEFAULT_FILES)}
    errors = []
    a, b = _dt(out["opens_at"]), _dt(out["closes_at"])
    if not a or not b:
        errors.append("Nhập đủ giờ mở và giờ đóng nộp minh chứng.")
    elif b <= a:
        errors.append("Giờ đóng nộp minh chứng phải sau giờ mở.")
    return out, errors


def proof_window(schema, now):
    """→ "unset" | "upcoming" | "open" | "closed" theo giờ staff đặt."""
    cfg = proof_of(schema)
    a, b = _dt(cfg.get("opens_at")), _dt(cfg.get("closes_at"))
    if not a or not b:
        return "unset"
    if now < a:
        return "upcoming"
    if now >= b:
        return "closed"
    return "open"


# ── Nộp minh chứng bổ sung riêng từng SV (chốt 30/12/2026) ──
# Hết giờ nộp chung, staff mở lại cho MỘT SV tới hạn riêng — `answers["_proof_ext"]` (nằm trong SYSTEM_KEYS: Hub không
# trả ra, Hub `submit` giữ khi SV sửa đăng ký):
#     {"until": iso, "at": iso, "by": <user id>, "note": "ghi chú nội bộ", "closed_at": iso, "closed_by": id (đóng sớm)}
# Còn hạn riêng ⇒ SV nộp / thay / nộp lại như trong giờ chung (Đạt vẫn là khoá). Đóng sớm ⇒ `until` = lúc đóng.
# Kết quả ĐÃ CHỐT: SV có hạn riêng kéo dài qua lúc chốt (`until` > `finalized.at`) là NGOẠI LỆ của bản chốt — vẫn nộp
# (trong hạn riêng) và được duyệt; mỗi lần duyệt cập nhật đúng SV đó trong `done_ids` (completion.review_proof). SV
# khác vẫn khoá. Mở lại + chốt lại ⇒ bản chốt mới; ai còn hạn riêng sau lúc chốt mới vẫn là ngoại lệ.
PROOF_EXT_MAX_DAYS = 60


def proof_ext_of(answers):
    ext = (answers or {}).get(PROOF_EXT_KEY)
    return ext if isinstance(ext, dict) and _dt(ext.get("until")) else {}


def proof_ext_until(answers):
    return _dt(proof_ext_of(answers).get("until"))


def proof_ext_active(answers, now):
    """Còn hạn nộp bổ sung riêng?"""
    until = proof_ext_until(answers)
    return bool(until and now < until)


def final_exception(schema, answers):
    """Đã chốt và SV này là ngoại lệ của bản chốt (hạn nộp bổ sung riêng kéo dài qua lúc chốt)."""
    final = finalized_of(schema)
    until, at = proof_ext_until(answers), _dt((final or {}).get("at"))
    return bool(final and M_PROOF in methods_of(schema) and until and at and until > at)


def proof_open_for(schema, answers, now):
    """Giờ nộp còn mở với SV này: giờ chung đang mở hoặc còn hạn nộp bổ sung riêng (chưa xét chốt / Đạt)."""
    return proof_window(schema, now) == "open" or proof_ext_active(answers, now)


def proof_deadline(schema, answers):
    """Hạn nộp hiển thị cho SV này (iso): hạn riêng nếu muộn hơn giờ đóng chung, không thì giờ đóng chung."""
    closes, until = proof_of(schema).get("closes_at"), proof_ext_until(answers)
    b = _dt(closes)
    return until.isoformat() if until and (not b or until > b) else closes


def proof_blocker(schema, answers, now):
    """Vì sao SV chưa nộp / sửa minh chứng được (None = được). Gọi cho SV Được chọn."""
    if M_PROOF not in methods_of(schema):
        return "Sự kiện không xét ảnh minh chứng."
    if finalized_of(schema) and not final_exception(schema, answers):
        return "Kết quả hoàn thành của sự kiện đã chốt."
    if proof_state(answers) == PS_PASSED:
        return "Minh chứng đã được duyệt."
    if proof_ext_active(answers, now):
        return None
    win = proof_window(schema, now)
    if win == "unset":
        return "Chưa mở nộp minh chứng."
    if win == "upcoming":
        return "Chưa tới giờ nộp minh chứng."
    if win == "closed":
        return "Đã hết thời gian nộp minh chứng."
    return None


def finalized_of(schema):
    """Kết quả đã CHỐT? → {"at": iso, "by": id, "done_ids": [id đăng ký hoàn thành]} hoặc None.
    Đã chốt ⇒ danh sách hoàn thành lấy từ ảnh chụp này (đổi cài đặt / dữ liệu không làm đổi), và mọi thao tác làm đổi
    kết quả bị khoá (cài đặt, điểm danh, đề, chấm, SV nộp bài) cho tới khi staff "Mở lại" — trừ minh chứng của SV được
    mở nộp bổ sung riêng sau lúc chốt (`final_exception`)."""
    f = completion_of(schema).get("finalized")
    return f if isinstance(f, dict) and isinstance(f.get("done_ids"), list) else None


def completion_status(schema, answers, approved=True, reg_id=None):
    """Kết luận một SV: {"methods", "attendance": bool | None, "report" / "proof": trạng thái | None, "done", "final"}.
    `approved` = đăng ký đang Được chọn — bị hủy / loại sau đó thì không còn tính hoàn thành (dữ liệu vẫn giữ).
    Đã chốt (và biết `reg_id`) ⇒ `done` theo danh sách đã chốt."""
    methods = methods_of(schema)
    att = attendance_done(schema, answers) if M_ATTENDANCE in methods else None
    rep = report_outcome(schema, report_sub(answers))[0] if M_REPORT in methods else None
    proof = proof_state(answers) if M_PROOF in methods else None
    done = (approved and bool(methods) and (att is not False) and (M_REPORT not in methods or rep == RS_PASSED)
            and (M_PROOF not in methods or proof == PS_PASSED))
    final = finalized_of(schema)
    if final is not None and reg_id is not None:
        done = reg_id in set(final["done_ids"])
    return {"methods": methods, "attendance": att, "report": rep, "proof": proof, "done": done,
            "final": final is not None}


def report_blocker(schema, answers, now):
    """Vì sao SV chưa làm bài được (None = làm được). Gọi cho SV Được chọn."""
    if M_REPORT not in methods_of(schema):
        return "Sự kiện không có bài thu hoạch."
    if finalized_of(schema):
        return "Kết quả hoàn thành của sự kiện đã chốt."
    rep = report_sub(answers)
    state = report_outcome(schema, rep)[0]
    if state and state != RS_REVISE:
        return "Bài đã nộp."
    if M_ATTENDANCE in methods_of(schema) and not attendance_done(schema, answers):
        return ("Hoàn thành check-in để làm bài." if attendance_mode(schema) == ATT_IN_ONLY
                else "Hoàn thành check-in và check-out để làm bài.")
    win = report_window(schema, now)
    if win == "unset":
        return "Bài thu hoạch chưa mở."
    if win == "upcoming":
        return "Chưa tới giờ mở bài."
    if win == "closed" and state != RS_REVISE:      # staff trả "Cần sửa" ⇒ nộp lại được cả khi đã quá hạn
        return "Đã hết hạn nộp bài."
    return None


def qr_payload(event_id, reg_id, token):
    return f"{QR_PREFIX}|{event_id}|{reg_id}|{token}"


def parse_qr(text):
    """Chuỗi quét được → (id sự kiện, id đăng ký, token) hoặc None nếu không phải QR điểm danh sự kiện."""
    parts = str(text or "").strip().split("|")
    if len(parts) != 4 or parts[0] != QR_PREFIX or not parts[1].isdigit() or not parts[2].isdigit() or not parts[3]:
        return None
    return int(parts[1]), int(parts[2]), parts[3]


def questions_of(schema):
    return [q for q in (schema or {}).get("questions") or [] if isinstance(q, dict) and q.get("id")]


def sections_of(schema):
    secs = [s for s in (schema or {}).get("sections") or [] if isinstance(s, dict) and s.get("id")]
    return secs or [_default_section()]


def layout(schema):
    """[(phần, [câu hỏi])] theo thứ tự. Câu thiếu / sai phần ⇒ thuộc phần của câu đứng trước (form cũ: phần 1)."""
    secs = sections_of(schema)
    groups = {s["id"]: [] for s in secs}
    current = secs[0]["id"]
    for q in questions_of(schema):
        if q.get("section") in groups:
            current = q["section"]
        groups[current].append(q)
    return [(s, groups[s["id"]]) for s in secs]


def normalize(schema):
    """Form để hiển thị / soạn: luôn có "sections", mỗi câu có "section" đúng."""
    sections, questions = [], []
    for s, qs in layout(schema):
        sections.append({"id": s["id"], "title": s.get("title") or "", "description": s.get("description") or "",
                         "next": s.get("next") or ""})
        questions += [{**q, "section": s["id"]} for q in qs]
    return {"profile": profile_of(schema), "sections": sections, "questions": questions}


def _branch_q(qs):
    return next((q for q in qs if isinstance(q.get("goto"), dict) and q.get("type") in BRANCH_TYPES), None)


def flow_step(parts, i, stack, value):
    """Một bước đi: đang ở phần `i`, ngăn xếp nhánh `stack`, câu trả lời của câu rẽ nhánh trong phần = `value`
    → (phần kế, ngăn xếp mới). Phần kế = len(parts) ⇒ gửi form. Mỗi mục ngăn xếp = (đích các nhánh, điểm hợp
    nhánh, nhánh đang đi). Cùng thuật toán: Hub `sectionPath` (components/volunteer.tsx), trình soạn (form.html)."""
    n = len(parts)
    index = {s["id"]: k for k, (s, _) in enumerate(parts)}

    def to_idx(t):
        if t == SUBMIT:
            return n
        j = index.get(t) if t else None
        return j if j is not None and j > i else None

    def cont(nxt, st):
        st = list(st)
        while st and nxt < n:
            targets, merge, chosen = st[-1]
            if nxt >= merge:                                     # đã tới / qua điểm hợp nhánh
                st.pop()
            elif nxt in targets and nxt != chosen:               # sắp lạc sang nhánh anh em ⇒ nhảy tới điểm hợp
                nxt = merge
                st.pop()
            else:
                break
        return nxt, st

    s, qs = parts[i]
    explicit = to_idx(s.get("next") or "")
    base = (explicit, list(stack)) if explicit is not None else cont(i + 1, stack)
    bq = _branch_q(qs)
    if bq is None:
        return base

    def dest(t):
        j = to_idx(t)
        return (j, list(stack)) if j is not None else base

    keys = branch_keys(bq)
    if isinstance(value, list):                                   # đọc mềm: câu từng là "Chọn nhiều"
        value = value[0] if value else ""
    chosen = dest(bq["goto"].get(value) or "") if isinstance(value, str) and value in keys else base
    targets = {dest(bq["goto"].get(k) or "")[0] for k in keys} | {base[0]}
    targets = {t for t in targets if t < n}
    m = to_idx(bq.get("merge") or "")
    merge = m if m is not None else (max(targets) + 1 if targets else n)
    j, st = chosen
    if j < n and targets:
        st = st + [(frozenset(t for t in targets if t < merge), merge, j)]
    return j, st


def section_path(schema, answers):
    """Id các phần SV đi qua theo `answers`, theo thứ tự. Chỉ nhảy tới phía sau ⇒ luôn dừng."""
    parts = layout(schema)
    answers = answers or {}
    path, stack, i = [], [], 0
    while i < len(parts):
        s, qs = parts[i]
        path.append(s["id"])
        bq = _branch_q(qs)
        i, stack = flow_step(parts, i, stack, answers.get(bq["id"]) if bq else None)
    return path


def path_question_ids(schema, answers):
    """Id các câu nằm trên đường đi của `answers` — câu ngoài đường đi = "không áp dụng"."""
    on = set(section_path(schema, answers))
    return {q["id"] for s, qs in layout(schema) if s["id"] in on for q in qs}


def profile_of(schema):
    if not schema or "profile" not in schema:
        return dict(DEFAULT_PROFILE)
    return clean_profile(schema.get("profile"))


# ── SV gửi câu trả lời ───────────────────────────────────────────────────────

def _blank(value):
    return value is None or value == "" or value == []


def clean_answer(q, value, other_text=""):
    """Một câu trả lời → (giá trị lưu, lỗi | None). File kiểm riêng ở Hub (`files` đã lưu).

    `other_text`: chữ lựa chọn "Khác" (chọn một / nhiều); lý do khi chọn "Không" (Có / Không) xử lý ở `clean_answers`."""
    qtype = q.get("type")
    required = q.get("required")
    if qtype == "yes_no":
        v = str(value or "").strip()
        if not v:
            return "", "Vui lòng chọn Có hoặc Không." if required else None
        if v not in YES_NO_LABELS:
            return "", "Lựa chọn không hợp lệ."
        return v, None
    if qtype == "file":
        files = value if isinstance(value, list) else []
        if required and not files:
            return files, "Vui lòng tải file lên."
        if len(files) > q.get("max_files", 1):
            return files, f"Tối đa {q.get('max_files', 1)} file."
        return files, None
    if qtype in ("short_text", "long_text"):
        limit = MAX_SHORT if qtype == "short_text" else MAX_LONG
        text = str(value or "").strip()
        if qtype == "short_text":
            text = re.sub(r"\s+", " ", text)
        if len(text) > limit:
            return text[:limit], f"Tối đa {limit} ký tự."
        if not text:
            return "", "Vui lòng trả lời câu hỏi này." if required else None
        fmt = q.get("format")
        if fmt == "email" and not _EMAIL.match(text):
            return text, "Email không hợp lệ."
        if fmt == "phone":
            digits = re.sub(r"[\s.\-]", "", text)
            if not _PHONE.match(digits):
                return text, "Số điện thoại không hợp lệ."
            text = digits
        return text, None
    if qtype in ("single", "dropdown"):
        ids = {o["id"] for o in q.get("options") or []}
        v = str(value or "").strip()
        if not v:
            return "", "Vui lòng chọn một lựa chọn." if required else None
        if v == OTHER and q.get("other"):
            if not str(other_text or "").strip():
                return v, "Vui lòng ghi rõ lựa chọn Khác."
            return v, None
        if v not in ids:
            return "", "Lựa chọn không hợp lệ."
        return v, None
    if qtype == "multi":
        ids = [o["id"] for o in q.get("options") or []]
        picked = value if isinstance(value, list) else ([value] if value else [])
        allowed = set(ids) | ({OTHER} if q.get("other") else set())
        picked = [v for v in dict.fromkeys(str(x) for x in picked) if v in allowed]
        if not picked:
            return [], "Vui lòng chọn ít nhất một lựa chọn." if required else None
        if OTHER in picked and not str(other_text or "").strip():
            return picked, "Vui lòng ghi rõ lựa chọn Khác."
        lo, hi = q.get("min") or 0, q.get("max") or 0
        if lo and len(picked) < lo:
            return picked, f"Chọn ít nhất {lo} lựa chọn."
        if hi and len(picked) > hi:
            return picked, f"Chọn tối đa {hi} lựa chọn."
        return picked, None
    if qtype == "date":
        v = str(value or "").strip()
        if not v:
            return "", "Vui lòng chọn ngày." if required else None
        try:
            return date.fromisoformat(v).isoformat(), None
        except ValueError:
            return "", "Ngày không hợp lệ."
    if qtype == "number":
        v = str(value if value is not None else "").strip().replace(",", ".")
        if not v:
            return "", "Vui lòng nhập số." if required else None
        if not _NUMBER.match(v):
            return v, "Vui lòng nhập một số."
        n = float(v)
        if q.get("integer") and n != int(n):
            return v, "Vui lòng nhập số nguyên."
        if q.get("min") is not None and n < q["min"]:
            return v, f"Giá trị nhỏ nhất là {_fmt_num(q['min'])}."
        if q.get("max") is not None and n > q["max"]:
            return v, f"Giá trị lớn nhất là {_fmt_num(q['max'])}."
        return v, None
    return None, "Loại câu hỏi không hợp lệ."


def clean_profile_answers(schema, data, defaults):
    """Ô hồ sơ staff cho SV sửa (SĐT / email) → (giá trị lưu, lỗi theo ô). Ô chỉ xem không lưu."""
    profile = profile_of(schema)
    data = data if isinstance(data, dict) else {}
    out, errors = {}, {}
    for f in profile["editable"]:
        v = str((data.get(f) if f in data else defaults.get(f)) or "").strip()
        if f == "phone":
            v = re.sub(r"[\s.\-]", "", v)
            if not v:
                errors[f] = "Vui lòng nhập số điện thoại."
            elif not _PHONE.match(v):
                errors[f] = "Số điện thoại không hợp lệ."
        elif f == "email":
            v = v.lower()
            if not v:
                errors[f] = "Vui lòng nhập email."
            elif not _EMAIL.match(v):
                errors[f] = "Email không hợp lệ."
        out[f] = v[:255]
    return out, errors


def clean_answers(schema, data, files):
    """Toàn bộ câu trả lời (trừ ô hồ sơ) → (answers, lỗi theo id câu hỏi).

    `data`: {id: giá trị, "id:other": chữ}; `files`: {id: [meta file đã lưu]}.
    Chỉ kiểm + giữ câu thuộc các phần SV đi qua (theo câu trả lời rẽ nhánh đã kiểm)."""
    data = data if isinstance(data, dict) else {}
    answers, errors = {}, {}
    checked = []
    for q in questions_of(schema):
        qid = q["id"]
        other = data.get(f"{qid}:reason" if q["type"] == "yes_no" else f"{qid}:other", "")
        value = files.get(qid, []) if q["type"] == "file" else data.get(qid)
        checked.append((q, other, *clean_answer(q, value, other)))
    on_path = path_question_ids(schema, {q["id"]: cleaned for q, _, cleaned, _ in checked})
    for q, other, cleaned, err in checked:
        qid = q["id"]
        if qid not in on_path:
            continue
        if err:
            errors[qid] = err
        if not _blank(cleaned):
            answers[qid] = cleaned
            if q["type"] in ("single", "multi") and OTHER in (cleaned if isinstance(cleaned, list) else [cleaned]):
                answers[f"{qid}:other"] = str(other).strip()[:MAX_SHORT]
            if q["type"] == "yes_no" and cleaned == NO and str(other).strip():
                answers[f"{qid}:reason"] = str(other).strip()[:MAX_LONG]
    return answers, errors


# ── Đổi loại câu hỏi đã có câu trả lời ───────────────────────────────────────
# Chỉ các cặp KHÔNG mất dữ liệu; Dashboard chuyển câu trả lời cũ khi lưu form (volunteers/services.py).
LOSSLESS_CONVERSIONS = {
    "single": ("multi", "dropdown"),       # → dropdown: chặn nếu có người chọn "Khác"
    "dropdown": ("single", "multi"),
    "yes_no": ("single",),                 # cần 2 lựa chọn đúng chữ "Có" / "Không"
    "short_text": ("long_text",),
}


# ── Hiển thị ─────────────────────────────────────────────────────────────────

def _fmt_num(n):
    return str(int(n)) if float(n) == int(n) else str(n)


def format_answer(q, answers):
    """Câu trả lời của một câu hỏi → chuỗi đọc được (xem chi tiết, xuất Excel)."""
    value = (answers or {}).get(q["id"])
    if _blank(value):
        return ""
    labels = {o["id"]: o["label"] for o in q.get("options") or []}
    other = (answers or {}).get(f"{q['id']}:other", "")
    qtype = q.get("type")
    if qtype == "yes_no":
        reason = (answers or {}).get(f"{q['id']}:reason", "")
        return f"Không — {reason}" if value == NO and reason else YES_NO_LABELS.get(value, str(value))
    if qtype in ("single", "dropdown"):
        if isinstance(value, list):                     # đọc mềm: câu từng là "Chọn nhiều"
            value = value[0] if value else ""
        text = f"Khác: {other}" if value == OTHER else labels.get(value, "(lựa chọn đã xoá)")
        reason = (answers or {}).get(f"{q['id']}:reason", "")   # câu từng là "Có / Không"
        return f"{text} — {reason}" if reason else text
    if qtype == "multi":
        picked = value if isinstance(value, list) else [value]   # đọc mềm: câu từng là "Chọn một"
        return "; ".join(f"Khác: {other}" if v == OTHER else labels.get(v, "(lựa chọn đã xoá)")
                         for v in picked)
    if qtype == "date":
        try:
            return date.fromisoformat(value).strftime("%d/%m/%Y")
        except ValueError:
            return str(value)
    if qtype == "file":
        return "; ".join(f.get("name", "") for f in value if isinstance(f, dict))
    return str(value)
