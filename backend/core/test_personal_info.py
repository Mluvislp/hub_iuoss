"""Trang "Thông tin cá nhân" (GET/POST /api/personal-info/).

Chạy: python manage.py test core.test_personal_info --settings=config.insurance_test_settings
"""
from datetime import date

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from core.api.authentication import StudentPrincipal
from core import address_service as addr
from core import offcampus, personal_info
from core import profile_changes as pc
from students.models import (
    Nationality, ProfileChangeRequest, Student, StudentAddress, StudentContactPoint,
    StudentFamilyMember, StudentStatus, VnEthnicity, VnProvince, VnWard,
)

FATHER = {"status": "", "full_name": "Nguyễn Văn Ba", "phone": "0901234567",
          "email": "", "occupation": "Kỹ sư"}


@override_settings(FEATURE_PERSONAL_INFO=True)
class PersonalInfoApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        for code, name in (("01", "Kinh"), ("04", "Hoa"), ("99", "Người nước ngoài")):
            VnEthnicity.objects.create(code=code, name=name)
        for code, name in (("VN", "VIỆT NAM"), ("FR", "FRANCE")):
            Nationality.objects.create(code=code, name=name)
        VnProvince.objects.create(code="52", name="Tỉnh Gia Lai", unit_type="Tỉnh")
        VnProvince.objects.create(code="79", name="Thành phố Hồ Chí Minh", unit_type="Thành phố")
        VnWard.objects.create(code="21600", name="Phường Quy Nhơn", unit_type="Phường", province_code="52")
        VnWard.objects.create(code="26734", name="Phường Linh Xuân", unit_type="Phường", province_code="79")
        cls.student = Student.objects.create(
            current_student_code="ITITIU20001", full_name="Nguyễn Văn A", sex="Nam",
            date_of_birth=date(2002, 5, 1),
            # Đúng kiểu dữ liệu cũ: chữ thô khác danh mục, tỉnh trước sáp nhập.
            ethnicity="01_Kinh", nationality="Viet nam", nationality_code="VN",
            place_of_birth="Tỉnh Gia Lai",
        )
        StudentContactPoint.objects.create(
            student=cls.student, contact_type=StudentContactPoint.TYPE_MOBILE_PHONE,
            contact_value="0911111111", normalized_contact_value="0911111111", is_current=True,
        )
        StudentFamilyMember.objects.create(student=cls.student, relationship="MOTHER",
                                           full_name="Trần Thị B", parent_status="DECEASED")
        addr.save_address(cls.student, offcampus.PERMANENT, province_code="52", ward_code="21600",
                          street="12 Lê Lợi")
        addr.declare_empty(cls.student, offcampus.TEMPORARY)

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(StudentPrincipal({"ldap_uid": "TEST001",
                                                         "student_id": self.student.pk}))

    def post(self, groups):
        return self.client.post("/api/personal-info/", {"groups": groups}, format="json")

    def group(self, data, key):
        return next(g for g in data["groups"] if g["key"] == key)

    def test_get_readonly_and_groups(self):
        data = self.client.get("/api/personal-info/").json()
        self.assertEqual(data["readonly"]["student_code"], "ITITIU20001")
        self.assertEqual(data["readonly"]["date_of_birth"], "01/05/2002")
        self.assertTrue(self.group(data, "personal_email")["is_blank"])
        self.assertFalse(self.group(data, "mobile_phone")["is_blank"])
        mother = self.group(data, "mother")["value"]
        self.assertEqual(mother["status"], "DECEASED")
        self.assertEqual(mother["full_name"], "Trần Thị B")
        self.assertEqual(self.group(data, "father")["value"]["status"], "")

    def test_submit_creates_pending_and_touches_nothing(self):
        resp = self.post({"personal_email": "a@gmail.com", "father": FATHER})
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["sent"], 2)
        rows = ProfileChangeRequest.objects.filter(student=self.student)
        self.assertEqual({r.status for r in rows}, {ProfileChangeRequest.STATUS_PENDING})
        self.assertEqual(len({r.group_key for r in rows}), 1)
        self.assertFalse(StudentContactPoint.objects.filter(
            student=self.student, contact_type=StudentContactPoint.TYPE_PERSONAL_EMAIL).exists())
        self.assertFalse(StudentFamilyMember.objects.filter(
            student=self.student, relationship="FATHER").exists())
        self.assertIsNotNone(self.group(resp.json(), "father")["pending"])

    def test_errors_are_per_group_and_nothing_saved(self):
        resp = self.post({"personal_email": "a@gmail.com",
                          "citizen_id": {"number": "079202000001", "issue_place": "",
                                         "issue_date": "10/04/2021"},
                          "mother": {"status": "", "full_name": "Trần Thị B"}})
        self.assertEqual(resp.status_code, 400)
        errors = resp.json()["errors"]
        self.assertIn("citizen_id", errors)
        self.assertIn("mother", errors)
        self.assertNotIn("personal_email", errors)
        self.assertFalse(ProfileChangeRequest.objects.exists())

    def test_deceased_or_none_needs_no_details(self):
        self.assertEqual(self.post({"father": {"status": "NONE"}}).status_code, 200)
        ProfileChangeRequest.objects.all().delete()
        self.assertEqual(self.post({"father": {"status": "DECEASED"}}).status_code, 200)

    def test_pending_group_is_locked(self):
        self.post({"personal_email": "a@gmail.com"})
        resp = self.post({"personal_email": "b@gmail.com"})
        self.assertEqual(resp.status_code, 400)
        self.assertIn("personal_email", resp.json()["errors"])

    def test_rejection_shown_and_resubmit_allowed(self):
        self.post({"personal_email": "a@gmail.com"})
        ProfileChangeRequest.objects.update(status=ProfileChangeRequest.STATUS_REJECTED,
                                            review_note="Email sai chính tả")
        data = self.client.get("/api/personal-info/").json()
        rej = self.group(data, "personal_email")["rejection"]
        self.assertEqual(rej["note"], "Email sai chính tả")
        self.assertEqual(rej["value"], "a@gmail.com")
        self.assertEqual(self.post({"personal_email": "ab@gmail.com"}).status_code, 200)

    def test_unchanged_value_is_not_sent(self):
        resp = self.post({"mobile_phone": "0911111111"})
        self.assertEqual(resp.status_code, 400)
        self.assertFalse(ProfileChangeRequest.objects.exists())

    # ── Dân tộc, quốc tịch, nơi sinh ──

    def blank(self, **fields):
        Student.objects.filter(pk=self.student.pk).update(
            **(fields or {"ethnicity": None, "nationality": None, "nationality_code": None,
                          "place_of_birth": None}))

    def test_values_follow_catalog_and_options_listed(self):
        data = self.client.get("/api/personal-info/").json()
        self.assertEqual(self.group(data, "ethnicity")["value"], "Kinh")
        self.assertEqual(self.group(data, "nationality")["value"], "VIỆT NAM")
        self.assertEqual(self.group(data, "place_of_birth")["value"], "Tỉnh Gia Lai")
        self.assertEqual(data["options"]["ethnicity"], ["Kinh", "Hoa", "Người nước ngoài"])
        self.assertIn({"code": "VN", "name": "VIỆT NAM"}, data["options"]["nationality"])
        self.assertEqual(data["options"]["place_of_birth"],
                         ["Thành phố Hồ Chí Minh", "Tỉnh Gia Lai", "Nước ngoài"])

    def test_required_items_block_other_changes_while_blank(self):
        self.blank()
        resp = self.post({"personal_email": "a@gmail.com", "ethnicity": "Hoa"})
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()["errors"], {"nationality": "Chưa chọn quốc tịch.",
                                                 "place_of_birth": "Chưa chọn nơi sinh."})
        self.assertEqual(resp.json()["detail"], "Mục bắt buộc còn thiếu: Quốc tịch, Nơi sinh.")
        self.assertFalse(ProfileChangeRequest.objects.exists())

    def test_required_items_sent_then_pending_unblocks(self):
        self.blank()
        resp = self.post({"ethnicity": "Hoa", "nationality": "VIỆT NAM", "place_of_birth": "Nước ngoài"})
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(dict(ProfileChangeRequest.objects.values_list("target", "new_value")), {
            "student.ethnicity": "Hoa", "student.nationality": "VIỆT NAM",
            "student.place_of_birth": "Nước ngoài"})
        self.student.refresh_from_db()
        self.assertIsNone(self.student.ethnicity)
        self.assertEqual(self.post({"personal_email": "a@gmail.com"}).status_code, 200)

    def test_empty_or_unknown_value_refused(self):
        for value in ("", None, "  ", ["Kinh"], {"a": 1}):
            self.assertEqual(self.post({"ethnicity": value}).json()["errors"],
                             {"ethnicity": "Chưa chọn dân tộc."})
        for key, value in (("ethnicity", "Abc"), ("nationality", "ABC"), ("place_of_birth", "Tỉnh Bình Dương")):
            self.assertIn("không có trong danh mục", self.post({key: value}).json()["errors"][key])

    def test_same_value_in_another_spelling_is_not_a_change(self):
        resp = self.post({"ethnicity": "Kinh", "nationality": "VIỆT NAM", "place_of_birth": "Tỉnh Gia Lai"})
        self.assertEqual(resp.status_code, 400)
        self.assertFalse(ProfileChangeRequest.objects.exists())

    def test_excel_placeholder_counts_as_blank(self):
        for raw in ("#N/A", "(Không)", ""):
            self.blank(place_of_birth=raw)
            self.assertTrue(self.group(self.client.get("/api/personal-info/").json(), "place_of_birth")["is_blank"])

    def test_old_province_counts_as_missing(self):
        """Nơi sinh ghi tên tỉnh đã sáp nhập: phải chọn lại theo danh mục, chưa chọn thì không gửi được mục khác."""
        self.blank(place_of_birth="Tỉnh Bình Định")
        g = self.group(self.client.get("/api/personal-info/").json(), "place_of_birth")
        self.assertEqual((g["value"], g["is_blank"], g["required"], g["legacy"]),
                         ("", True, True, "Tỉnh Bình Định"))
        resp = self.post({"personal_email": "a@gmail.com"})
        self.assertEqual(resp.json()["errors"], {"place_of_birth": "Chưa chọn nơi sinh."})
        # Gửi lại đúng tên cũ không được tính là đã khai.
        resp = self.post({"personal_email": "a@gmail.com", "place_of_birth": "Tỉnh Bình Định"})
        self.assertEqual(resp.json()["errors"], {"place_of_birth": "Nơi sinh không có trong danh mục."})
        self.assertFalse(ProfileChangeRequest.objects.exists())
        self.assertEqual(self.post({"personal_email": "a@gmail.com", "place_of_birth": "Tỉnh Gia Lai"}).json()["sent"], 2)

    def test_province_that_only_changed_level_is_standard(self):
        self.blank(place_of_birth="Tỉnh Hồ Chí Minh")
        g = self.group(self.client.get("/api/personal-info/").json(), "place_of_birth")
        self.assertEqual((g["value"], g["is_blank"], g["legacy"]), ("Thành phố Hồ Chí Minh", False, ""))
        self.assertEqual(self.post({"personal_email": "a@gmail.com"}).status_code, 200)

    def test_rejected_required_item_blocks_again(self):
        self.blank(place_of_birth=None)
        self.assertEqual(self.post({"place_of_birth": "Tỉnh Gia Lai"}).status_code, 200)
        self.assertEqual(self.post({"personal_email": "a@gmail.com"}).status_code, 200)      # đang chờ duyệt
        ProfileChangeRequest.objects.update(status=ProfileChangeRequest.STATUS_REJECTED)
        self.assertEqual(self.post({"personal_email": "a@gmail.com"}).json()["errors"],
                         {"place_of_birth": "Chưa chọn nơi sinh."})

    def test_foreigner_ethnicity_needs_foreign_nationality(self):
        self.assertIn("ethnicity", self.post({"ethnicity": "Người nước ngoài"}).json()["errors"])
        # Quốc tịch gửi cùng lúc, hoặc đang chờ duyệt, thì tính theo giá trị đó.
        self.assertEqual(self.post({"nationality": "FRANCE"}).status_code, 200)
        self.assertEqual(self.post({"ethnicity": "Người nước ngoài"}).status_code, 200)

    def test_foreign_nationality_with_kinh_is_valid(self):
        self.assertEqual(self.post({"nationality": "FRANCE", "ethnicity": "Hoa"}).status_code, 200)

    def test_old_mismatch_does_not_block_other_items(self):
        self.blank(ethnicity="99_Người nước ngoài")
        self.assertEqual(self.post({"personal_email": "a@gmail.com"}).status_code, 200)

    def test_ethnicity_name_prefers_name_over_code(self):
        VnEthnicity.objects.create(code="55", name="Ca dong")
        self.assertEqual(pc.ethnicity_name("55_Người nước ngoài"), "Người nước ngoài")
        self.assertEqual(pc.ethnicity_name("04_Hoa (Hán)"), "Hoa")
        self.assertEqual(pc.ethnicity_name(None), "")

    # ── Địa chỉ ──

    HCMC = {"kind": "hcmc", "province_code": "52", "ward_code": "26734", "street": "5 đường số 3"}

    def legacy_addresses(self):
        StudentAddress.objects.all().delete()
        StudentAddress.objects.create(
            student=self.student, address_type=StudentAddress.TYPE_CURRENT, is_current=True,
            full_address="12 Lê Lợi", ward="Phường 5", district="Thành phố Quy Nhơn", province="Tỉnh Gia Lai")

    def test_address_values_read_from_profile(self):
        data = self.client.get("/api/personal-info/").json()
        perm = self.group(data, "permanent_address")
        self.assertEqual(perm["value"], {
            "kind": "vn", "street": "12 Lê Lợi", "ward_code": "21600", "ward": "Phường Quy Nhơn",
            "province_code": "52", "province": "Tỉnh Gia Lai", "country": "", "legacy": ""})
        self.assertFalse(perm["is_blank"])
        self.assertNotIn("suggestion", perm)
        temp = self.group(data, "temporary_address")
        self.assertEqual(temp["value"]["kind"], "none")
        self.assertFalse(temp["is_blank"])

    def test_address_waits_for_approval_and_hcmc_code_is_forced(self):
        before = StudentAddress.objects.count()
        resp = self.post({"temporary_address": self.HCMC})
        self.assertEqual(resp.status_code, 200, resp.content)
        value = self.group(resp.json(), "temporary_address")["pending"]["value"]
        self.assertEqual((value["province_code"], value["ward"]), ("79", "Phường Linh Xuân"))
        self.assertEqual(StudentAddress.objects.count(), before)
        self.assertTrue(addr.is_declared_empty(addr.get_effective(self.student, offcampus.TEMPORARY)))
        self.assertFalse(pc.has_declared(self.student))

    def test_old_address_counts_as_missing_and_blocks_other_items(self):
        self.legacy_addresses()
        data = self.client.get("/api/personal-info/").json()
        perm = self.group(data, "permanent_address")
        self.assertTrue(perm["is_blank"])
        self.assertIn("Thành phố Quy Nhơn", perm["value"]["legacy"])
        self.assertEqual(perm["suggestion"]["province_code"], "52")
        self.assertEqual(self.group(data, "temporary_address")["suggestion"]["province_code"], "")
        resp = self.post({"personal_email": "a@gmail.com"})
        self.assertEqual(resp.json()["errors"], {"permanent_address": "Chưa khai địa chỉ thường trú.",
                                                 "temporary_address": "Chưa khai địa chỉ tạm trú."})
        self.assertEqual(resp.json()["detail"],
                         "Mục bắt buộc còn thiếu: Địa chỉ thường trú, Địa chỉ tạm trú.")
        resp = self.post({
            "permanent_address": {"kind": "vn", "province_code": "52", "ward_code": "21600", "street": "12 Lê Lợi"},
            "temporary_address": {"kind": "none"}, "personal_email": "a@gmail.com"})
        self.assertEqual(resp.json().get("sent"), 3, resp.content)

    def test_permanent_address_abroad(self):
        bad = {"kind": "abroad", "country": "VIỆT NAM", "street": "10 Rue de Rivoli, Paris"}
        self.assertEqual(self.post({"permanent_address": bad}).json()["errors"],
                         {"permanent_address": "Chưa chọn quốc gia."})
        resp = self.post({"permanent_address": {**bad, "country": "FRANCE"}})
        self.assertEqual(resp.status_code, 200, resp.content)
        value = self.group(resp.json(), "permanent_address")["pending"]["value"]
        self.assertEqual((value["country"], value["ward_code"]), ("FRANCE", ""))

    def test_address_saved_abroad_reads_back_the_same(self):
        addr.save_foreign_address(self.student, offcampus.PERMANENT, country="FRANCE",
                                  street="10 Rue de Rivoli, Paris")
        value = pc.spec("address.permanent")["read"](self.student)
        self.assertEqual((value["kind"], value["country"]), ("abroad", "FRANCE"))
        self.assertEqual(self.post({"permanent_address": value}).json()["detail"],
                         "Thông tin không thay đổi so với hồ sơ.")

    def test_bad_addresses_refused(self):
        vn = {"kind": "vn", "province_code": "52", "ward_code": "21600", "street": "12 Lê Lợi"}
        for key, value in (
            ("permanent_address", {**vn, "ward_code": "26734"}),          # phường tỉnh khác
            ("permanent_address", {**vn, "street": "12"}),
            ("permanent_address", {"kind": "none"}),                      # thường trú không được để không có
            ("permanent_address", {**vn, "street": 5, "ward_code": ["x"]}),
            ("permanent_address", "12 Lê Lợi"),
            ("temporary_address", {**self.HCMC, "kind": "other", "province_code": "79"}),
            ("temporary_address", {"kind": "abroad", "country": "FRANCE", "street": "Paris 1"}),
        ):
            resp = self.post({key: value})
            self.assertEqual(resp.status_code, 400, value)
            self.assertEqual(list(resp.json()["errors"]), [key], value)
        self.assertFalse(ProfileChangeRequest.objects.exists())

    def test_same_address_is_not_a_change(self):
        # Tên phường trong hồ sơ viết khác danh mục: so theo mã.
        StudentAddress.objects.filter(ward_code="21600").update(ward="P. Quy Nhơn")
        resp = self.post({"permanent_address": {"kind": "vn", "province_code": "52", "ward_code": "21600",
                                                "street": " 12  Lê Lợi "},
                          "temporary_address": {"kind": "none"}})
        self.assertEqual(resp.json()["detail"], "Thông tin không thay đổi so với hồ sơ.")

    # ── Cửa sổ nhắc khi vào Hub ──

    def missing(self, status_group="ACTIVE"):
        status, _ = StudentStatus.objects.get_or_create(code=status_group, status_group=status_group,
                                                        defaults={"name_vi": status_group})
        Student.objects.filter(pk=self.student.pk).update(current_status=status)
        resp = self.client.get("/api/personal-info/missing/")
        self.assertEqual(resp.status_code, 200, resp.content)
        return [row["key"] for row in resp.json()["missing"]]

    def test_missing_lists_important_items_only(self):
        # Cha, trường THPT, ngân hàng cũng trống nhưng không thuộc ba cụm quan trọng.
        self.assertEqual(self.missing(), ["personal_email", "citizen_id"])
        self.assertEqual(self.missing("SUSPENDED"), ["personal_email", "citizen_id"])

    def test_missing_skips_graduated_and_unknown_status(self):
        self.assertEqual(self.missing("GRADUATED"), [])
        Student.objects.filter(pk=self.student.pk).update(current_status=None)
        self.assertEqual(self.client.get("/api/personal-info/missing/").json(), {"missing": []})

    def test_missing_skips_exchange_student(self):
        self.assertTrue(self.missing())
        self.student.current_student_code = "BA26EX023"
        self.student.current_status = StudentStatus.objects.get(code="ACTIVE")
        self.assertEqual(personal_info.missing_important(self.student), [])

    def test_missing_skips_pending_and_returns_after_rejection(self):
        self.post({"personal_email": "a@gmail.com"})
        self.assertEqual(self.missing(), ["citizen_id"])
        ProfileChangeRequest.objects.update(status=ProfileChangeRequest.STATUS_REJECTED)
        self.assertEqual(self.missing(), ["personal_email", "citizen_id"])

    def test_missing_counts_old_province_and_old_address(self):
        Student.objects.filter(pk=self.student.pk).update(place_of_birth="Tỉnh Bình Định")
        StudentAddress.objects.filter(student=self.student).delete()
        self.assertEqual(self.missing(), ["place_of_birth", "personal_email", "citizen_id",
                                          "permanent_address", "temporary_address"])

    def test_foreign_nationality_needs_no_citizen_id(self):
        important = lambda: self.group(self.client.get("/api/personal-info/").json(), "citizen_id")["important"]
        self.assertTrue(important())
        self.post({"nationality": "FRANCE"})            # đang chờ duyệt cũng tính
        self.assertEqual(self.missing(), ["personal_email"])
        self.assertFalse(important())

    def test_missing_is_read_only(self):
        self.assertEqual(self.client.post("/api/personal-info/missing/", {}, format="json").status_code, 405)

    @override_settings(FEATURE_PERSONAL_INFO=False)
    def test_flag_off_404(self):
        self.assertEqual(self.client.get("/api/personal-info/").status_code, 404)
        self.assertEqual(self.client.get("/api/personal-info/missing/").status_code, 404)
