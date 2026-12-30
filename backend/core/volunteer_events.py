"""Sự kiện phòng CTSV phía Hub: sự kiện SV thấy, form đăng ký, gửi / sửa / hủy đăng ký.

Dashboard tạo sự kiện + chọn đối tượng + duyệt (`dashboard_iuoss/volunteers/`). Hub chỉ ghi
`volunteer_registrations`. Nghiệp vụ: dashboard_iuoss/docs/VOLUNTEER_EVENTS.md.

- SV thấy sự kiện khi: đã công bố VÀ (toàn trường + SV đại học đang học | có trong danh sách chỉ định),
  hoặc SV đã có đăng ký ở sự kiện đó (để theo dõi kết quả kể cả khi bị gỡ khỏi danh sách).
- Gửi / sửa / hủy chỉ trong thời gian đăng ký. Sửa được khi còn "Chờ duyệt"; đã được xét thì khóa.
- File SV nộp nằm dưới MEDIA_ROOT/volunteer_events/<sự kiện>/reg/<SV>/ — Dashboard đọc qua HUB_MEDIA_ROOT.
"""
import json
import secrets
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

from django.conf import settings
from django.db import IntegrityError, connection, transaction
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from students.models import Student, StudentContactPoint

from . import volunteer_form as fs
from .insurance_contract import WorkflowError, safe_path
from .insurance_files import MAX_BYTES as MAX_IMAGE_BYTES
from .insurance_files import inspect_upload
from .richtext import sanitize
from .volunteer_models import VolunteerEvent as E
from .volunteer_models import VolunteerEventStudent as Aud
from .volunteer_models import VolunteerRegistration as R

MEDIA_DIR = 'volunteer_events'
MAX_PDF_BYTES = 10 * 1024 * 1024
PAST_DAYS = 120          # sự kiện đã qua vẫn hiện trong danh sách bao lâu (chỉ với SV đã đăng ký)
EDITABLE = (R.PENDING,)
CANCELLABLE = (R.PENDING, R.WAITLIST, R.APPROVED)
# Sự kiện tự động duyệt: đăng ký hệ thống tự xếp (Được chọn / Danh sách chờ, reviewed_by trống) vẫn sửa được.
AUTO_EDITABLE = (R.APPROVED, R.WAITLIST)


def can_edit(event, reg):
    """SV còn sửa được đăng ký? Chờ duyệt; hoặc sự kiện tự động duyệt và trạng thái do hệ thống xếp (staff chưa đổi)."""
    if reg.status in EDITABLE:
        return True
    return (fs.auto_approve(event.form_schema) and reg.status in AUTO_EDITABLE
            and reg.reviewed_by_id is None)


class VolunteerError(ValueError):
    """Lỗi nghiệp vụ, câu thông báo hiện thẳng cho SV."""

    def __init__(self, message, *, errors=None, code=''):
        self.errors = errors or {}
        self.code = code
        super().__init__(message)


# ── Đối tượng + trạng thái — bản đối ứng: dashboard volunteers/services.py + models.py ──

REGULAR_STATUS_GROUPS = ('ACTIVE', 'SUSPENDED')       # Đang học + Tạm dừng / tạm nghỉ (mở 22/12/2026)


def all_students_q(prefix=''):
    """SV bậc đại học có trạng thái Đang học hoặc Tạm dừng / tạm nghỉ."""
    return Q(**{f'{prefix}current_degree_level__code': 'BACHELOR',
                f'{prefix}current_status__status_group__in': REGULAR_STATUS_GROUPS})


def is_regular(student):
    return Student.objects.filter(all_students_q(), pk=student.pk).exists()


def registration_state(event, now=None):
    """unset | upcoming | open | closed."""
    if not event.registration_opens_at or not event.registration_closes_at:
        return 'unset'
    now = now or timezone.now()
    if now < event.registration_opens_at:
        return 'upcoming'
    if now >= event.registration_closes_at:
        return 'closed'
    return 'open'


def visible_events(student):
    """Sự kiện SV được thấy (đã công bố), kèm cờ `in_list` / `has_reg`."""
    regular = is_regular(student)
    in_list = Aud.objects.filter(event_id=OuterRef('pk'), student_id=student.pk)
    has_reg = R.objects.filter(event_id=OuterRef('pk'), student_id=student.pk)
    qs = (E.objects.filter(published_at__isnull=False)
          .annotate(in_list=Exists(in_list), has_reg=Exists(has_reg)))
    cond = Q(audience_mode=E.MODE_LIST, in_list=True) | Q(has_reg=True)
    if regular:
        cond |= Q(audience_mode=E.MODE_ALL)
    return qs.filter(cond)


def eligible(student, event):
    if event.audience_mode == E.MODE_ALL:
        return is_regular(student)
    if event.audience_mode == E.MODE_LIST:
        return Aud.objects.filter(event_id=event.pk, student_id=student.pk).exists()
    return False


def get_event(student, pk):
    return visible_events(student).filter(pk=pk).first()


# ── Hồ sơ điền sẵn ───────────────────────────────────────────────────────────

def profile_defaults(student):
    contacts = {}
    for kind, value in (StudentContactPoint.objects
                        .filter(student_id=student.pk, is_current=True,
                                contact_type__in=[StudentContactPoint.TYPE_MOBILE_PHONE,
                                                  StudentContactPoint.TYPE_UNIVERSITY_EMAIL,
                                                  StudentContactPoint.TYPE_PERSONAL_EMAIL])
                        .order_by('-id').values_list('contact_type', 'contact_value')):
        contacts.setdefault(kind, (value or '').strip())
    dept = student.current_department
    return {
        'student_code': student.current_student_code or '',
        'full_name': student.full_name or '',
        'date_of_birth': student.date_of_birth.strftime('%d/%m/%Y') if student.date_of_birth else '',
        'sex': student.sex or '',
        'class_code': student.class_code or '',
        'department': (dept.name_vi or dept.code) if dept else '',
        'phone': contacts.get(StudentContactPoint.TYPE_MOBILE_PHONE, ''),
        'email': (contacts.get(StudentContactPoint.TYPE_UNIVERSITY_EMAIL)
                  or contacts.get(StudentContactPoint.TYPE_PERSONAL_EMAIL) or '').lower(),
    }


# ── Trình bày ────────────────────────────────────────────────────────────────

def _iso(dt):
    return timezone.localtime(dt).isoformat() if dt else None


def _day_count(event):
    a, b = timezone.localtime(event.starts_at).date(), timezone.localtime(event.ends_at).date()
    return (b - a).days + 1


def _media_url(event, key):
    return f'/api/volunteer-events/{event.pk}/media/?key={key}' if key else None


def serialize_summary(event, reg=None, now=None):
    return {
        'id': event.pk, 'title': event.title, 'location': event.location or '',
        'starts_at': _iso(event.starts_at), 'ends_at': _iso(event.ends_at), 'day_count': _day_count(event),
        'registration_opens_at': _iso(event.registration_opens_at),
        'registration_closes_at': _iso(event.registration_closes_at),
        'registration_state': registration_state(event, now),
        'ended': (now or timezone.now()) >= event.ends_at,
        'capacity': event.capacity,
        'auto_approve': fs.auto_approve(event.form_schema),
        'cover_url': _media_url(event, event.cover_image_key),
        'my_status': reg.status if reg else None,
        'my_status_label': R.STATUS_LABELS.get(reg.status) if reg else None,
    }


def _public_files(files):
    return [{'idx': i, 'name': f.get('name', ''), 'size': f.get('size', 0), 'mime': f.get('mime', '')}
            for i, f in enumerate(files or []) if isinstance(f, dict)]


def _proof_files(event, sub):
    """Ảnh minh chứng SV đã nộp + đường xem lại (chỉ chính SV tải được — media_path kiểm)."""
    files = [f for f in sub.get('files') or [] if isinstance(f, dict)]
    return [{**pub, 'url': _media_url(event, f.get('key'))} for pub, f in zip(_public_files(files), files)]


def ensure_qr_token(event, reg):
    """SV Được chọn mở sự kiện ⇒ cấp token QR điểm danh nếu chưa có (một lần, khoá dòng). Token ngẫu nhiên 192 bit,
    lưu `answers["_attendance"]["token"]`; Dashboard so khớp khi quét (volunteers/attendance.py)."""
    if (reg is None or reg.status != R.APPROVED or fs.attendance_of(reg.answers).get('token')
            or fs.M_ATTENDANCE not in fs.methods_of(event.form_schema)):
        return reg
    with transaction.atomic():
        locked = R.objects.select_for_update().get(pk=reg.pk)
        answers = dict(locked.answers or {})
        att = dict(fs.attendance_of(answers))
        if not att.get('token'):
            att['token'] = secrets.token_urlsafe(24)
            answers[fs.ATTENDANCE_KEY] = att
            locked.answers = answers
            locked.save(update_fields=['answers', 'updated_at'])
    return locked


def _attendance_info(event, reg):
    att = fs.attendance_of(reg.answers)
    if fs.M_ATTENDANCE not in fs.methods_of(event.form_schema) and not att.get('in'):
        return None                                   # sự kiện không dùng điểm danh ⇒ Hub không hiện thẻ QR
    if reg.status != R.APPROVED and not att.get('in'):
        return None
    token = att.get('token')
    return {
        'mode': fs.attendance_mode(event.form_schema),
        'qr': fs.qr_payload(event.pk, reg.pk, token) if token and reg.status == R.APPROVED else None,
        'checkin_at': att.get('in'), 'checkout_at': att.get('out'),
        'completed': fs.attendance_done(event.form_schema, reg.answers),
    }


def _completion_info(event, reg, now=None):
    """Tiến độ hoàn thành cho SV: cách ghi nhận, bài thu hoạch (đề + bài đã nộp + lý do chưa làm được)."""
    schema = event.form_schema or {}
    methods = fs.methods_of(schema)
    if not methods or (reg.status != R.APPROVED and not fs.report_sub(reg.answers).get('submitted_at')
                       and not fs.proof_sub(reg.answers).get('submitted_at')):
        return None
    now = now or timezone.now()
    status = fs.completion_status(schema, reg.answers, approved=reg.status == R.APPROVED, reg_id=reg.pk)
    info = {'methods': methods, 'done': status['done'], 'attendance_done': status['attendance'], 'report': None,
            'proof': None, 'finalized': status['final']}
    if fs.M_PROOF in methods:
        cfg = fs.proof_of(schema)
        sub = fs.proof_sub(reg.answers)
        state = fs.proof_state(reg.answers)
        blocker = fs.proof_blocker(schema, reg.answers, now) if reg.status == R.APPROVED else 'Không còn được chọn.'
        info['proof'] = {
            'content': fs.proof_content(schema), 'reminder': fs.proof_reminder(schema),
            # closes_at = hạn của chính SV này (được mở nộp bổ sung riêng ⇒ hạn riêng — fs.proof_deadline)
            'opens_at': cfg.get('opens_at'), 'closes_at': fs.proof_deadline(schema, reg.answers),
            'max_files': fs.proof_max_files(schema), 'max_file_bytes': MAX_IMAGE_BYTES,
            'blocker': blocker, 'can_submit': blocker is None,
            'submission': {'state': state, 'state_label': fs.proof_state_label(state),
                           'note': (sub.get('note') or '') if state == fs.PS_REJECTED else '',
                           'submitted_at': sub.get('submitted_at'), 'reviewed_at': sub.get('reviewed_at'),
                           'rounds': sub.get('rounds') or 1, 'files': _proof_files(event, sub)} if state else None,
        }
    if fs.M_REPORT in methods:
        cfg = fs.report_of(schema)
        rep = fs.report_sub(reg.answers)
        state, score, pending = fs.report_outcome(schema, rep)
        blocker = fs.report_blocker(schema, reg.answers, now) if reg.status == R.APPROVED else 'Không còn được chọn.'
        questions = []
        for q in fs.report_questions(schema):
            item = {k: v for k, v in q.items() if k not in ('note_image', 'correct')}       # không lộ đáp án
            item['section'] = fs.FIRST_SECTION
            item['note_image_url'] = _media_url(event, q.get('note_image'))
            questions.append(item)
        answers = dict(rep.get('answers') or {})
        for q in fs.report_questions(schema):
            if q['type'] == 'file' and q['id'] in answers:
                answers[q['id']] = _public_files(answers[q['id']])
        info['report'] = {
            'mode': cfg.get('mode', fs.R_REVIEW), 'instructions': cfg.get('instructions') or '',
            'opens_at': cfg.get('opens_at'), 'closes_at': cfg.get('closes_at'),
            'max_score': fs.report_max(schema) if cfg.get('mode') == fs.R_SCORE else None,
            'pass_score': cfg.get('pass_score') if cfg.get('mode') == fs.R_SCORE else None,
            'questions': questions, 'blocker': blocker, 'can_submit': blocker is None,
            'submission': {'state': state, 'state_label': fs.report_state_label(schema, state), 'score': score,
                           'pending': pending, 'note': rep.get('note') or '', 'submitted_at': rep.get('submitted_at'),
                           'rounds': rep.get('rounds') or 1, 'answers': answers} if state else None,
        }
    return info


def submit_report(student, event, data, files, now=None):
    """SV nộp bài thu hoạch (lần đầu / sau "Cần sửa"). Nộp là khoá. Lỗi ⇒ VolunteerError (errors theo câu)."""
    now = now or timezone.now()
    written = []
    try:
        with transaction.atomic():
            event = _lock_event_shared(event.pk)
            schema = event.form_schema or {}
            reg = R.objects.select_for_update().filter(event_id=event.pk, student_id=student.pk).first()
            if reg is None or reg.status != R.APPROVED:
                raise VolunteerError('Chỉ sinh viên Được chọn mới làm bài thu hoạch.', code='closed')
            blocker = fs.report_blocker(schema, reg.answers, now)
            if blocker:
                raise VolunteerError(blocker, code='closed')
            questions = fs.report_questions(schema)
            old = fs.report_sub(reg.answers)
            raw = _json(data, 'answers')
            file_answers, ferrs = _collect_files(event, student, data, files, reg, written,
                                                 {q['id'] for q in questions}, questions=questions,
                                                 old=old.get('answers') or {}, subdir='report')
            answers, errors = fs.clean_answers({'questions': questions}, raw, file_answers)
            errors.update(ferrs)
            if errors:
                raise VolunteerError('Bài làm chưa hợp lệ, vui lòng kiểm tra các câu được đánh dấu đỏ.', errors=errors)
            payload = dict(reg.answers or {})
            payload[fs.REPORT_KEY] = {'answers': answers, 'submitted_at': now.isoformat(), 'state': fs.RS_SUBMITTED,
                                      'rounds': (old.get('rounds') or (1 if old.get('submitted_at') else 0)) + 1,
                                      'scores': {}, 'note': '', 'reviewed_by': None, 'reviewed_at': None}
            reg.answers = payload
            reg.save(update_fields=['answers', 'updated_at'])
    except Exception:
        _cleanup(written)
        raise
    return reg


def submit_proof(student, event, data, files, now=None):
    """SV nộp / thay / nộp lại ảnh minh chứng. multipart: `file` (nhiều ảnh mới) · `keep` (JSON chỉ số ảnh cũ giữ lại).
    Trong giờ staff đặt; Đạt là khoá; bị từ chối thì nộp lại (phải đổi ít nhất một ảnh). Nộp ⇒ về Chờ duyệt."""
    now = now or timezone.now()
    written = []
    try:
        with transaction.atomic():
            event = _lock_event_shared(event.pk)
            schema = event.form_schema or {}
            reg = R.objects.select_for_update().filter(event_id=event.pk, student_id=student.pk).first()
            if reg is None or reg.status != R.APPROVED:
                raise VolunteerError('Chỉ sinh viên Được chọn mới nộp minh chứng.', code='closed')
            blocker = fs.proof_blocker(schema, reg.answers, now)
            if blocker:
                raise VolunteerError(blocker, code='closed')
            old = fs.proof_sub(reg.answers)
            prev = [f for f in old.get('files') or [] if isinstance(f, dict)] if old.get('submitted_at') else []
            try:
                keep = json.loads(data.get('keep') or '[]')
            except ValueError:
                keep = []
            kept = [prev[i] for i in dict.fromkeys(keep if isinstance(keep, list) else [])
                    if isinstance(i, int) and 0 <= i < len(prev)]
            uploads = files.getlist('file') if hasattr(files, 'getlist') else []
            limit = fs.proof_max_files(schema)
            if not kept and not uploads:
                raise VolunteerError('Chọn ít nhất một ảnh minh chứng.')
            if len(kept) + len(uploads) > limit:
                raise VolunteerError(f'Tối đa {limit} ảnh.')
            if prev and not uploads and len(kept) == len(prev):
                raise VolunteerError('Chưa thay đổi ảnh nào.')
            for up in uploads:
                try:
                    blob, ext, mime, _ = inspect_upload(up)
                except WorkflowError as exc:
                    raise VolunteerError(f'{up.name}: {exc}')
                name = Path((up.name or '').replace('\\', '/')).name[:200] or f'anh.{ext}'
                kept.append({'key': _store(event, student, blob, ext, written, 'proof'), 'name': name,
                             'size': len(blob), 'mime': mime})
            payload = dict(reg.answers or {})
            payload[fs.PROOF_KEY] = {'files': kept, 'submitted_at': now.isoformat(), 'state': fs.PS_SUBMITTED,
                                     'rounds': (old.get('rounds') or (1 if old.get('submitted_at') else 0)) + 1,
                                     'note': '', 'reviewed_by': None, 'reviewed_at': None}
            reg.answers = payload
            reg.save(update_fields=['answers', 'updated_at'])
    except Exception:
        _cleanup(written)
        raise
    return reg


def serialize_registration(event, reg, now=None):
    if reg is None:
        return None
    state = registration_state(event, now)
    answers = {k: v for k, v in (reg.answers or {}).items() if k not in fs.SYSTEM_KEYS}   # khoá hệ thống không lộ
    for q in fs.questions_of(event.form_schema):
        if q['type'] == 'file' and q['id'] in answers:
            answers[q['id']] = _public_files(answers[q['id']])
    return {
        'status': reg.status, 'status_label': R.STATUS_LABELS.get(reg.status, reg.status),
        'review_note': reg.review_note or '', 'submitted_at': _iso(reg.submitted_at),
        'answers': answers,
        'can_edit': state == 'open' and can_edit(event, reg),
        'can_cancel': state == 'open' and reg.status in CANCELLABLE,
        'can_reregister': state == 'open' and reg.status == R.CANCELLED,
        'can_request_cancel': state == 'closed' and cancel_request_blocker(event, reg, now) is None,
        'cancel_request': _cancel_request_info(reg),
        'attendance': _attendance_info(event, reg),
        'completion': _completion_info(event, reg, now),
        # Staff hủy hộ (Dashboard `cancel_for_student`): ghi reviewed_by + reviewed_at = cancelled_at; SV tự hủy thì không.
        'cancelled_by_staff': (reg.status == R.CANCELLED and reg.reviewed_by_id is not None and reg.reviewed_at is not None
                               and reg.cancelled_at is not None and reg.reviewed_at >= reg.cancelled_at),
    }


def _cancel_request_info(reg):
    req = fs.cancel_req_of(reg.answers)
    if req.get('state') not in fs.CANCEL_REQ_STATES or req['state'] == fs.CR_WITHDRAWN:
        return None
    if req['state'] == fs.CR_PENDING and reg.status not in CANCELLABLE:     # đăng ký đã đổi hướng khác (VD bị hủy hộ)
        return None
    return {'state': req['state'], 'state_label': fs.CANCEL_REQ_STATES[req['state']], 'reason': req.get('reason') or '',
            'at': req.get('at') or '', 'note': req.get('note') or '', 'decided_at': req.get('decided_at') or ''}


def serialize_detail(student, event, now=None):
    now = now or timezone.now()
    reg = ensure_qr_token(event, R.objects.filter(event_id=event.pk, student_id=student.pk).first())
    schema = event.form_schema or {}
    profile = fs.profile_of(schema)
    defaults = profile_defaults(student)
    form = fs.normalize(schema)            # luôn có "sections"; mỗi câu có "section" (form cũ = một phần)
    questions = []
    for q in form['questions']:
        item = {k: v for k, v in q.items() if k != 'note_image'}
        item['note_image_url'] = _media_url(event, q.get('note_image'))
        questions.append(item)
    fields = [*fs.FIXED_PROFILE, *profile['fields']]
    return {
        **serialize_summary(event, reg, now),
        'description': sanitize(event.description or ''),
        'eligible': eligible(student, event),
        'form': {
            'profile': [{'key': f, 'label': fs.PROFILE_FIELDS[f], 'value': defaults.get(f, ''),
                         'editable': f in profile['editable']} for f in fields],
            'sections': form['sections'],
            'questions': questions,
            'max_file_bytes': fs.MAX_FILE_BYTES,
        },
        'registration': serialize_registration(event, reg, now),
    }


def list_for(student, now=None):
    now = now or timezone.now()
    events = list(visible_events(student).order_by('starts_at'))
    regs = {r.event_id: r for r in R.objects.filter(student_id=student.pk, event_id__in=[e.pk for e in events])}
    out = []
    for e in events:
        reg = regs.get(e.pk)
        if now >= e.ends_at and (reg is None or now - e.ends_at > timedelta(days=PAST_DAYS)):
            continue            # sự kiện đã qua: chỉ giữ cái SV đã đăng ký, trong 120 ngày
        out.append(serialize_summary(e, reg, now))
    return out


# ── Lịch sử tham gia (29/12/2026) ────────────────────────────────────────────
# Tab "Lịch sử tham gia": sự kiện đã kết thúc SV đang Được chọn — KHÔNG giới hạn 120 ngày như danh sách chính, mới
# nhất trước, kèm kết quả. Mỗi cách ghi nhận xếp một mức: ok (đạt) · wait (đã nộp, chờ xét) · todo (SV còn tự làm được:
# nộp / nộp lại minh chứng, làm / sửa bài) · fail (không còn đường nào: vắng, hết hạn, Không đạt). Kết quả chung =
# done (đã hoàn thành — đã chốt thì theo danh sách chốt) | not_done (có fail, hoặc đã chốt mà không có tên — trừ SV là
# ngoại lệ của bản chốt: được mở nộp minh chứng bổ sung, fs.final_exception) | todo | pending | untracked (sự kiện
# không xét hoàn thành).


def participation_result(event, reg, now=None):
    now = now or timezone.now()
    schema = event.form_schema or {}
    methods = fs.methods_of(schema)
    out = {'outcome': 'untracked', 'finalized': False, 'attendance': None, 'proof': None, 'report': None}
    if not methods:
        return out
    answers = reg.answers or {}
    status = fs.completion_status(schema, answers, approved=True, reg_id=reg.pk)
    out['finalized'] = status['final']
    levels = []
    if fs.M_ATTENDANCE in methods:
        att = fs.attendance_of(answers)
        out['attendance'] = {'mode': fs.attendance_mode(schema), 'checkin_at': att.get('in'),
                             'checkout_at': att.get('out'), 'completed': bool(status['attendance'])}
        levels.append('ok' if status['attendance'] else 'fail')           # sự kiện đã kết thúc ⇒ không điểm danh thêm
    if fs.M_PROOF in methods:
        state = status['proof']
        out['proof'] = {'state': state, 'state_label': fs.proof_state_label(state)}
        levels.append('ok' if state == fs.PS_PASSED else 'wait' if state == fs.PS_SUBMITTED
                      else 'todo' if fs.proof_blocker(schema, answers, now) is None else 'fail')
    if fs.M_REPORT in methods:
        state, score, _ = fs.report_outcome(schema, fs.report_sub(answers))
        scored = fs.report_of(schema).get('mode') == fs.R_SCORE
        out['report'] = {'state': state, 'state_label': fs.report_state_label(schema, state),
                         'score': score if scored else None, 'max_score': fs.report_max(schema) if scored else None}
        levels.append('ok' if state == fs.RS_PASSED else 'wait' if state == fs.RS_SUBMITTED
                      else 'todo' if fs.report_blocker(schema, answers, now) is None else 'fail')
    if status['done']:
        out['outcome'] = 'done'
    elif (status['final'] and not fs.final_exception(schema, answers)) or 'fail' in levels:   # ngoại lệ chốt: xét như chưa chốt
        out['outcome'] = 'not_done'
    else:
        out['outcome'] = 'todo' if 'todo' in levels else 'pending' if 'wait' in levels else 'not_done'
    return out


def history_for(student, now=None):
    now = now or timezone.now()
    regs = (R.objects.filter(student_id=student.pk, status=R.APPROVED, event__published_at__isnull=False,
                             event__ends_at__lte=now)
            .select_related('event').defer('event__description').order_by('-event__ends_at', '-event_id'))
    return [{**serialize_summary(r.event, r, now), 'result': participation_result(r.event, r, now)} for r in regs]


# ── Trang công khai (link / QR chia sẻ, chưa đăng nhập) ───────────────────────
# Chỉ sự kiện ĐÃ CÔNG BỐ; chỉ thông tin chung — không câu hỏi, không danh sách SV, không trạng thái của ai.

def public_event(pk):
    return E.objects.filter(pk=pk, published_at__isnull=False).first()


def serialize_public(event, now=None):
    data = serialize_summary(event, None, now)
    for key in ('my_status', 'my_status_label'):
        data.pop(key)
    data['cover_url'] = f'/api/public/volunteer-events/{event.pk}/cover/' if event.cover_image_key else None
    data['description'] = sanitize(event.description or '')
    data['audience'] = event.audience_mode
    return data


def public_cover_path(event):
    key = event.cover_image_key or ''
    return safe_path(settings.MEDIA_ROOT, key) if key.startswith(f'{MEDIA_DIR}/{event.pk}/') else None


# ── File SV nộp ──────────────────────────────────────────────────────────────

def _store(event, student, data, ext, written, subdir='reg'):
    key = f'{MEDIA_DIR}/{event.pk}/{subdir}/{student.pk}/{uuid4().hex}.{ext}'
    target = Path(settings.MEDIA_ROOT).resolve() / key
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open('xb') as stream:
        written.append(target)
        stream.write(data)
    return key


def _check_file(q, upload):
    """→ (bytes, ext, mime). Kiểm nội dung thật, không tin đuôi file."""
    head = upload.read(5)
    upload.seek(0)
    accept = q.get('accept', 'any')
    if head == b'%PDF-':
        if accept == 'image':
            raise VolunteerError('Câu này chỉ nhận ảnh.')
        data = upload.read(MAX_PDF_BYTES + 1)
        if len(data) > MAX_PDF_BYTES:
            raise VolunteerError('File PDF tối đa 10 MB.')
        return data, 'pdf', 'application/pdf'
    if accept == 'pdf':
        raise VolunteerError('Câu này chỉ nhận file PDF.')
    try:
        data, ext, mime, _ = inspect_upload(upload)
    except WorkflowError as exc:
        raise VolunteerError(str(exc))
    return data, ext, mime


def _collect_files(event, student, data, files, reg, written, on_path, questions=None, old=None, subdir='reg'):
    """{id câu file: [meta]} — giữ file cũ SV chọn giữ + file mới tải lên. Câu file ở phần SV không đi qua
    (rẽ nhánh) bỏ qua: không ghi file nào lên đĩa cho câu trả lời sẽ bị bỏ. Bài thu hoạch: `questions` / `old` /
    `subdir` của bài."""
    if old is None:
        old = (reg.answers or {}) if reg else {}
    out, errors = {}, {}
    for q in (questions if questions is not None else fs.questions_of(event.form_schema)):
        if q['type'] != 'file' or q['id'] not in on_path:
            continue
        qid = q['id']
        kept = []
        try:
            keep = json.loads(data.get(f'keep:{qid}') or '[]')
        except ValueError:
            keep = []
        prev = old.get(qid) or []
        for i in keep if isinstance(keep, list) else []:
            if isinstance(i, int) and 0 <= i < len(prev):
                kept.append(prev[i])
        uploads = files.getlist(f'file:{qid}') if hasattr(files, 'getlist') else []
        if len(kept) + len(uploads) > q.get('max_files', 1):
            errors[qid] = f'Tối đa {q.get("max_files", 1)} file.'
            continue
        for up in uploads:
            try:
                blob, ext, mime = _check_file(q, up)
            except VolunteerError as exc:
                errors[qid] = f'{up.name}: {exc}'
                break
            name = Path((up.name or '').replace('\\', '/')).name[:200] or f'file.{ext}'
            kept.append({'key': _store(event, student, blob, ext, written, subdir), 'name': name, 'size': len(blob), 'mime': mime})
        out[qid] = kept
    return out, errors


def _cleanup(paths):
    for p in paths:
        try:
            p.unlink(missing_ok=True)
        except OSError:
            pass


# ── Gửi / sửa / hủy ──────────────────────────────────────────────────────────

def _json(data, key):
    raw = data.get(key)
    if isinstance(raw, dict):
        return raw
    try:
        value = json.loads(raw or '{}')
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def _lock_event_exclusive(pk):
    """Khoá ĐỘC QUYỀN dòng sự kiện — sự kiện tự động duyệt: đếm số Được chọn rồi xếp chỗ phải tuần tự, không thì hai
    SV gửi cùng lúc cùng thấy còn 1 chỗ ⇒ vượt giới hạn (Dashboard duyệt tay cũng khoá dòng này)."""
    return E.objects.select_for_update().get(pk=pk)


def _auto_status(event, exclude_pk=None):
    """Trạng thái hệ thống xếp cho một đăng ký mới: còn chỗ ⇒ Được chọn, hết ⇒ Danh sách chờ. Gọi dưới khoá độc quyền."""
    if not event.capacity:
        return R.APPROVED
    taken = R.objects.filter(event_id=event.pk, status=R.APPROVED).exclude(pk=exclude_pk).count()
    return R.APPROVED if taken < event.capacity else R.WAITLIST


def _promote_waitlist(event, now):
    """Một chỗ Được chọn vừa trống (SV tự hủy) ⇒ chọn bổ sung người chờ lâu nhất do HỆ THỐNG xếp chờ.
    Người staff tự đưa vào Danh sách chờ (reviewed_by có giá trị) không bị đụng tới."""
    if event.capacity and R.objects.filter(event_id=event.pk, status=R.APPROVED).count() >= event.capacity:
        return None
    nxt = (R.objects.select_for_update()
           .filter(event_id=event.pk, status=R.WAITLIST, reviewed_by_id__isnull=True)
           .order_by('submitted_at', 'id').first())
    if nxt:
        nxt.status, nxt.reviewed_at = R.APPROVED, now
        nxt.save(update_fields=['status', 'reviewed_at', 'updated_at'])
    return nxt


def _lock_event_shared(pk):
    """Đọc lại sự kiện bằng khoá CHIA SẺ (MySQL `FOR SHARE`, đọc bản đã commit mới nhất).

    Dashboard đổi loại câu hỏi + chuyển câu trả lời cũ dưới khoá ĐỘC QUYỀN cùng dòng ⇒ không lượt gửi nào chen
    giữa lúc chuyển, và câu trả lời luôn được kiểm theo form mới nhất. Khoá chia sẻ nên nhiều SV gửi song song
    không phải xếp hàng (không dùng select_for_update — xem diploma.submit)."""
    if connection.vendor == 'mysql':
        found = list(E.objects.raw('SELECT * FROM volunteer_events WHERE id = %s FOR SHARE', [pk]))
        if found:
            return found[0]
    return E.objects.get(pk=pk)


def submit(student, event, data, files, now=None):
    """Gửi mới / sửa (khi Chờ duyệt) / đăng ký lại (sau khi tự hủy). Lỗi ⇒ VolunteerError (errors theo ô)."""
    now = now or timezone.now()
    if registration_state(event, now) != 'open':
        raise VolunteerError('Sự kiện không trong thời gian nhận đăng ký.', code='closed')
    if not eligible(student, event):
        raise VolunteerError('Sinh viên không thuộc đối tượng được đăng ký sự kiện này.', code='closed')
    written = []
    try:
        with transaction.atomic():
            auto = fs.auto_approve(event.form_schema)
            event = _lock_event_exclusive(event.pk) if auto else _lock_event_shared(event.pk)
            if registration_state(event, now) != 'open':
                raise VolunteerError('Sự kiện không trong thời gian nhận đăng ký.', code='closed')
            schema = event.form_schema or {}
            auto = fs.auto_approve(schema)                        # đọc lại dưới khoá
            reg = R.objects.select_for_update().filter(event_id=event.pk, student_id=student.pk).first()
            if reg and reg.status != R.CANCELLED and not can_edit(event, reg):
                raise VolunteerError('Đăng ký đã được Phòng CTSV xét, không sửa được.', code='closed')
            profile, perrs = fs.clean_profile_answers(schema, _json(data, 'profile'), profile_defaults(student))
            raw = _json(data, 'answers')
            # Câu rẽ nhánh không có loại file ⇒ đường đi tính từ câu trả lời chữ là đủ để biết câu file nào cần.
            file_answers, ferrs = _collect_files(event, student, data, files, reg, written,
                                                 fs.path_question_ids(schema, raw))
            answers, errors = fs.clean_answers(schema, raw, file_answers)
            errors.update(ferrs)
            errors.update({f'profile.{k}': v for k, v in perrs.items()})
            if errors:
                raise VolunteerError('Thông tin chưa hợp lệ, vui lòng kiểm tra các ô được đánh dấu đỏ.', errors=errors)
            payload = {'profile': profile, **answers}
            for key in (fs.ATTENDANCE_KEY, fs.REPORT_KEY, fs.PROOF_KEY, fs.MANUAL_KEY, fs.PROOF_EXT_KEY):   # hệ thống: giữ khi SV sửa
                if reg is not None and isinstance((reg.answers or {}).get(key), dict):
                    payload[key] = reg.answers[key]
            fresh = reg is None or reg.status == R.CANCELLED          # gửi mới / đăng ký lại (không phải sửa)
            if not fresh and isinstance((reg.answers or {}).get(fs.CANCEL_REQ_KEY), dict):
                payload[fs.CANCEL_REQ_KEY] = reg.answers[fs.CANCEL_REQ_KEY]
            status = (_auto_status(event, reg.pk if reg else None) if auto else R.PENDING) if fresh else reg.status
            reviewed_at = now if fresh and auto else (None if fresh else reg.reviewed_at)
            if reg is None:
                try:
                    with transaction.atomic():
                        reg = R.objects.create(event_id=event.pk, student_id=student.pk,
                                               student_code=student.current_student_code, answers=payload,
                                               submitted_at=now, status=status, reviewed_at=reviewed_at)
                except IntegrityError:
                    raise VolunteerError('Đăng ký vừa được gửi ở nơi khác. Hãy tải lại trang.', code='conflict')
            else:
                if fresh:
                    reg.reviewed_by_id = reg.review_note = None
                    reg.reviewed_at = reviewed_at
                # Sửa đăng ký ở sự kiện tự động duyệt: giữ thời điểm gửi gốc (thứ tự Danh sách chờ không bị đẩy xuống cuối).
                submitted = reg.submitted_at if auto and not fresh else now
                reg.status, reg.answers, reg.submitted_at, reg.cancelled_at = status, payload, submitted, None
                reg.student_code = student.current_student_code
                reg.save(update_fields=['status', 'answers', 'submitted_at', 'cancelled_at', 'student_code',
                                        'reviewed_by_id', 'reviewed_at', 'review_note', 'updated_at'])
    except Exception:
        _cleanup(written)
        raise
    return reg


def cancel(student, event, now=None):
    if registration_state(event, now) != 'open':
        raise VolunteerError('Đã hết thời gian đăng ký — gửi "Yêu cầu hủy đăng ký" để Phòng CTSV xét.', code='closed')
    with transaction.atomic():
        auto = fs.auto_approve(event.form_schema)
        if auto:
            event = _lock_event_exclusive(event.pk)
        reg = R.objects.select_for_update().filter(event_id=event.pk, student_id=student.pk).first()
        if reg is None or reg.status not in CANCELLABLE:
            raise VolunteerError('Không có đăng ký để hủy.', code='closed')
        was_approved = reg.status == R.APPROVED
        reg.status, reg.cancelled_at = R.CANCELLED, timezone.now()
        if fs.cancel_req_pending(reg.answers):          # yêu cầu hủy còn treo (staff vừa mở lại hạn) ⇒ tự hủy thay
            reg.answers = {**reg.answers, fs.CANCEL_REQ_KEY: {**fs.cancel_req_of(reg.answers), 'state': fs.CR_WITHDRAWN}}
        reg.save(update_fields=['status', 'cancelled_at', 'answers', 'updated_at'])
        if auto and was_approved and fs.auto_approve(event.form_schema):
            _promote_waitlist(event, reg.cancelled_at)
    return reg


def cancel_request_blocker(event, reg, now=None):
    """Hết hạn đăng ký: lý do SV KHÔNG gửi được yêu cầu hủy (None = được)."""
    now = now or timezone.now()
    if reg is None or reg.status not in CANCELLABLE:
        return 'Không có đăng ký để hủy.'
    if registration_state(event, now) != 'closed':
        return 'Còn thời gian đăng ký — hủy trực tiếp ở trang sự kiện.'
    if event.starts_at and now >= event.starts_at:
        return 'Sự kiện đã bắt đầu hoặc đã kết thúc — không gửi yêu cầu hủy được nữa.'
    if fs.attendance_of(reg.answers).get('in'):
        return 'Sinh viên đã điểm danh — không gửi yêu cầu hủy được.'
    if fs.completion_of(event.form_schema).get('finalized'):
        return 'Phòng CTSV đã chốt kết quả sự kiện — không gửi yêu cầu hủy được.'
    state = fs.cancel_req_of(reg.answers).get('state')
    if state == fs.CR_PENDING:
        return 'Đã gửi yêu cầu hủy — đang chờ Phòng CTSV xét.'
    if state == fs.CR_REJECTED:
        return 'Yêu cầu hủy không được chấp thuận. Liên hệ Phòng CTSV nếu cần.'
    return None


def request_cancel(student, event, reason, now=None):
    """Hết hạn đăng ký, sự kiện chưa bắt đầu: SV gửi yêu cầu hủy (lý do bắt buộc) — Phòng CTSV xét ở Dashboard."""
    now = now or timezone.now()
    reason = (reason or '').strip() if isinstance(reason, str) else ''
    if not reason:
        raise VolunteerError('Nhập lý do hủy đăng ký.', errors={'reason': 'Nhập lý do hủy đăng ký.'})
    if len(reason) > fs.CANCEL_REASON_MAX:
        raise VolunteerError(f'Lý do tối đa {fs.CANCEL_REASON_MAX} ký tự.', errors={'reason': f'Tối đa {fs.CANCEL_REASON_MAX} ký tự.'})
    with transaction.atomic():
        event = _lock_event_shared(event.pk)
        reg = R.objects.select_for_update().filter(event_id=event.pk, student_id=student.pk).first()
        blocker = cancel_request_blocker(event, reg, now)
        if blocker:
            raise VolunteerError(blocker, code='closed')
        reg.answers = {**(reg.answers or {}), fs.CANCEL_REQ_KEY: {'state': fs.CR_PENDING, 'reason': reason, 'at': now.isoformat()}}
        reg.save(update_fields=['answers', 'updated_at'])
    return reg


def withdraw_cancel_request(student, event, now=None):
    """SV rút yêu cầu hủy còn chờ xét (giữ đăng ký như cũ)."""
    now = now or timezone.now()
    with transaction.atomic():
        reg = R.objects.select_for_update().filter(event_id=event.pk, student_id=student.pk).first()
        if reg is None or reg.status not in CANCELLABLE or not fs.cancel_req_pending(reg.answers):
            raise VolunteerError('Không có yêu cầu hủy đang chờ xét.', code='closed')
        reg.answers = {**reg.answers, fs.CANCEL_REQ_KEY: {**fs.cancel_req_of(reg.answers), 'state': fs.CR_WITHDRAWN,
                                                          'withdrawn_at': now.isoformat()}}
        reg.save(update_fields=['answers', 'updated_at'])
    return reg


def media_path(student, event, key):
    """Ảnh bìa / ảnh ghi chú của sự kiện, hoặc file của CHÍNH SV → đường dẫn; còn lại None."""
    if not key or not key.startswith(f'{MEDIA_DIR}/{event.pk}/'):
        return None
    allowed = {event.cover_image_key} | {q.get('note_image') for q in fs.questions_of(event.form_schema)}
    if key not in allowed:
        reg = R.objects.filter(event_id=event.pk, student_id=student.pk).first()
        pools = [reg.answers or {}, fs.report_sub(reg.answers).get('answers') or {},
                 {fs.PROOF_KEY: fs.proof_sub(reg.answers).get('files') or []}] if reg else []
        own = {f.get('key') for pool in pools for v in pool.values() if isinstance(v, list)
               for f in v if isinstance(f, dict)}
        if key not in own:
            return None
    return safe_path(settings.MEDIA_ROOT, key)
