"""Cách ghi nhận hoàn thành một đợt SHCD: điểm danh · bài quiz · minh chứng — luật chung hai app.

BẢN SONG SINH — giống hệt `hub_iuoss/backend/core/civic_completion.py` (Hub có test so nội dung). Không import Django.
Nghiệp vụ: dashboard_iuoss/docs/CIVIC_ACTIVITIES.md.

Cấu hình đợt (`civic_sessions.completion`):
    {"methods": ["attendance", "quiz", "evidence"],              # chọn 0–3; trống = staff tự đánh dấu
     "quiz": {"max_score": 10, "pass_score": 5, "opens_at": iso, "closes_at": iso,
              "questions": [{"id": "q_…", "type": "single|multi|text", "title": "…", "note": "…", "points": 2,
                             "options": [{"id": "o_…", "label": "…"}], "correct": ["o_…"]}]},
     "evidence": {"instructions": "…", "accept": "any|image|pdf", "max_files": 3, "opens_at": iso, "closes_at": iso}}

Tiến độ một SV (`civic_participants.progress`):
    {"attendance": {"state": "present|absent", "by": id, "at": iso},
     "quiz": {"answers": {qid: giá trị}, "submitted_at": iso, "scores": {qid: điểm}, "graded_by": id, "graded_at": iso},
     "evidence": {"files": [{key, name, size, mime}], "submitted_at": iso, "state": "pending|approved|rejected",
                  "note": "…", "reviewed_by": id, "reviewed_at": iso},
     "manual": true}                                              # staff tự đặt trạng thái chung ⇒ thôi tự tính

SV hoàn thành khi đạt TẤT CẢ cách đã chọn: có mặt · quiz đủ điểm đạt (câu tự luận chấm xong) · minh chứng được duyệt.
Vắng ⇒ "Vắng"; quiz chấm xong dưới điểm đạt ⇒ "Không đạt"; còn lại ⇒ "Đã đăng ký" (đang làm).
"""
import secrets

ATTENDANCE, QUIZ, EVIDENCE = "attendance", "quiz", "evidence"
METHODS = (ATTENDANCE, QUIZ, EVIDENCE)
METHOD_LABELS = {ATTENDANCE: "Điểm danh", QUIZ: "Bài quiz", EVIDENCE: "Minh chứng"}

SINGLE, MULTI, TEXT = "single", "multi", "text"
QUESTION_TYPES = {SINGLE: "Chọn một đáp án", MULTI: "Chọn nhiều đáp án", TEXT: "Tự luận (người chấm cho điểm)"}
ACCEPT_LABELS = {"any": "Ảnh hoặc PDF", "image": "Ảnh", "pdf": "PDF"}
MAX_QUESTIONS, MAX_OPTIONS, MAX_FILES = 100, 20, 5
TEXT_MAX = 5000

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
    if n is None:
        return ""
    return str(int(n)) if float(n).is_integer() else f"{n:g}"


def methods_of(config):
    return [m for m in (config or {}).get("methods") or [] if m in METHODS]


# ── Soạn quiz ────────────────────────────────────────────────────────────────

def clean_quiz(raw, old=None):
    """Bài quiz từ trình soạn → bản sạch. Lỗi ⇒ ValueError (câu hiện thẳng cho staff).

    Giữ id câu / lựa chọn cũ (id lạ ⇒ cấp mới). Tổng điểm các câu phải bằng thang điểm."""
    raw = raw or {}
    old_ids = {q.get("id") for q in (old or {}).get("questions") or []}
    max_score, pass_score = _num(raw.get("max_score")), _num(raw.get("pass_score"))
    if not max_score or max_score <= 0:
        raise ValueError("Nhập thang điểm tối đa của bài quiz.")
    if pass_score is None or not 0 < pass_score <= max_score:
        raise ValueError(f"Điểm đạt phải lớn hơn 0 và không quá {fmt(max_score)}.")
    questions = []
    for i, q in enumerate(raw.get("questions") or [], start=1):
        kind = q.get("type")
        title = (q.get("title") or "").strip()
        if kind not in QUESTION_TYPES:
            raise ValueError(f"Câu {i}: loại câu không hợp lệ.")
        if not title:
            raise ValueError(f"Câu {i}: nhập nội dung câu hỏi.")
        points = _num(q.get("points"))
        if not points or points <= 0:
            raise ValueError(f"Câu {i}: điểm phải lớn hơn 0.")
        qid = q.get("id") if q.get("id") in old_ids else new_id("q")
        item = {"id": qid, "type": kind, "title": title[:1000], "note": (q.get("note") or "").strip()[:1000],
                "points": points}
        if kind in (SINGLE, MULTI):
            options, seen = [], set()
            for o in q.get("options") or []:
                label = (o.get("label") or "").strip()[:500]
                if not label:
                    continue
                oid = o.get("id") if str(o.get("id") or "").startswith("o_") and o.get("id") not in seen else new_id("o")
                seen.add(oid)
                options.append({"id": oid, "label": label, "correct": bool(o.get("correct"))})
            if not 2 <= len(options) <= MAX_OPTIONS:
                raise ValueError(f"Câu {i}: cần từ 2 đến {MAX_OPTIONS} lựa chọn.")
            correct = [o["id"] for o in options if o["correct"]]
            if not correct:
                raise ValueError(f"Câu {i}: đánh dấu đáp án đúng.")
            if kind == SINGLE and len(correct) != 1:
                raise ValueError(f"Câu {i}: câu chọn một đáp án chỉ có đúng 1 đáp án đúng.")
            item["options"] = [{"id": o["id"], "label": o["label"]} for o in options]
            item["correct"] = correct
        questions.append(item)
    if not questions:
        raise ValueError("Bài quiz cần ít nhất một câu hỏi.")
    if len(questions) > MAX_QUESTIONS:
        raise ValueError(f"Tối đa {MAX_QUESTIONS} câu hỏi.")
    total = round(sum(q["points"] for q in questions), 2)
    if abs(total - max_score) > 0.001:
        raise ValueError(f"Tổng điểm các câu ({fmt(total)}) phải bằng thang điểm tối đa ({fmt(max_score)}).")
    return {"max_score": max_score, "pass_score": pass_score, "questions": questions}


def public_questions(quiz):
    """Câu hỏi cho SV — bỏ đáp án đúng."""
    return [{k: v for k, v in q.items() if k != "correct"} for q in (quiz or {}).get("questions") or []]


# ── Làm bài + chấm ───────────────────────────────────────────────────────────

def clean_answers(quiz, raw):
    """Câu trả lời SV gửi → {qid: giá trị} chỉ gồm câu có trong bài, giá trị hợp lệ."""
    raw = raw if isinstance(raw, dict) else {}
    out = {}
    for q in (quiz or {}).get("questions") or []:
        v = raw.get(q["id"])
        ids = {o["id"] for o in q.get("options") or []}
        if q["type"] == SINGLE:
            if isinstance(v, str) and v in ids:
                out[q["id"]] = v
        elif q["type"] == MULTI:
            if isinstance(v, list):
                picked = [x for x in dict.fromkeys(v) if isinstance(x, str) and x in ids]
                if picked:
                    out[q["id"]] = picked
        elif isinstance(v, str) and v.strip():
            out[q["id"]] = v.strip()[:TEXT_MAX]
    return out


def auto_scores(quiz, answers):
    """Điểm tự chấm: câu chọn đúng hoàn toàn ⇒ đủ điểm, sai / bỏ trống ⇒ 0; tự luận có trả lời ⇒ chờ chấm (không có khoá)."""
    out = {}
    for q in (quiz or {}).get("questions") or []:
        a = answers.get(q["id"])
        if q["type"] == TEXT:
            if not a:
                out[q["id"]] = 0
            continue
        if q["type"] == SINGLE:
            ok = a is not None and [a] == q.get("correct")
        else:
            ok = isinstance(a, list) and set(a) == set(q.get("correct") or [])
        out[q["id"]] = q["points"] if ok else 0
    return out


def pending_questions(quiz, qp):
    """Câu tự luận SV đã trả lời mà chưa có điểm."""
    scores = (qp or {}).get("scores") or {}
    return [q for q in (quiz or {}).get("questions") or [] if q["id"] not in scores]


def clean_grade(quiz, scores):
    """Điểm người chấm nhập cho câu tự luận → {qid: điểm}; ngoài khoảng 0..điểm câu ⇒ ValueError."""
    out = {}
    by_id = {q["id"]: q for q in (quiz or {}).get("questions") or []}
    for qid, raw in (scores or {}).items():
        q = by_id.get(qid)
        if q is None or q["type"] != TEXT or raw in ("", None):
            continue
        n = _num(raw)
        if n is None or not 0 <= n <= q["points"]:
            raise ValueError(f"Điểm câu \"{q['title'][:40]}\" phải từ 0 đến {fmt(q['points'])}.")
        out[qid] = n
    return out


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
