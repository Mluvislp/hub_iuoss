"""MGHP phía SV — mức % theo kỳ, dân tộc rất ít người (TSIN), ngành, CVC theo thời gian công tác.

Chạy: python manage.py test core.test_tuition_exemption --settings=config.insurance_test_settings
"""
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from core import tuition_exemption as svc
from core import tuition_exemption_contract as contract
from students.models import (
    AcademicTerm,
    Major,
    Student,
    TuitionExemptionCategory,
    TuitionExemptionBeneficiary,
    TuitionExemptionCategoryRate,
    TuitionExemptionRound,
    TuitionRareEthnicity,
)


class TuitionPlanTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.old = AcademicTerm.objects.create(term_code="20251", academic_year=2025, semester=1)
        cls.term = AcademicTerm.objects.create(term_code="20261", academic_year=2026, semester=1)
        now = timezone.now()
        cls.round = TuitionExemptionRound.objects.create(
            academic_term=cls.term, round_no=1, title="HK1 2026-2027", is_active=True,
            opens_at=now - timedelta(days=1), closes_at=now + timedelta(days=1))
        docs = [{"doc_type": "don", "label": "Đơn", "required": True, "has_expiry": False}]
        cls.cats = {code: TuitionExemptionCategory.objects.create(
            code=code, name_vi=code, resubmit_policy="once", is_active=True, required_documents=docs)
            for code in ("MC1", "TSIN", "CVC", "KHAC")}
        for term, pct in ((cls.old, 5), (cls.term, 10)):
            TuitionExemptionCategoryRate.objects.create(
                category=cls.cats["MC1"], effective_from_term=term, percent=pct)
        Major.objects.create(code="ITIT", name_vi="Công nghệ thông tin", department_code="IT")
        TuitionRareEthnicity.objects.create(ethnicity_code="12")

    def _student(self, ethnicity="01_Kinh"):
        return Student.objects.create(current_student_code="ITITIU21001", full_name="SV A", ethnicity=ethnicity)

    def _plan_categories(self, student):
        plan = svc.build_plan(student, self.round)
        return plan, {c["code"]: c for c in plan["renewals"] + plan["others"]}

    def test_percent_uses_latest_rate_not_after_round_term(self):
        _, cats = self._plan_categories(self._student())
        self.assertEqual(cats["MC1"]["percent"], 10.0)
        self.assertIsNone(cats["CVC"]["percent"])    # không có mức cố định
        self.assertIsNone(cats["KHAC"]["percent"])

    def test_plan_has_major_and_rare_ethnic_flag(self):
        plan, cats = self._plan_categories(self._student("12_Ơ Đu"))
        self.assertEqual(plan["major"], {"code": "ITIT", "name": "Công nghệ thông tin"})
        self.assertTrue(plan["is_rare_ethnic"])
        self.assertTrue(cats["TSIN"]["requires_rare_ethnic"])
        self.assertFalse(self._plan_categories(self._student("05_Thái"))[0]["is_rare_ethnic"])

    def test_prefill_shows_major(self):
        self.assertEqual(svc.build_prefill(self._student())["major_name"], "Công nghệ thông tin")

    def test_ethnic_not_in_rare_list_is_blocked_on_submit(self):
        student = self._student("05_Thái")
        with self.assertRaises(svc.TuitionExemptionError) as ctx:
            svc.submit(student, {"category_codes": ["TSIN"]}, {}, request_key="k" * 20)
        self.assertEqual(ctx.exception.code, "ineligible")

    def test_cvc_under_one_year_is_blocked_on_submit(self):
        student = self._student()
        start = (timezone.localdate() - timedelta(days=200)).isoformat()
        details = {"cvc_parent_name": "Nguyễn A", "cvc_staff_code": "CB01", "cvc_start_date": start}
        with self.assertRaises(svc.TuitionExemptionError) as ctx:
            svc.submit(student, {"category_codes": ["CVC"], "category_details": details}, {}, request_key="k" * 20)
        self.assertEqual(ctx.exception.code, "ineligible")
        self.assertIn("chưa đủ 1 năm", str(ctx.exception))


class ContractTwinTests(TestCase):
    def test_every_category_field_is_wellformed(self):
        for code, fields in contract.CATEGORY_FIELDS.items():
            for f in fields:
                self.assertIn(f["type"], {"text", "textarea", "checkbox", "select", "date", "percent"}, (code, f))
                if f["type"] == "select":
                    self.assertTrue(f["options"], (code, f["name"]))


class TuitionRenewalKindTests(TestCase):
    """SV từng hưởng (nạp Excel danh sách cũ / duyệt đơn): gia hạn chỉ khi diện còn bật; diện đã
    tắt thì chặn và báo liên hệ Phòng CTSV; loại đơn theo diện SV chọn."""

    @classmethod
    def setUpTestData(cls):
        cls.old = AcademicTerm.objects.create(term_code="20252", academic_year=2025, semester=2)
        cls.term = AcademicTerm.objects.create(term_code="20271", academic_year=2027, semester=1)
        now = timezone.now()
        cls.round = TuitionExemptionRound.objects.create(
            academic_term=cls.term, round_no=1, title="HK1 2027-2028", is_active=True,
            opens_at=now - timedelta(days=1), closes_at=now + timedelta(days=1))
        docs = [{"doc_type": "don", "label": "Đơn", "required": True, "has_expiry": False}]
        cls.cats = {code: TuitionExemptionCategory.objects.create(
            code=code, name_vi=f"Đối tượng {code}", resubmit_policy=policy, is_active=active, required_documents=docs)
            for code, policy, active in (("MC2", "once", True), ("KHAC", "every_term", True),
                                         ("DT12", "every_year", False))}

    def _student_with(self, *codes):
        student = Student.objects.create(current_student_code="ITITIU22001", full_name="SV B", ethnicity="01_Kinh")
        for code in codes:
            TuitionExemptionBeneficiary.objects.create(
                student=student, category=self.cats[code], status="active", source="import",
                last_verified_term=self.old, updated_at=timezone.now())
        return student

    def test_imported_once_category_is_confirm_renewal(self):
        plan = svc.build_plan(self._student_with("MC2"), self.round)
        self.assertEqual((plan["submission_kind"], plan["action"]), ("previously_reviewed", "confirm"))
        self.assertEqual([(c["code"], c["mode"]) for c in plan["renewals"]], [("MC2", "confirm")])
        self.assertEqual(plan["inactive_notice"], "")

    def test_imported_every_term_category_needs_supplement(self):
        plan = svc.build_plan(self._student_with("KHAC"), self.round)
        self.assertEqual((plan["submission_kind"], plan["action"]), ("previously_reviewed", "supplement"))

    def test_only_disabled_category_is_not_a_renewal_and_shows_notice(self):
        plan = svc.build_plan(self._student_with("DT12"), self.round)
        self.assertEqual((plan["submission_kind"], plan["action"]), ("first_time", "submit"))
        self.assertEqual(plan["renewals"], [])
        self.assertEqual(plan["inactive_history"], [{"code": "DT12", "name": "Đối tượng DT12"}])
        self.assertEqual(plan["inactive_notice"],
                         "Diện “Đối tượng DT12” không còn được hưởng, vui lòng liên hệ Phòng Công tác Sinh viên.")
        # Diện còn bật vẫn đăng ký mới được.
        self.assertEqual({c["code"] for c in plan["others"]}, {"MC2", "KHAC"})

    def test_submit_disabled_category_is_blocked_with_contact_message(self):
        student = self._student_with("DT12", "MC2")
        with self.assertRaises(svc.TuitionExemptionError) as ctx:
            svc.submit(student, {"category_codes": ["DT12"]}, {}, request_key="k" * 20)
        self.assertEqual(ctx.exception.code, "inactive")
        self.assertIn("không còn được hưởng, vui lòng liên hệ Phòng Công tác Sinh viên", str(ctx.exception))
        self.assertEqual(ctx.exception.errors["category_codes"], [str(ctx.exception)])
        self.assertFalse(svc.TuitionExemptionApplication.objects.filter(student=student).exists())

    def test_submission_kind_follows_chosen_category_mode(self):
        self.assertEqual(contract.submission_kind_for("new"), "first_time")
        self.assertEqual(contract.submission_kind_for(None), "first_time")
        self.assertEqual(contract.submission_kind_for("confirm"), "previously_reviewed")
        self.assertEqual(contract.submission_kind_for("supplement"), "previously_reviewed")
