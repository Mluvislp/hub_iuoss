"""Cách ghi nhận hoàn thành một đợt SHCD: điểm danh · bài kiểm tra · minh chứng — luật chung hai app.

BẢN SONG SINH — giống hệt `hub_iuoss/backend/core/civic_completion.py` (Hub có test so nội dung). Không import Django.
Nghiệp vụ: dashboard_iuoss/docs/CIVIC_ACTIVITIES.md.

Cấu hình đợt (`civic_sessions.completion`):
    {"methods": ["attendance", "quiz", "evidence"],              # đợt đăng ký: Điểm danh BẮT BUỘC + 0–2 cách còn lại
     "quizzes": [{"id": "z_…", "title": "Bài 1", "max_score": 10, "pass_score": 5, "opens_at": iso, "closes_at": iso,
                  "time_limit": 30, "published": true, "visible_at": iso | null, "questions": [câu…]}, …],  # ĐẠT TẤT CẢ
     "evidence": {"instructions": "…", "accept": "any|image|pdf", "max_files": 3, "opens_at": iso, "closes_at": iso,
                  "published": true, "visible_at": iso | null}}

Hiển thị trên Hub (`is_visible`) — bài kiểm tra / nơi nộp minh chứng, staff chọn một trong ba: Ẩn (`published` false) · Hiện
ngay (`published` true, `visible_at` null) · Hẹn giờ (`published` true, tới `visible_at` Hub tự hiện; không sau `opens_at`).
Chưa hiện thì vẫn TÍNH vào điều kiện hoàn thành — chỉ ẩn khỏi Hub (Hub không lộ gì: tên, số bài, giờ hẹn); bài đã nộp vẫn
hiện cho chính SV đó. Dù đã hiện, chỉ SV được điểm danh Có mặt mới thấy.

Điểm danh bắt buộc (người dùng chốt 09/12/2026): SV chỉ làm bài kiểm tra / nộp minh chứng SAU KHI được điểm danh Có mặt
(`needs_attendance`). Cấu hình cũ chưa có "attendance" vẫn được xét như có (`methods_of` luôn thêm khi có cách khác).

`time_limit` (phút, trống = không giới hạn): SV bấm "Bắt đầu" thì Hub mới trả đề và ghi giờ bắt đầu vào
`progress.quiz_starts[zid] = {"at": iso, "until": iso}` (một lần, không đặt lại). Hạn nộp `attempt_deadline` = bắt đầu +
số phút nhưng không quá giờ đóng bài; Hub nhận bài tới hạn + `SUBMIT_GRACE` giây (trễ mạng), quá nữa thì từ chối. Hết
giờ trình duyệt tự nộp phần đã làm (`partial` — bỏ qua câu bắt buộc chưa trả lời). Đổi số phút chỉ áp lượt bắt đầu sau.

Câu hỏi bài kiểm tra — 6 loại của form Sự kiện CTSV (`volunteers/form_schema.py`), BỎ "Tải file lên", "Có / Không",
"Danh sách thả xuống":
    {"id": "q_…", "type": "short_text|long_text|single|multi|date|number", "title": "…",
     "required": true, "note": "…", "note_image": "civic/<đợt>/note-<uuid>.jpg", "points": 2,
     "options": [{"id": "o_…", "label": "…"}],                    # single / multi
     "min": 1, "max": 2, "integer": true,                          # multi: số lựa chọn · number: khoảng giá trị
     "correct": [...],                                             # đáp án (xem bên dưới)
     "rules": {…}}                                                 # short_text / long_text: tự chấm theo quy tắc

`correct` theo loại: single = [id lựa chọn đúng] · multi = [mọi id đúng] ·
short_text = [các đáp án chấp nhận, không phân biệt hoa thường] · date = ["YYYY-MM-DD"] · number = ["12.5"].
Có `correct` ⇒ TỰ CHẤM (đúng hoàn toàn = đủ điểm câu, sai / bỏ trống = 0). short_text / date / number để trống
`correct` và long_text không có quy tắc ⇒ NGƯỜI CHẤM cho 0..điểm câu.

Quy tắc tự chấm (người dùng chốt 24/12/2026) — short_text (thay cho `correct`) / long_text:
    "rules": {"min_words": 30,                                     # ít nhất N tiếng (`words`)
              "keywords": [["Bác Hồ", "Hồ Chí Minh"], ["Hiến pháp"]],   # mỗi nhóm = một từ khóa, các cách viết
              "min_keywords": 1,                                   # cần ít nhất N nhóm (không có = tất cả)
              "unique": true,                                      # không trùng nguyên văn bài nộp TRƯỚC
              "no_padding": true,                                  # không độn chữ (`padding_share` < PADDING_MAX)
              "fail": "manual|zero"}                               # không thỏa ⇒ chờ người chấm | 0 điểm
Thỏa MỌI quy tắc đã bật ⇒ đủ điểm câu ngay khi nộp. So chữ theo `words`: bỏ hoa thường, dấu câu; dấu thanh đặt ở
đâu cũng như nhau ("hoà" = "hòa") nhưng vẫn phân biệt dấu ("đang" ≠ "Đảng"); từ khóa khớp nguyên tiếng. "Không trùng":
app ghi dấu vân tay câu trả lời vào `answers[KEYS]` (Hub lúc nộp, Dashboard lúc chấm lại), bài nộp sau trùng bài nộp
trước ⇒ không thỏa — ai nộp trước vẫn được tính. `auto_score` = None ⇒ câu chờ người chấm.

Tiến độ một SV (`civic_participants.progress`):
    {"attendance": {"state": "present|absent|excused|partial", "by": id, "at": iso,   # excused = Vắng, có phép; partial = Điểm danh
                                                                          # thiếu (buổi điểm danh nhiều lần, SV không đủ số lần)
                    "reason": "…", "note": "…",                           # NOTE_KEY: reason = lý do vắng (chỉ excused), note = thiếu lần
                                                                          # nào (chỉ partial); không bắt buộc, Hub KHÔNG hiện cho SV
                    "via": "api", "client": id khoá, "scanned_at": iso},   # 3 khoá sau: lượt qua API (Dashboard civic/services/external.py)
     "quizzes": {zid: {"state": "grading|passed|failed", "score": 7.5, "pending": 1, "submitted_at": iso}},
                                                                  # TÓM TẮT — bài làm đầy đủ ở bảng civic_quiz_submissions
     "evidence": {"files": [{key, name, size, mime}], "submitted_at": iso, "state": "pending|approved|rejected",
                  "note": "…", "reviewed_by": id, "reviewed_at": iso},
     "manual": true,                                              # staff tự đặt trạng thái chung ⇒ thôi tự tính
     "slot_log": [{"from", "to", "by", "by_name", "at", "reason"}],   # staff đổi buổi (tối đa 20 lần gần nhất)
     "quiz_reopens": [{"quiz", "started_at", "until", "by", "by_name", "at", "reason"}]}   # staff mở lại bài kiểm tra: lượt cũ bị gỡ khỏi quiz_starts

Bài làm của bài kiểm tra (câu trả lời + điểm từng câu + người chấm) nằm ở bảng riêng `civic_quiz_submissions` (một dòng mỗi SV ×
bài) vì sẽ rất nhiều; `progress.quizzes` chỉ giữ tóm tắt `quiz_summary()` để trang danh sách + kết luận không phải đọc bài
làm. Mỗi lần nộp / chấm / sửa đề, app ghi bài làm xong PHẢI ghi lại tóm tắt (cùng giao dịch).

SV hoàn thành khi đạt TẤT CẢ cách đã chọn: có mặt · MỌI bài kiểm tra đủ điểm đạt (câu người chấm đã chấm xong) · minh
chứng được duyệt. Vắng (có phép hay không) / điểm danh thiếu ⇒ trạng thái `absent`; một bài kiểm tra chấm xong dưới điểm đạt ⇒ "Không đạt"; còn lại ⇒ "Đã đăng ký" (đang làm).
Bài kiểm tra chưa soạn xong (chưa có câu / thời gian) ⇒ chưa ai đạt cách Bài kiểm tra.
"""
import hashlib
import re
import secrets
import unicodedata
from collections import Counter
from datetime import date, datetime, timedelta

ATTENDANCE, QUIZ, EVIDENCE = "attendance", "quiz", "evidence"
METHODS = (ATTENDANCE, QUIZ, EVIDENCE)
METHOD_LABELS = {ATTENDANCE: "Điểm danh", QUIZ: "Bài kiểm tra", EVIDENCE: "Minh chứng"}

SHORT, LONG, SINGLE, MULTI, DATE, NUMBER = "short_text", "long_text", "single", "multi", "date", "number"
QUESTION_TYPES = {
    SHORT: "Trả lời ngắn", LONG: "Đoạn văn", SINGLE: "Chọn một", MULTI: "Chọn nhiều", DATE: "Ngày", NUMBER: "Số",
}
CHOICE_TYPES = (SINGLE, MULTI)
ALWAYS_AUTO = CHOICE_TYPES                              # luôn có đáp án ⇒ luôn tự chấm
ACCEPT_LABELS = {"any": "Ảnh hoặc PDF", "image": "Ảnh", "pdf": "PDF"}
MAX_QUESTIONS, MAX_OPTIONS, MAX_ACCEPTED, MAX_FILES = 100, 60, 20, 5
MAX_TITLE, MAX_NOTE, MAX_OPTION, MAX_SHORT, MAX_LONG = 300, 2000, 200, 500, 5000

# Trạng thái từng cách (để hiện + lọc)
TODO, PRESENT, PARTIAL, ABSENT, EXCUSED = "todo", "present", "partial", "absent", "excused"
ABSENT_KINDS = (PARTIAL, EXCUSED)                       # trạng thái chung vẫn là `absent`, chỉ khác nhãn
NOTE_KEY = {EXCUSED: "reason", PARTIAL: "note"}         # khoá ghi chú kèm trong progress.attendance (không bắt buộc)
GRADING, PASSED, FAILED = "grading", "passed", "failed"
PENDING, APPROVED, REJECTED = "pending", "approved", "rejected"
STATE_LABELS = {
    ATTENDANCE: {TODO: "Chưa điểm danh", PRESENT: "Có mặt", PARTIAL: "Điểm danh thiếu", ABSENT: "Vắng",
                 EXCUSED: "Vắng, có phép"},
    QUIZ: {TODO: "Chưa làm", GRADING: "Chờ chấm", PASSED: "Đạt", FAILED: "Không đạt"},
    EVIDENCE: {TODO: "Chưa nộp", PENDING: "Chờ duyệt", APPROVED: "Đã duyệt", REJECTED: "Cần nộp lại"},
}
STATE_STYLE = {TODO: "mute", PRESENT: "ok", PARTIAL: "warn", ABSENT: "bad", EXCUSED: "warn", GRADING: "warn", PASSED: "ok",
               FAILED: "bad", PENDING: "warn", APPROVED: "ok", REJECTED: "bad"}

# Trạng thái chung — trùng civic_participants.status
REGISTERED, CANCELLED, COMPLETED, ST_ABSENT, ST_FAILED = "registered", "cancelled", "completed", "absent", "failed"

_ID = re.compile(r"^[qo]_[0-9a-f]{8}$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


MAX_TIME_LIMIT = 600           # phút
SUBMIT_GRACE = 60              # giây — bài tự nộp lúc hết giờ có thể tới máy chủ trễ vài giây

# Quy tắc tự chấm câu chữ (docstring đầu file)
RULE_TYPES = (SHORT, LONG)
FAIL_MANUAL, FAIL_ZERO = "manual", "zero"
MAX_MIN_WORDS, MAX_KEYWORDS, MAX_ALTS, MAX_KEYWORD = 2000, 30, 10, 100
PADDING_MAX = 0.35             # phần lặp lại từ mức này ⇒ "độn chữ"
KEYS = "_keys"                 # answers[KEYS] = {qid: dấu vân tay} — so trùng bài khác; không phải câu trả lời
_WORD = re.compile(r"\w+")
_TONES = "\u0300\u0301\u0303\u0309\u0323"       # huyền, sắc, ngã, hỏi, nặng (dạng tách NFD)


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


def words(text):
    """Chữ → các tiếng đã chuẩn hoá để so: bỏ hoa thường, dấu câu; dấu thanh ghi tách ra cuối tiếng nên đặt ở đâu cũng
    như nhau ("hoà" = "hòa") mà vẫn phân biệt dấu ("đang" ≠ "Đảng")."""
    out = []
    for w in _WORD.findall(unicodedata.normalize("NFC", str(text or "")).casefold()):
        d = unicodedata.normalize("NFD", w)
        tone = next((c for c in d if c in _TONES), "")
        if tone:
            w = unicodedata.normalize("NFC", "".join(c for c in d if c not in _TONES)) + "#" + str(_TONES.index(tone))
        out.append(w)
    return out


def padding_share(tokens):
    """Phần lặp lại của câu trả lời (0..1) — lớn hơn trong hai: tỉ lệ cụm 3 tiếng trùng cụm đã có ("tốt tốt tốt…",
    chép đôi một đoạn), tỉ lệ tiếng xuất hiện nhiều nhất (từ 12 tiếng trở lên)."""
    n = len(tokens)
    if n < 4:
        return 0.0
    tri = [tuple(tokens[i:i + 3]) for i in range(n - 2)]
    share = 1 - len(set(tri)) / len(tri)
    if n >= 12:
        share = max(share, Counter(tokens).most_common(1)[0][1] / n)
    return share


def _has_phrase(joined, phrase):
    """`joined` = " tiếng tiếng … " của câu trả lời; khớp nguyên tiếng ("an" không khớp trong "toàn")."""
    toks = words(phrase)
    return bool(toks) and f" {' '.join(toks)} " in joined


def rules_of(q):
    """Quy tắc tự chấm của câu chữ (dict) — None nếu câu không dùng quy tắc."""
    q = q or {}
    r = q.get("rules")
    return r if q.get("type") in RULE_TYPES and isinstance(r, dict) and r else None


def rule_check(q, a, dup=False):
    """Câu trả lời so với quy tắc → {"ok": thỏa mọi quy tắc, "notes": [{"ok", "text"}]} (hiện cho người chấm).
    `dup`: câu trả lời trùng bài nộp trước (app tra `answers[KEYS]`)."""
    r = rules_of(q) or {}
    toks = words(a)
    notes = []
    if r.get("min_words"):
        notes.append({"ok": len(toks) >= r["min_words"], "text": f"{len(toks)} từ (cần ≥ {r['min_words']})"})
    if r.get("keywords"):
        joined = f" {' '.join(toks)} "
        hit = [k for k in r["keywords"] if any(_has_phrase(joined, alt) for alt in k)]
        need = r.get("min_keywords") or len(r["keywords"])
        miss = [k[0] for k in r["keywords"] if k not in hit]
        notes.append({"ok": len(hit) >= need, "text": f"{len(hit)}/{len(r['keywords'])} từ khóa (cần ≥ {need})"
                      + (f", thiếu: {', '.join(miss)}" if miss else "")})
    if r.get("no_padding"):
        share = padding_share(toks)
        notes.append({"ok": share < PADDING_MAX,
                      "text": f"độn chữ — lặp lại {round(share * 100)}%" if share >= PADDING_MAX else "không độn chữ"})
    if r.get("unique"):
        notes.append({"ok": not dup, "text": "trùng nguyên văn bài nộp trước" if dup else "không trùng bài khác"})
    return {"ok": all(n["ok"] for n in notes), "notes": notes}


def rules_text(q):
    """Tóm tắt quy tắc cho staff: "≥ 30 từ · từ khóa 1/3 · không trùng · không độn chữ · không thỏa: chờ người chấm"."""
    r = rules_of(q)
    if not r:
        return ""
    parts = [f"≥ {r['min_words']} từ"] if r.get("min_words") else []
    if r.get("keywords"):
        parts.append(f"từ khóa {r.get('min_keywords') or len(r['keywords'])}/{len(r['keywords'])}: "
                     + ", ".join(" / ".join(k) for k in r["keywords"]))
    parts += ["không trùng bài khác"] * bool(r.get("unique")) + ["không độn chữ"] * bool(r.get("no_padding"))
    return " · ".join(parts + ["không thỏa: " + ("0 điểm" if r.get("fail") == FAIL_ZERO else "chờ người chấm")])


def answer_key(a):
    """Dấu vân tay câu trả lời (theo `words`) — "" nếu không có chữ."""
    toks = words(a)
    return hashlib.sha1(" ".join(toks).encode()).hexdigest()[:16] if toks else ""


def answer_keys(quiz, answers):
    """{qid: dấu vân tay} các câu bật "không trùng bài khác" có trả lời — app lưu ở answers[KEYS] để so bài nộp sau."""
    out = {}
    for q in (quiz or {}).get("questions") or []:
        if (rules_of(q) or {}).get("unique"):
            k = answer_key((answers or {}).get(q["id"]))
            if k:
                out[q["id"]] = k
    return out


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
    """Các cách ghi nhận, theo thứ tự chuẩn. Có bài kiểm tra / minh chứng mà cấu hình cũ thiếu điểm danh ⇒ vẫn có điểm danh
    (bắt buộc). Không cách nào (đợt chỉ ghi nhận) ⇒ []."""
    chosen = set((config or {}).get("methods") or [])
    if chosen & {QUIZ, EVIDENCE}:
        chosen.add(ATTENDANCE)
    return [m for m in METHODS if m in chosen]


def attended(progress):
    return ((progress or {}).get(ATTENDANCE) or {}).get("state") == PRESENT


def absent_kind(progress):
    """`excused` (Vắng, có phép) | `partial` (Điểm danh thiếu) | None. Trạng thái chung vẫn là `absent` (chưa học), chỉ khác nhãn."""
    state = ((progress or {}).get(ATTENDANCE) or {}).get("state")
    return state if state in ABSENT_KINDS else None


def attendance_note(progress):
    """Lý do vắng có phép / thiếu lần điểm danh nào ("" = chưa ghi) — chỉ nhân viên xem."""
    kind = absent_kind(progress)
    return (progress[ATTENDANCE].get(NOTE_KEY[kind]) or "") if kind else ""


def needs_attendance(config, progress):
    """SV chưa được điểm danh Có mặt ⇒ chưa được làm bài kiểm tra / nộp minh chứng."""
    return ATTENDANCE in methods_of(config) and not attended(progress)


def is_auto(q):
    """Câu luôn có điểm ngay khi nộp: loại có lựa chọn; trả lời ngắn / ngày / số đã nhập đáp án; câu chữ theo quy tắc
    mà không thỏa thì 0 điểm. Câu quy tắc "không thỏa ⇒ chờ người chấm" không tính (xem `auto_score`)."""
    r = rules_of(q)
    if r:
        return r.get("fail") == FAIL_ZERO
    return q.get("type") in ALWAYS_AUTO or (q.get("type") in (SHORT, DATE, NUMBER) and bool(q.get("correct")))


def auto_score(q, a, dup=False):
    """Điểm máy chấm cho một câu trả lời; None = chờ người chấm. Bỏ trống ⇒ 0."""
    if a in (None, "", []):
        return 0
    if rules_of(q):
        if rule_check(q, a, dup)["ok"]:
            return q["points"]
        return 0 if is_auto(q) else None
    if is_auto(q):
        return q["points"] if is_correct(q, a) else 0
    return None


def quiz_ready(quiz):
    quiz = quiz or {}
    return bool(quiz.get("questions") and quiz.get("opens_at") and quiz.get("closes_at"))


def quizzes_of(config):
    return [z for z in (config or {}).get("quizzes") or [] if isinstance(z, dict) and z.get("id")]


def is_published(item):
    """Staff đã cho hiện (ngay hoặc hẹn giờ). Hub xét SV thấy được chưa thì dùng `is_visible`."""
    return bool((item or {}).get("published"))


def is_visible(item, now):
    """Hub hiện bài kiểm tra / nơi nộp minh chứng ở thời điểm `now` (có múi giờ): đã cho hiện và đã tới giờ hẹn (nếu có)."""
    at = (item or {}).get("visible_at")
    return is_published(item) and (not at or now >= datetime.fromisoformat(at))


def quiz_of(config, zid):
    return next((z for z in quizzes_of(config) if z["id"] == zid), None)


def quiz_progress(progress, zid):
    """Tóm tắt một bài kiểm tra của SV (`quiz_summary`) — {} nếu chưa nộp."""
    return ((progress or {}).get("quizzes") or {}).get(zid) or {}


# ── Soạn bài kiểm tra ───────────────────────────────────────────────────────────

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
        options, seen, ids = [], {}, set()
        for j, o in enumerate(raw.get("options") or [], start=1):
            label = _text(o.get("label") if isinstance(o, dict) else o, MAX_OPTION)
            if not label:
                continue
            if label.casefold() in seen:
                raise ValueError(f"Câu {i}: lựa chọn {j} trùng nội dung với lựa chọn {seen[label.casefold()]} — "
                                 f"sửa hoặc xoá lựa chọn trùng.")
            seen[label.casefold()] = j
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
    if kind in RULE_TYPES:
        rules = _clean_rules(raw.get("rules"), i)
        if rules and q.get("correct"):
            raise ValueError(f"Câu {i}: chọn một cách chấm — đáp án chấp nhận hoặc tự chấm theo quy tắc.")
        if rules:
            q["rules"] = rules
    return q


def _clean_rules(raw, i):
    """Quy tắc tự chấm từ trình soạn → bản sạch; không bật quy tắc nào ⇒ None (người chấm). Lỗi ⇒ ValueError."""
    if not isinstance(raw, dict):
        return None
    r = {}
    mw = str(raw.get("min_words") if raw.get("min_words") is not None else "").strip()
    if mw:
        if not mw.isdigit() or not 1 <= int(mw) <= MAX_MIN_WORDS:
            raise ValueError(f"Câu {i}: số từ tối thiểu là số nguyên từ 1 đến {MAX_MIN_WORDS}.")
        r["min_words"] = int(mw)
    groups, seen = [], set()
    for line in raw.get("keywords") or []:
        group = []
        for alt in (line if isinstance(line, list) else str(line or "").split("/")):
            alt = _text(alt, MAX_KEYWORD)
            if not alt:
                continue
            key = " ".join(words(alt))
            if not key:
                raise ValueError(f"Câu {i}: từ khóa \"{alt}\" không có chữ hay số nào.")
            if key not in seen:
                seen.add(key)
                group.append(alt)
        if group:
            groups.append(group[:MAX_ALTS])
    if len(groups) > MAX_KEYWORDS:
        raise ValueError(f"Câu {i}: tối đa {MAX_KEYWORDS} từ khóa.")
    if groups:
        r["keywords"] = groups
        mk = str(raw.get("min_keywords") if raw.get("min_keywords") is not None else "").strip()
        if mk:
            if not mk.isdigit() or not 1 <= int(mk) <= len(groups):
                raise ValueError(f"Câu {i}: số từ khóa cần có là số nguyên từ 1 đến {len(groups)} (trống = tất cả).")
            if int(mk) < len(groups):
                r["min_keywords"] = int(mk)
    if raw.get("unique"):
        r["unique"] = True
    if raw.get("no_padding"):
        r["no_padding"] = True
    if not r:
        return None
    r["fail"] = FAIL_ZERO if raw.get("fail") == FAIL_ZERO else FAIL_MANUAL
    return r


def _shape(q):
    return (q["id"], q["type"], tuple(o["id"] for o in q.get("options") or []))


def clean_quiz(raw, old=None, locked=False):
    """Một bài kiểm tra từ trình soạn → {title, max_score, pass_score, questions}. Lỗi ⇒ ValueError (kèm tên bài).

    Chưa có câu nào ⇒ bản nháp (lưu được, chưa mở cho SV). Tổng điểm các câu phải bằng thang điểm. `locked` (đã có bài
    nộp): chỉ sửa chữ, ghi chú, đáp án, điểm, bắt buộc — không thêm / xoá / đổi thứ tự câu, đổi loại, thêm / xoá lựa
    chọn (bài đã nộp được chấm lại theo đáp án mới)."""
    raw = raw or {}
    title = _text(raw.get("title"), 200)
    if not title:
        raise ValueError("Đặt tên cho bài kiểm tra.")
    try:
        return _clean_quiz_body(raw, old, locked, title)
    except ValueError as exc:
        raise ValueError(f"{title}: {exc}")


def _time_limit(raw):
    v = str(raw.get("time_limit") if raw.get("time_limit") is not None else "").strip()
    if not v:
        return None
    if not v.isdigit() or not 1 <= int(v) <= MAX_TIME_LIMIT:
        raise ValueError(f"thời gian làm bài là số phút nguyên từ 1 đến {MAX_TIME_LIMIT} (để trống = không giới hạn).")
    return int(v)


def attempt_deadline(quiz, started_at):
    """Hạn nộp của một lượt làm (ISO): bắt đầu + `time_limit` phút, không quá giờ đóng bài."""
    start = datetime.fromisoformat(started_at) if isinstance(started_at, str) else started_at
    until = start + timedelta(minutes=(quiz or {}).get("time_limit") or 0)
    closes = (quiz or {}).get("closes_at")
    if closes:
        until = min(until, datetime.fromisoformat(closes))
    return until.isoformat()


def _clean_quiz_body(raw, old, locked, title):
    tl = _time_limit(raw)
    max_score, pass_score = _num(raw.get("max_score")), _num(raw.get("pass_score"))
    if not max_score or max_score <= 0:
        raise ValueError("nhập thang điểm tối đa.")
    if pass_score is None or not 0 < pass_score <= max_score:
        raise ValueError(f"điểm đạt phải lớn hơn 0 và không quá {fmt(max_score)}.")
    items = raw.get("questions") or []
    if not items:
        if locked:
            raise ValueError("đã có bài nộp — không xoá hết câu hỏi.")
        return {"title": title, "max_score": max_score, "pass_score": pass_score, "time_limit": tl, "questions": []}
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
    return {"title": title, "max_score": max_score, "pass_score": pass_score, "time_limit": tl, "questions": questions}


def public_questions(quiz):
    """Câu hỏi cho SV — bỏ đáp án, quy tắc tự chấm (từ khóa)."""
    return [{k: v for k, v in q.items() if k not in ("correct", "rules")} for q in (quiz or {}).get("questions") or []]


# ── Làm bài + chấm ───────────────────────────────────────────────────────────

def clean_answers(quiz, raw, partial=False):
    """Bài SV nộp → ({qid: giá trị hợp lệ}, {qid: lỗi}). Câu bắt buộc bỏ trống / giá trị sai ⇒ lỗi theo câu.

    `partial` (hết giờ, tự nộp): không báo lỗi — giữ câu hợp lệ, bỏ câu trống / sai (0 điểm)."""
    raw = raw if isinstance(raw, dict) else {}
    out, errors = {}, {}
    for q in (quiz or {}).get("questions") or []:
        qid, kind, v = q["id"], q["type"], raw.get(q["id"])
        ids = [o["id"] for o in q.get("options") or []]
        value = None
        if kind == SINGLE:
            value = v if isinstance(v, str) and v in ids else None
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
    return (out, {}) if partial else (out, errors)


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


def auto_scores(quiz, answers, dupes=()):
    """Điểm máy chấm khi nộp: {qid: điểm} — câu chờ người chấm (`auto_score` = None) không có mặt.
    `dupes`: các qid mà câu trả lời trùng bài nộp trước (quy tắc "không trùng bài khác")."""
    out = {}
    for q in (quiz or {}).get("questions") or []:
        s = auto_score(q, (answers or {}).get(q["id"]), q["id"] in dupes)
        if s is not None:
            out[q["id"]] = s
    return out


def rescore(quiz, qp, old_quiz=None, dupes=()):
    """Chấm lại bài đã nộp sau khi sửa đáp án / điểm / quy tắc: phần máy chấm tính lại; điểm người chấm giữ (kẹp ≤ điểm
    câu). Câu mà đề cũ (`old_quiz`) cho MÁY chấm, nay phải chờ người chấm ⇒ bỏ điểm cũ để câu về "Chờ chấm"."""
    answers = (qp or {}).get("answers") or {}
    old = (qp or {}).get("scores") or {}
    before = {q["id"]: q for q in (old_quiz or {}).get("questions") or []}
    out = {}
    for q in (quiz or {}).get("questions") or []:
        qid = q["id"]
        a, dup = answers.get(qid), qid in dupes
        s = auto_score(q, a, dup)
        if s is not None:
            out[qid] = s
        elif qid in old and not (qid in before and auto_score(before[qid], a, dup) is not None):
            out[qid] = min(old[qid], q["points"])
    return out


def pending_questions(quiz, qp):
    """Câu người chấm SV đã trả lời mà chưa có điểm."""
    scores = (qp or {}).get("scores") or {}
    return [q for q in (quiz or {}).get("questions") or [] if q["id"] not in scores]


def clean_grade(quiz, scores, answers=None, dupes=()):
    """Điểm người chấm nhập → {qid: điểm}; chỉ nhận câu máy không chấm (`answers` có ⇒ theo `auto_score` của câu trả
    lời, không có ⇒ theo `is_auto`); ngoài khoảng 0..điểm câu ⇒ ValueError."""
    out = {}
    by_id = {q["id"]: q for q in (quiz or {}).get("questions") or []}
    for qid, raw in (scores if isinstance(scores, dict) else {}).items():
        q = by_id.get(qid)
        if q is None or raw in ("", None):
            continue
        machine = is_auto(q) if answers is None else auto_score(q, answers.get(qid), qid in dupes) is not None
        if machine:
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
    if q["type"] == SINGLE:
        return labels.get(a, "")
    if q["type"] == DATE:
        y, m, d = a.split("-")
        return f"{d}/{m}/{y}"
    return str(a)


def correct_text(q):
    c = q.get("correct") or []
    if q["type"] in CHOICE_TYPES:
        return "; ".join(o["label"] for o in q.get("options") or [] if o["id"] in c)
    if q["type"] == DATE and c:
        return answer_text(q, c[0])
    return " / ".join(c)


def quiz_summary(quiz, submitted_at, scores):
    """Bài đã nộp (giờ nộp + điểm từng câu) → tóm tắt lưu ở `progress.quizzes[zid]`."""
    r = quiz_result(quiz, {"submitted_at": submitted_at, "scores": scores or {}})
    return {"state": r["state"], "score": r["score"], "pending": r["pending"], "submitted_at": submitted_at}


def quiz_result(quiz, qp):
    """{state, score, max, pending} — state: todo | grading | passed | failed. `qp`: {submitted_at, scores}."""
    max_score = (quiz or {}).get("max_score") or 0
    if not qp or not qp.get("submitted_at"):
        return {"state": TODO, "score": None, "max": max_score, "pending": 0}
    pending = len(pending_questions(quiz, qp))
    score = round(sum((qp.get("scores") or {}).values()), 2)
    if pending:
        return {"state": GRADING, "score": score, "max": max_score, "pending": pending}
    passed = score >= (quiz or {}).get("pass_score", max_score)
    return {"state": PASSED if passed else FAILED, "score": score, "max": max_score, "pending": 0}


def _summary_result(quiz, summary):
    """Tóm tắt đã lưu → cùng dạng `quiz_result` (bài chưa nộp ⇒ todo)."""
    if not summary.get("submitted_at"):
        return {"state": TODO, "score": None, "max": quiz.get("max_score") or 0, "pending": 0}
    return {"state": summary.get("state") or GRADING, "score": summary.get("score"),
            "max": quiz.get("max_score") or 0, "pending": summary.get("pending") or 0}


def quizzes_result(config, progress):
    """Gộp mọi bài kiểm tra: {state, passed, total, items: [(bài, kết quả)]}.

    Một bài Không đạt ⇒ failed; tất cả Đạt ⇒ passed; còn bài Chờ chấm (các bài khác đạt / chờ chấm) ⇒ grading; còn lại todo."""
    items = [(z, _summary_result(z, quiz_progress(progress, z["id"]))) for z in quizzes_of(config)]
    st = [r["state"] for _, r in items]
    passed = st.count(PASSED)
    if not items:
        state = TODO
    elif FAILED in st:
        state = FAILED
    elif passed == len(st):
        state = PASSED
    elif all(x in (PASSED, GRADING) for x in st):
        state = GRADING
    else:
        state = TODO
    return {"state": state, "passed": passed, "total": len(items), "items": items}


# ── Trạng thái từng cách + kết luận ──────────────────────────────────────────

def method_state(config, progress, method):
    progress = progress or {}
    if method == ATTENDANCE:
        return (progress.get(ATTENDANCE) or {}).get("state") or TODO
    if method == QUIZ:
        return quizzes_result(config, progress)["state"]
    ep = progress.get(EVIDENCE) or {}
    return ep.get("state") if ep.get("files") else TODO


def states(config, progress):
    return {m: method_state(config, progress, m) for m in methods_of(config)}


def verdict(config, progress):
    """Kết luận chung theo các cách đã chọn: completed | absent | failed | None (chưa đủ / không có cách nào)."""
    st = states(config, progress)
    if not st:
        return None
    if st.get(ATTENDANCE) in (ABSENT, *ABSENT_KINDS):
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
