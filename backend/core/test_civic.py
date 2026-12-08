"""Sinh hoạt công dân phía Hub — ai thấy đợt, tiến độ, đăng ký / đổi buổi / hủy, sức chứa.

    python manage.py test core.test_civic --settings=config.insurance_test_settings
"""
from datetime import timedelta
from pathlib import Path
from unittest import skipUnless

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core import civic_rules as rules
from core.api.authentication import StudentPrincipal
from core.civic_models import CivicParticipant as P
from core.civic_models import CivicSession as S
from core.civic_models import CivicSessionStudent as Aud
from students.models import DegreeLevel, Department, Student, StudentStatus

DASH_RULES = Path(__file__).resolve().parents[3] / 'dashboard_iuoss' / 'civic' / 'rules.py'


class TwinFileTests(TestCase):
    @skipUnless(DASH_RULES.exists(), 'cần repo dashboard_iuoss cạnh hub_iuoss')
    def test_rules_identical_to_dashboard(self):
        self.assertEqual(DASH_RULES.read_text(encoding='utf-8'), Path(rules.__file__).read_text(encoding='utf-8'))


@override_settings(FEATURE_CIVIC_ACTIVITIES=True)
class CivicHubTests(TestCase):
    def setUp(self):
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

    def test_closed_window_and_flag(self):
        self.session.registration_closes_at = timezone.now() - timedelta(minutes=1)
        self.session.save()
        self.assertEqual(self.client.post(self.url('register/'), {'slot_id': 's_aaaa0002'}, format='json').status_code, 409)
        with override_settings(FEATURE_CIVIC_ACTIVITIES=False):
            self.assertEqual(self.client.get('/api/civic/').status_code, 404)
        self.assertTrue(self.client.get('/api/features/').data['civic_activities'])
