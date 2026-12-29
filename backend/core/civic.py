"""Sinh hoạt công dân phía Hub: tiến độ SHCD của SV, đợt SV được đăng ký, đăng ký / hủy.

Dashboard tạo đợt + buổi / ca + đối tượng + ghi nhận hoàn thành (`dashboard_iuoss/civic/`). Hub chỉ ghi
`civic_participants`. Luật hệ × khóa ở `civic_rules.py` (song sinh Dashboard `civic/rules.py`).
Nghiệp vụ: dashboard_iuoss/docs/CIVIC_ACTIVITIES.md.

- SV thấy đợt khi: đã công bố VÀ ((thuộc đối tượng chung VÀ đang thiếu đúng loại SHCD của đợt) HOẶC có trong danh sách
  chỉ định / bổ sung VÀ chưa hoàn thành loại đó), hoặc SV đã có dòng tham gia ở đợt (để theo dõi kết quả).
- Đăng ký / hủy chỉ trong thời gian đăng ký. Tự nhận theo sức chứa từng buổi / ca (không cần duyệt).
- Đối tượng Theo bộ lọc chia NHÓM ĐĂNG KÝ (luật ở civic_rules.py): SV thuộc nhóm nào thì đăng ký / đổi buổi / hủy trong
  thời gian của nhóm đó và tính vào số lượng của nhóm (`progress.group`, ghi lúc đăng ký). SV chỉ có trong danh sách bổ
  sung dùng thời gian chung của đợt. Nhóm chọn riêng buổi / ca (`slot_ids`, trống = mọi buổi): SV của nhóm chỉ thấy và
  đăng ký / đổi sang được các buổi đó; SV đã ở buổi ngoài danh sách (staff đổi nhóm sau) vẫn giữ và thấy buổi của mình.
  Nhóm bật "Chỉ nhận đăng ký mới" (`new_only`, dùng cho đợt đăng ký bổ sung): trong thời gian của nhóm chỉ SV chưa đăng
  ký / đã hủy được đăng ký; SV đang có đăng ký không hủy / đổi buổi được (`locked_by_new_only`).
- Một loại SHCD chỉ giữ MỘT đăng ký chưa xét: đang "Đã đăng ký" ở đợt khác cùng loại ⇒ phải hủy đợt đó trước.
- Đợt đã CHỐT KẾT QUẢ (`completion.finalized`, Dashboard) ⇒ không đăng ký / hủy / nộp bài kiểm tra / nộp minh chứng được nữa.
- Bài kiểm tra / nơi nộp minh chứng chỉ hiện khi Phòng CTSV cho hiện (`published`) và đã tới giờ hẹn nếu có (`visible_at`)
  — `cp.is_visible`, xét theo giờ máy chủ ở từng lần gọi; đề kiểm tra chỉ cho SV đã đăng ký.
  Bài kiểm tra chưa hiện: KHÔNG lộ gì (tên, số bài, giờ hẹn); gọi thẳng ⇒ 404. Bài SV đã nộp vẫn hiện
  cho chính SV đó dù sau đó bị ẩn.
- Điểm danh bắt buộc: SV chỉ làm bài kiểm tra / nộp minh chứng sau khi Phòng CTSV điểm danh Có mặt (`cp.needs_attendance`).
- Mô tả đợt là HTML từ CKEditor (Dashboard) — luôn lọc lại (`richtext.sanitize`) trước khi trả; mô tả chữ trơn cũ ⇒
  đoạn văn + xuống dòng.
- Bài kiểm tra có giới hạn thời gian (`time_limit` phút): đề chỉ trả sau khi SV bấm Bắt đầu (`start_quiz` ghi giờ máy chủ
  một lần vào `progress.quiz_starts`); nộp tới hạn + `cp.SUBMIT_GRACE` giây, quá thì từ chối. Đồng hồ trên Hub đếm theo
  giờ máy chủ (`server_now`) — đổi giờ máy, tải lại, đổi thiết bị đều không kéo dài được.
- Câu chữ tự chấm theo quy tắc (`cp.rule_check`, 24/12/2026): chấm ngay lúc nộp. Quy tắc "không trùng bài khác": lưu dấu
  vân tay câu trả lời vào `answers[cp.KEYS]`, trùng bài đã nộp ⇒ không thỏa. Đề trả cho SV không có quy tắc (từ khóa),
  bài làm trả lại cho SV bỏ `answers[cp.KEYS]`.
"""
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from students.models import Student

from . import civic_completion as cp
from . import civic_rules as rules
from .insurance_contract import WorkflowError
from .insurance_files import inspect_upload
from .richtext import sanitize
from .civic_models import CivicParticipant as P
from .civic_models import CivicQuizSubmission as Sub
from .civic_models import CivicSession as S
from .civic_models import CivicSessionStudent as Aud

PAST_DAYS = 120          # đợt đã qua vẫn hiện với SV đã tham gia


class CivicError(ValueError):
    def __init__(self, message, *, code='', errors=None):
        self.code = code
        self.errors = errors or {}
        super().__init__(message)


# ── Hồ sơ + tiến độ ──────────────────────────────────────────────────────────

def all_students_q(prefix=''):
    """SV bậc đại học có trạng thái Đang học, trừ SV trao đổi. Bản đối ứng: dashboard civic/services.py::all_students_q."""
    return Q(**{f'{prefix}current_degree_level__code': rules.BACHELOR,
                f'{prefix}current_status__status_group': 'ACTIVE'}) & ~Q(
        **{f'{prefix}current_student_code__regex': rules.EXCHANGE_CODE_RE})


def _facts(student):
    lvl, st = student.current_degree_level, student.current_status
    return {'degree': lvl.code if lvl else None, 'status_group': st.status_group if st else None,
            'year': student.academic_entry_year, 'department_id': student.current_department_id,
            'major': student.detailed_major_code}


def done_components(student):
    return set(P.objects.filter(student_id=student.pk, status=P.COMPLETED).order_by()
               .values_list('session__component', flat=True))


def evaluate(student, done=None):
    f = _facts(student)
    return rules.evaluate(f['degree'], f['major'], f['year'], done_components(student) if done is None else done,
                          student.current_student_code)


def progress(student):
    """Tiến độ cho trang SHCD: hệ, đợt bắt buộc, từng loại đã đạt ở đợt nào, còn thiếu gì."""
    parts = list(P.objects.filter(student_id=student.pk, status=P.COMPLETED).select_related('session')
                 .order_by('created_at'))
    done = {p.session.component for p in parts}
    ev = evaluate(student, done)
    required = {c for g in ev['groups'] for c in g}
    items = []
    for comp in rules.COMPONENTS:
        hits = [p for p in parts if p.session.component == comp]
        items.append({
            'component': comp, 'label': rules.COMPONENT_LABELS[comp], 'required': comp in required,
            'done': bool(hits), 'missing': comp in ev['missing'],
            'sessions': [{'title': p.session.title, 'date': _completed_date(p)} for p in hits],
        })
    return {
        'track': ev['track'], 'track_label': rules.TRACK_LABELS.get(ev['track'], '') if ev['track'] else '',
        'requirement': ev['requirement'], 'result': ev['result'], 'result_label': rules.RESULT_LABELS[ev['result']],
        'missing_groups': [rules.group_label(g) for g, ok in zip(ev['groups'], ev['met']) if not ok],
        'items': items,
    }


def _completed_date(p):
    """Ngày tham gia: đợt chỉ ghi nhận ⇒ ngày ghi nhận; đợt đăng ký ⇒ ngày của buổi đã học."""
    s = p.session
    if s.kind == S.KIND_RECORD:
        return s.held_on.isoformat() if s.held_on else None
    slot = _slot(s, p.slot_id) or (_slots(s)[0] if _slots(s) else None)
    return timezone.localtime(parse_datetime(slot['starts_at'])).date().isoformat() if slot else None


# ── Đợt SV được thấy / đăng ký ───────────────────────────────────────────────

def _slots(session):
    return list(session.slots or [])


def _slot(session, slot_id):
    return next((s for s in _slots(session) if s.get('id') == slot_id), None) if slot_id else None


def _range(session):
    return _range_of(_slots(session))


def _range_of(slots):
    starts = [parse_datetime(s['starts_at']) for s in slots if s.get('starts_at')]
    ends = [parse_datetime(s['ends_at']) for s in slots if s.get('ends_at')]
    return (min(starts) if starts else None), (max(ends) if ends else None)


# Bản đối ứng: dashboard civic/models.py::CivicSession.registration_state — sửa luật phải sửa cả hai.
def finalized(session):
    return bool((session.completion or {}).get('finalized'))


def registration_state(session, now=None):
    """unset | upcoming | open | closed của CẢ ĐỢT (đợt đã chốt kết quả ⇒ closed); gộp thời gian chung + các nhóm."""
    if finalized(session):
        return 'closed'
    now = now or timezone.now()
    states = [rules.window_state(g.get('opens_at'), g.get('closes_at'), now) for g in groups_of(session) if g.get('opens_at')]
    # Theo bộ lọc: thời gian chung chỉ cho danh sách bổ sung — chỉ tính khi danh sách có SV (bản đối ứng: Dashboard
    # CivicSession.registration_windows).
    if (session.audience_mode != S.MODE_FILTER or Aud.objects.filter(session_id=session.pk).exists()
            or any(not g.get('opens_at') for g in groups_of(session))):                  # bộ lọc kiểu cũ dùng thời gian chung
        states.append(rules.window_state(session.registration_opens_at, session.registration_closes_at, now))
    return rules.combined_state(states)


def groups_of(session):
    return rules.audience_groups(session.audience_filter) if session.audience_mode == S.MODE_FILTER else []


def placement(student, session, part=None):
    """Nhóm đăng ký áp cho SV (None = thời gian chung): dòng đang hiệu lực giữ nhóm đã ghi lúc đăng ký; chưa đăng ký /
    đã hủy thì xét theo hồ sơ hiện tại."""
    if part is not None and part.status != P.CANCELLED:
        return rules.group_by_id(session.audience_filter, (part.progress or {}).get('group')) \
            if session.audience_mode == S.MODE_FILTER else None
    if session.audience_mode != S.MODE_FILTER:
        return None
    f = _facts(student)
    return rules.group_for(session.audience_filter, f['degree'], f['status_group'], f['year'], f['department_id'],
                           rules.track_for(f['major']))


def student_slots(session, group, part=None):
    """Buổi / ca SV được thấy và chọn: buổi của nhóm (`civic_rules.group_slot_ids`) + buổi SV đang giữ (nếu nằm ngoài)."""
    slots = _slots(session)
    ids = set(rules.group_slot_ids(group, slots))
    if part is not None and part.status != P.CANCELLED and part.slot_id:
        ids.add(part.slot_id)
    return [s for s in slots if s['id'] in ids]


def locked_by_new_only(group, part):
    """Nhóm chỉ nhận đăng ký mới mà SV đang có đăng ký (chưa hủy) ⇒ không hủy / đổi buổi được."""
    return bool(group and group.get('new_only') and part is not None and part.status != P.CANCELLED)


def new_only_message(group):
    return (f'Đợt đăng ký bổ sung của {group.get("label") or "nhóm"} chỉ nhận sinh viên chưa đăng ký — đăng ký hiện tại '
            'được giữ nguyên, không hủy / đổi buổi được. Liên hệ Phòng CTSV nếu cần.')


def student_window(session, group, now=None, part=None):
    """(trạng thái, mở, đóng) thời gian đăng ký / hủy áp cho SV — của nhóm nếu nhóm có thời gian riêng. `part` thuộc nhóm
    chỉ nhận đăng ký mới ⇒ closed."""
    if group and group.get('opens_at'):
        opens, closes = parse_datetime(group['opens_at']), parse_datetime(group['closes_at'])
    else:
        opens, closes = session.registration_opens_at, session.registration_closes_at
    state = 'closed' if finalized(session) else rules.window_state(opens, closes, now or timezone.now())
    if state == 'open' and locked_by_new_only(group, part):
        state = 'closed'
    return state, opens, closes


def group_taken(session, gid, exclude_student=None):
    qs = P.objects.filter(session_id=session.pk, status__in=P.ACTIVE, progress__group=gid)
    if exclude_student is not None:
        qs = qs.exclude(student_id=exclude_student)
    return qs.count()


def in_audience(student, session, listed=None):
    """(thuộc đối tượng chung, có trong danh sách chỉ định / bổ sung)."""
    if listed is None:
        listed = Aud.objects.filter(session_id=session.pk, student_id=student.pk).exists()
    f = _facts(student)
    if session.audience_mode == S.MODE_ALL:
        general = f['degree'] == rules.BACHELOR and f['status_group'] == 'ACTIVE'
    elif session.audience_mode == S.MODE_FILTER:
        # Thuộc một trong các nhóm đăng ký (bộ lọc kiểu cũ = một nhóm) — không xét thẳng `audience_filter`.
        general = rules.group_for(session.audience_filter, f['degree'], f['status_group'], f['year'],
                                  f['department_id'], rules.track_for(f['major'])) is not None
    else:
        general = False
    return general, listed


def eligibility(student, session, done=None, listed=None):
    """'' nếu được đăng ký đợt này (bỏ qua thời gian / sức chứa), ngược lại câu lý do."""
    done = done_components(student) if done is None else done
    general, listed = in_audience(student, session, listed)
    label = rules.COMPONENT_LABELS.get(session.component, session.component)
    if session.component in done:
        return f'Sinh viên đã hoàn thành SHCD {label}.'
    if listed:
        return ''
    if not general:
        return 'Sinh viên không thuộc đối tượng của đợt này.'
    ev = evaluate(student, done)
    if ev['result'] == rules.RESULT_UNKNOWN:
        return 'Chưa xác định được hệ đào tạo của sinh viên — liên hệ Phòng CTSV.'
    if session.component not in ev['missing']:
        return f'Sinh viên không cần học SHCD {label}.'
    return ''


def visible_sessions(student, now=None):
    """[(đợt, dòng tham gia | None, lý do không được đăng ký)] — đợt SV được thấy."""
    now = now or timezone.now()
    sessions = list(S.objects.filter(kind=S.KIND_REGISTER, published_at__isnull=False).order_by('-created_at'))
    parts = {p.session_id: p for p in P.objects.filter(student_id=student.pk, session__in=sessions)}
    listed = set(Aud.objects.filter(student_id=student.pk, session__in=sessions).values_list('session_id', flat=True))
    done = done_components(student)
    out = []
    for s in sessions:
        part = parts.get(s.pk)
        _, end = _range(s)
        if end and now - end > timedelta(days=PAST_DAYS) and not part:
            continue
        reason = eligibility(student, s, done, s.pk in listed)
        if part or not reason:
            out.append((s, part, reason))
    return out


def get_session(student, pk):
    for s, part, reason in visible_sessions(student):
        if s.pk == pk:
            return s, part, reason
    return None


def slot_taken(session):
    out = {}
    for sid in P.objects.filter(session_id=session.pk, status__in=P.ACTIVE).order_by().values_list('slot_id', flat=True):
        out[sid] = out.get(sid, 0) + 1
    return out


# ── Trình bày ────────────────────────────────────────────────────────────────

def _iso(dt):
    return timezone.localtime(dt).isoformat() if dt else None


def _my(session, part):
    if not part:
        return None
    slot = _slot(session, part.slot_id)
    return {'status': part.status, 'status_label': part.status_label,
            'excused': part.absent_kind == cp.EXCUSED, 'partial': part.absent_kind == cp.PARTIAL,
            'slot_id': part.slot_id, 'slot_label': (slot or {}).get('label', ''), 'note': part.note or ''}


def serialize(student, session, part, reason, now=None, detail=False):
    now = now or timezone.now()
    group = placement(student, session, part)
    shown = student_slots(session, group, part)
    start, end = _range(session) if len(shown) == len(_slots(session)) else _range_of(shown)
    state, opens, closes = student_window(session, group, now, part)
    out = {
        'id': session.pk, 'title': session.title, 'component': session.component,
        'component_label': rules.COMPONENT_LABELS.get(session.component, session.component),
        'location': session.location or '', 'starts_at': _iso(start), 'ends_at': _iso(end),
        'ended': bool(end and now >= end), 'registration_state': state,
        'registration_opens_at': _iso(opens), 'registration_closes_at': _iso(closes),
        'slot_count': len(shown), 'my': _my(session, part),
        'eligible': not reason, 'reason': reason,
        'locked_note': new_only_message(group) if locked_by_new_only(group, part) and rules.window_state(
            opens, closes, now) == 'open' and not finalized(session) else '',
    }
    if detail:
        out['group'] = None
        if group and group.get('label'):
            taken, cap = group_taken(session, group['id']), group.get('capacity')
            mine = bool(part and part.status != P.CANCELLED)
            out['group'] = {'label': group['label'], 'capacity': cap, 'taken': taken,
                            'full': bool(cap) and taken >= cap and not mine}
        out['completion'] = completion_view(session, part, now)
        taken = slot_taken(session)
        out['description'] = sanitize(session.description or '', rich=True)
        out['slots'] = [{
            'id': s['id'], 'label': s.get('label') or '', 'starts_at': _iso(parse_datetime(s['starts_at'])),
            'ends_at': _iso(parse_datetime(s['ends_at'])), 'location': s.get('location') or session.location or '',
            'capacity': s.get('capacity'), 'taken': taken.get(s['id'], 0),
            'full': bool(s.get('capacity')) and taken.get(s['id'], 0) >= s['capacity'],
        } for s in shown]
    return out


def overview(student):
    now = timezone.now()
    return {'progress': progress(student),
            'sessions': [serialize(student, s, p, r, now) for s, p, r in visible_sessions(student, now)]}


# ── Trang công khai (link / QR chia sẻ) ─────────────────────────────────────

STATUS_LABELS = {'ACTIVE': 'Đang học', 'SUSPENDED': 'Tạm dừng / tạm nghỉ', 'GRADUATED': 'Đã tốt nghiệp',
                 'WITHDRAWN': 'Đã nghỉ học / rút hồ sơ', 'UNKNOWN': 'Chưa xác định'}


def public_session(pk):
    """Đợt đăng ký đã công bố — trang công khai không cần đăng nhập."""
    return S.objects.filter(pk=pk, kind=S.KIND_REGISTER, published_at__isnull=False).first()


def _criteria(group):
    """Tiêu chí của nhóm đăng ký thành câu ngắn: "Khóa 2023 · Khoa CNTT · Hệ IU · Đang học"."""
    from students.models import Department
    parts = []
    if group.get('years'):
        parts.append('Khóa ' + ', '.join(str(y) for y in sorted(group['years'])))
    if group.get('department_ids'):
        names = sorted(set(Department.objects.filter(pk__in=group['department_ids']).values_list('name_vi', flat=True)))
        parts.append(', '.join(names))
    if group.get('tracks'):
        parts.append('Hệ ' + ', '.join(rules.TRACK_LABELS.get(t, 'chưa xác định') for t in group['tracks']))
    if group.get('status_groups'):
        parts.append(', '.join(STATUS_LABELS.get(s, s) for s in group['status_groups']))
    return ' · '.join(parts)


def serialize_public(session, now=None):
    """Thông tin chung của đợt cho người chưa đăng nhập: không có kết quả, bài kiểm tra, minh chứng, số chỗ đã đăng ký.
    Ai được đăng ký do trang trong Hub xét (sau khi đăng nhập)."""
    now = now or timezone.now()
    start, end = _range(session)
    names = {x['id']: x.get('label') or f'Buổi {i}' for i, x in enumerate(_slots(session), start=1)}
    groups = [{'label': g.get('label') or '', 'criteria': _criteria(g),
               'slots': [names[i] for i in rules.group_slot_ids(g, _slots(session))] if g.get('slot_ids') else [],
               'registration_opens_at': _iso(parse_datetime(g['opens_at'])) if g.get('opens_at') else None,
               'registration_closes_at': _iso(parse_datetime(g['closes_at'])) if g.get('closes_at') else None,
               'registration_state': 'closed' if finalized(session) else
               rules.window_state(g.get('opens_at'), g.get('closes_at'), now)}
              for g in groups_of(session) if g.get('opens_at')]
    return {
        'id': session.pk, 'title': session.title, 'component': session.component,
        'component_label': rules.COMPONENT_LABELS.get(session.component, session.component),
        'description': sanitize(session.description or '', rich=True), 'location': session.location or '',
        'starts_at': _iso(start), 'ends_at': _iso(end), 'ended': bool(end and now >= end),
        'registration_state': registration_state(session, now),
        'registration_opens_at': _iso(session.registration_opens_at),
        'registration_closes_at': _iso(session.registration_closes_at),
        'audience': session.audience_mode, 'groups': groups,
        'slots': [{'label': s.get('label') or '', 'starts_at': _iso(parse_datetime(s['starts_at'])),
                   'ends_at': _iso(parse_datetime(s['ends_at'])), 'location': s.get('location') or session.location or ''}
                  for s in _slots(session)],
    }


# ── Đăng ký / hủy ────────────────────────────────────────────────────────────

def register(student, session, slot_id, now=None):
    """Đăng ký mới / đổi buổi / đăng ký lại sau khi hủy. Lỗi ⇒ CivicError."""
    now = now or timezone.now()
    with transaction.atomic():
        session = S.objects.select_for_update().get(pk=session.pk)     # khoá dòng đợt: đếm chỗ không vượt
        part = P.objects.select_for_update().filter(session_id=session.pk, student_id=student.pk).first()
        group = placement(student, session, part)
        state = student_window(session, group, now)[0]
        if state == 'open' and locked_by_new_only(group, part) and part.status == P.REGISTERED:
            raise CivicError(new_only_message(group), code='closed')
        if state != 'open':
            raise CivicError('Đợt không trong thời gian nhận đăng ký'
                             + (f' của {group["label"]}.' if group and group.get('label') else '.'), code='closed')
        slots = student_slots(session, group, part)
        if not slot_id and len(slots) == 1:
            slot_id = slots[0]['id']
        slot = _slot(session, slot_id)
        if slot is None:
            raise CivicError('Chọn buổi / ca tham dự.')
        if slot not in slots:
            raise CivicError(f'Buổi / ca này không dành cho {group.get("label") or "nhóm của sinh viên"}. '
                             'Chọn buổi khác.', code='closed')
        if part and part.status in (P.COMPLETED, P.ABSENT, P.FAILED):
            raise CivicError('Đợt này đã được Phòng CTSV ghi nhận, không đăng ký lại được.', code='closed')
        reason = eligibility(student, session)
        if reason and not (part and part.status == P.REGISTERED):
            raise CivicError(reason, code='closed')
        other = (P.objects.filter(student_id=student.pk, status=P.REGISTERED, session__component=session.component)
                 .exclude(session_id=session.pk).select_related('session').first())
        if other:
            raise CivicError(f'Sinh viên đang đăng ký đợt "{other.session.title}" cùng loại — hủy đăng ký đó trước.',
                             code='conflict')
        cap = slot.get('capacity')
        if cap:
            taken = (P.objects.filter(session_id=session.pk, slot_id=slot_id, status__in=P.ACTIVE)
                     .exclude(student_id=student.pk).count())
            if taken >= cap:
                raise CivicError('Buổi / ca này đã đủ chỗ. Chọn buổi khác.', code='full')
        renew = part is None or part.status == P.CANCELLED
        if renew and group and group.get('capacity') and group_taken(session, group['id'], student.pk) >= group['capacity']:
            raise CivicError(f'{group.get("label") or "Nhóm"} đã đủ số lượng đăng ký.', code='full')
        gid = group['id'] if group else None
        if part is None:
            try:
                with transaction.atomic():
                    part = P.objects.create(session_id=session.pk, student_id=student.pk,
                                            student_code=student.current_student_code, slot_id=slot_id,
                                            status=P.REGISTERED, source='hub', registered_at=now,
                                            progress={'group': gid} if gid else {})
            except IntegrityError:
                raise CivicError('Đăng ký vừa được gửi ở nơi khác. Hãy tải lại trang.', code='conflict')
        else:
            if part.status == P.CANCELLED:
                part.registered_at, part.cancelled_at = now, None
                progress = {k: v for k, v in (part.progress or {}).items() if k != 'group'}
                part.progress = {**progress, 'group': gid} if gid else progress
            part.status, part.slot_id = P.REGISTERED, slot_id
            part.student_code = student.current_student_code
            part.save(update_fields=['status', 'slot_id', 'registered_at', 'cancelled_at', 'student_code', 'progress',
                                     'updated_at'])
    return part


def cancel(student, session, now=None):
    if finalized(session):
        raise CivicError('Đợt đã chốt kết quả, không hủy được. Liên hệ Phòng CTSV nếu cần.', code='closed')
    with transaction.atomic():
        part = P.objects.select_for_update().filter(session_id=session.pk, student_id=student.pk).first()
        if part is None or part.status != P.REGISTERED:
            raise CivicError('Không có đăng ký để hủy.', code='closed')
        group = placement(student, session, part)
        state = student_window(session, group, now)[0]
        if state == 'open' and locked_by_new_only(group, part):
            raise CivicError(new_only_message(group), code='closed')
        if state != 'open':
            raise CivicError('Đã hết thời gian đăng ký, không hủy được. Liên hệ Phòng CTSV nếu cần.', code='closed')
        pr = part.progress or {}
        if Sub.objects.filter(participant_id=part.pk).exists() or (pr.get(cp.EVIDENCE) or {}).get('files'):
            raise CivicError('Đã nộp bài kiểm tra / minh chứng — không hủy được. Liên hệ Phòng CTSV nếu cần.', code='closed')
        part.status, part.cancelled_at = P.CANCELLED, timezone.now()
        part.save(update_fields=['status', 'cancelled_at', 'updated_at'])
    return part


# ── Cách ghi nhận hoàn thành: SV làm bài kiểm tra, nộp minh chứng (luật ở civic_completion.py) ──────────

EVIDENCE_DIR = 'civic'
MAX_PDF_BYTES = 10 * 1024 * 1024
OPEN_STATUSES = (P.REGISTERED, P.COMPLETED, P.FAILED)     # còn được làm bài kiểm tra / nộp minh chứng


def _window_state(cfg, now=None, session=None):
    if session is not None and finalized(session):
        return 'closed'
    opens, closes = parse_datetime((cfg or {}).get('opens_at') or ''), parse_datetime((cfg or {}).get('closes_at') or '')
    if not opens or not closes:
        return 'unset'
    now = now or timezone.now()
    if now < opens:
        return 'upcoming'
    return 'closed' if now >= closes else 'open'


def completion_view(session, part, now=None):
    """Phần "Hoàn thành đợt" cho trang chi tiết: các cách đã chọn + tiến độ của chính SV.

    Chưa được điểm danh Có mặt ⇒ không trả gì (SV chưa thấy đợt yêu cầu những gì); có mặt rồi ⇒ điểm danh + bài kiểm tra /
    minh chứng đang hiện (`cp.is_visible`, hoặc đã nộp)."""
    now = now or timezone.now()
    config = session.completion or {}
    methods = cp.methods_of(config)
    progress = (part.progress if part else None) or {}
    if not cp.attended(progress):
        return {'methods': [], 'items': []}
    mine = set(Sub.objects.filter(participant_id=part.pk).values_list('quiz_id', flat=True)) if part else set()
    out = {'methods': methods, 'items': []}
    locked = cp.needs_attendance(config, progress)          # chưa điểm danh Có mặt ⇒ chưa làm bài kiểm tra / nộp minh chứng
    for m in methods:
        state = cp.method_state(config, progress, m)
        item = {'method': m, 'label': cp.METHOD_LABELS[m], 'state': state, 'state_label': cp.STATE_LABELS[m][state],
                'locked': locked and m != cp.ATTENDANCE}
        if m == cp.QUIZ:
            agg = cp.quizzes_result(config, progress)
            shown = [(z, r) for z, r in agg['items'] if cp.is_visible(z, now) or z['id'] in mine]
            if not shown:
                continue                                   # chưa hiện bài nào ⇒ không lộ gì về bài kiểm tra
            item.update(passed=sum(r['state'] == cp.PASSED for _, r in shown), total=len(shown), quizzes=[{
                'id': z['id'], 'title': z['title'], 'ready': cp.quiz_ready(z),
                'window': _window_state(z, now, session) if cp.quiz_ready(z) else 'unset',
                'opens_at': z.get('opens_at'), 'closes_at': z.get('closes_at'), 'questions': len(z.get('questions') or []),
                'max_score': cp.fmt(z.get('max_score')), 'pass_score': cp.fmt(z.get('pass_score')),
                'time_limit': z.get('time_limit'), **_attempt_state(z, progress, z['id'] in mine, now),
                'state': r['state'], 'state_label': cp.STATE_LABELS[cp.QUIZ][r['state']],
                'score': cp.fmt(r['score']) if r['state'] in (cp.PASSED, cp.FAILED) else '',
            } for z, r in shown])
        elif m == cp.EVIDENCE:
            ev = config.get(cp.EVIDENCE) or {}
            ep = progress.get(cp.EVIDENCE) or {}
            visible = cp.is_visible(ev, now)
            if not (visible or ep.get('files')):
                continue                                   # chưa hiện ⇒ không lộ gì về minh chứng
            item.update(published=True, window=_window_state(ev, now, session) if visible else 'closed', opens_at=ev.get('opens_at'), closes_at=ev.get('closes_at'),
                        instructions=ev.get('instructions', ''), accept=ev.get('accept', 'any'),
                        accept_label=cp.ACCEPT_LABELS.get(ev.get('accept', 'any'), ''), max_files=ev.get('max_files', 1),
                        files=[{'name': f.get('name'), 'size': f.get('size')} for f in ep.get('files') or []],
                        note=ep.get('note', '') if ep.get('state') == cp.REJECTED else '')
        out['items'].append(item)
    out['methods'] = [i['method'] for i in out['items']]
    return out


def _check_attended(session, part):
    if cp.needs_attendance(session.completion or {}, part.progress):
        raise CivicError('Làm bài kiểm tra / nộp minh chứng sau khi Phòng CTSV điểm danh sinh viên có mặt.', code='closed')


def _attempt(progress, zid):
    return ((progress or {}).get('quiz_starts') or {}).get(zid) or {}


def _deadline(quiz, att):
    """Hạn nộp của lượt đã bắt đầu — giữ hạn lúc bắt đầu, nhưng staff dời giờ đóng sớm hơn thì theo giờ đóng."""
    until = parse_datetime(att['until'])
    closes = parse_datetime(quiz.get('closes_at') or '')
    return min(until, closes) if closes else until


def _attempt_state(quiz, progress, submitted, now):
    """{started, expired} của lượt làm bài có giới hạn thời gian (bài không giới hạn ⇒ cả hai False)."""
    att = _attempt(progress, quiz['id']) if quiz.get('time_limit') else {}
    if not att:
        return {'started': False, 'expired': False}
    late = now > _deadline(quiz, att) + timedelta(seconds=cp.SUBMIT_GRACE)
    return {'started': True, 'expired': late and not submitted}


def _apply(part, config):
    new = cp.next_status(part.status, config, part.progress)
    if new:
        part.status = new
        part.marked_at = timezone.now() if new in (P.COMPLETED, P.ABSENT, P.FAILED) else None


def _locked_part(session, student):
    part = P.objects.select_for_update().filter(session_id=session.pk, student_id=student.pk).first()
    if part is None or part.status not in OPEN_STATUSES:
        raise CivicError('Sinh viên chưa đăng ký đợt này (hoặc đã hủy / vắng).', code='closed')
    return part


def _quiz(config, zid, now, mine=False):
    """Bài kiểm tra SV được biết tới: đang hiện, hoặc chính SV đã nộp (`mine`). Không có / chưa hiện ⇒ 404 như nhau."""
    quiz = cp.quiz_of(config, zid) if cp.QUIZ in cp.methods_of(config) else None
    if quiz is None or not (cp.is_visible(quiz, now) or mine):
        raise CivicError('Không tìm thấy bài kiểm tra.', code='not_found')
    return quiz


def quiz_for(student, session, part, zid, now=None):
    """Đề một bài kiểm tra cho SV đã đăng ký (không có đáp án) + bài đã nộp nếu có. Bài chưa hiện ⇒ chỉ SV đã nộp xem."""
    now = now or timezone.now()
    config = session.completion or {}
    mine = Sub.objects.filter(participant_id=part.pk, quiz_id=zid).first() if part else None
    quiz = _quiz(config, zid, now, mine=mine is not None)
    if mine is None and not (part and part.status in OPEN_STATUSES):
        raise CivicError('Đăng ký đợt để xem và làm bài kiểm tra.', code='closed')
    res = cp.quiz_result(quiz, {'submitted_at': mine.submitted_at, 'scores': mine.scores} if mine else {})
    progress = (part.progress if part else None) or {}
    att = _attempt(progress, zid) if quiz.get('time_limit') else {}
    timing = _attempt_state(quiz, progress, mine is not None, now)
    need = mine is None and cp.needs_attendance(config, progress)
    # Đề chỉ trả khi: đã nộp (xem lại) hoặc (đã điểm danh Có mặt và (không giới hạn giờ hoặc đã Bắt đầu, còn giờ)).
    show = mine is not None or (not need and (not quiz.get('time_limit') or (timing['started'] and not timing['expired'])))
    return {
        'need_attendance': need,
        'time_limit': quiz.get('time_limit'), **timing, 'started_at': att.get('at'),
        'deadline': _iso(_deadline(quiz, att)) if att else None, 'server_now': _iso(now),
        'question_count': len(quiz.get('questions') or []),
        'id': quiz['id'], 'title': quiz['title'], 'session_title': session.title,
        'window': _window_state(quiz, now, session), 'opens_at': quiz.get('opens_at'),
        'closes_at': quiz.get('closes_at'), 'max_score': cp.fmt(quiz.get('max_score')),
        'pass_score': cp.fmt(quiz.get('pass_score')), 'ready': cp.quiz_ready(quiz),
        'quiz_count': sum(cp.is_visible(z, now) for z in cp.quizzes_of(config)),  # không đếm bài chưa hiện
        'questions': [{**q, 'points': cp.fmt(q['points']),
                       'min': cp.fmt(q['min']) if q.get('min') is not None else None,
                       'max': cp.fmt(q['max']) if q.get('max') is not None else None,
                       'note_image_url': f'/api/civic/sessions/{session.pk}/media/?key={q["note_image"]}'
                       if q.get('note_image') else None}
                      for q in (cp.public_questions(quiz) if show else [])],
        'registered': bool(part and part.status in OPEN_STATUSES),
        'submitted_at': _iso(mine.submitted_at) if mine else None, 'answers': {k: v for k, v in (mine.answers or {}).items() if k != cp.KEYS} if mine else {},
        'state': res['state'], 'state_label': cp.STATE_LABELS[cp.QUIZ][res['state']],
        'score': cp.fmt(res['score']) if res['state'] in (cp.PASSED, cp.FAILED) else '',
    }


def start_quiz(student, session, zid, now=None):
    """Bắt đầu lượt làm bài có giới hạn thời gian: ghi giờ máy chủ MỘT lần (bấm lại / tải lại không đặt lại)."""
    now = now or timezone.now()
    with transaction.atomic():
        session = S.objects.select_for_update().get(pk=session.pk)
        quiz = _quiz(session.completion or {}, zid, now)
        if not cp.quiz_ready(quiz) or _window_state(quiz, now, session) != 'open':
            raise CivicError('Bài kiểm tra không trong thời gian làm bài.', code='closed')
        part = _locked_part(session, student)
        if Sub.objects.filter(participant_id=part.pk, quiz_id=zid).exists():
            raise CivicError('Sinh viên đã nộp bài kiểm tra này.', code='conflict')
        _check_attended(session, part)
        starts = dict((part.progress or {}).get('quiz_starts') or {})
        if quiz.get('time_limit') and zid not in starts:
            starts[zid] = {'at': now.isoformat(), 'until': cp.attempt_deadline(quiz, now)}
            part.progress = {**(part.progress or {}), 'quiz_starts': starts}
            part.save(update_fields=['progress', 'updated_at'])
    return part


def submit_quiz(student, session, zid, answers, now=None, auto=False):
    """Nộp một bài kiểm tra, một lần. Câu tự chấm có điểm ngay; câu còn lại chờ người chấm.

    Bài có giới hạn thời gian: phải đã bắt đầu; nhận tới hạn + SUBMIT_GRACE giây. `auto` (trình duyệt tự nộp lúc hết
    giờ) hoặc nộp trong khoảng ân hạn ⇒ nhận phần đã làm, bỏ qua câu bắt buộc còn trống."""
    now = now or timezone.now()
    with transaction.atomic():
        session = S.objects.select_for_update().get(pk=session.pk)
        config = session.completion or {}
        quiz = _quiz(config, zid, now)
        part = _locked_part(session, student)
        _check_attended(session, part)
        partial = False
        if quiz.get('time_limit'):
            att = _attempt(part.progress, zid)
            if not att:
                raise CivicError('Bấm "Bắt đầu làm bài" trước khi nộp.', code='closed')
            deadline = _deadline(quiz, att)
            if finalized(session) or now > deadline + timedelta(seconds=cp.SUBMIT_GRACE):
                raise CivicError('Đã hết giờ làm bài — bài không được nhận.', code='closed')
            partial = now > deadline or (auto and now >= deadline - timedelta(seconds=10))
        elif not cp.quiz_ready(quiz) or _window_state(quiz, now, session) != 'open':
            raise CivicError('Bài kiểm tra không trong thời gian làm bài.', code='closed')
        if Sub.objects.filter(participant_id=part.pk, quiz_id=zid).exists():
            raise CivicError('Sinh viên đã nộp bài kiểm tra này.', code='conflict')
        clean, errors = cp.clean_answers(quiz, answers, partial=partial)
        if errors:
            raise CivicError('Bài làm chưa hợp lệ, kiểm tra các câu được đánh dấu đỏ.', errors=errors)
        # Quy tắc "không trùng bài khác": so dấu vân tay với các bài đã nộp (ai nộp trước vẫn được tính).
        keys = cp.answer_keys(quiz, clean)
        dupes = {qid for qid, key in keys.items()
                 if Sub.objects.filter(session_id=session.pk, quiz_id=zid, **{f'answers__{cp.KEYS}__{qid}': key}).exists()}
        scores = cp.auto_scores(quiz, clean, dupes)
        if keys:
            clean = {**clean, cp.KEYS: keys}
        try:
            with transaction.atomic():
                Sub.objects.create(participant_id=part.pk, session_id=session.pk, student_id=student.pk, quiz_id=zid,
                                   answers=clean, scores=scores, submitted_at=now)
        except IntegrityError:
            raise CivicError('Sinh viên đã nộp bài kiểm tra này.', code='conflict')
        # Bài làm ở bảng civic_quiz_submissions; progress chỉ giữ tóm tắt.
        progress = dict(part.progress or {})
        progress['quizzes'] = {**(progress.get('quizzes') or {}), zid: cp.quiz_summary(quiz, now.isoformat(), scores)}
        part.progress = progress
        _apply(part, config)
        part.save(update_fields=['status', 'progress', 'marked_at', 'updated_at'])
    return part


def _check_file(accept, upload):
    """→ (bytes, ext, mime). Kiểm nội dung thật, không tin đuôi file."""
    head = upload.read(5)
    upload.seek(0)
    if head == b'%PDF-':
        if accept == 'image':
            raise CivicError('Chỉ nhận ảnh.')
        data = upload.read(MAX_PDF_BYTES + 1)
        if len(data) > MAX_PDF_BYTES:
            raise CivicError('File PDF tối đa 10 MB.')
        return data, 'pdf', 'application/pdf'
    if accept == 'pdf':
        raise CivicError('Chỉ nhận file PDF.')
    try:
        data, ext, mime, _ = inspect_upload(upload)
    except WorkflowError as exc:
        raise CivicError(str(exc))
    return data, ext, mime


def upload_evidence(student, session, uploads, now=None):
    """Nộp (thay) minh chứng — trong thời gian nộp, chưa được duyệt. File cũ bị thay vẫn để trên đĩa."""
    now = now or timezone.now()
    written = []
    try:
        with transaction.atomic():
            session = S.objects.select_for_update().get(pk=session.pk)
            config = session.completion or {}
            ev = config.get(cp.EVIDENCE) or {}
            if cp.EVIDENCE not in cp.methods_of(config) or not cp.is_visible(ev, now):
                raise CivicError('Đợt không yêu cầu minh chứng (hoặc Phòng CTSV chưa công khai nơi nộp).', code='closed')
            if _window_state(ev, now, session) != 'open':
                raise CivicError('Không trong thời gian nộp minh chứng.', code='closed')
            part = _locked_part(session, student)
            _check_attended(session, part)
            progress = dict(part.progress or {})
            ep = progress.get(cp.EVIDENCE) or {}
            if ep.get('state') == cp.APPROVED:
                raise CivicError('Minh chứng đã được duyệt, không nộp lại.', code='closed')
            if not uploads:
                raise CivicError('Chọn file minh chứng.')
            if len(uploads) > ev.get('max_files', 1):
                raise CivicError(f'Tối đa {ev.get("max_files", 1)} file.')
            files = []
            for up in uploads:
                try:
                    blob, ext, mime = _check_file(ev.get('accept', 'any'), up)
                except CivicError as exc:
                    raise CivicError(f'{up.name}: {exc}')
                key = f'{EVIDENCE_DIR}/{session.pk}/{student.pk}/{uuid4().hex}.{ext}'
                target = Path(settings.MEDIA_ROOT).resolve() / key
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open('xb') as stream:
                    written.append(target)
                    stream.write(blob)
                name = Path((up.name or '').replace('\\', '/')).name[:200] or f'minh-chung.{ext}'
                files.append({'key': key, 'name': name, 'size': len(blob), 'mime': mime})
            history = list(ep.get('history') or [])
            if ep.get('files'):
                history.append({k: ep.get(k) for k in ('files', 'submitted_at', 'state', 'note')})
            progress[cp.EVIDENCE] = {'files': files, 'submitted_at': now.isoformat(), 'state': cp.PENDING,
                                     'history': history[-10:]}
            part.progress = progress
            _apply(part, config)
            part.save(update_fields=['status', 'progress', 'marked_at', 'updated_at'])
    except Exception:
        for t in written:
            try:
                t.unlink(missing_ok=True)
            except OSError:
                pass
        raise
    return part


def load_student(student_id):
    return (Student.objects.select_related('current_degree_level', 'current_status', 'current_department')
            .filter(pk=student_id).first() if student_id else None)


def note_image_path(session, key, extra_zids=()):
    """Ảnh minh hoạ ghi chú của câu hỏi kiểm tra đang hiện (hoặc bài SV đã nộp — `extra_zids`) → đường dẫn; còn lại None."""
    now = timezone.now()
    keys = {q.get('note_image') for z in cp.quizzes_of(session.completion)
            if cp.is_visible(z, now) or z['id'] in extra_zids for q in z.get('questions') or []}
    if not key or key not in keys:
        return None
    from .insurance_contract import safe_path
    return safe_path(settings.MEDIA_ROOT, key)


def my_quiz_ids(part):
    """id các bài kiểm tra SV đã nộp ở đợt (dòng tham gia `part`)."""
    return set(Sub.objects.filter(participant_id=part.pk).values_list('quiz_id', flat=True)) if part else set()

