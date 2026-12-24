"""SV sửa lại yêu cầu giấy tờ khi bị "Chờ bổ sung thông tin" (PUT /api/requests/<id>/).

Chạy: python manage.py test core.test_request_edit --settings=config.insurance_test_settings
"""
from contextlib import nullcontext
from datetime import date
from unittest import mock

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from core.api.authentication import StudentPrincipal
from core.models import ConfirmationRequest, ConfirmationRequestComment
from core.request_edit import EDIT_COMMENT
from students.models import Student, StudentContactPoint, StudentIdentityDocument, StudentStatus


@override_settings(FEATURE_DOCUMENT_REQUESTS=True)
class _RequestTestBase(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.student = Student.objects.create(
            current_student_code="ITITIU20001", full_name="Nguyễn Văn A",
            date_of_birth=date(2002, 5, 1), academic_entry_year=2020,
        )
        StudentIdentityDocument.objects.create(
            student=cls.student, document_type=StudentIdentityDocument.TYPE_CCCD,
            document_number="079202000001", issue_date=date(2021, 4, 10), is_current=True,
        )

    def setUp(self):
        # Hạn mức dùng GET_LOCK của MySQL — test chạy SQLite, và không phải thứ đang kiểm.
        for target, value in (("core.request_quota.student_lock", lambda sid: nullcontext()),
                              ("core.request_quota.check", lambda *a, **k: None)):
            patcher = mock.patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.client = APIClient()
        self.client.force_authenticate(StudentPrincipal({"ldap_uid": "TEST001", "student_id": self.student.pk}))

    def _create(self, **over):
        body = dict(request_type="other", purpose_code="scholarship", dob="01/05/2002",
                    citizen_id="079202000001", note="ghi chú")
        body.update(over)
        resp = self.client.post("/api/requests/", body, format="json")
        self.assertEqual(resp.status_code, 201, resp.content)
        return ConfirmationRequest.objects.get(pk=resp.json()["id"])

    def _await(self, req, **payload_over):
        req.status = ConfirmationRequest.STATUS_AWAITING_INFO
        if payload_over:
            req.payload = {**req.payload, **payload_over}
        req.save()
        return req



class RequestEditTests(_RequestTestBase):
    def _put(self, req, **over):
        body = dict(request_type="other", purpose_code="scholarship", dob="01/05/2002",
                    citizen_id="079202000001")
        body.update(over)
        return self.client.put(f"/api/requests/{req.pk}/", body, format="json")

    def _purpose_codes(self):
        resp = self.client.get("/api/requests/other/form/")
        return [c["code"] for c in resp.json()["purpose_choices"]]

    def test_chi_sua_duoc_khi_cho_bo_sung(self):
        req = self._create(purpose_code=self._purpose_codes()[0])
        self.assertFalse(self.client.get(f"/api/requests/{req.pk}/").json()["student_can_edit"])
        resp = self._put(req, purpose_code=self._purpose_codes()[0])
        self.assertEqual(resp.status_code, 400)

    def test_sua_xong_ve_dang_xu_ly_va_ghi_luot_trao_doi(self):
        codes = self._purpose_codes()
        req = self._await(self._create(purpose_code=codes[0]))
        self.assertTrue(self.client.get(f"/api/requests/{req.pk}/").json()["student_can_edit"])

        resp = self._put(req, purpose_code=codes[1], dob="02/05/2002", note="đã sửa")
        self.assertEqual(resp.status_code, 200, resp.content)
        req.refresh_from_db()
        self.assertEqual(req.status, ConfirmationRequest.STATUS_PENDING)
        self.assertEqual(req.payload["purpose"]["code"], codes[1])
        self.assertEqual(req.note, "đã sửa")
        dob = req.payload["editable"]["dob"]
        self.assertEqual((dob["proposed"], dob["changed"], dob["review"]), ("02/05/2002", True, "pending"))
        last = ConfirmationRequestComment.objects.filter(request=req).latest("id")
        self.assertEqual((last.author_role, last.body), ("student", EDIT_COMMENT))
        self.assertEqual(ConfirmationRequest.objects.count(), 1)

    def test_giu_khoa_cua_dashboard_va_o_da_duyet(self):
        codes = self._purpose_codes()
        req = self._create(purpose_code=codes[0], dob="02/05/2002")
        ed = req.payload["editable"]
        ed["dob"]["review"] = "approved"
        self._await(req, exports=[{"at": "x"}], editable=ed)
        # Dashboard đã ghi ngày sinh duyệt vào hồ sơ gốc.
        Student.objects.filter(pk=self.student.pk).update(date_of_birth=date(2002, 5, 2))

        resp = self._put(req, purpose_code=codes[0], dob="02/05/2002")
        self.assertEqual(resp.status_code, 200, resp.content)
        req.refresh_from_db()
        self.assertEqual(req.payload["exports"], [{"at": "x"}])
        self.assertEqual(req.payload["editable"]["dob"]["review"], "approved")
        self.assertEqual(req.payload["editable"]["dob"]["original"], "01/05/2002")

    def test_khong_sua_lai_o_da_duyet(self):
        codes = self._purpose_codes()
        req = self._create(purpose_code=codes[0], dob="02/05/2002")
        ed = req.payload["editable"]
        ed["dob"]["review"] = "approved"
        self._await(req, editable=ed)
        Student.objects.filter(pk=self.student.pk).update(date_of_birth=date(2002, 5, 2))

        resp = self._put(req, purpose_code=codes[0], dob="03/05/2002")
        self.assertEqual(resp.status_code, 400)
        self.assertIn("đã được Phòng CTSV duyệt", resp.json()["detail"])
        req.refresh_from_db()
        self.assertEqual(req.status, ConfirmationRequest.STATUS_AWAITING_INFO)
        self.assertFalse(ConfirmationRequestComment.objects.filter(request=req).exists())

    def test_du_lieu_sai_thi_khong_doi_gi(self):
        codes = self._purpose_codes()
        req = self._await(self._create(purpose_code=codes[0]))
        resp = self._put(req, purpose_code=codes[0], citizen_id="123")
        self.assertEqual(resp.status_code, 400)
        req.refresh_from_db()
        self.assertEqual(req.status, ConfirmationRequest.STATUS_AWAITING_INFO)

    def test_khong_sua_yeu_cau_cua_nguoi_khac(self):
        codes = self._purpose_codes()
        req = self._await(self._create(purpose_code=codes[0]))
        self.client.force_authenticate(StudentPrincipal({"ldap_uid": "OTHER", "student_id": self.student.pk}))
        self.assertEqual(self._put(req, purpose_code=codes[0]).status_code, 404)

    def test_tra_loi_tin_nhan_luc_cho_bo_sung_ve_cho_xu_ly(self):
        codes = self._purpose_codes()
        req = self._await(self._create(purpose_code=codes[0]))
        resp = self.client.post(f"/api/requests/{req.pk}/comments/", {"body": "đã gửi lại"}, format="json")
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertEqual(resp.json()["status"], ConfirmationRequest.STATUS_PENDING)
        # Về Chờ xử lý thì vẫn nhắn tiếp được.
        self.assertTrue(resp.json()["student_can_comment"])
        resp = self.client.post(f"/api/requests/{req.pk}/comments/", {"body": "bổ sung thêm"}, format="json")
        self.assertEqual(resp.status_code, 201, resp.content)


class BankLoanRequestTests(_RequestTestBase):
    """Vay vốn (mẫu QĐ 50/2026): chặn theo trạng thái học vụ, ô số điện thoại."""

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.active, cls.suspended, cls.graduated = (
            StudentStatus.objects.create(code=code, name_vi=name, status_group=code)
            for code, name in (("ACTIVE", "Đang học"), ("SUSPENDED", "Tạm dừng/tạm nghỉ"),
                               ("GRADUATED", "Đã tốt nghiệp")))
        cls._set_status(cls.active)

    @classmethod
    def _set_status(cls, status):
        Student.objects.filter(pk=cls.student.pk).update(current_status=status)

    BODY = dict(request_type="bank_loan", dob="01/05/2002", citizen_id="079202000001",
                citizen_id_issue_date="10/04/2021", class_code="ITIT20A1", phone_number="0912345678")

    def _bank(self, **over):
        return self.client.post("/api/requests/", {**self.BODY, **over}, format="json")

    def _availability(self):
        with mock.patch("core.request_quota._counted", return_value=[]):
            return self.client.get("/api/requests/availability/").json()["types"]

    def test_trang_thai_khac_bi_chan(self):
        for status, ok in ((self.active, True), (self.suspended, True), (self.graduated, False), (None, False)):
            with self.subTest(status=getattr(status, "code", None)):
                self._set_status(status)
                before = ConfirmationRequest.objects.count()
                resp = self._bank()
                self.assertEqual(resp.status_code, 201 if ok else 409, resp.content)
                self.assertEqual(ConfirmationRequest.objects.count() - before, int(ok))
                types = self._availability()
                self.assertEqual(types["bank_loan"]["blocked"], not ok)
                self.assertFalse(types["deferment"]["blocked"])
        self._set_status(self.graduated)
        self.assertIn("Đã tốt nghiệp", self._bank().json()["detail"])

    def test_dang_cho_bo_sung_van_sua_duoc_khi_trang_thai_doi(self):
        req = ConfirmationRequest.objects.get(pk=self._bank().json()["id"])
        self._await(req, staff_fields={"leave_months": 6})
        self._set_status(self.graduated)
        resp = self.client.put(f"/api/requests/{req.pk}/", {**self.BODY, "phone_number": "0987654321"}, format="json")
        self.assertEqual(resp.status_code, 200, resp.content)
        req.refresh_from_db()
        self.assertEqual(req.payload["staff_fields"], {"leave_months": 6})
        self.assertEqual(req.payload["editable"]["phone_number"]["proposed"], "0987654321")

    def test_so_dien_thoai(self):
        self.assertEqual(self._bank(phone_number="").status_code, 400)       # hồ sơ trống ⇒ bắt buộc
        self.assertEqual(self._bank(phone_number="12345").status_code, 400)
        phone = lambda resp: ConfirmationRequest.objects.get(pk=resp.json()["id"]).payload["editable"]["phone_number"]
        self.assertEqual(phone(self._bank(phone_number="+84 912 345 678")),
                         {"original": "", "proposed": "0912345678", "changed": True, "review": "pending"})
        StudentContactPoint.objects.create(
            student=self.student, contact_type=StudentContactPoint.TYPE_MOBILE_PHONE,
            contact_value="+84912345678", normalized_contact_value="+84912345678", is_current=True)
        self.assertEqual(phone(self._bank()),
                         {"original": "0912345678", "proposed": "0912345678", "changed": False, "review": None})
        self.assertEqual(self.client.get("/api/requests/bank-loan/form/").json()["prefill"]["phone_number"],
                         "0912345678")

    def test_payload_theo_mau_moi(self):
        payload = ConfirmationRequest.objects.get(pk=self._bank().json()["id"]).payload
        self.assertEqual(payload["snapshot"]["cur_status_group"], "ACTIVE")
        self.assertIn("major_name", payload["snapshot"])
        self.assertNotIn("student_choices", payload)

    def test_ten_nganh(self):
        from core.documents import clean_major_name
        self.assertEqual(clean_major_name("Ngành Kỹ thuật hóa học (cũ)"), "Kỹ thuật hóa học")
        self.assertEqual(clean_major_name(""), "")
