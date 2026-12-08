"""Cách ghi nhận hoàn thành một đợt SHCD: điểm danh · bài quiz · minh chứng — luật chung hai app.

BẢN SONG SINH — giống hệt `hub_iuoss/backend/core/civic_completion.py` (Hub có test so nội dung). Không import Django.
Nghiệp vụ: dashboard_iuoss/docs/CIVIC_ACTIVITIES.md.

Cấu hình đợt (`civic_sessions.completion`):
    {"methods": ["attendance", "quiz", "evidence"],              # chọn 0–3; trống = staff tự đánh dấu
     "quiz": {"max_score": 10, "pass_score": 5, "opens_at": iso, "closes_at": iso, "questions": [câu…]},
     "evidence": {"instructions": "…", "accept": "any|image|pdf", "max_files": 3, "opens_at": iso, "closes_at": iso}}

Câu hỏi quiz — cùng 8 loại với form Sự kiện CTV (`volunteers/form_schema.py`), BỎ "Tải file lên":
    {"id": "q_…", "type": "short_text|long_text|yes_no|single|multi|dropdown|date|number", "title": "…",
     "required": true, "note": "…", "note_image": "civic/<đợt>/note-<uuid>.jpg", "points": 2,
     "options": [{"id": "o_…", "label": "…"}],                    # single / multi / dropdown
     "min": 1, "max": 2, "integer": true,                          # multi: số lựa chọn · number: khoảng giá trị
     "correct": [...]}                                             # đáp án (xem bên dưới)

`correct` theo loại: single / dropdown = [id lựa chọn đúng] · multi = [mọi id đúng] · yes_no = ["yes"|"no"] ·
short_text = [các đáp án chấp nhận, không phân biệt hoa thường] · date = ["YYYY-MM-DD"] · number = ["12.5"].
Có `correct` ⇒ TỰ CHẤM (đúng hoàn toàn = đủ điểm câu, sai / bỏ trống = 0). short_text / date / number để trống
`correct` và long_text ⇒ NGƯỜI CHẤM cho 0..điểm câu.

Tiến độ một SV (`civic_participants.progress`):
    {"attendance": {"state": "present|absent", "by": id, "at": iso},
     "quiz": {"answers": {qid: giá trị}, "submitted_at": iso, "scores": {qid: điểm}, "graded_by": id, "graded_at": iso},
     "evidence": {"files": [{key, name, size, mime}], "submitted_at": iso, "state": "pending|approved|rejected",
                  "note": "…", "reviewed_by": id, "reviewed_at": iso},
     "manual": true}                                              # staff tự đặt trạng thái chung ⇒ thôi tự tính

SV hoàn thành khi đạt TẤT CẢ cách đã chọn: có mặt · quiz đủ điểm đạt (câu người chấm đã chấm xong) · minh chứng được
duyệt. Vắng ⇒ "Vắng"; quiz chấm xong dưới điểm đạt ⇒ "Không đạt"; còn lại ⇒ "Đã đăng ký" (đang làm).
"""
import re
import secrets
from datetime import date

ATTENDANCE, QUIZ, EVIDENCE = "attendance", "quiz", "evidence"
METHODS = (ATTENDANCE, QUIZ, EVIDENCE)
METHOD_LABELS = {ATTENDANCE: "Điểm danh", QUIZ: "Bài quiz", EVIDENCE: "Minh chứng"}

SHORT, LONG, YES_NO, SINGLE, MULTI, DROPDOWN, DATE, NUMBER = (
    "short_text", "long_text", "yes_no", "single", "multi", "dropdown", "date", "number")
QUESTION_TYPES = {
    SHORT: "Trả lời ngắn", LONG: "Đoạn văn", YES_NO: "Có / Không", SINGLE: "Chọn một", MULTI: "Chọn nhiều",
    DROPDOWN: "Danh sách thả xuống", DATE: "Ngày", NUMBER: "Số",
}
CHOICE_TYPES = (SINGLE, MULTI, DROPDOWN)
ALWAYS_AUTO = (YES_NO, SINGLE, MULTI, DROPDOWN)          # luôn có đáp án ⇒ luôn tự chấm
YES, NO = "yes", "no"
YES_NO_LABELS = {YES: "Có", NO: "Không"}
ACCEPT_LABELS = {"any": "Ảnh hoặc PDF", "image": "Ảnh", "pdf": "PDF"}
MAX_QUESTIONS, MAX_OPTIONS, MAX_ACCEPTED, MAX_FILES = 100, 60, 20, 5
MAX_TITLE, MAX_NOTE, MAX_OPTION, MAX_SHORT, MAX_LONG = 300, 2000, 200, 500, 5000

# Trạng thái từng cách (để hiện + lọc)
TODO, PRESENT, ABSENT = "todo", "present", "absent"
GRADING, PASSED, FAILED = "grading", "passed", "failed"
PENDING, APPROVED, REJECTED = "pending", "approved", "rejected"
STATE_LABELS = {
    ATTENDANCE: {TODO: "Chưa điểm danh", PRESENT: "Có mặt", ABSENT: "Vắng"},
    QUIZ: {TODO: "Chưa làm", GRADING: "Chờ chấm", PASSED: "Đạt", FAILED: "Không đạt"},
    EVIDENCE: {TODO: "Chưa nộp", PENDING: "Chờ duyệt", APPROVED: "Đã duyệt", REJECTED: "Cần nộp lại"},
}
STATE_STYLE = {TODO: "mute", PRESENT: "ok", ABSENT: "bad", GRADING: "warn", PASSED: "ok", FAILED: "bad",
               PENDING: "warn", APPROVED: "ok", REJECTED: "bad"}

# Trạng thái chung — trùng civic_participants.status
REGISTERED, CANCELLED, COMPLETED, ST_ABSENT, ST_FAILED = "registered", "cancelled", "completed", "absent", "failed"

_ID = re.compile(r"^[qo]_[0-9a-f]{8}$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def new_id(prefix):
    return f"{prefix}_{secrets.token_hex(4)}"


def _num(value):
    """'2', '1.5', '1,5' → float làm tròn 2 số lẻ; sai ⇒ None."""
    try:
        n = round(float(str(value).replace(",", ".")), 2)
    except (TypeError, ValueError):
        return None
    return n if n == n and n not in (float("inf"), float("-inf")) else None


def fmt(n):
    """10.0 → '10', 2.5 → '2.5'."""
    if n is None or n == "":
        return ""
    return str(int(n)) if float(n).is_integer() else f"{n:g}"


def _text(value, limit):
    return re.sub(r"[ \t]+", " ", str(value or "")).strip()[:limit]


def _norm(value):
    """So đáp án trả lời ngắn: bỏ hoa thường, khoảng trắng thừa."""
    return " ".join(str(value or "").split()).casefold()


def _date(value):
    s = str(value or "").strip()
    if not _DATE.match(s):
        return None
    try:
        date.fromisoformat(s)
    except ValueError:
        return None
    return s


def methods_of(config):
    return [m for m in (config or {}).get("methods") or [] if m in METHODS]


def is_auto(q):
    """Câu tự chấm: loại có lựa chọn / Có-Không, hoặc trả lời ngắn / ngày / số đã nhập đáp án."""
    return q.get("type") in ALWAYS_AUTO or (q.get("type") in (SHORT, DATE, NUMBER) and bool(q.get("correct")))


def quiz_ready(quiz):
    quiz = quiz or {}
    return bool(quiz.get("questions") and quiz.get("opens_at") and quiz.get("closes_at"))


# ── Soạn quiz ────────────────────────────────────────────────────────────────

def _clean_question(raw, i, used, old_q):
    """Một câu từ trình soạn → bản sạch. Lỗi ⇒ ValueError (câu hiện thẳng cho staff)."""
    if not isinstance(raw, dict):
        raise ValueError(f"Câu {i}: không hợp lệ.")
    kind = raw.get("type")
    if kind not in QUESTION_TYPES:
        raise ValueError(f"Câu {i}: loại câu không hợp lệ.")
    qid = raw.get("id") if isinstance(raw.get("id"), str) and _ID.match(raw["id"]) and raw["id"].startswith("q_") else ""
    if not qid or qid in used:
        qid = new_id("q")
    used.add(qid)
    title = _text(raw.get("title"), MAX_TITLE)
    if not title:
        raise ValueError(f"Câu {i}: nhập nội dung câu hỏi.")
    points = _num(raw.get("points"))
    if not points or points <= 0:
        raise ValueError(f"Câu {i}: điểm phải lớn hơn 0.")
    q = {"id": qid, "type": kind, "title": title, "required": bool(raw.get("required")),
         "note": str(raw.get("note") or "").strip()[:MAX_NOTE], "points": points}
    image = str(raw.get("note_image") or "").strip()
    if image and image.startswith("civic/") and ".." not in image:
        q["note_image"] = image[:255]
    correct = raw.get("correct") if isinstance(raw.get("correct"), list) else []
    if kind in CHOICE_TYPES:
        options, seen, ids = [], set(), set()
        for o in raw.get("options") or []:
            label = _text(o.get("label") if isinstance(o, dict) else o, MAX_OPTION)
            if not label or label.casefold() in seen:
                continue
            seen.add(label.casefold())
            oid = o.get("id") if isinstance(o, dict) and isinstance(o.get("id"), str) and _ID.match(o["id"]) \
                and o["id"].startswith("o_") and o["id"] not in ids else new_id("o")
            ids.add(oid)
            options.append({"id": oid, "label": label, "correct": isinstance(o, dict) and bool(o.get("correct"))})
        if not 2 <= len(options) <= MAX_OPTIONS:
            raise ValueError(f"Câu {i}: cần từ 2 đến {MAX_OPTIONS} lựa chọn.")
        right = [o["id"] for o in options if o["correct"]]
        if not right:
            raise ValueError(f"Câu {i}: bấm ô trước lựa chọn để đánh dấu đáp án đúng.")
        if kind != MULTI and len(right) != 1:
            raise ValueError(f"Câu {i}: loại {QUESTION_TYPES[kind]} chỉ có đúng 1 đáp án đúng.")
        q["options"] = [{"id": o["id"], "label": o["label"]} for o in options]
        q["correct"] = right
        if kind == MULTI:
            n = len(options)
            lo = max(0, min(n, int(_num(raw.get("min")) or 0)))
            hi = max(0, min(n, int(_num(raw.get("max")) or 0)))
            if hi and lo > hi:
                raise ValueError(f"Câu {i}: số lựa chọn ít nhất không được lớn hơn tối đa.")
            if lo:
                q["min"] = lo
            if hi:
                q["max"] = hi
    elif kind == YES_NO:
        if correct[:1] not in ([YES], [NO]):
            raise ValueError(f"Câu {i}: chọn đáp án đúng (Có hoặc Không).")
        q["correct"] = correct[:1]
    elif kind == SHORT:
        accepted = []
        for a in correct:
            a = _text(a, MAX_SHORT)
            if a and _norm(a) not in {_norm(x) for x in accepted}:
                accepted.append(a)
        if accepted:
            q["correct"] = accepted[:MAX_ACCEPTED]
    elif kind == DATE:
        d = _date(correct[0]) if correct else None
        if correct and str(correct[0]).strip() and not d:
            raise ValueError(f"Câu {i}: đáp án ngày không hợp lệ.")
        if d:
            q["correct"] = [d]
    elif kind == NUMBER:
        lo, hi = _num(raw.get("min")), _num(raw.get("max"))
        if lo is not None and hi is not None and lo > hi:
            raise ValueError(f"Câu {i}: giá trị nhỏ nhất lớn hơn giá trị lớn nhất.")
        if lo is not None:
            q["min"] = lo
        if hi is not None:
            q["max"] = hi
        if raw.get("integer"):
            q["integer"] = True
        if correct and str(correct[0]).strip():
            n = _num(correct[0])
            if n is None:
                raise ValueError(f"Câu {i}: đáp án phải là số.")
            q["correct"] = [fmt(n)]
    return q


def _shape(q):
    return (q["id"], q["type"], tuple(o["id"] for o in q.get("options") or []))


def clean_quiz(raw, old=None, locked=False):
    """Bài quiz từ trình soạn → {max_score, pass_score, questions}. Lỗi ⇒ ValueError.

    Tổng điểm các câu phải bằng thang điểm. `locked` (đã có bài nộp): chỉ sửa chữ, ghi chú, đáp án, điểm, bắt buộc —
    không thêm / xoá / đổi thứ tự câu, đổi loại, thêm / xoá lựa chọn (bài đã nộp được chấm lại theo đáp án mới)."""
    raw = raw or {}
    max_score, pass_score = _num(raw.get("max_score")), _num(raw.get("pass_score"))
    if not max_score or max_score <= 0:
        raise ValueError("Nhập thang điểm tối đa của bài quiz.")
    if pass_score is None or not 0 < pass_score <= max_score:
        raise ValueError(f"Điểm đạt phải lớn hơn 0 và không quá {fmt(max_score)}.")
    items = raw.get("questions") or []
    if not items:
        raise ValueError("Bài quiz cần ít nhất một câu hỏi.")
    if len(items) > MAX_QUESTIONS:
        raise ValueError(f"Tối đa {MAX_QUESTIONS} câu hỏi.")
    old_ids = {q.get("id") for q in (old or {}).get("questions") or []}
    used = set()
    questions = []
    for i, q in enumerate(items, start=1):
        if isinstance(q, dict) and q.get("id") not in old_ids:
            q = {**q, "id": ""}                       # id lạ (câu mới) ⇒ cấp id mới
        questions.append(_clean_question(q, i, used, None))
    if locked and [_shape(q) for q in questions] != [_shape(q) for q in (old or {}).get("questions") or []]:
        raise ValueError("Đã có sinh viên nộp bài — không thêm / xoá / đổi thứ tự câu, đổi loại câu, "
                         "thêm / xoá lựa chọn. Chỉ sửa chữ, ghi chú, đáp án, điểm.")
    total = round(sum(q["points"] for q in questions), 2)
    if abs(total - max_score) > 0.001:
        raise ValueError(f"Tổng điểm các câu ({fmt(total)}) phải bằng thang điểm tối đa ({fmt(max_score)}).")
    return {"max_score": max_score, "pass_score": pass_score, "questions": questions}


def public_questions(quiz):
    """Câu hỏi cho SV — bỏ đáp án."""
    return [{k: v for k, v in q.items() if k != "correct"} for q in (quiz or {}).get("questions") or []]


# ── Làm bài + chấm ───────────────────────────────────────────────────────────

def clean_answers(quiz, raw):
    """Bài SV nộp → ({qid: giá trị hợp lệ}, {qid: lỗi}). Câu bắt buộc bỏ trống / giá trị sai ⇒ lỗi theo câu."""
    raw = raw if isinstance(raw, dict) else {}
    out, errors = {}, {}
    for q in (quiz or {}).get("questions") or []:
        qid, kind, v = q["id"], q["type"], raw.get(q["id"])
        ids = [o["id"] for o in q.get("options") or []]
        value = None
        if kind in (SINGLE, DROPDOWN):
            value = v if isinstance(v, str) and v in ids else None
        elif kind == YES_NO:
            value = v if v in (YES, NO) else None
        elif kind == MULTI:
            picked = [x for x in dict.fromkeys(v if isinstance(v, list) else []) if x in ids]
            if picked and q.get("min") and len(picked) < q["min"]:
                errors[qid] = f"Chọn ít nhất {q['min']} lựa chọn."
            elif q.get("max") and len(picked) > q["max"]:
                errors[qid] = f"Chọn tối đa {q['max']} lựa chọn."
            value = picked or None
        elif kind in (SHORT, LONG):
            value = str(v).strip()[:MAX_SHORT if kind == SHORT else MAX_LONG] if isinstance(v, str) and v.strip() else None
        elif kind == DATE:
            value = _date(v)
            if v and not value:
                errors[qid] = "Ngày không hợp lệ."
        elif kind == NUMBER:
            s = str(v if v is not None else "").strip()
            n = _num(s) if s else None
            if s and n is None:
                errors[qid] = "Nhập một số."
            elif n is not None:
                if q.get("integer") and not float(n).is_integer():
                    errors[qid] = "Nhập số nguyên."
                elif q.get("min") is not None and n < q["min"]:
                    errors[qid] = f"Giá trị nhỏ nhất là {fmt(q['min'])}."
                elif q.get("max") is not None and n > q["max"]:
                    errors[qid] = f"Giá trị lớn nhất là {fmt(q['max'])}."
                else:
                    value = fmt(n)
        if value is None and q.get("required") and qid not in errors:
            errors[qid] = "Câu này bắt buộc trả lời."
        if value is not None and qid not in errors:
            out[qid] = value
    return out, errors


def is_correct(q, a):
    c = q.get("correct") or []
    if a is None or a == "" or a == []:
        return False
    if q["type"] == MULTI:
        return isinstance(a, list) and set(a) == set(c)
    if q["type"] == SHORT:
        return _norm(a) in {_norm(x) for x in c}
    if q["type"] == NUMBER:
        n = _num(a)
        return n is not None and any(_num(x) is not None and abs(n - _num(x)) < 1e-9 for x in c)
    return [a] == c[:1]


def auto_scores(quiz, answers):
    """Điểm tự chấm: câu tự chấm đúng hoàn toàn ⇒ đủ điểm, sai ⇒ 0; câu bỏ trống ⇒ 0; câu người chấm có trả lời ⇒ chưa có."""
    out = {}
    for q in (quiz or {}).get("questions") or []:
        a = (answers or {}).get(q["id"])
        if is_auto(q):
            out[q["id"]] = q["points"] if is_correct(q, a) else 0
        elif a in (None, "", []):
            out[q["id"]] = 0
    return out


def rescore(quiz, qp):
    """Chấm lại bài đã nộp sau khi sửa đáp án / điểm: câu tự chấm tính lại; câu người chấm giữ điểm (kẹp ≤ điểm câu)."""
    answers = (qp or {}).get("answers") or {}
    old = (qp or {}).get("scores") or {}
    auto = auto_scores(quiz, answers)
    out = {}
    for q in (quiz or {}).get("questions") or []:
        if q["id"] in auto:
            out[q["id"]] = auto[q["id"]]
        elif q["id"] in old:
            out[q["id"]] = min(old[q["id"]], q["points"])
    return out


def pending_questions(quiz, qp):
    """Câu người chấm SV đã trả lời mà chưa có điểm."""
    scores = (qp or {}).get("scores") or {}
    return [q for q in (quiz or {}).get("questions") or [] if q["id"] not in scores]


def clean_grade(quiz, scores):
    """Điểm người chấm nhập cho câu không tự chấm → {qid: điểm}; ngoài khoảng 0..điểm câu ⇒ ValueError."""
    out = {}
    by_id = {q["id"]: q for q in (quiz or {}).get("questions") or []}
    for qid, raw in (scores or {}).items():
        q = by_id.get(qid)
        if q is None or is_auto(q) or raw in ("", None):
            continue
        n = _num(raw)
        if n is None or not 0 <= n <= q["points"]:
            raise ValueError(f"Điểm câu \"{q['title'][:40]}\" phải từ 0 đến {fmt(q['points'])}.")
        out[qid] = n
    return out


def answer_text(q, a):
    """Câu trả lời → chữ đọc được (xem bài, xuất Excel)."""
    if a in (None, "", []):
        return ""
    labels = {o["id"]: o["label"] for o in q.get("options") or []}
    if q["type"] == MULTI:
        return "; ".join(labels.get(x, "") for x in a)
    if q["type"] in (SINGLE, DROPDOWN):
        return labels.get(a, "")
    if q["type"] == YES_NO:
        return YES_NO_LABELS.get(a, "")
    if q["type"] == DATE:
        y, m, d = a.split("-")
        return f"{d}/{m}/{y}"
    return str(a)


def correct_text(q):
    c = q.get("correct") or []
    if q["type"] in CHOICE_TYPES:
        return "; ".join(o["label"] for o in q.get("options") or [] if o["id"] in c)
    if q["type"] == YES_NO:
        return YES_NO_LABELS.get(c[0], "") if c else ""
    if q["type"] == DATE and c:
        return answer_text(q, c[0])
    return " / ".join(c)


def quiz_result(quiz, qp):
    """{state, score, max, pending} — state: todo | grading | passed | failed."""
    max_score = (quiz or {}).get("max_score") or 0
    if not qp or not qp.get("submitted_at"):
        return {"state": TODO, "score": None, "max": max_score, "pending": 0}
    pending = len(pending_questions(quiz, qp))
    score = round(sum((qp.get("scores") or {}).values()), 2)
    if pending:
        return {"state": GRADING, "score": score, "max": max_score, "pending": pending}
    passed = score >= (quiz or {}).get("pass_score", max_score)
    return {"state": PASSED if passed else FAILED, "score": score, "max": max_score, "pending": 0}


# ── Trạng thái từng cách + kết luận ──────────────────────────────────────────

def method_state(config, progress, method):
    progress = progress or {}
    if method == ATTENDANCE:
        return (progress.get(ATTENDANCE) or {}).get("state") or TODO
    if method == QUIZ:
        return quiz_result((config or {}).get(QUIZ), progress.get(QUIZ))["state"]
    ep = progress.get(EVIDENCE) or {}
    return ep.get("state") if ep.get("files") else TODO


def states(config, progress):
    return {m: method_state(config, progress, m) for m in methods_of(config)}


def verdict(config, progress):
    """Kết luận chung theo các cách đã chọn: completed | absent | failed | None (chưa đủ / không có cách nào)."""
    st = states(config, progress)
    if not st:
        return None
    if st.get(ATTENDANCE) == ABSENT:
        return ST_ABSENT
    if st.get(QUIZ) == FAILED:
        return ST_FAILED
    good = {ATTENDANCE: PRESENT, QUIZ: PASSED, EVIDENCE: APPROVED}
    if all(st[m] == good[m] for m in st):
        return COMPLETED
    return None


def next_status(status, config, progress):
    """Trạng thái chung mới sau một thay đổi tiến độ / cấu hình; None = giữ nguyên.

    Không đụng dòng đã hủy, dòng staff tự đặt (`manual`), và đợt chưa chọn cách nào."""
    if status == CANCELLED or (progress or {}).get("manual") or not methods_of(config):
        return None
    v = verdict(config, progress) or REGISTERED
    return v if v != status else None
