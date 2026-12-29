"""Sinh hoạt công dân phía Hub — ai thấy đợt, tiến độ, đăng ký / đổi buổi / hủy, sức chứa.

    python manage.py test core.test_civic --settings=config.insurance_test_settings
"""
from datetime import timedelta
from pathlib import Path
from unittest import skipUnless

from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.test import APIClient

from core import civic_completion as cp
from core import civic_rules as rules
from core.api.authentication import StudentPrincipal
from core.civic_models import CivicParticipant as P
from core.civic_models import CivicSession as S
from core.civic_models import CivicSessionStudent as Aud
from students.models import DegreeLevel, Department, Student, StudentStatus

DASH_RULES = Path(__file__).resolve().parents[3] / 'dashboard_iuoss' / 'civic' / 'rules.py'
DASH_COMPLETION = DASH_RULES.parent / 'completion.py'


class TwinFileTests(TestCase):
    @skipUnless(DASH_RULES.exists(), 'cần repo dashboard_iuoss cạnh hub_iuoss')
    def test_rules_identical_to_dashboard(self):
        self.assertEqual(DASH_RULES.read_text(encoding='utf-8'), Path(rules.__file__).read_text(encoding='utf-8'))

    @skipUnless(DASH_COMPLETION.exists(), 'cần repo dashboard_iuoss cạnh hub_iuoss')
    def test_completion_identical_to_dashboard(self):
        self.assertEqual(DASH_COMPLETION.read_text(encoding='utf-8'), Path(cp.__file__).read_text(encoding='utf-8'))


class CivicHubBase(TestCase):
    """Dữ liệu chung: 3 SV (IU BA 2025, LK-2 BA 2022, IU IT 2025) + một đợt GK1 lọc theo khoa BA, 2 ca."""

    def setUp(self):
        cache.clear()                                     # bộ đếm giới hạn số lần gọi dùng chung giữa các test
        bach = DegreeLevel.objects.create(code='BACHELOR', name='Bachelor')
        active = StudentStatus.objects.create(code='ACTIVE', name_vi='Đang học', status_group='ACTIVE')
        self.ba = Department.objects.create(code='BA', name_vi='Quản trị Kinh doanh')
        self.it = Department.objects.create(code='IT', name_vi='Công nghệ Thông tin')

        def mk(code, major, year, dept):
            return Student.objects.create(current_student_code=code, full_name=code, current_degree_level=bach,
                                          current_status=active, current_department=dept, detailed_major_code=major,
                                          academic_entry_year=year)
        self.iu = mk('BABAIU25001', 'IUBA', 2025, self.ba)
        self.lk_old = mk('BABAWE22002', 'WEBA2', 2022, self.ba)     # LK-2 khóa 2022: chỉ cần Đầu khóa
        self.it25 = mk('ITITIU25003', 'IUIT', 2025, self.it)
        now = timezone.now()
        day = now + timedelta(days=5)
        self.session = S.objects.create(
            title='GK1 tháng 12', component='GK1', kind='register', location='A2.101', audience_mode='filter',
            audience_filter={'status_groups': ['ACTIVE'], 'department_ids': [self.ba.pk]},
            slots=[{'id': 's_aaaa0001', 'label': 'Ca sáng', 'starts_at': day.isoformat(),
                    'ends_at': (day + timedelta(hours=3)).isoformat(), 'location': '', 'capacity': 1},
                   {'id': 's_aaaa0002', 'label': 'Ca chiều', 'starts_at': (day + timedelta(hours=5)).isoformat(),
                    'ends_at': (day + timedelta(hours=8)).isoformat(), 'location': '', 'capacity': None}],
            registration_opens_at=now - timedelta(hours=1), registration_closes_at=now + timedelta(days=2),
            published_at=now, created_by_id=1)
        self.client = APIClient()
        self.login(self.iu)

    def login(self, s):
        self.client.force_authenticate(StudentPrincipal({'ldap_uid': s.current_student_code, 'student_id': s.pk}))

    def url(self, suffix=''):
        return f'/api/civic/sessions/{self.session.pk}/{suffix}'


@override_settings(FEATURE_CIVIC_ACTIVITIES=True)
class CivicHubTests(CivicHubBase):

    def test_visibility_by_filter_and_missing_component(self):
        self.assertEqual([x['id'] for x in self.client.get('/api/civic/').data['sessions']], [self.session.pk])
        self.login(self.lk_old)            # cùng khoa nhưng không cần Giữa khóa
        self.assertEqual(self.client.get('/api/civic/').data['sessions'], [])
        self.assertEqual(self.client.get(self.url()).status_code, 404)
        self.login(self.it25)              # khác khoa
        self.assertEqual(self.client.get('/api/civic/').data['sessions'], [])
        Aud.objects.create(session=self.session, student=self.it25, student_code=self.it25.current_student_code)
        self.assertEqual(len(self.client.get('/api/civic/').data['sessions']), 1)

    def test_progress(self):
        d = self.client.get('/api/civic/').data['progress']
        self.assertEqual((d['track'], d['result']), ('IU', rules.RESULT_MISSING))
        self.assertEqual(len(d['missing_groups']), 4)

    def test_register_capacity_switch_cancel(self):
        r = self.client.post(self.url('register/'), {'slot_id': 's_aaaa0001'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['my']['status'], 'registered')
        self.login(self.it25)
        Aud.objects.create(session=self.session, student=self.it25, student_code=self.it25.current_student_code)
        r = self.client.post(self.url('register/'), {'slot_id': 's_aaaa0001'}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (409, 'full'))
        slots = self.client.get(self.url()).data['slots']                       # chỉ báo đã đủ chỗ, không lộ số chỗ
        self.assertEqual([(x['full'], 'capacity' in x, 'taken' in x) for x in slots], [(True, False, False), (False, False, False)])
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 200)
        self.assertEqual(self.client.post(self.url('register/'), {}, format='json').status_code, 400)   # 2 buổi ⇒ phải chọn
        self.login(self.iu)
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 200)
        self.assertEqual(P.objects.get(session=self.session, student=self.iu).slot_id, 's_aaaa0002')
        r = self.client.post(self.url('cancel/'))
        self.assertEqual(r.data['my']['status'], 'cancelled')
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0001'}, format='json').status_code, 200)

    def test_completed_blocks_and_same_component_conflict(self):
        other = S.objects.create(title='GK1 bù', component='GK1', kind='register', audience_mode='all',
                                 slots=self.session.slots, registration_opens_at=self.session.registration_opens_at,
                                 registration_closes_at=self.session.registration_closes_at,
                                 published_at=timezone.now(), created_by_id=1)
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 200)
        r = self.client.post(f'/api/civic/sessions/{other.pk}/register/', {'slot_id': 's_aaaa0002'}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (409, 'conflict'))
        P.objects.filter(session=self.session, student=self.iu).update(status='completed')
        r = self.client.get('/api/civic/').data
        self.assertTrue(next(i for i in r['progress']['items'] if i['component'] == 'GK1')['done'])
        # Đợt khác cùng loại không còn hiện (đã hoàn thành GK1); đợt đã học vẫn hiện để xem kết quả.
        self.assertEqual([x['id'] for x in r['sessions']], [self.session.pk])
        self.assertEqual(self.client.post(self.url('cancel/')).status_code, 409)

    def test_already_completed_component_cannot_register(self):
        """Đã có ghi nhận Hoàn thành loại SHCD này (đợt khác, kể cả đợt chỉ ghi nhận) ⇒ không thấy, không đăng ký được."""
        rec = S.objects.create(title='GK1 quy đổi', component='GK1', kind='record', created_by_id=1)
        P.objects.create(session=rec, student=self.iu, student_code=self.iu.current_student_code, status='completed')
        self.assertEqual(self.client.get('/api/civic/').data['sessions'], [])
        self.assertEqual(self.client.get(self.url()).status_code, 404)
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 404)
        # Có trong danh sách chỉ định / bổ sung cũng không qua được
        Aud.objects.create(session=self.session, student=self.iu, student_code=self.iu.current_student_code)
        self.assertEqual(self.client.get('/api/civic/').data['sessions'], [])
        # Ghi nhận bị gỡ (về Đã đăng ký / Vắng) ⇒ lại đăng ký được
        P.objects.filter(session=rec, student=self.iu).update(status='absent')
        self.assertEqual(len(self.client.get('/api/civic/').data['sessions']), 1)
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 200)

    def groups(self, ba=(-1, 24), it=(24, 48), ba_cap=1):
        """Hai nhóm đăng ký: BA (đang mở, 1 suất) và IT (mở sau); mốc tính bằng giờ so với bây giờ."""
        now = timezone.now()
        at = lambda h: (now + timedelta(hours=h)).isoformat()  # noqa: E731
        g = lambda gid, label, dept, win, cap: {  # noqa: E731
            'id': gid, 'label': label, 'status_groups': ['ACTIVE'], 'years': [], 'department_ids': [dept], 'tracks': [],
            'opens_at': at(win[0]), 'closes_at': at(win[1]), 'capacity': cap}
        self.session.audience_filter = {'groups': [g('g_ba', 'Nhóm BA', self.ba.pk, ba, ba_cap),
                                                   g('g_it', 'Nhóm IT', self.it.pk, it, None)]}
        self.session.save()

    def test_registration_groups_outside_every_group_hidden(self):
        """SV đại học đang học nhưng không thuộc nhóm nào (và không có trong danh sách bổ sung) ⇒ không thấy đợt."""
        self.groups()
        self.session.audience_filter['groups'][1]['years'] = [2024]          # nhóm IT chỉ khóa 2024 ⇒ it25 ngoài mọi nhóm
        self.session.save()
        self.login(self.it25)
        self.assertEqual(self.client.get('/api/civic/').data['sessions'], [])
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 404)
        Aud.objects.create(session=self.session, student=self.it25, student_code=self.it25.current_student_code)
        d = self.client.get(self.url()).data                                  # danh sách bổ sung ⇒ thấy, theo thời gian chung
        self.assertEqual((d['eligible'], d['group']), (True, None))

    def test_registration_groups_window_and_capacity(self):
        self.groups()
        r = self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(P.objects.get(session=self.session, student=self.iu).progress['group'], 'g_ba')
        self.assertEqual((r.data['group']['label'], r.data['group']['taken'], r.data['group']['full']), ('Nhóm BA', 1, False))
        # SV BA khác: nhóm hết suất (buổi chiều vẫn còn chỗ)
        other = Student.objects.create(current_student_code='BABAIU25004', full_name='x', current_degree_level=self.iu.current_degree_level,
                                       current_status=self.iu.current_status, current_department=self.ba,
                                       detailed_major_code='IUBA', academic_entry_year=2025)
        self.login(other)
        self.assertTrue(self.client.get(self.url()).data['group']['full'])
        r = self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (409, 'full'))
        # SV IT: thấy đợt, nhưng nhóm IT chưa mở ⇒ thời gian hiện là của nhóm IT
        self.login(self.it25)
        d = self.client.get(self.url()).data
        self.assertEqual((d['registration_state'], d['group']['label']), ('upcoming', 'Nhóm IT'))
        self.assertEqual(d['registration_opens_at'][:16], timezone.localtime(
            parse_datetime(self.session.audience_filter['groups'][1]['opens_at'])).isoformat()[:16])
        r = self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (409, 'closed'))
        # Nhóm BA hết hạn ⇒ không đổi buổi / hủy được dù thời gian chung còn mở
        self.groups(ba=(-5, -1))
        self.login(self.iu)
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0001'}, format='json').status_code, 409)
        self.assertEqual(self.client.post(self.url('cancel/')).status_code, 409)
        self.groups(ba=(-1, 24))
        self.assertEqual(self.client.post(self.url('cancel/')).data['my']['status'], 'cancelled')

    def test_group_slots(self):
        """Nhóm chọn riêng buổi: SV chỉ thấy / đăng ký buổi của nhóm (một buổi ⇒ tự chọn); staff đổi buổi của nhóm sau
        khi SV đăng ký ⇒ SV vẫn giữ và thấy buổi cũ, đổi đi rồi thì không quay lại được."""
        self.groups()
        self.session.audience_filter['groups'][0]['slot_ids'] = ['s_aaaa0002']
        self.session.save()
        d = self.client.get(self.url()).data
        self.assertEqual(([x['id'] for x in d['slots']], d['slot_count']), (['s_aaaa0002'], 1))
        self.assertEqual(d['starts_at'][:16], timezone.localtime(parse_datetime(self.session.slots[1]['starts_at'])).isoformat()[:16])
        r = self.client.post(self.url('register/'), {'slot_id': 's_aaaa0001'}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (409, 'closed'))
        self.assertIn('không dành cho Nhóm BA', r.data['detail'] if 'detail' in r.data else str(r.data))
        r = self.client.post(self.url('register/'), {}, format='json')
        self.assertEqual((r.status_code, r.data['my']['slot_id']), (200, 's_aaaa0002'))
        self.session.audience_filter['groups'][0]['slot_ids'] = ['s_aaaa0001']
        self.session.save()
        d = self.client.get(self.url()).data
        self.assertEqual([x['id'] for x in d['slots']], ['s_aaaa0001', 's_aaaa0002'])
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 200)
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0001'}, format='json').status_code, 200)
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 409)
        self.client.force_authenticate(None)
        d = self.client.get(f'/api/public/civic-sessions/{self.session.pk}/').data
        self.assertEqual([g['slots'] for g in d['groups']], [['Ca sáng'], []])

    def test_group_new_only(self):
        """Nhóm "Chỉ nhận đăng ký mới" (đăng ký bổ sung): SV đã đăng ký không hủy / đổi buổi được (Hub báo lý do), SV chưa
        đăng ký / đã hủy vẫn đăng ký được; hết giờ nhóm thì báo hết thời gian như thường."""
        self.groups()
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 200)
        self.session.audience_filter['groups'][0]['new_only'] = True
        self.session.audience_filter['groups'][0]['capacity'] = None
        self.session.save()
        d = self.client.get(self.url()).data
        self.assertEqual(d['registration_state'], 'closed')
        self.assertIn('chỉ nhận sinh viên chưa đăng ký', d['locked_note'])
        for action, body in (('register/', {'slot_id': 's_aaaa0001'}), ('cancel/', {})):
            r = self.client.post(self.url(action), body, format='json')
            self.assertEqual((r.status_code, r.data['code']), (409, 'closed'))
            self.assertIn('chỉ nhận sinh viên chưa đăng ký', str(r.data))
        other = Student.objects.create(current_student_code='BABAIU25004', full_name='x', current_degree_level=self.iu.current_degree_level,
                                       current_status=self.iu.current_status, current_department=self.ba,
                                       detailed_major_code='IUBA', academic_entry_year=2025)
        self.login(other)
        d = self.client.get(self.url()).data
        self.assertEqual((d['registration_state'], d['locked_note']), ('open', ''))
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0001'}, format='json').status_code, 200)
        self.login(self.iu)
        self.groups(ba=(-5, -1))
        self.session.audience_filter['groups'][0]['new_only'] = True
        self.session.save()
        d = self.client.get(self.url()).data
        self.assertEqual((d['registration_state'], d['locked_note']), ('closed', ''))
        self.assertNotIn('chỉ nhận', str(self.client.post(self.url('cancel/')).data))

    def test_public_page_without_login(self):
        """Link / QR chia sẻ: chưa đăng nhập vẫn xem thông tin chung; không lộ kết quả / số đã đăng ký."""
        self.groups()
        self.client.force_authenticate(None)
        d = self.client.get(f'/api/public/civic-sessions/{self.session.pk}/').data
        self.assertEqual((d['title'], d['component_label'], len(d['slots'])), ('GK1 tháng 12', 'Giữa khóa 1', 2))
        self.assertEqual([(g['label'], g['registration_state']) for g in d['groups']], [('Nhóm BA', 'open'), ('Nhóm IT', 'upcoming')])
        self.assertIn('Quản trị Kinh doanh', d['groups'][0]['criteria'])
        self.assertNotIn('completion', d)
        self.assertNotIn('taken', d['slots'][0])
        self.client.credentials(HTTP_AUTHORIZATION='Bearer hong')                # token hỏng không làm 401
        self.assertEqual(self.client.get(f'/api/public/civic-sessions/{self.session.pk}/').status_code, 200)
        self.client.credentials()
        S.objects.filter(pk=self.session.pk).update(published_at=None)
        self.assertEqual(self.client.get(f'/api/public/civic-sessions/{self.session.pk}/').status_code, 404)

    def test_closed_window_and_flag(self):
        self.session.registration_closes_at = timezone.now() - timedelta(minutes=1)
        self.session.save()
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 409)
        with override_settings(FEATURE_CIVIC_ACTIVITIES=False):
            self.assertEqual(self.client.get('/api/civic/').status_code, 404)
        self.assertTrue(self.client.get('/api/features/').data['civic_activities'])


QUIZ = cp.clean_quiz({'title': 'Bài 1', 'max_score': 10, 'pass_score': 6, 'questions': [
    {'type': 'single', 'title': 'A?', 'points': 6, 'options': [{'label': 'Đúng', 'correct': True}, {'label': 'Sai'}]},
    {'type': 'long_text', 'title': 'Viết cảm nghĩ', 'points': 4, 'required': True}]})


@override_settings(FEATURE_CIVIC_ACTIVITIES=True)
class CivicCompletionHubTests(CivicHubBase):
    def setUp(self):
        super().setUp()
        from tempfile import TemporaryDirectory
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        o = override_settings(MEDIA_ROOT=self.tmp.name)
        o.enable()
        self.addCleanup(o.disable)
        now = timezone.now()
        win = {'opens_at': (now - timedelta(hours=1)).isoformat(), 'closes_at': (now + timedelta(days=1)).isoformat()}
        self.session.completion = {'methods': ['quiz', 'evidence'],
                                   'quizzes': [{**QUIZ, 'id': 'z_00000001', 'published': True, **win},
                                               {**QUIZ, 'id': 'z_00000002', 'title': 'Bài 2', 'published': True, **win}],
                                   'evidence': {'instructions': 'Ảnh giấy', 'accept': 'any', 'max_files': 1,
                                                'published': True, **win}}
        self.session.save()
        self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json')
        # Điểm danh bắt buộc: có mặt rồi mới làm bài kiểm tra / nộp minh chứng
        P.objects.filter(session=self.session, student=self.iu).update(progress={'attendance': {'state': 'present'}})

    def quiz_url(self, zid='z_00000001'):
        return self.url(f'quiz/{zid}/')

    def test_quiz_flow(self):
        d = self.client.get(self.quiz_url()).data
        self.assertEqual((d['title'], d['quiz_count']), ('Bài 1', 2))
        self.assertNotIn('correct', d['questions'][0])
        q1, q2 = (q['id'] for q in d['questions'])
        right = d['questions'][0]['options'][0]['id']
        r = self.client.post(self.quiz_url(), {'answers': {q1: right}}, format='json')
        self.assertEqual((r.status_code, list(r.data['errors'])), (400, [q2]))         # câu bắt buộc bỏ trống
        r = self.client.post(self.quiz_url(), {'answers': {q1: right, q2: 'Hay'}}, format='json')
        self.assertEqual((r.status_code, r.data['state']), (200, 'grading'))
        self.assertEqual(self.client.post(self.quiz_url(), {'answers': {}}, format='json').status_code, 409)
        self.assertEqual(self.client.get(self.quiz_url('z_khongco')).status_code, 404)
        self.assertEqual(self.client.post(self.url('cancel/')).status_code, 409)    # đã nộp ⇒ không hủy
        item = next(i for i in self.client.get(self.url()).data['completion']['items'] if i['method'] == 'quiz')
        self.assertEqual((item['state'], item['total']), ('todo', 2))                # còn Bài 2 chưa làm
        self.assertEqual([z['state'] for z in item['quizzes']], ['grading', 'todo'])
        # Bài làm ở bảng riêng, progress chỉ giữ tóm tắt
        from .civic_models import CivicQuizSubmission
        sub = CivicQuizSubmission.objects.get(quiz_id='z_00000001')
        self.assertEqual(sub.answers[q2], 'Hay')
        summary = P.objects.get(pk=sub.participant_id).progress['quizzes']['z_00000001']
        self.assertEqual((summary['state'], 'answers' in summary), ('grading', False))
        # SV không xem lại bài đã nộp: chỉ còn kết quả + điểm, không đề, không câu trả lời
        done = self.client.get(self.quiz_url()).data
        self.assertEqual((done['state'], done['questions'], 'answers' in done, 'Hay' in str(done)), ('grading', [], False, False))
        self.assertEqual((r.data['questions'], 'answers' in r.data), ([], False))      # cả ngay lúc vừa nộp

    def test_text_rules_scored_on_submit_and_unique(self):
        """Câu chữ tự chấm theo quy tắc: chấm ngay lúc nộp; đề không lộ quy tắc; bài nộp sau trùng nguyên văn ⇒ không thỏa."""
        ruled = cp.clean_quiz({'title': 'Bài 1', 'max_score': 10, 'pass_score': 6, 'questions': [
            {'type': 'single', 'title': 'A?', 'points': 6, 'options': [{'label': 'Đúng', 'correct': True}, {'label': 'Sai'}]},
            {'type': 'long_text', 'title': 'Viết cảm nghĩ', 'points': 4, 'required': True,
             'rules': {'min_words': '5', 'keywords': ['Hiến pháp / hien phap'], 'unique': True, 'fail': 'zero'}}]})
        c = self.session.completion
        c['quizzes'][0] = {**c['quizzes'][0], 'questions': ruled['questions']}
        self.session.completion = c
        self.session.save()
        d = self.client.get(self.quiz_url()).data
        self.assertNotIn('rules', d['questions'][1])
        q1, q2 = (q['id'] for q in d['questions'])
        right = d['questions'][0]['options'][0]['id']
        text = 'Em hiểu thêm về Hiến pháp và pháp luật.'
        r = self.client.post(self.quiz_url(), {'answers': {q1: right, q2: text}}, format='json')
        self.assertEqual((r.status_code, r.data['state'], r.data['score']), (200, 'passed', '10'))
        self.assertNotIn('answers', r.data)
        from .civic_models import CivicQuizSubmission
        self.assertIn(q2, CivicQuizSubmission.objects.get(student=self.iu).answers[cp.KEYS])
        # SV thứ hai chép nguyên văn (khác hoa thường, dấu câu) ⇒ câu chữ 0 điểm (không thỏa = 0) ⇒ 6 / 10
        P.objects.create(session=self.session, student=self.it25, student_code=self.it25.current_student_code,
                         slot_id='s_aaaa0002', progress={'attendance': {'state': 'present'}})
        self.login(self.it25)
        r = self.client.post(self.quiz_url(), {'answers': {q1: right, q2: 'em hiểu thêm về HIẾN PHÁP và pháp luật'}},
                             format='json')
        self.assertEqual((r.status_code, r.data['state'], r.data['score']), (200, 'passed', '6'))
        self.assertEqual(CivicQuizSubmission.objects.get(student=self.it25).scores[q2], 0)

    def test_unpublished_hidden_and_quiz_needs_registration(self):
        cfg = self.session.completion
        cfg['quizzes'][1]['published'] = False
        cfg['evidence']['published'] = False
        self.session.save()
        items = {i['method']: i for i in self.client.get(self.url()).data['completion']['items']}
        self.assertEqual(([z['id'] for z in items['quiz']['quizzes']], items['quiz']['total']), (['z_00000001'], 1))
        self.assertNotIn('hidden', items['quiz'])                                     # không lộ số bài chưa công khai
        self.assertNotIn('evidence', items)                                          # minh chứng chưa công khai ⇒ ẩn hẳn
        self.assertEqual(self.client.get(self.quiz_url('z_00000002')).status_code, 404)
        self.assertEqual(self.client.get(self.quiz_url()).data['quiz_count'], 1)
        cfg['quizzes'][0]['published'] = False                                         # không bài nào công khai
        self.session.save()
        d = self.client.get(self.url()).data['completion']
        self.assertEqual(('quiz' in d['methods'], [i['method'] for i in d['items']]), (False, ['attendance']))
        self.assertEqual(self.client.get(self.quiz_url()).status_code, 404)
        cfg['quizzes'][0]['published'] = True
        self.session.save()
        from django.core.files.uploadedfile import SimpleUploadedFile
        pdf = SimpleUploadedFile('giay.pdf', b'%PDF-1.4 test', content_type='application/pdf')
        self.assertEqual(self.client.post(self.url('evidence/'), {'files': [pdf]}, format='multipart').status_code, 409)
        self.client.post(self.url('cancel/'))                                       # hủy ⇒ không xem đề nữa
        r = self.client.get(self.quiz_url())
        self.assertEqual((r.status_code, 'Đăng ký' in r.data['detail']), (409, True))

    def test_scheduled_visibility(self):
        """Hẹn giờ hiển thị: trước giờ hẹn không lộ gì và không nộp được (kể cả đang trong giờ mở); tới giờ thì tự hiện."""
        from unittest.mock import patch
        from django.core.files.uploadedfile import SimpleUploadedFile
        cfg = self.session.completion
        at = timezone.now() + timedelta(hours=2)
        cfg['quizzes'][0]['visible_at'] = cfg['evidence']['visible_at'] = at.isoformat()
        cfg['quizzes'][1]['published'] = False
        self.session.save()

        def pdf():
            return {'files': [SimpleUploadedFile('giay.pdf', b'%PDF-1.4 test', content_type='application/pdf')]}

        r = self.client.get(self.url())
        self.assertEqual(r.data['completion']['methods'], ['attendance'])
        self.assertNotIn('visible_at', str(r.data['completion']))                      # không lộ giờ hẹn
        self.assertEqual(self.client.get(self.quiz_url()).status_code, 404)
        self.assertEqual(self.client.post(self.quiz_url(), {'answers': {}}, format='json').status_code, 404)
        self.assertEqual(self.client.post(self.quiz_url() + 'start/').status_code, 404)
        self.assertEqual(self.client.post(self.url('evidence/'), pdf(), format='multipart').status_code, 409)
        with patch('core.civic.timezone.now', return_value=at + timedelta(seconds=1)):
            d = self.client.get(self.url()).data['completion']
            self.assertEqual(d['methods'], ['attendance', 'quiz', 'evidence'])
            self.assertEqual([z['id'] for z in d['items'][1]['quizzes']], ['z_00000001'])
            self.assertEqual(self.client.get(self.quiz_url()).status_code, 200)
            self.assertEqual(self.client.post(self.url('evidence/'), pdf(), format='multipart').status_code, 200)

    def test_quiz_and_evidence_need_attendance(self):
        """Điểm danh bắt buộc: chưa có mặt ⇒ không có đề, không nộp bài kiểm tra / minh chứng; có mặt rồi mới làm."""
        part = P.objects.get(session=self.session, student=self.iu)
        part.progress = {}
        part.save()
        d = self.client.get(self.quiz_url()).data
        self.assertEqual((d['need_attendance'], d['questions']), (True, []))
        self.assertEqual(self.client.post(self.quiz_url(), {'answers': {}}, format='json').status_code, 409)
        from django.core.files.uploadedfile import SimpleUploadedFile
        pdf = SimpleUploadedFile('giay.pdf', b'%PDF-1.4 test', content_type='application/pdf')
        r = self.client.post(self.url('evidence/'), {'files': [pdf]}, format='multipart')
        self.assertEqual((r.status_code, 'điểm danh' in r.data['detail']), (409, True))
        self.assertEqual(self.client.get(self.url()).data['completion'], {'methods': [], 'items': []})  # chưa điểm danh ⇒ ẩn
        part.progress = {'attendance': {'state': 'present'}}
        part.save()
        d = self.client.get(self.url()).data['completion']
        self.assertEqual((d['methods'], d['items'][0]['state']), (['attendance', 'quiz', 'evidence'], 'present'))
        self.assertEqual(len(self.client.get(self.quiz_url()).data['questions']), 2)

    def test_description_is_sanitized_html(self):
        self.session.description = ('<h3>Lưu ý</h3><p><b>Đậm</b> <script>x()</script><a href="javascript:x()">l</a>'
                                    '<span style="color:#dc2626">đỏ</span><mark class="marker-green">xanh</mark></p>')
        self.session.save()
        d = self.client.get(self.url()).data['description']
        self.assertIn('<b>Đậm</b>', d)
        self.assertIn('<h3>Lưu ý</h3>', d)
        self.assertIn('<span style="color:#dc2626">đỏ</span><mark class="marker-green">xanh</mark>', d)
        self.assertNotIn('script', d)
        self.assertNotIn('javascript', d)
        self.session.description = 'Dòng 1\nDòng 2'                                   # mô tả chữ trơn cũ
        self.session.save()
        self.assertEqual(self.client.get(f'/api/public/civic-sessions/{self.session.pk}/').data['description'],
                         '<p>Dòng 1<br>Dòng 2</p>')

    def timed(self, minutes=30, closes_in=None):
        cfg = self.session.completion
        cfg['quizzes'][0]['time_limit'] = minutes
        if closes_in is not None:
            cfg['quizzes'][0]['closes_at'] = (timezone.now() + timedelta(minutes=closes_in)).isoformat()
        self.session.save()

    def test_excused_absence(self):
        """Phòng CTSV ghi Vắng, có phép / Điểm danh thiếu: Hub hiện đúng nhãn, không lộ ghi chú / bài kiểm tra; Vắng thường giữ nhãn cũ."""
        part = P.objects.get(session=self.session, student=self.iu)
        for state, label in (('excused', 'Vắng, có phép'), ('partial', 'Điểm danh thiếu'), ('absent', 'Vắng')):
            part.status, part.progress = 'absent', {'attendance': {'state': state, 'reason': 'LY-DO-NOI-BO', 'note': 'LY-DO-NOI-BO'}}
            part.save()
            res = self.client.get(self.url())
            d = res.data
            self.assertNotIn('LY-DO-NOI-BO', res.content.decode())
            self.assertEqual((d['my']['status'], d['my']['status_label'], d['my']['excused'], d['my']['partial']),
                             ('absent', label, state == 'excused', state == 'partial'))
            self.assertEqual(d['completion'], {'methods': [], 'items': []})
            self.assertEqual(self.client.post(self.url('quiz/z_00000001/start/')).status_code, 409)
        part.status, part.progress = 'registered', {'attendance': {'state': 'present'}}
        part.save()
        my = self.client.get(self.url()).data['my']
        self.assertEqual((my['excused'], my['partial']), (False, False))

    def test_timed_quiz_start_deadline_and_late_submit(self):
        """Có giới hạn thời gian: đề chỉ trả sau khi bắt đầu; giờ bắt đầu ghi một lần; quá hạn + ân hạn thì từ chối."""
        self.timed(30)
        d = self.client.get(self.quiz_url()).data
        self.assertEqual((d['time_limit'], d['started'], d['questions'], d['question_count']), (30, False, [], 2))
        q = self.client.post(self.quiz_url(), {'answers': {}}, format='json')
        self.assertEqual((q.status_code, 'Bắt đầu' in q.data['detail']), (409, True))     # chưa bắt đầu ⇒ không nộp
        d = self.client.post(self.url('quiz/z_00000001/start/')).data
        self.assertEqual((d['started'], len(d['questions'])), (True, 2))
        part = P.objects.get(session=self.session, student=self.iu)
        start = part.progress['quiz_starts']['z_00000001']
        self.assertAlmostEqual((parse_datetime(start['until']) - parse_datetime(start['at'])).total_seconds(), 1800, delta=1)
        self.client.post(self.url('quiz/z_00000001/start/'))                                          # bấm lại ⇒ giữ giờ cũ
        self.assertEqual(P.objects.get(pk=part.pk).progress['quiz_starts']['z_00000001'], start)
        # Quá hạn + ân hạn (giả lập bằng cách lùi giờ bắt đầu) ⇒ từ chối, đề không còn trả
        past = timezone.now() - timedelta(minutes=40)
        part.progress['quiz_starts']['z_00000001'] = {'at': past.isoformat(), 'until': (past + timedelta(minutes=30)).isoformat()}
        part.save()
        d = self.client.get(self.quiz_url()).data
        self.assertEqual((d['expired'], d['questions']), (True, []))
        r = self.client.post(self.quiz_url(), {'answers': {}, 'auto': True}, format='json')
        self.assertEqual((r.status_code, 'hết giờ' in r.data['detail']), (409, True))
        item = next(i for i in self.client.get(self.url()).data['completion']['items'] if i['method'] == 'quiz')
        self.assertEqual((item['quizzes'][0]['started'], item['quizzes'][0]['expired']), (True, True))

    def test_timed_quiz_auto_submit_in_grace_and_closes_cap(self):
        """Hết giờ: tự nộp trong ân hạn được nhận dù câu bắt buộc còn trống; hạn không vượt giờ đóng bài."""
        self.timed(30, closes_in=10)
        d = self.client.post(self.url('quiz/z_00000001/start/')).data
        self.assertLessEqual((parse_datetime(d['deadline']) - timezone.now()).total_seconds(), 600)  # đóng sau 10 phút
        part = P.objects.get(session=self.session, student=self.iu)
        past = timezone.now() - timedelta(minutes=30, seconds=20)                          # hết giờ 20 giây trước
        part.progress['quiz_starts']['z_00000001'] = {'at': past.isoformat(), 'until': (past + timedelta(minutes=30)).isoformat()}
        part.save()
        q1 = d['questions'][0]['id']
        r = self.client.post(self.quiz_url(), {'answers': {q1: d['questions'][0]['options'][0]['id']}, 'auto': True}, format='json')
        self.assertEqual((r.status_code, r.data['state']), (200, 'passed'))               # 6/10 (đạt từ 6), tự luận trống = 0
        self.assertEqual(r.data['score'], '6')

    def test_finalized_session_blocks_student_actions(self):
        self.session.completion = {**self.session.completion, 'finalized': {'at': timezone.now().isoformat(), 'by': 1}}
        self.session.save()
        self.assertEqual(self.client.post(self.url('cancel/')).status_code, 409)
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 409)
        d = self.client.get(self.quiz_url()).data
        self.assertEqual(d['window'], 'closed')
        q1, q2 = (q['id'] for q in d['questions'])
        r = self.client.post(self.quiz_url(), {'answers': {q1: d['questions'][0]['options'][0]['id'], q2: 'x'}}, format='json')
        self.assertEqual(r.status_code, 409)

    def test_note_image_and_unready_quiz(self):
        from pathlib import Path
        key = f'civic/{self.session.pk}/note-abc.jpg'
        (Path(self.tmp.name) / key).parent.mkdir(parents=True, exist_ok=True)
        (Path(self.tmp.name) / key).write_bytes(b'jpeg-bytes')
        cfg = self.session.completion
        cfg['quizzes'][1]['questions'][0]['note_image'] = key
        self.session.save()
        d = self.client.get(self.quiz_url('z_00000002')).data
        r = self.client.get(d['questions'][0]['note_image_url'][4:].replace('/civic', '/api/civic', 1))
        self.assertEqual(r.status_code, 200)
        r.close()                                  # Windows: đóng file trước khi xoá thư mục tạm
        self.assertEqual(self.client.get(self.url('media/') + '?key=civic/1/khac.jpg').status_code, 404)
        cfg['quizzes'][1] = {**cfg['quizzes'][1], 'questions': []}
        self.session.save()
        item = next(i for i in self.client.get(self.url()).data['completion']['items'] if i['method'] == 'quiz')
        self.assertEqual([z['ready'] for z in item['quizzes']], [True, False])
        self.assertEqual(self.client.post(self.quiz_url('z_00000002'), {'answers': {}}, format='json').status_code, 409)

    def test_evidence_upload_and_completion(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        pdf = SimpleUploadedFile('giay.pdf', b'%PDF-1.4 test', content_type='application/pdf')
        r = self.client.post(self.url('evidence/'), {'files': [pdf]}, format='multipart')
        self.assertEqual(r.status_code, 200, r.data)
        item = next(i for i in r.data['completion']['items'] if i['method'] == 'evidence')
        self.assertEqual((item['state'], item['files'][0]['name']), ('pending', 'giay.pdf'))
        bad = SimpleUploadedFile('x.txt', b'hello', content_type='text/plain')
        self.assertEqual(self.client.post(self.url('evidence/'), {'files': [bad]}, format='multipart').status_code, 400)
        # Duyệt minh chứng + đạt CẢ HAI bài ⇒ Hoàn thành (luật chung); một bài đạt thì chưa
        part = P.objects.get(session=self.session, student=self.iu)
        q1, q2 = (q['id'] for q in QUIZ['questions'])
        ok = cp.quiz_summary(self.session.completion['quizzes'][0], 't', {q1: 6, q2: 0})
        prog = {**part.progress, 'evidence': {**part.progress['evidence'], 'state': 'approved'},
                'quizzes': {'z_00000001': ok}}
        self.assertEqual(cp.next_status(part.status, self.session.completion, prog), None)
        prog['quizzes']['z_00000002'] = ok
        self.assertEqual(cp.next_status(part.status, self.session.completion, prog), 'completed')
