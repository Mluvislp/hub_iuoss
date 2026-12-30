"""Sự kiện phòng CTSV phía Hub — ai thấy, gửi / sửa / hủy, file, ảnh.

    python manage.py test core.test_volunteer_events --settings=config.insurance_test_settings
"""
import json
from datetime import timedelta
from io import BytesIO
from tempfile import TemporaryDirectory

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from core import volunteer_form as fs
from core.api.authentication import StudentPrincipal
from core.volunteer_models import VolunteerEvent as E
from core.volunteer_models import VolunteerEventStudent as Aud
from core.volunteer_models import VolunteerRegistration as R
from students.models import DegreeLevel, Student, StudentContactPoint, StudentStatus


def png():
    buf = BytesIO()
    Image.new('RGB', (40, 30), (200, 10, 10)).save(buf, 'PNG')
    return SimpleUploadedFile('anh.png', buf.getvalue(), content_type='image/png')


SCHEMA = {
    'profile': {'fields': ['class_code', 'phone', 'email'], 'editable': ['phone']},
    'questions': [
        {'id': 'q_00000001', 'type': 'single', 'title': 'Size áo', 'required': True,
         'options': [{'id': 'o_00000001', 'label': 'S'}, {'id': 'o_00000002', 'label': 'M'}]},
        {'id': 'q_00000002', 'type': 'long_text', 'title': 'Kinh nghiệm', 'required': False},
        {'id': 'q_00000003', 'type': 'file', 'title': 'Ảnh chân dung', 'required': True, 'accept': 'image', 'max_files': 1},
    ],
}


@override_settings(FEATURE_VOLUNTEER_EVENTS=True)
class VolunteerHubTests(TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        override = override_settings(MEDIA_ROOT=self.temp.name)
        override.enable()
        self.addCleanup(override.disable)
        cache.clear()
        self.addCleanup(cache.clear)
        bach = DegreeLevel.objects.create(code='BACHELOR', name='Bachelor')
        active = StudentStatus.objects.create(code='ACTIVE', name_vi='Đang học', status_group='ACTIVE')
        grad = StudentStatus.objects.create(code='GRADUATED', name_vi='Đã tốt nghiệp', status_group='GRADUATED')
        self.student = Student.objects.create(current_student_code='ITITIU25001', full_name='Nguyễn Văn A',
                                              class_code='ITIT25IU01', current_degree_level=bach, current_status=active)
        self.alumni = Student.objects.create(current_student_code='ITITIU18001', full_name='Trần B',
                                             current_degree_level=bach, current_status=grad)
        StudentContactPoint.objects.create(student=self.student, contact_type='MOBILE_PHONE',
                                           contact_value='0901234567', is_current=True)
        now = timezone.now()
        self.event = E.objects.create(
            title='Ngày hội việc làm', description='<p>Hỗ trợ</p><script>x</script>', starts_at=now + timedelta(days=5),
            ends_at=now + timedelta(days=6), location='Hội trường Trần Chí Đáo', audience_mode='all', capacity=50,
            registration_opens_at=now - timedelta(hours=1), registration_closes_at=now + timedelta(days=2),
            form_schema=SCHEMA, published_at=now, created_by_id=1)
        self.client = APIClient()
        self.login(self.student)

    def login(self, s):
        self.client.force_authenticate(StudentPrincipal({'ldap_uid': s.current_student_code, 'student_id': s.pk}))

    def url(self, suffix=''):
        return f'/api/volunteer-events/{self.event.pk}/{suffix}'

    def register(self, answers=None, profile=None, **extra):
        body = {'answers': json.dumps(answers if answers is not None else {'q_00000001': 'o_00000002'}),
                'profile': json.dumps(profile or {'phone': '0912 345 678'})}
        body.update(extra)
        return self.client.post(self.url('register/'), body, format='multipart')

    # ── Ai thấy ──
    def test_all_mode_visible_only_to_active_bachelor(self):
        self.assertEqual(len(self.client.get('/api/volunteer-events/').data['events']), 1)
        self.login(self.alumni)
        self.assertEqual(self.client.get('/api/volunteer-events/').data['events'], [])
        self.assertEqual(self.client.get(self.url()).status_code, 404)

    def test_all_mode_open_to_suspended(self):
        sus = StudentStatus.objects.create(code='SUSPENDED', name_vi='Tạm dừng/tạm nghỉ', status_group='SUSPENDED')
        self.student.current_status = sus
        self.student.save()
        self.assertEqual(len(self.client.get('/api/volunteer-events/').data['events']), 1)
        self.assertTrue(self.client.get(self.url()).data['eligible'])
        self.assertEqual(self.register(**{'file:q_00000003': png()}).status_code, 200)

    def test_list_mode_and_unpublished(self):
        self.event.audience_mode = 'list'
        self.event.save()
        self.assertEqual(self.client.get(self.url()).status_code, 404)
        Aud.objects.create(event=self.event, student=self.alumni, student_code='ITITIU18001', source='manual')
        self.login(self.alumni)
        self.assertEqual(self.client.get(self.url()).status_code, 200)
        self.event.published_at = None
        self.event.save()
        self.assertEqual(self.client.get(self.url()).status_code, 404)

    def test_feature_flag_off(self):
        with override_settings(FEATURE_VOLUNTEER_EVENTS=False):
            self.assertEqual(self.client.get('/api/volunteer-events/').status_code, 404)

    def test_detail_has_profile_and_clean_description(self):
        d = self.client.get(self.url()).data
        self.assertNotIn('script', d['description'])
        prof = {p['key']: p for p in d['form']['profile']}
        self.assertEqual(list(prof), ['student_code', 'full_name', 'class_code', 'phone', 'email'])
        self.assertEqual(prof['phone']['value'], '0901234567')
        self.assertTrue(prof['phone']['editable'])
        self.assertFalse(prof['email']['editable'])
        self.assertEqual(d['day_count'], 2)

    # ── Gửi ──
    def test_register_validates_then_saves(self):
        r = self.register(answers={})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(set(r.data['errors']), {'q_00000001', 'q_00000003'})
        r = self.register(**{'file:q_00000003': png()})
        self.assertEqual(r.status_code, 200, r.data)
        reg = R.objects.get(event=self.event, student=self.student)
        self.assertEqual(reg.status, 'pending')
        self.assertEqual(reg.answers['profile'], {'phone': '0912345678'})
        f = reg.answers['q_00000003'][0]
        self.assertTrue(f['key'].startswith(f'volunteer_events/{self.event.pk}/reg/{self.student.pk}/'))
        self.assertEqual(r.data['registration']['answers']['q_00000003'][0]['name'], 'anh.png')
        self.assertNotIn('key', r.data['registration']['answers']['q_00000003'][0])
        # Tải lại được file của chính mình qua media.
        resp = self.client.get(self.url('media/'), {'key': f['key']})
        self.assertEqual(resp.status_code, 200)
        resp.close()

    def test_edit_keeps_old_file_and_locks_after_review(self):
        self.register(**{'file:q_00000003': png()})
        r = self.register(answers={'q_00000001': 'o_00000001'}, **{'keep:q_00000003': '[0]'})
        self.assertEqual(r.status_code, 200, r.data)
        reg = R.objects.get(event=self.event, student=self.student)
        self.assertEqual(reg.answers['q_00000001'], 'o_00000001')
        self.assertEqual(len(reg.answers['q_00000003']), 1)
        reg.status = 'approved'
        reg.save()
        self.assertEqual(self.register(**{'keep:q_00000003': '[0]'}).status_code, 409)

    def test_yes_no_reason_saved(self):
        self.event.form_schema = {'profile': {'fields': [], 'editable': []}, 'questions': [
            {'id': 'q_000000aa', 'type': 'yes_no', 'title': 'Tham gia cả 2 ngày?', 'required': True, 'reason_label': 'Lý do'}]}
        self.event.save()
        r = self.client.post(self.url('register/'), {'answers': json.dumps({'q_000000aa': 'no'})}, format='multipart')
        self.assertEqual(r.status_code, 200, r.data)                                    # lý do không bắt buộc
        r = self.client.post(self.url('register/'), {'answers': json.dumps({'q_000000aa': 'no', 'q_000000aa:reason': 'Trùng lịch thi'})},
                             format='multipart')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(R.objects.get(event=self.event).answers['q_000000aa:reason'], 'Trùng lịch thi')

    def test_sections_branching_skips_questions_and_files(self):
        s1, s2 = 's_00000001', 's_00000002'
        self.event.form_schema = {'profile': {'fields': [], 'editable': []},
            'sections': [{'id': s1, 'title': 'Xác nhận', 'next': ''}, {'id': s2, 'title': 'Hồ sơ', 'next': ''}],
            'questions': [
                {'id': 'q_000000a1', 'type': 'yes_no', 'title': 'Tham gia?', 'required': True, 'section': s1,
                 'goto': {'yes': '', 'no': fs.SUBMIT}},
                {'id': 'q_000000a2', 'type': 'file', 'title': 'Ảnh', 'required': True, 'section': s2,
                 'accept': 'image', 'max_files': 1}]}
        self.event.save()
        d = self.client.get(self.url()).data
        self.assertEqual([s['title'] for s in d['form']['sections']], ['Xác nhận', 'Hồ sơ'])
        self.assertEqual(d['form']['questions'][1]['section'], s2)
        # Chọn "Không" ⇒ gửi luôn: câu file phần 2 không bắt buộc, file gửi kèm không được lưu.
        r = self.client.post(self.url('register/'), {'answers': json.dumps({'q_000000a1': 'no'}),
                                                    'file:q_000000a2': png()}, format='multipart')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(R.objects.get(event=self.event).answers, {'profile': {}, 'q_000000a1': 'no'})
        reg_dir = f'{self.temp.name}/volunteer_events/{self.event.pk}/reg'
        import os
        self.assertFalse(os.path.isdir(reg_dir) and any(os.scandir(reg_dir)))
        # Chọn "Có" ⇒ phải nộp ảnh.
        r = self.client.post(self.url('register/'), {'answers': json.dumps({'q_000000a1': 'yes'})}, format='multipart')
        self.assertEqual((r.status_code, set(r.data['errors'])), (400, {'q_000000a2'}))

    def test_old_form_detail_has_one_section(self):
        d = self.client.get(self.url()).data
        self.assertEqual(len(d['form']['sections']), 1)
        self.assertTrue(all(q['section'] == fs.FIRST_SECTION for q in d['form']['questions']))

    def test_submit_checks_latest_form_after_type_change(self):
        # Tab SV mở lúc câu còn "Chọn một" (gửi 1 giá trị), staff đã đổi sang "Chọn nhiều" ⇒ lưu đúng dạng mới.
        schema = json.loads(json.dumps(SCHEMA))
        schema['questions'][0]['type'] = 'multi'
        self.event.form_schema = schema
        self.event.save()
        r = self.register(**{'file:q_00000003': png()})          # answers: {'q_00000001': 'o_00000002'}
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(R.objects.get(event=self.event).answers['q_00000001'], ['o_00000002'])

    def test_pdf_rejected_for_image_question(self):
        pdf = SimpleUploadedFile('cv.pdf', b'%PDF-1.4 test', content_type='application/pdf')
        r = self.register(**{'file:q_00000003': pdf})
        self.assertEqual(r.status_code, 400)
        self.assertIn('q_00000003', r.data['errors'])

    def test_closed_window_blocks(self):
        self.event.registration_closes_at = timezone.now() - timedelta(minutes=1)
        self.event.save()
        self.assertEqual(self.register(**{'file:q_00000003': png()}).status_code, 409)

    def test_cancel_and_reregister(self):
        self.register(**{'file:q_00000003': png()})
        r = self.client.post(self.url('cancel/'))
        self.assertEqual(r.data['registration']['status'], 'cancelled')
        self.assertTrue(r.data['registration']['can_reregister'])
        r = self.register(**{'keep:q_00000003': '[0]'})
        self.assertEqual(r.data['registration']['status'], 'pending')

    # ── Tự động duyệt ──
    def _auto(self, capacity):
        self.event.form_schema = {'profile': {'fields': [], 'editable': []}, 'auto_approve': True, 'questions': [
            {'id': 'q_000000b1', 'type': 'short_text', 'title': 'Ghi chú', 'required': False}]}
        self.event.capacity = capacity
        self.event.save()
        bach, active = self.student.current_degree_level, self.student.current_status
        return [Student.objects.create(current_student_code=f'ITITIU2590{i}', full_name=f'SV {i}',
                                       current_degree_level=bach, current_status=active) for i in range(3)]

    def send(self, s, note='x'):
        self.login(s)
        return self.client.post(self.url('register/'), {'answers': json.dumps({'q_000000b1': note})}, format='multipart')

    def test_auto_approve_until_full_then_waitlist_and_promote_on_cancel(self):
        a, b, c = self._auto(capacity=2)
        self.assertTrue(self.client.get(self.url()).data['auto_approve'])
        self.assertEqual(self.send(a).data['registration']['status'], 'approved')
        self.assertEqual(self.send(b).data['registration']['status'], 'approved')
        r = self.send(c)
        self.assertEqual(r.data['registration']['status'], 'waitlist')                    # hết chỗ
        self.assertTrue(r.data['registration']['can_edit'])                                 # hệ thống xếp ⇒ vẫn sửa được
        first = R.objects.get(event=self.event, student=c).submitted_at
        self.send(c, note='sửa')                                                          # sửa: giữ chỗ trong hàng chờ
        reg_c = R.objects.get(event=self.event, student=c)
        self.assertEqual((reg_c.status, reg_c.submitted_at, reg_c.answers['q_000000b1']), ('waitlist', first, 'sửa'))
        # SV được chọn tự hủy ⇒ người chờ lâu nhất được chọn bổ sung.
        self.login(a)
        self.client.post(self.url('cancel/'))
        self.assertEqual(R.objects.get(event=self.event, student=c).status, 'approved')
        # Đăng ký lại khi đã đủ chỗ ⇒ vào hàng chờ.
        self.assertEqual(self.send(a).data['registration']['status'], 'waitlist')

    def test_auto_approve_respects_staff_decisions(self):
        a, b, c = self._auto(capacity=1)
        self.send(a)
        self.send(b)
        R.objects.filter(event=self.event, student=b).update(reviewed_by_id=1)            # staff tự đưa vào hàng chờ
        self.send(c)
        self.login(a)
        self.client.post(self.url('cancel/'))
        self.assertEqual(R.objects.get(event=self.event, student=b).status, 'waitlist')   # không đụng quyết định của staff
        self.assertEqual(R.objects.get(event=self.event, student=c).status, 'approved')
        # Staff đã duyệt tay ⇒ SV không sửa được nữa.
        R.objects.filter(event=self.event, student=c).update(reviewed_by_id=1)
        self.assertEqual(self.send(c).status_code, 409)

    def test_auto_approve_without_capacity_and_off(self):
        a, b, _ = self._auto(capacity=None)
        self.assertEqual(self.send(a).data['registration']['status'], 'approved')
        schema = dict(self.event.form_schema, auto_approve=False)
        self.event.form_schema = schema
        self.event.save()
        r = self.send(b)
        self.assertEqual(r.data['registration']['status'], 'pending')                     # tắt ⇒ chờ duyệt như cũ
        self.login(a)
        self.assertFalse(self.client.get(self.url()).data['registration']['can_edit'])     # tắt ⇒ đăng ký đã chọn bị khoá

    def test_staff_cancel_shown_to_student(self):
        a, _, _ = self._auto(capacity=None)
        self.send(a)
        self.assertFalse(self.client.get(self.url()).data['registration']['cancelled_by_staff'])
        now = timezone.now()
        R.objects.filter(event=self.event, student=a).update(status='cancelled', cancelled_at=now, reviewed_at=now,
                                                            reviewed_by_id=1, review_note='SV gọi điện xin rút')
        reg = self.client.get(self.url()).data['registration']
        self.assertEqual((reg['cancelled_by_staff'], reg['review_note'], reg['can_reregister']), (True, 'SV gọi điện xin rút', True))
        self.client.post(self.url('cancel/'))                                                   # không còn gì để hủy
        self.assertEqual(self.send(a).data['registration']['status'], 'approved')               # đăng ký lại được

    # ── Yêu cầu hủy sau hạn đăng ký ──
    def _closed_with_reg(self, status='approved'):
        self.register(**{'file:q_00000003': png()})
        R.objects.filter(event=self.event, student=self.student).update(status=status)
        self.event.registration_closes_at = timezone.now() - timedelta(minutes=1)
        self.event.save()

    def test_cancel_request_after_close(self):
        self._closed_with_reg()
        reg = self.client.get(self.url()).data['registration']
        self.assertEqual((reg['can_cancel'], reg['can_request_cancel'], reg['cancel_request']), (False, True, None))
        self.assertEqual(self.client.post(self.url('cancel/')).status_code, 409)                  # không tự hủy được
        self.assertEqual(self.client.post(self.url('cancel-request/'), {'reason': '  '}, format='json').status_code, 400)
        r = self.client.post(self.url('cancel-request/'), {'reason': 'Trùng lịch thi'}, format='json')
        reg = r.data['registration']
        self.assertEqual((reg['status'], reg['can_request_cancel'], reg['cancel_request']['state'], reg['cancel_request']['reason']),
                         ('approved', False, 'pending', 'Trùng lịch thi'))
        self.assertNotIn(fs.CANCEL_REQ_KEY, reg['answers'])
        self.assertEqual(self.client.post(self.url('cancel-request/'), {'reason': 'lần 2'}, format='json').status_code, 409)
        r = self.client.delete(self.url('cancel-request/'))                                      # rút yêu cầu
        self.assertEqual((r.data['registration']['cancel_request'], r.data['registration']['can_request_cancel']), (None, True))
        # Phòng CTSV không chấp thuận ⇒ không gửi lại được, thấy ghi chú
        self.client.post(self.url('cancel-request/'), {'reason': 'Ốm'}, format='json')
        obj = R.objects.get(event=self.event, student=self.student)
        obj.answers = {**obj.answers, fs.CANCEL_REQ_KEY: {**obj.answers[fs.CANCEL_REQ_KEY], 'state': 'rejected', 'note': 'Sát giờ'}}
        obj.save()
        reg = self.client.get(self.url()).data['registration']
        self.assertEqual((reg['cancel_request']['state'], reg['cancel_request']['note'], reg['can_request_cancel']), ('rejected', 'Sát giờ', False))

    def test_cancel_request_blocked_when_started_or_checked_in(self):
        self._closed_with_reg()
        obj = R.objects.get(event=self.event, student=self.student)
        obj.answers = {**obj.answers, fs.ATTENDANCE_KEY: {'token': 't', 'in': timezone.now().isoformat()}}
        obj.save()
        self.assertFalse(self.client.get(self.url()).data['registration']['can_request_cancel'])
        r = self.client.post(self.url('cancel-request/'), {'reason': 'x'}, format='json')
        self.assertIn('đã điểm danh', r.data['detail'])
        obj.answers = {k: v for k, v in obj.answers.items() if k != fs.ATTENDANCE_KEY}
        obj.save()
        self.event.starts_at = timezone.now() - timedelta(minutes=5)                             # đang diễn ra
        self.event.save()
        r = self.client.post(self.url('cancel-request/'), {'reason': 'x'}, format='json')
        self.assertEqual(r.status_code, 409)
        self.assertIn('đã bắt đầu', r.data['detail'])
        self.event.starts_at = timezone.now() + timedelta(days=1)
        self.event.save()
        R.objects.filter(pk=obj.pk).update(status='rejected')                                     # không còn gì để hủy
        self.assertFalse(self.client.get(self.url()).data['registration']['can_request_cancel'])

    def test_no_qr_when_event_does_not_use_attendance(self):
        a, _, _ = self._auto(capacity=None)
        self.send(a)
        self.assertIsNone(self.client.get(self.url()).data['registration']['attendance'])
        self.assertNotIn(fs.ATTENDANCE_KEY, R.objects.get(event=self.event, student=a).answers)   # không ghi gì

    def test_attendance_qr_issued_to_approved_and_kept_on_edit(self):
        a, _, _ = self._auto(capacity=None)
        self.send(a)
        self.event.form_schema = {**self.event.form_schema, 'completion': {'methods': ['attendance']}}
        self.event.save()
        reg = self.client.get(self.url()).data['registration']
        qr = reg['attendance']['qr']
        self.assertTrue(qr.startswith(f'IUEV|{self.event.pk}|'))
        self.assertNotIn(fs.ATTENDANCE_KEY, reg['answers'])                                # token không lộ ở answers
        token = R.objects.get(event=self.event, student=a).answers[fs.ATTENDANCE_KEY]['token']
        self.assertEqual(fs.parse_qr(qr)[2], token)
        self.assertEqual(self.client.get(self.url()).data['registration']['attendance']['qr'], qr)   # không đổi mã
        # Staff check-in (Dashboard ghi) rồi SV sửa đăng ký ⇒ điểm danh + token giữ nguyên.
        r = R.objects.get(event=self.event, student=a)
        r.answers = {**r.answers, fs.ATTENDANCE_KEY: {'token': token, 'in': timezone.now().isoformat(), 'in_by': 1}}
        r.save()
        self.send(a, note='sửa')
        r.refresh_from_db()
        self.assertEqual((r.answers['q_000000b1'], r.answers[fs.ATTENDANCE_KEY]['token']), ('sửa', token))
        att = self.client.get(self.url()).data['registration']['attendance']
        self.assertTrue(att['checkin_at'])
        self.assertFalse(att['completed'])                                                  # chế độ mặc định cần check-out

    def test_no_qr_for_pending(self):
        self.register(**{'file:q_00000003': png()})
        self.assertIsNone(self.client.get(self.url()).data['registration']['attendance'])

    def _report_event(self, methods=('attendance', 'report'), opens=-1):
        a, _, _ = self._auto(capacity=None)
        self.send(a)
        now = timezone.now()
        self.event.form_schema = {**self.event.form_schema, 'completion': {
            'methods': list(methods), 'attendance': 'in_only',
            'report': {'mode': 'score', 'pass_score': 2, 'opens_at': (now + timedelta(hours=opens)).isoformat(), 'closes_at': None,
                       'questions': [
                           {'id': 'q_000000c1', 'type': 'single', 'title': 'Chủ đề', 'required': True, 'points': 2,
                            'options': [{'id': 'o_000000c1', 'label': 'AI'}, {'id': 'o_000000c2', 'label': 'Khác'}],
                            'correct': ['o_000000c1']},
                           {'id': 'q_000000c2', 'type': 'file', 'title': 'File', 'required': False, 'points': 1,
                            'accept': 'image', 'max_files': 1}]}}}
        self.event.save()
        return a

    def post_report(self, answers, **files):
        return self.client.post(self.url('report/'), {'answers': json.dumps(answers), **files}, format='multipart')

    def test_report_needs_attendance_then_auto_scored_and_locked(self):
        a = self._report_event()
        comp = self.client.get(self.url()).data['registration']['completion']
        self.assertEqual((comp['report']['can_submit'], comp['report']['blocker']), (False, 'Hoàn thành check-in để làm bài.'))
        self.assertNotIn('correct', comp['report']['questions'][0])                       # không lộ đáp án
        self.assertEqual(self.post_report({'q_000000c1': 'o_000000c1'}).status_code, 409)  # chưa điểm danh
        r = R.objects.get(event=self.event, student=a)
        r.answers = {**r.answers, fs.ATTENDANCE_KEY: {'in': timezone.now().isoformat()}}
        r.save()
        resp = self.post_report({'q_000000c1': 'o_000000c1'}, **{'file:q_000000c2': png()})
        self.assertEqual(resp.status_code, 200, resp.data)
        comp = resp.data['registration']['completion']
        self.assertEqual((comp['report']['submission']['state'], comp['report']['submission']['score'], comp['done']),
                         ('submitted', 2.0, False))                                       # còn câu file chấm tay
        key = R.objects.get(event=self.event, student=a).answers[fs.REPORT_KEY]['answers']['q_000000c2'][0]['key']
        self.assertIn('/report/', key)
        media = self.client.get(self.url('media/'), {'key': key}); media.close()
        self.assertEqual(media.status_code, 200)                                           # SV tải lại file của mình
        self.assertEqual(self.post_report({'q_000000c1': 'o_000000c2'}).status_code, 409)  # nộp là khoá
        # Staff trả Cần sửa ⇒ nộp lại được (giữ file cũ bằng keep), rounds tăng.
        r = R.objects.get(event=self.event, student=a)
        r.answers = {**r.answers, fs.REPORT_KEY: {**r.answers[fs.REPORT_KEY], 'state': 'revise', 'note': 'Thêm ảnh rõ hơn'}}
        r.save()
        self.assertTrue(self.client.get(self.url()).data['registration']['completion']['report']['can_submit'])
        resp = self.post_report({'q_000000c1': 'o_000000c1'}, **{'keep:q_000000c2': '[0]'})
        rep = R.objects.get(event=self.event, student=a).answers[fs.REPORT_KEY]
        self.assertEqual((resp.status_code, rep['rounds'], rep['state'], len(rep['answers']['q_000000c2'])), (200, 2, 'submitted', 1))
        self.send(a, note='sửa đăng ký')                                                   # sửa đăng ký không mất bài
        self.assertIn(fs.REPORT_KEY, R.objects.get(event=self.event, student=a).answers)

    def test_finalized_blocks_report_and_uses_snapshot(self):
        a = self._report_event(methods=('report',))
        reg = R.objects.get(event=self.event, student=a)
        self.event.form_schema['completion']['finalized'] = {'at': timezone.now().isoformat(), 'by': 1, 'done_ids': [reg.pk]}
        self.event.save()
        comp = self.client.get(self.url()).data['registration']['completion']
        self.assertEqual((comp['done'], comp['finalized'], comp['report']['blocker']),
                         (True, True, 'Kết quả hoàn thành của sự kiện đã chốt.'))
        self.assertEqual(self.post_report({'q_000000c1': 'o_000000c1'}).status_code, 409)

    def test_report_window_and_report_only(self):
        self._report_event(methods=('report',), opens=2)
        rep = self.client.get(self.url()).data['registration']['completion']['report']
        self.assertEqual(rep['blocker'], 'Chưa tới giờ mở bài.')
        self.event.form_schema['completion']['report']['opens_at'] = (timezone.now() - timedelta(minutes=1)).isoformat()
        self.event.save()
        resp = self.post_report({'q_000000c1': 'o_000000c1'})
        comp = resp.data['registration']['completion']
        self.assertEqual((comp['report']['submission']['state'], comp['done']), ('passed', True))   # câu file bỏ trống = 0đ, 2/2 ⇒ đạt

    # ── Ảnh minh chứng ──
    def _proof_event(self, opens=-1, closes=24, methods=('proof',)):
        a, _, _ = self._auto(capacity=None)
        self.send(a)
        now = timezone.now()
        self.event.form_schema = {**self.event.form_schema, 'completion': {
            'methods': list(methods), 'attendance': 'in_only',
            'proof': {'content': 'Ảnh lúc tham dự', 'reminder': 'Ảnh thấy rõ mặt', 'max_files': 2, 'opens_at': (now + timedelta(hours=opens)).isoformat(),
                      'closes_at': (now + timedelta(hours=closes)).isoformat()}}}
        self.event.save()
        return a

    def post_proof(self, *files, keep=None):
        body = {'file': list(files)} if files else {}
        if keep is not None:
            body['keep'] = json.dumps(keep)
        return self.client.post(self.url('proof/'), body, format='multipart')

    def test_proof_submit_replace_reject_resubmit_pass(self):
        a = self._proof_event()
        proof = self.client.get(self.url()).data['registration']['completion']['proof']
        self.assertEqual((proof['content'], proof['reminder'], proof['max_files'], proof['can_submit'], proof['submission']),
                         ('Ảnh lúc tham dự', 'Ảnh thấy rõ mặt', 2, True, None))
        self.assertEqual(self.post_proof().status_code, 400)                                   # chưa chọn ảnh
        self.assertEqual(self.post_proof(png(), png(), png()).status_code, 400)                # quá số ảnh
        pdf = SimpleUploadedFile('x.pdf', b'%PDF-1.4 test', content_type='application/pdf')
        self.assertEqual(self.post_proof(pdf).status_code, 400)                                # chỉ nhận ảnh
        resp = self.post_proof(png())
        self.assertEqual(resp.status_code, 200, resp.data)
        sub = resp.data['registration']['completion']['proof']['submission']
        self.assertEqual((sub['state'], sub['rounds'], len(sub['files'])), ('submitted', 1, 1))
        key = R.objects.get(event=self.event, student=a).answers[fs.PROOF_KEY]['files'][0]['key']
        self.assertIn('/proof/', key)
        media = self.client.get(self.url('media/'), {'key': key}); media.close()
        self.assertEqual(media.status_code, 200)                                               # SV xem lại ảnh của mình
        self.assertEqual(self.post_proof(keep=[0]).status_code, 400)                           # không đổi gì
        resp = self.post_proof(png(), keep=[0])                                                # còn Chờ duyệt ⇒ thay / thêm được
        self.assertEqual(len(resp.data['registration']['completion']['proof']['submission']['files']), 2)
        self.send(a, note='sửa đăng ký')                                                       # sửa đăng ký không mất minh chứng
        self.assertIn(fs.PROOF_KEY, R.objects.get(event=self.event, student=a).answers)
        r = R.objects.get(event=self.event, student=a)                                         # staff từ chối (Dashboard ghi)
        r.answers = {**r.answers, fs.PROOF_KEY: {**r.answers[fs.PROOF_KEY], 'state': 'rejected', 'note': 'Ảnh mờ'}}
        r.save()
        proof = self.client.get(self.url()).data['registration']['completion']['proof']
        self.assertEqual((proof['submission']['state'], proof['submission']['note'], proof['can_submit']), ('rejected', 'Ảnh mờ', True))
        resp = self.post_proof(keep=[1])                                                       # bỏ ảnh xấu, giữ ảnh tốt
        sub = R.objects.get(event=self.event, student=a).answers[fs.PROOF_KEY]
        self.assertEqual((resp.status_code, sub['state'], sub['rounds'], len(sub['files']), sub['note']), (200, 'submitted', 3, 1, ''))
        r = R.objects.get(event=self.event, student=a)
        r.answers = {**r.answers, fs.PROOF_KEY: {**r.answers[fs.PROOF_KEY], 'state': 'passed'}}
        r.save()
        comp = self.client.get(self.url()).data['registration']['completion']
        self.assertEqual((comp['done'], comp['proof']['blocker']), (True, 'Minh chứng đã được duyệt.'))
        self.assertEqual(self.post_proof(png()).status_code, 409)                              # Đạt là khoá

    def test_manual_added_note_hidden_from_student(self):
        reg = R.objects.create(event=self.event, student=self.student, student_code='ITITIU25001', status=R.APPROVED,
                               submitted_at=timezone.now(), reviewed_at=timezone.now(), reviewed_by_id=1,
                               answers={'profile': {}, fs.MANUAL_KEY: {'by': 1, 'at': timezone.now().isoformat(), 'reason': 'nội bộ'}})
        data = self.client.get(self.url()).data['registration']
        self.assertEqual(data['status'], 'approved')
        self.assertNotIn(fs.MANUAL_KEY, data['answers'])
        reg.refresh_from_db()
        self.assertIn(fs.MANUAL_KEY, reg.answers)

    def test_proof_window_closed_blocks_even_rejected(self):
        a = self._proof_event(opens=2, closes=5)
        self.assertEqual(self.client.get(self.url()).data['registration']['completion']['proof']['blocker'], 'Chưa tới giờ nộp minh chứng.')
        self.assertEqual(self.post_proof(png()).status_code, 409)
        self.event.form_schema['completion']['proof'].update(opens_at=(timezone.now() - timedelta(hours=5)).isoformat(),
                                                             closes_at=(timezone.now() - timedelta(minutes=1)).isoformat())
        self.event.save()
        r = R.objects.get(event=self.event, student=a)
        r.answers = {**r.answers, fs.PROOF_KEY: {'files': [], 'submitted_at': timezone.now().isoformat(), 'state': 'rejected', 'note': 'x'}}
        r.save()
        proof = self.client.get(self.url()).data['registration']['completion']['proof']
        self.assertEqual((proof['can_submit'], proof['blocker']), (False, 'Đã hết thời gian nộp minh chứng.'))
        self.assertEqual(self.post_proof(png()).status_code, 409)

    def test_proof_extension_reopens_for_one_student_even_after_finalize(self):
        """Hết giờ nộp chung: chỉ SV được mở nộp bổ sung riêng (`_proof_ext`, Dashboard ghi) nộp được, tới hạn riêng.
        Đã chốt ⇒ SV có hạn riêng kéo dài qua lúc chốt là ngoại lệ; SV khác vẫn khoá. Khoá không lộ, sửa đăng ký giữ."""
        a = self._proof_event(opens=-5, closes=-1)
        self.assertEqual(self.post_proof(png()).status_code, 409)                              # hết giờ chung
        now = timezone.now()
        until = (now + timedelta(days=2)).replace(microsecond=0)
        ext = {'until': until.isoformat(), 'at': now.isoformat(), 'by': 1, 'note': 'nội bộ'}
        r = R.objects.get(event=self.event, student=a)
        r.answers = {**r.answers, fs.PROOF_EXT_KEY: ext}
        r.save()
        data = self.client.get(self.url()).data['registration']
        proof = data['completion']['proof']
        self.assertEqual((proof['can_submit'], proof['blocker'], proof['closes_at']), (True, None, until.isoformat()))
        self.assertNotIn(fs.PROOF_EXT_KEY, data['answers'])                                    # ghi chú nội bộ không lộ
        self.assertEqual(self.post_proof(png()).status_code, 200)
        self.send(a, note='sửa đăng ký')                                                       # sửa đăng ký giữ hạn riêng
        self.assertEqual(R.objects.get(event=self.event, student=a).answers[fs.PROOF_EXT_KEY], ext)
        R.objects.create(event=self.event, student=self.student, student_code='ITITIU25001', status=R.APPROVED,
                         submitted_at=now, answers={'profile': {}})                            # SV khác, không có hạn riêng
        self.event.form_schema['completion']['finalized'] = {
            'at': (now - timedelta(minutes=10)).isoformat(), 'by': 1, 'done_ids': []}
        self.event.save()
        self.login(a)
        self.assertEqual(self.post_proof(png(), keep=[0]).status_code, 200)                    # ngoại lệ: vẫn thay ảnh
        comp = self.client.get(self.url()).data['registration']['completion']
        self.assertEqual((comp['finalized'], comp['done'], comp['proof']['can_submit']), (True, False, True))
        self.login(self.student)
        self.assertEqual(self.client.get(self.url()).data['registration']['completion']['proof']['blocker'],
                         'Kết quả hoàn thành của sự kiện đã chốt.')
        self.assertEqual(self.post_proof(png()).status_code, 409)
        self.login(a)
        r = R.objects.get(event=self.event, student=a)                                         # hết hạn riêng (sau lúc chốt)
        r.answers = {**r.answers, fs.PROOF_EXT_KEY: {**ext, 'until': (timezone.now() - timedelta(minutes=1)).isoformat()}}
        r.save()
        self.assertEqual(self.client.get(self.url()).data['registration']['completion']['proof']['blocker'],
                         'Đã hết thời gian nộp minh chứng.')
        r.answers = {**r.answers, fs.PROOF_EXT_KEY: {**ext, 'until': (now - timedelta(minutes=20)).isoformat()}}
        r.save()                                                                               # hết hạn TRƯỚC lúc chốt ⇒ khoá
        self.assertEqual(self.client.get(self.url()).data['registration']['completion']['proof']['blocker'],
                         'Kết quả hoàn thành của sự kiện đã chốt.')

    def test_media_only_event_images_and_own_files(self):
        self.assertEqual(self.client.get(self.url('media/'), {'key': 'volunteer_events/1/x.jpg'}).status_code, 404)
        other = R.objects.create(event=self.event, student=self.alumni, student_code='x', submitted_at=timezone.now(),
                                 answers={'q_00000003': [{'key': f'volunteer_events/{self.event.pk}/reg/9/a.jpg'}]})
        self.assertEqual(self.client.get(self.url('media/'), {'key': other.answers['q_00000003'][0]['key']}).status_code, 404)

    # ── Trang công khai (link / QR) ──
    def test_public_event_without_login(self):
        anon = APIClient()
        anon.credentials(HTTP_AUTHORIZATION='Bearer hong')         # token hỏng vẫn không 401
        r = anon.get(f'/api/public/volunteer-events/{self.event.pk}/')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['title'], 'Ngày hội việc làm')
        self.assertEqual(r.data['audience'], 'all')
        for leaked in ('form', 'registration', 'my_status', 'eligible'):
            self.assertNotIn(leaked, r.data)
        self.assertNotIn('script', r.data['description'])
        self.assertIsNone(r.data['cover_url'])
        self.assertEqual(anon.get(f'/api/public/volunteer-events/{self.event.pk}/cover/').status_code, 404)

    def test_public_event_hidden_when_unpublished_or_flag_off(self):
        anon = APIClient()
        with override_settings(FEATURE_VOLUNTEER_EVENTS=False):
            self.assertEqual(anon.get(f'/api/public/volunteer-events/{self.event.pk}/').status_code, 404)
        self.event.published_at = None
        self.event.save()
        self.assertEqual(anon.get(f'/api/public/volunteer-events/{self.event.pk}/').status_code, 404)
        self.assertEqual(anon.get('/api/public/volunteer-events/999/').status_code, 404)

    def test_public_cover(self):
        from pathlib import Path
        key = f'volunteer_events/{self.event.pk}/cover-x.jpg'
        target = Path(self.temp.name) / key
        target.parent.mkdir(parents=True)
        target.write_bytes(bytes([0xFF, 0xD8]) + b"jpg")
        self.event.cover_image_key = key
        self.event.save()
        anon = APIClient()
        self.assertEqual(anon.get(f'/api/public/volunteer-events/{self.event.pk}/').data['cover_url'],
                         f'/api/public/volunteer-events/{self.event.pk}/cover/')
        r = anon.get(f'/api/public/volunteer-events/{self.event.pk}/cover/')
        self.assertEqual(r.status_code, 200)
        r.close()
        # Key ngoài thư mục sự kiện ⇒ không phục vụ.
        self.event.cover_image_key = 'insurance_private/x.jpg'
        self.event.save()
        self.assertEqual(anon.get(f'/api/public/volunteer-events/{self.event.pk}/cover/').status_code, 404)

    # ── Lịch sử tham gia ──
    def test_history_lists_ended_selected_events_with_result(self):
        now = timezone.now()
        ago = lambda **k: (now - timedelta(**k)).isoformat()                                   # noqa: E731

        def past(title, days, comp=None, status='approved', answers=None, **kw):
            fields = dict(title=title, description='<p>x</p>', starts_at=now - timedelta(days=days, hours=3),
                          ends_at=now - timedelta(days=days), location='A', audience_mode='list',
                          registration_opens_at=now - timedelta(days=days + 10),
                          registration_closes_at=now - timedelta(days=days + 5),
                          form_schema={**SCHEMA, **({'completion': comp} if comp else {})}, published_at=now, created_by_id=1)
            ev = E.objects.create(**{**fields, **kw})
            R.objects.create(event=ev, student=self.student, student_code=self.student.current_student_code,
                             status=status, answers=answers or {}, submitted_at=now - timedelta(days=days + 8))
            return ev

        att = {'methods': ['attendance'], 'attendance': 'in_out'}
        both = {fs.ATTENDANCE_KEY: {'in': ago(days=400, hours=3), 'out': ago(days=400)}}
        proof = {'methods': ['proof'], 'proof': {'opens_at': ago(days=1), 'closes_at': (now + timedelta(days=3)).isoformat()}}
        old = past('Điểm danh đủ', 400, att, answers=both)
        past('Vắng', 30, att)
        past('Chưa nộp minh chứng', 2, proof)
        past('Minh chứng chờ duyệt', 3, proof, answers={fs.PROOF_KEY: {'files': [], 'submitted_at': ago(days=1)}})
        past('Đã chốt, không có tên', 5, {**att, 'finalized': {'at': ago(days=1), 'by': 1, 'done_ids': []}}, answers=both)
        past('Đã chốt, mở nộp bổ sung', 4, {'methods': ['proof'], 'proof': {'opens_at': ago(days=10), 'closes_at': ago(days=3)},
                                           'finalized': {'at': ago(days=2), 'by': 1, 'done_ids': []}},
             answers={fs.PROOF_EXT_KEY: {'until': (now + timedelta(days=2)).isoformat(), 'at': ago(days=1), 'by': 1}})
        past('Không xét hoàn thành', 6)
        past('Không được chọn', 7, status='rejected')
        past('Đã hủy', 8, status='cancelled')
        past('Đã ẩn khỏi Hub', 9, published_at=None)
        R.objects.create(event=self.event, student=self.student, student_code=self.student.current_student_code,
                         status='approved', answers={}, submitted_at=now)                         # chưa diễn ra
        data = self.client.get('/api/volunteer-events/').data
        self.assertEqual([(h['title'], h['result']['outcome']) for h in data['history']], [     # mới nhất trước
            ('Chưa nộp minh chứng', 'todo'), ('Minh chứng chờ duyệt', 'pending'),
            ('Đã chốt, mở nộp bổ sung', 'todo'), ('Đã chốt, không có tên', 'not_done'),
            ('Không xét hoàn thành', 'untracked'), ('Vắng', 'not_done'), ('Điểm danh đủ', 'done')])
        hist = {h['title']: h['result'] for h in data['history']}
        self.assertEqual(hist['Điểm danh đủ']['attendance']['completed'], True)
        self.assertEqual(hist['Minh chứng chờ duyệt']['proof']['state_label'], 'Chờ duyệt')
        self.assertTrue(hist['Đã chốt, không có tên']['finalized'])
        self.assertNotIn('Điểm danh đủ', [e['title'] for e in data['events']])                 # danh sách chính: 120 ngày
        self.assertEqual(self.client.get(f'/api/volunteer-events/{old.pk}/').status_code, 200)  # chi tiết vẫn mở được

    def test_twin_module_matches_dashboard(self):
        from pathlib import Path
        dash = Path(__file__).resolve().parents[3] / 'dashboard_iuoss' / 'volunteers' / 'form_schema.py'
        if dash.exists():
            self.assertEqual(dash.read_text(encoding='utf-8'), Path(fs.__file__).read_text(encoding='utf-8'))


class ShortLinkApiTests(TestCase):
    def setUp(self):
        from django.utils import timezone
        from core.short_link_models import ShortLink
        now = timezone.now()
        self.link = ShortLink.objects.create(slug='hcmiu-run-2026', target_url='https://hub.iuoss.com/su-kien/2',
                                             created_by_id=1, created_at=now, updated_at=now)
        self.client = APIClient()

    def test_resolves_and_counts(self):
        self.client.credentials(HTTP_AUTHORIZATION='Bearer hong')     # token hỏng vẫn không chặn
        r = self.client.get('/api/short-links/HCMIU-Run-2026/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['target'], 'https://hub.iuoss.com/su-kien/2')
        self.client.get('/api/short-links/hcmiu-run-2026/')
        self.link.refresh_from_db()
        self.assertEqual(self.link.click_count, 2)
        self.assertIsNotNone(self.link.last_clicked_at)

    def test_inactive_and_missing(self):
        self.link.is_active = False
        self.link.save()
        self.assertEqual(self.client.get('/api/short-links/hcmiu-run-2026/').status_code, 410)
        self.link.refresh_from_db()
        self.assertEqual(self.link.click_count, 0)
        self.assertEqual(self.client.get('/api/short-links/khong-co/').status_code, 404)
