"""MGHP phía SV — mức % theo kỳ, dân tộc rất ít người (TSIN), ngành, CVC theo thời gian công tác.

Chạy: python manage.py test core.test_tuition_exemption --settings=config.insurance_test_settings
"""
from datetime import date, timedelta

from django.test import TestCase
from django.utils import timezone

from core import tuition_exemption as svc
from core import tuition_exemption_contract as contract
from students.models import (
    AcademicTerm,
    Major,
    ProfileChangeRequest,
    Student,
    StudentBankAccount,
    StudentCodeHistory,
    StudentContactPoint,
    StudentIdentityDocument,
    TuitionExemptionAward,
    TuitionExemptionCategory,
    TuitionExemptionBeneficiary,
    TuitionExemptionCategoryRate,
    TuitionExemptionDecision,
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
            academic_term=cls.term, is_active=True,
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


class ProfileNotCopiedTests(TestCase):
    """Đơn không lưu lại thông tin cá nhân: đọc từ hồ sơ, phần SV sửa vào hàng chờ duyệt."""

    @classmethod
    def setUpTestData(cls):
        term = AcademicTerm.objects.create(term_code="20261", academic_year=2026, semester=1)
        now = timezone.now()
        cls.round = TuitionExemptionRound.objects.create(
            academic_term=term, is_active=True, opens_at=now - timedelta(days=1), closes_at=now + timedelta(days=1))
        cls.cat = TuitionExemptionCategory.objects.create(
            code="MC2", name_vi="Mồ côi", resubmit_policy="once", is_active=True, required_documents=[])
        cls.student = Student.objects.create(current_student_code="ITITIU21001", full_name="SV A", ethnicity="01_Kinh")
        TuitionExemptionBeneficiary.objects.create(   # đang hưởng → chỉ xác nhận, không cần file
            student=cls.student, category=cls.cat, status="active", source="import",
            last_verified_term=term, updated_at=now)
        StudentIdentityDocument.objects.create(
            student=cls.student, document_type="CCCD", document_number="079206000001",
            issue_date=now.date() - timedelta(days=400), is_current=True)
        StudentContactPoint.objects.create(
            student=cls.student, contact_type=StudentContactPoint.TYPE_MOBILE_PHONE, contact_value="0901234567",
            normalized_contact_value="0901234567", is_current=True)

    def _submit(self, key="k" * 20, **data):
        return svc.submit(self.student, {"category_codes": ["MC2"], **data}, {}, request_key=key)

    def test_round_title_comes_from_term(self):
        self.assertEqual(self.round.title, "Miễn giảm học phí Học kỳ 1 - năm học 2026 - 2027")

    def test_missing_bank_account_is_reported(self):
        with self.assertRaises(svc.TuitionExemptionError) as ctx:
            self._submit()
        self.assertEqual(set(ctx.exception.errors), {"bank_account_number", "bank_name"})

    def test_new_bank_account_waits_for_approval(self):
        app = self._submit(bank_account_number="0123456789", bank_name="ACB")
        row = ProfileChangeRequest.objects.get(student=self.student)   # CCCD, SĐT không đổi → không sinh yêu cầu
        self.assertEqual((row.target, row.status, row.source), ("bank.account", "pending", "thong_tin_ca_nhan"))
        self.assertFalse(StudentBankAccount.objects.filter(student=self.student).exists())
        detail = svc.serialize_application(app, with_details=True)
        self.assertEqual(detail["profile"]["bank_account_number"], "0123456789")
        self.assertEqual(set(detail["profile_pending"]), {"bank_account_number", "bank_name"})

    def test_resend_with_same_key_returns_same_application(self):
        first = self._submit(bank_account_number="0123456789", bank_name="ACB")
        again = self._submit(bank_account_number="0123456789", bank_name="ACB")
        self.assertEqual(first.pk, again.pk)
        self.assertEqual(ProfileChangeRequest.objects.count(), 1)

    def test_invalid_new_phone_is_rejected(self):
        StudentBankAccount.objects.create(student=self.student, bank_name="ACB", account_number="0123456789",
                                          is_current=True)
        with self.assertRaises(svc.TuitionExemptionError) as ctx:
            self._submit(phone_number="12345")
        self.assertEqual(set(ctx.exception.errors), {"phone_number"})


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
            academic_term=cls.term, is_active=True,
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


class SiblingSubmitTests(TestCase):
    """Diện ACE: người em nộp, khai MSSV anh/chị. Mã sai thì báo ở ô; lệch hồ sơ thì KHÔNG chặn."""

    @classmethod
    def setUpTestData(cls):
        term = AcademicTerm.objects.create(term_code="20261", academic_year=2026, semester=1)
        now = timezone.now()
        TuitionExemptionRound.objects.create(
            academic_term=term, is_active=True,
            opens_at=now - timedelta(days=1), closes_at=now + timedelta(days=1))
        # Không khai giấy bắt buộc để test chỉ xoay quanh thông tin anh/chị.
        TuitionExemptionCategory.objects.create(
            code="ACE", name_vi="ACE", resubmit_policy="every_term", is_active=True,
            required_documents=[{"doc_type": "don", "label": "Đơn", "required": False, "has_expiry": False}])
        cls.student = Student.objects.create(current_student_code="ITITIU22001", full_name="Nguyễn Văn Em",
                                             date_of_birth=date(2004, 5, 1))
        cls.elder = Student.objects.create(current_student_code="ITITIU20001", full_name="Nguyễn Văn Anh",
                                           date_of_birth=date(2002, 5, 1))
        StudentCodeHistory.objects.create(student=cls.elder, student_code="BABAIU20009", code_role="OLD")

    DETAILS = {"ace_full_name": "Tên khác hẳn hồ sơ", "ace_student_code": "ITITIU20001", "ace_phone": "0901234567",
               "ace_citizen_id": "079202000001", "ace_birth_date": "2002-05-01"}
    FIELDS = {"citizen_id": "079204000001", "citizen_id_issued_on": date(2021, 5, 1), "phone_number": "0901234568",
              "bank_account_number": "12345678", "bank_name": "VCB"}

    def _submit(self, **details):
        return svc.submit(self.student, {**self.FIELDS, "category_codes": ["ACE"],
                                         "category_details": {**self.DETAILS, **details}}, {}, request_key="k" * 20)

    def _errors(self, **details):
        with self.assertRaises(svc.TuitionExemptionError) as ctx:
            self._submit(**details)
        return ctx.exception.errors

    def test_mismatch_with_profile_does_not_block_and_is_not_told_to_student(self):
        app = self._submit(ace_student_code=" ititiu 20001 ")
        self.assertEqual(app.category_details["ace_student_code"], "ITITIU20001")
        shown = str(svc.serialize_application(app, with_details=True))
        self.assertNotIn("Nguyễn Văn Anh", shown)   # tên trong hồ sơ của anh/chị không lộ ra Hub

    def test_old_student_code_is_accepted(self):
        self.assertEqual(self._submit(ace_student_code="BABAIU20009").status, "processing")

    def test_unknown_or_own_code_is_field_error(self):
        self.assertIn("Không tìm thấy", self._errors(ace_student_code="ITITIU99999")["detail_ace_student_code"][0])
        self.assertIn("MSSV của bạn", self._errors(ace_student_code="ITITIU22001")["detail_ace_student_code"][0])

    def test_elder_sibling_cannot_be_the_applicant(self):
        self.assertIn("người em nộp đơn", self._errors(ace_birth_date="2006-01-01")["detail_ace_birth_date"][0])


class AwardDecisionTests(TestCase):
    """Số quyết định cạnh từng phần tiền — chưa có thì trả rỗng để giao diện không hiện chữ thừa."""

    def setUp(self):
        self.student = Student.objects.create(current_student_code="AAAAIU24001", full_name="A")

    def award(self, year, **kw):
        term = AcademicTerm.objects.create(term_code=f"{year}1", academic_year=year, semester=1)
        TuitionExemptionAward.objects.create(student=self.student, academic_term=term, updated_at=timezone.now(), **{
            "decree_amount_vnd": 8, "school_support_vnd": 2, "received_vnd": 10, "ceiling_vnd": 8, **kw})
        return svc.awards(self.student)[0]

    def test_each_part_has_its_own_decision(self):
        state = TuitionExemptionDecision.objects.create(decision_number="384/QĐ-ĐHQT", signed_on=date(2025, 6, 19),
                                                        state_basis="Nghị định 81/2021/NĐ-CP")
        school = TuitionExemptionDecision.objects.create(decision_number="1570/QĐ-ĐHQT", signed_on=date(2025, 12, 16),
                                                         school_basis="Quyết định 668/QĐ-ĐHQT")
        a = self.award(2024, decree_decision=state, school_decision=school)
        self.assertEqual(a["decree_decision"], {"number": "384/QĐ-ĐHQT", "signed_on": "2025-06-19", "basis": "Nghị định 81/2021/NĐ-CP"})
        self.assertEqual(a["school_decision"], {"number": "1570/QĐ-ĐHQT", "signed_on": "2025-12-16", "basis": "Quyết định 668/QĐ-ĐHQT"})
        self.assertFalse(a["capped_by_ceiling"])

    def test_without_number_only_known_basis_is_returned(self):
        blank = {"number": "", "signed_on": None, "basis": ""}
        self.assertEqual(self.award(2021)["decree_decision"], blank)      # kỳ cũ: không đoán NĐ 238 / QĐ 181
        unnumbered = TuitionExemptionDecision.objects.create(signed_on=date(2023, 6, 19), school_basis="Quyết định 191/QĐ-ĐHQT-CTSV")
        self.assertEqual(self.award(2022, school_decision=unnumbered)["school_decision"],
                         {**blank, "basis": "Quyết định 191/QĐ-ĐHQT-CTSV"})
        a = self.award(2026)
        self.assertEqual((a["decree_decision"], a["school_decision"]), (
            {**blank, "basis": "Nghị định 238/2025/NĐ-CP"}, {**blank, "basis": "Quyết định 181/QĐ-ĐHQT"}))
        self.assertTrue(a["capped_by_ceiling"])
