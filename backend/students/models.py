"""
Read-only models trỏ vào shared MySQL DB (iuoss_student_data).
Tất cả managed=False — không tạo/sửa bảng qua Django.
"""
from django.db import models


class Department(models.Model):
    code = models.CharField(max_length=32)
    name_vi = models.CharField(max_length=255)
    name_en = models.CharField(max_length=255, blank=True, null=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        managed = False
        db_table = "departments"

    def __str__(self):
        return f"{self.code} - {self.name_vi}"


class DegreeLevel(models.Model):
    code = models.CharField(max_length=32)
    name = models.CharField(max_length=120)
    is_active = models.BooleanField(default=True)

    class Meta:
        managed = False
        db_table = "degree_levels"

    def __str__(self):
        return self.name


class StudentStatus(models.Model):
    code = models.CharField(max_length=64)
    name_vi = models.CharField(max_length=255)
    status_group = models.CharField(max_length=16)

    class Meta:
        managed = False
        db_table = "student_statuses"

    def __str__(self):
        return self.name_vi


class AcademicTerm(models.Model):
    term_code = models.CharField(max_length=5)
    academic_year = models.PositiveSmallIntegerField()
    semester = models.PositiveSmallIntegerField()

    class Meta:
        managed = False
        db_table = "academic_terms"

    def __str__(self):
        return self.term_code


class Student(models.Model):
    current_student_code = models.CharField(max_length=64)
    full_name = models.CharField(max_length=255)
    sex = models.CharField(max_length=20, null=True, blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    # Lưu dạng `NN_tên` (`01_Kinh`) — xem core/profile_changes.py::ethnicity_name().
    # Cột ĐÃ tồn tại trong bảng `students`, khai thêm ở đây KHÔNG cần ALTER.
    ethnicity = models.CharField(max_length=120, null=True, blank=True)
    # Dashboard ghi khi duyệt trang "Thông tin cá nhân"; Hub CHỈ ĐỌC.
    nationality = models.CharField(max_length=120, null=True, blank=True)
    nationality_code = models.CharField(max_length=2, null=True, blank=True)
    place_of_birth = models.TextField(null=True, blank=True)
    academic_entry_year = models.PositiveSmallIntegerField(null=True, blank=True)
    # Mã lớp hiện tại. Cột này do Dashboard sở hữu; Hub CHỈ ĐỌC.
    # (Trước 09/2026 nó nằm ở `student_academic_enrollments` mà Hub không có model,
    #  nên form vay vốn phải bắt sinh viên tự gõ mã lớp.)
    class_code = models.CharField(max_length=64, null=True, blank=True)
    # Mã ngành CHI TIẾT (kèm chuyên ngành/hướng chuyên sâu) — chỉ phục vụ HIỂN THỊ
    # trên giấy tờ (xem documents.py::_bankloan_snapshot). Cột do Dashboard sở hữu;
    # Hub CHỈ ĐỌC. KHÔNG dùng để tính mốc đào tạo (vẫn qua infer_major_for_student).
    detailed_major_code = models.CharField(max_length=32, null=True, blank=True)
    # Diện mồ côi: ENUM FATHER / MOTHER / BOTH, NULL = không thuộc diện. Dashboard
    # ghi khi duyệt cụm cha/mẹ của trang "Thông tin cá nhân"; Hub CHỈ ĐỌC.
    orphan_status = models.CharField(max_length=6, null=True, blank=True)
    current_department = models.ForeignKey(
        Department, on_delete=models.SET_NULL,
        null=True, blank=True, db_column="current_department_id",
    )
    current_degree_level = models.ForeignKey(
        DegreeLevel, on_delete=models.SET_NULL,
        null=True, blank=True, db_column="current_degree_level_id",
    )
    current_status = models.ForeignKey(
        StudentStatus, on_delete=models.SET_NULL,
        null=True, blank=True, db_column="current_status_id",
    )
    admission_term = models.ForeignKey(
        AcademicTerm, on_delete=models.SET_NULL,
        null=True, blank=True, db_column="admission_term_id",
    )

    class Meta:
        managed = False
        db_table = "students"

    def __str__(self):
        return f"{self.current_student_code} - {self.full_name}"


class StudentConductScore(models.Model):
    """Điểm rèn luyện theo học kỳ — Dashboard sở hữu (import từ file của Phòng CTSV), Hub CHỈ ĐỌC.

    `final_score` = điểm CVHT chốt (điểm in trên bảng điểm); `conduct_rank` lấy nguyên từ
    file (EXCELLENT/GOOD/FAIR/AVERAGE/WEAK). Chỉ khai báo các cột Hub dùng.
    """

    student = models.ForeignKey(
        Student, on_delete=models.DO_NOTHING, db_column="student_id", related_name="conduct_scores",
    )
    term = models.ForeignKey(
        AcademicTerm, on_delete=models.DO_NOTHING, db_column="term_id", related_name="+",
    )
    final_score = models.SmallIntegerField()
    conduct_rank = models.CharField(max_length=10)

    class Meta:
        managed = False
        db_table = "student_conduct_scores"

    def __str__(self):
        return f"{self.student_id} @ {self.term_id}: {self.final_score}"


class StudentCodeHistory(models.Model):
    """Lịch sử mã số sinh viên — Dashboard sở hữu, Hub CHỈ ĐỌC.

    Sinh viên chuyển ngành/chương trình được cấp mã mới, mã cũ lưu lại ở đây với
    `code_role='OLD'`. Hub dùng bảng này để nhận ra người đăng nhập bằng mã cũ và
    chỉ họ sang mã hiện tại. `student_code` UNIQUE trên toàn bảng nên tra ngược
    luôn ra đúng một sinh viên — đã đo: 0 trường hợp mã cũ trùng mã hiện tại của
    sinh viên khác.
    """

    student = models.ForeignKey(
        Student, on_delete=models.DO_NOTHING,
        db_column="student_id", related_name="code_history",
    )
    student_code = models.CharField(max_length=64, unique=True)
    code_role = models.CharField(max_length=16)

    class Meta:
        managed = False
        db_table = "student_code_history"

    def __str__(self):
        return f"{self.student_code} ({self.code_role})"


class Hospital(models.Model):
    """Danh mục cơ sở khám chữa bệnh (mã BHXH) — Dashboard sở hữu, Hub CHỈ ĐỌC.

    KHÔNG có FK từ `student_health_insurance_cards.hospital_code` sang đây; tra
    tên ở tầng hiển thị. Mã không có trong danh mục thì để nguyên mã, TUYỆT ĐỐI
    không thêm dòng vào bảng này (dữ liệu tham chiếu từ nguồn ngoài).
    """

    province_code = models.CharField(max_length=2)
    code = models.CharField(max_length=16, unique=True)
    name = models.CharField(max_length=500)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()

    class Meta:
        managed = False
        db_table = "hospitals"
        ordering = ["province_code", "code"]

    def __str__(self):
        return f"{self.code} — {self.name}"


class HealthInsuranceRegistrationType(models.Model):
    """Diện/nơi đăng ký thẻ BHYT — danh mục do Dashboard quản lý, Hub chỉ đọc."""

    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=255)
    sort_order = models.IntegerField(default=0)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()

    class Meta:
        managed = False
        db_table = "student_health_insurance_registration_types"
        ordering = ["sort_order", "code"]

    def __str__(self):
        return self.name


class HealthInsuranceCard(models.Model):
    # Tên field giữ khớp Dashboard (students/models.py::StudentHealthInsuranceCard).
    student = models.ForeignKey(
        Student, on_delete=models.DO_NOTHING,
        db_column="student_id", related_name="health_insurance_cards",
    )
    social_insurance_code = models.CharField(max_length=15, null=True, blank=True)
    medical_insurance_code = models.CharField(max_length=64, null=True, blank=True)
    # Mã nơi đăng ký KCB — dữ liệu thô, còn nhiều biến thể ("79-036", "79036 Bệnh
    # viện…"). Hub chỉ hiển thị nguyên văn, KHÔNG tra tên bệnh viện: bảng
    # `hospitals` là danh mục của Dashboard và ~91 mã không khớp được.
    hospital_code = models.CharField(max_length=16, null=True, blank=True)
    registration_type = models.ForeignKey(
        HealthInsuranceRegistrationType, on_delete=models.DO_NOTHING,
        db_column="registration_type_id", related_name="cards",
        null=True, blank=True,
    )
    valid_from = models.DateField(null=True, blank=True)
    valid_until = models.DateField(null=True, blank=True)
    registration_year = models.IntegerField(null=True, blank=True)
    # Đơn Hub đã sinh thẻ này (Dashboard ghi lúc Phát hành); thẻ nhập tay/import để trống.
    source_registration_id = models.BigIntegerField(null=True, blank=True)
    # ⚠️ is_current = "thẻ đang dùng", KHÔNG phải "còn hiệu lực".
    # Hiệu lực tính riêng theo valid_until so với hôm nay.
    is_current = models.BooleanField(default=False)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()

    class Meta:
        managed = False
        db_table = "student_health_insurance_cards"
        ordering = ["-is_current", "-valid_until", "-id"]

    def __str__(self):
        return self.medical_insurance_code or f"card#{self.pk}"



class Major(models.Model):
    code = models.CharField(max_length=32)
    name_vi = models.CharField(max_length=255)
    department_code = models.CharField(max_length=8, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        managed = False
        db_table = "majors"

    def __str__(self):
        return f"{self.code} — {self.name_vi}"


class MajorTrainingDuration(models.Model):
    """Thời gian đào tạo (tháng) của một ngành theo khóa nhập học."""
    major_code = models.CharField(max_length=32)
    effective_from_year = models.PositiveSmallIntegerField()
    training_months = models.PositiveSmallIntegerField()
    max_training_months = models.PositiveSmallIntegerField()

    class Meta:
        managed = False
        db_table = "major_training_durations"

    def __str__(self):
        return f"{self.major_code} (≥{self.effective_from_year})"


class StudentIdentityDocument(models.Model):
    TYPE_CCCD = "CCCD"

    student = models.ForeignKey(
        Student, on_delete=models.DO_NOTHING,
        db_column="student_id", related_name="identity_documents",
    )
    document_type = models.CharField(max_length=16)
    document_number = models.CharField(max_length=50)
    issue_date = models.DateField(null=True, blank=True)
    issue_place = models.CharField(max_length=255, null=True, blank=True)
    is_current = models.BooleanField(default=True)

    class Meta:
        managed = False
        db_table = "student_identity_documents"

    def __str__(self):
        return f"{self.document_type}: {self.document_number}"


class StudentAddress(models.Model):
    TYPE_CURRENT = "CURRENT"          # thường trú (dữ liệu cũ, có thể chưa chuẩn)
    TYPE_TEMPORARY = "TEMPORARY"
    TYPE_PERMANENT = "PERMANENT"
    TYPE_OTHER = "OTHER"
    TYPE_CURRENT_STD = "CURRENT_STD"  # thường trú đã chuẩn hóa theo cơ cấu 2025
    TYPE_TEMPORARY_STD = "TEMPORARY_STD"  # tạm trú đã chuẩn hóa theo cơ cấu 2025

    student = models.ForeignKey(
        Student, on_delete=models.DO_NOTHING,
        db_column="student_id", related_name="addresses",
    )
    address_type = models.CharField(max_length=16)
    sequence_no = models.SmallIntegerField(default=1)
    full_address = models.TextField(null=True, blank=True)
    ward = models.CharField(max_length=255, null=True, blank=True)
    district = models.CharField(max_length=255, null=True, blank=True)
    province = models.CharField(max_length=255, null=True, blank=True)
    province_code = models.CharField(max_length=2, null=True, blank=True)
    ward_code = models.CharField(max_length=5, null=True, blank=True)
    is_current = models.BooleanField(default=True)
    # effective_from = ngày sinh viên khai; effective_to = ngày dòng này bị thay
    # thế. Dùng 2 cột này thay vì updated_at vì updated_at có ON UPDATE
    # CURRENT_TIMESTAMP nên bị ghi đè đúng lúc dòng bị hạ xuống lịch sử.
    effective_from = models.DateField(null=True, blank=True)
    effective_to = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = "student_addresses"

    def __str__(self):
        return f"{self.address_type}: {self.full_address}"


class StudentContactPoint(models.Model):
    TYPE_PERSONAL_EMAIL = "PERSONAL_EMAIL"
    TYPE_UNIVERSITY_EMAIL = "UNIVERSITY_EMAIL"
    TYPE_MOBILE_PHONE = "MOBILE_PHONE"

    student = models.ForeignKey(
        Student, on_delete=models.DO_NOTHING,
        db_column="student_id", related_name="contact_points",
    )
    contact_type = models.CharField(max_length=32)
    contact_value = models.CharField(max_length=255)
    normalized_contact_value = models.CharField(max_length=255)
    is_primary = models.BooleanField(default=False)
    # Mốc của dòng, cùng quy ước với `student_addresses`: ngày bắt đầu dùng và
    # ngày bị thay thế. Cột đã có sẵn trong bảng từ trước, model bên này chỉ
    # chưa khai — cần từ 17/09/2026 khi `set_contact()` bắt đầu giữ lịch sử.
    effective_from = models.DateField(blank=True, null=True)
    effective_to = models.DateField(blank=True, null=True)
    is_current = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = "student_contact_points"

    def __str__(self):
        return f"{self.contact_type}: {self.contact_value}"


class ProfileChangeRequest(models.Model):
    """Đề xuất sửa hồ sơ do SV gửi từ Hub, chờ nhân viên duyệt bên Dashboard.

    ⚠️ Model này khai ở CẢ HAI repo (bản Dashboard nằm ở students/models.py).
    Sửa một bên thì sửa luôn bên kia.
    """

    STATUS_PENDING = "pending"
    STATUS_APPROVED = "approved"
    STATUS_REJECTED = "rejected"
    STATUS_CANCELLED = "cancelled"

    SOURCE_OFFCAMPUS = "ngoai_tru"
    SOURCE_ADDRESS = "dia_chi"              # Khai báo địa chỉ (toàn trường, thay ngoại trú từ 11/2026)
    SOURCE_HEALTH_CHECK = "kham_suc_khoe"   # bổ sung CCCD trong luồng khám sức khỏe
    SOURCE_PERSONAL_INFO = "thong_tin_ca_nhan"  # trang Thông tin cá nhân — luôn chờ duyệt

    student = models.ForeignKey(
        Student, on_delete=models.DO_NOTHING,
        db_column="student_id", related_name="profile_change_requests",
    )
    target = models.CharField(max_length=64)
    target_id = models.BigIntegerField(null=True, blank=True)
    old_value = models.TextField(null=True, blank=True)
    new_value = models.TextField()
    source = models.CharField(max_length=32)
    group_key = models.CharField(max_length=32, null=True, blank=True)
    status = models.CharField(max_length=16, default=STATUS_PENDING)
    review_note = models.CharField(max_length=255, null=True, blank=True)
    reviewed_by_id = models.IntegerField(null=True, blank=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = "hub_profile_change_requests"
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.target} #{self.pk} — {self.status}"


class StudentFamilyMember(models.Model):
    """Cha / mẹ / người giám hộ — Dashboard sở hữu, Hub CHỈ ĐỌC (SV sửa qua trang
    "Thông tin cá nhân", nhân viên duyệt mới ghi). Mỗi SV một dòng cho mỗi quan hệ."""

    REL_FATHER = "FATHER"
    REL_MOTHER = "MOTHER"
    REL_GUARDIAN = "GUARDIAN"

    student = models.ForeignKey(
        Student, on_delete=models.DO_NOTHING,
        db_column="student_id", related_name="family_members",
    )
    relationship = models.CharField(max_length=16)
    # NULL = còn sống, DECEASED = đã mất, NONE = không có.
    parent_status = models.CharField(max_length=8, null=True, blank=True)
    full_name = models.CharField(max_length=255, null=True, blank=True)
    phone = models.CharField(max_length=50, null=True, blank=True)
    email = models.CharField(max_length=255, null=True, blank=True)
    occupation = models.CharField(max_length=255, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = "student_family_members"


class StudentHighSchool(models.Model):
    """Trường THPT — Dashboard sở hữu, Hub CHỈ ĐỌC."""

    student = models.OneToOneField(
        Student, on_delete=models.DO_NOTHING,
        db_column="student_id", related_name="high_school",
    )
    province = models.CharField(max_length=255, null=True, blank=True)
    school_name = models.CharField(max_length=255, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = "student_high_schools"


class StudentBankAccount(models.Model):
    """Tài khoản ngân hàng — Dashboard sở hữu, Hub CHỈ ĐỌC. `bank_name` là chữ tự do.

    MGHP dùng để điền sẵn ô tài khoản hoàn tiền; SV sửa thì chỉ sửa ảnh chụp trong
    đơn (`hub_tuition_exemption_applications`), KHÔNG ghi vào bảng này.
    `is_current` = dòng đang dùng, không phải "còn hiệu lực".
    """

    student = models.ForeignKey(
        Student, on_delete=models.DO_NOTHING,
        db_column="student_id", related_name="bank_accounts",
    )
    bank_name = models.CharField(max_length=255)
    account_number = models.CharField(max_length=64)
    branch_address = models.CharField(max_length=500, null=True, blank=True)
    is_current = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = "student_bank_accounts"


class VnProvince(models.Model):
    """Tỉnh/thành theo cơ cấu hành chính 2025 (managed=False)."""
    code = models.CharField(max_length=2, unique=True)
    name = models.CharField(max_length=255)
    name_en = models.CharField(max_length=255, null=True, blank=True)
    unit_type = models.CharField(max_length=50)
    is_active = models.BooleanField(default=True)

    class Meta:
        managed = False
        db_table = "vn_provinces"
        ordering = ["name"]

    def __str__(self):
        return self.name


class VnWard(models.Model):
    """Phường/xã/đặc khu (cấp trực thuộc tỉnh, cơ cấu 2025). managed=False."""
    code = models.CharField(max_length=5, unique=True)
    name = models.CharField(max_length=255)
    name_en = models.CharField(max_length=255, null=True, blank=True)
    unit_type = models.CharField(max_length=50)
    province_code = models.CharField(max_length=2)
    is_active = models.BooleanField(default=True)

    class Meta:
        managed = False
        db_table = "vn_wards"
        ordering = ["name"]

    def __str__(self):
        return self.name



class Nationality(models.Model):
    """Danh mục quốc tịch: mã ISO 2 chữ, tên tiếng Anh in hoa. managed=False."""
    code = models.CharField(max_length=2, unique=True)
    name = models.CharField(max_length=255)
    is_active = models.BooleanField(default=True)

    class Meta:
        managed = False
        db_table = "nationalities"
        ordering = ["name"]

    def __str__(self):
        return self.name


class VnEthnicity(models.Model):
    code = models.CharField(max_length=2, unique=True)
    name = models.CharField(max_length=255)
    is_active = models.BooleanField(default=True)

    class Meta:
        managed = False
        db_table = "vn_ethnicities"
        ordering = ["code"]

    def __str__(self):
        return self.name


# ── Miễn giảm học phí — các bảng Dashboard sở hữu, Hub CHỈ ĐỌC ───────────────
# Bản đầy đủ (kèm ghi chú nghiệp vụ): dashboard_iuoss/tuition/models.py.
# Schema: dashboard_iuoss/docs/sql/20260930_mghp_schema.sql.

class TuitionExemptionCategory(models.Model):
    """Đối tượng MGHP. Hub chỉ cho chọn dòng `is_active`."""

    id = models.BigAutoField(primary_key=True)
    code = models.CharField(max_length=32, unique=True)
    name_vi = models.CharField(max_length=255)
    description = models.TextField(null=True, blank=True)
    required_documents = models.JSONField(null=True, blank=True)
    resubmit_policy = models.CharField(max_length=16)
    sort_order = models.SmallIntegerField(default=0)
    is_active = models.BooleanField(default=False)

    class Meta:
        managed = False
        db_table = "tuition_exemption_categories"
        ordering = ["sort_order", "code"]

    def __str__(self):
        return f"{self.code} — {self.name_vi}"


class TuitionExemptionCategoryRate(models.Model):
    """Mức % theo kỳ hiệu lực. Hub đọc để hiện mức dự kiến trên trang chọn đối tượng."""

    id = models.BigAutoField(primary_key=True)
    category = models.ForeignKey(TuitionExemptionCategory, on_delete=models.DO_NOTHING,
                                 related_name="rates")
    effective_from_term = models.ForeignKey(AcademicTerm, on_delete=models.DO_NOTHING,
                                            related_name="+")
    percent = models.DecimalField(max_digits=5, decimal_places=2)

    class Meta:
        managed = False
        db_table = "tuition_exemption_category_rates"


class TuitionExemptionRound(models.Model):
    """Đợt nhận hồ sơ. Hub nhận đơn khi `is_active` và opens_at <= now <= closes_at."""

    id = models.BigAutoField(primary_key=True)
    academic_term = models.ForeignKey(AcademicTerm, on_delete=models.DO_NOTHING, related_name="+")
    description = models.TextField(null=True, blank=True)
    opens_at = models.DateTimeField()
    closes_at = models.DateTimeField()
    is_active = models.BooleanField(default=False)

    class Meta:
        managed = False
        db_table = "tuition_exemption_rounds"
        ordering = ["-opens_at"]

    @property
    def title(self):
        """Tên đợt suy từ học kỳ — bản đối ứng: `dashboard_iuoss/tuition/models.round_title`."""
        t = self.academic_term
        return f"Miễn giảm học phí Học kỳ {t.semester} - năm học {t.academic_year} - {t.academic_year + 1}"


class TuitionExemptionBeneficiary(models.Model):
    """SV ĐANG HƯỞNG MGHP theo từng diện — nguồn "lịch sử tham gia" để Hub quyết định
    nút Nộp hồ sơ / Xác nhận gia hạn / Bổ sung. Dashboard ghi (nạp Excel danh sách cũ,
    duyệt đơn); Hub CHỈ ĐỌC. Schema: 20260930_mghp_beneficiaries.sql."""

    id = models.BigAutoField(primary_key=True)
    student = models.ForeignKey(Student, on_delete=models.DO_NOTHING,
                                related_name="tuition_exemption_benefits")
    category = models.ForeignKey(TuitionExemptionCategory, on_delete=models.DO_NOTHING,
                                 related_name="+")
    status = models.CharField(max_length=16)
    source = models.CharField(max_length=16)
    last_verified_term = models.ForeignKey(AcademicTerm, on_delete=models.DO_NOTHING, related_name="+")
    # Nạp Excel: thông tin riêng của diện — điền sẵn form khi SV chưa có đơn.
    category_details = models.JSONField(null=True)
    updated_at = models.DateTimeField()

    class Meta:
        managed = False
        db_table = "tuition_exemption_beneficiaries"


class StudentTuitionFee(models.Model):
    """Học phí một SV một kỳ. Hub chỉ đọc dòng của chính SV đăng nhập."""

    id = models.BigAutoField(primary_key=True)
    student = models.ForeignKey(Student, on_delete=models.DO_NOTHING, related_name="tuition_fees")
    academic_term = models.ForeignKey(AcademicTerm, on_delete=models.DO_NOTHING, related_name="+")
    fee_amount_vnd = models.BigIntegerField()

    class Meta:
        managed = False
        db_table = "student_tuition_fees"


class TuitionExemptionDecision(models.Model):
    """Quyết định của Hiệu trưởng ban hành danh sách miễn giảm (VD 1102/QĐ-ĐHQT) — Dashboard ghi, Hub
    chỉ đọc. `state_basis` / `school_basis` là căn cứ pháp lý của từng phần tiền, không phải số quyết
    định. Schema: dashboard_iuoss/docs/sql/20261223b_mghp_decisions.sql."""

    id = models.BigAutoField(primary_key=True)
    decision_number = models.CharField(max_length=64, null=True)
    signed_on = models.DateField(null=True)
    state_basis = models.CharField(max_length=255, null=True)
    school_basis = models.CharField(max_length=255, null=True)

    class Meta:
        managed = False
        db_table = "tuition_exemption_decisions"


class TuitionExemptionAward(models.Model):
    """Kết quả MGHP một SV một kỳ — Dashboard nạp từ Excel danh sách kèm quyết định
    (`award_import_service.py`) hoặc tự tính từ đợt (`round_calc.py`) — cột `source`: import | calc.
    Hub CHỈ đọc dòng của chính SV đăng nhập. Cố ý không khai cột nội bộ (lô import,
    người sửa)."""

    id = models.BigAutoField(primary_key=True)
    student = models.ForeignKey(Student, on_delete=models.DO_NOTHING, related_name="tuition_exemption_awards")
    academic_term = models.ForeignKey(AcademicTerm, on_delete=models.DO_NOTHING, related_name="+")
    section_title = models.CharField(max_length=500, null=True)
    category = models.ForeignKey(TuitionExemptionCategory, on_delete=models.DO_NOTHING, null=True,
                                 related_name="+")
    # Chữ trong file Excel, chỉ có khi không khớp danh mục (category NULL).
    category_label = models.CharField(max_length=255, null=True)
    percent = models.DecimalField(max_digits=5, decimal_places=2, null=True)
    first_fee_vnd = models.BigIntegerField(null=True)
    retake_fee_vnd = models.BigIntegerField(null=True)
    base_fee_vnd = models.BigIntegerField(null=True)
    ceiling_vnd = models.BigIntegerField(null=True)
    decree_amount_vnd = models.BigIntegerField(null=True)
    school_support_vnd = models.BigIntegerField(null=True)
    received_vnd = models.BigIntegerField()
    # Quyết định của phần Nhà nước / phần Trường; NULL = không có khoản đó hoặc chưa gắn.
    decree_decision = models.ForeignKey(TuitionExemptionDecision, on_delete=models.DO_NOTHING, null=True,
                                        related_name="+")
    school_decision = models.ForeignKey(TuitionExemptionDecision, on_delete=models.DO_NOTHING, null=True,
                                        related_name="+")
    payment_status = models.CharField(max_length=16, null=True)
    note = models.CharField(max_length=500, null=True)
    # Tài khoản trong file quyết định (dòng import); dòng calc để trống → đọc từ hồ sơ SV.
    bank_account_number = models.CharField(max_length=64, null=True)
    bank_account_holder = models.CharField(max_length=255, null=True)
    bank_name = models.CharField(max_length=255, null=True)
    source = models.CharField(max_length=16, default="import")
    updated_at = models.DateTimeField()

    class Meta:
        managed = False
        db_table = "tuition_exemption_awards"


class TuitionSpecialAreaWard(models.Model):
    """Xã/phường đặc biệt khó khăn hoặc biên giới (mã vn_wards 2025) — Dashboard ghi, Hub
    đọc để loại SV chọn đối tượng vùng ĐBKK mà xã thường trú trong hồ sơ không thuộc
    danh sách. Schema: dashboard_iuoss/docs/sql/20261105_mghp_ceilings_special_wards.sql."""

    ward_code = models.CharField(max_length=5, primary_key=True)
    note = models.CharField(max_length=255, null=True)

    class Meta:
        managed = False
        db_table = "tuition_special_area_wards"


class TuitionRareEthnicity(models.Model):
    """Dân tộc thiểu số RẤT ÍT NGƯỜI do cán bộ nhập (mã dân tộc 2 ký tự = phần NN của
    students.ethnicity "NN_tên") — Dashboard ghi, Hub đọc để kiểm đối tượng TSIN."""

    ethnicity_code = models.CharField(max_length=2, primary_key=True)
    note = models.CharField(max_length=255, null=True)

    class Meta:
        managed = False
        db_table = "tuition_rare_ethnicities"
