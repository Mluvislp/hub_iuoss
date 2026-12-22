from django.db import models
from django.utils import timezone
from .external_insurance_models import ExternalInsuranceConfig, ExternalInsuranceDeclaration  # noqa: F401
from .health_check_models import HealthCheckResponse, HealthCheckRound  # noqa: F401
from .tuition_exemption_models import (  # noqa: F401
    TuitionExemptionApplication, TuitionExemptionApplicationCategory,
    TuitionExemptionDocument, TuitionExemptionEvent,
)


class ConfirmationRequest(models.Model):
    REQUEST_TYPES = [
        ("enrollment", "Xác nhận đang học"),
        ("graduation", "Xác nhận tốt nghiệp"),
        ("deferment", "Hoãn nghĩa vụ quân sự"),
        ("conduct_score", "Bảng điểm rèn luyện"),
        ("other", "Khác"),
    ]
    STATUS_PENDING = "pending"
    STATUS_PROCESSING = "processing"
    STATUS_AWAITING_INFO = "awaiting_info"
    STATUS_DONE = "done"
    STATUS_REJECTED = "rejected"
    # Sinh viên đã nhận giấy tại văn phòng — Dashboard đặt, gửi email kèm biên nhận PDF và
    # khoá yêu cầu (dashboard documents/locking.py). Hub chỉ hiển thị.
    STATUS_RETURNED = "returned"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Chờ xử lý"),
        (STATUS_PROCESSING, "Đang xử lý"),
        (STATUS_AWAITING_INFO, "Chờ bổ sung thông tin"),
        (STATUS_DONE, "Hoàn thành"),
        (STATUS_RETURNED, "Đã trả giấy"),
        (STATUS_REJECTED, "Từ chối"),
    ]
    # Giấy đã làm xong — bản mềm tải được.
    FINISHED_STATUSES = (STATUS_DONE, STATUS_RETURNED)
    STATUS_BADGE = {
        "pending": "warning",
        "processing": "info",
        "awaiting_info": "warning",
        "done": "success",
        "returned": "success",
        "rejected": "danger",
    }

    # Sinh viên chỉ gửi trao đổi khi yêu cầu còn mở. Luật này phải khớp
    # `DocumentRequest.STUDENT_CAN_COMMENT_STATUSES` bên Dashboard — sửa cả hai.
    STUDENT_CAN_COMMENT_STATUSES = (STATUS_PENDING, STATUS_AWAITING_INFO)

    student_id = models.BigIntegerField()
    ldap_uid = models.CharField(max_length=64)
    request_type = models.CharField(max_length=64, choices=REQUEST_TYPES)
    purpose = models.CharField(max_length=255)
    note = models.TextField(null=True, blank=True)
    payload = models.JSONField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="pending")
    # Ghi chú NỘI BỘ của chuyên viên — KHÔNG trả ra API cho sinh viên. Kênh nói với
    # sinh viên là `ConfirmationRequestComment`.
    staff_note = models.TextField(null=True, blank=True)
    # Mã hồ sơ portal do chuyên viên nhập lúc hoàn thành; SV trình mã này khi nhận giấy.
    portal_code = models.CharField(max_length=64, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = "hub_confirmation_requests"
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.ldap_uid} — {self.get_request_type_display()}"

    @property
    def status_badge(self):
        return self.STATUS_BADGE.get(self.status, "secondary")

    @property
    def code(self):
        """Mã yêu cầu hiển thị `GT-YYMM-XXXXX` (core/request_code.py) — trùng khớp Dashboard."""
        from .request_code import encode
        return encode(self.pk, self.created_at)

    @property
    def visible_soft_copy(self):
        """`payload.soft_copy` nếu sinh viên được thấy/tải bản mềm PDF, ngược lại None.

        Luật GIỐNG dashboard `documents/soft_copy.py` — sửa cả hai: yêu cầu KHÔNG bị Từ chối VÀ
        chuyên viên đã bấm "Gửi cho sinh viên" (`sent_at`, gửi được ở mọi trạng thái — không cần Hoàn
        thành / mã portal). Riêng bảng điểm RL chọn bản mềm đã Hoàn thành / Đã trả giấy thì không cần
        `sent_at` (dữ liệu trước 06/10/2026 chưa có dấu này)."""
        payload = self.payload or {}
        data = payload.get("soft_copy")
        if (self.status == self.STATUS_REJECTED or not isinstance(data, dict)
                or not data.get("storage_key")):
            return None
        if data.get("sent_at"):
            return data
        conduct_online = (self.request_type == "conduct_score"
                          and ((payload.get("delivery") or {}).get("code") == "online"))
        return data if (conduct_online and self.status in self.FINISHED_STATUSES) else None

    @property
    def student_can_comment(self):
        return self.status in self.STUDENT_CAN_COMMENT_STATUSES

    @property
    def student_can_edit(self):
        """Chờ bổ sung thông tin ⇒ SV mở lại form để sửa (core/request_edit.py)."""
        from core.request_edit import can_student_edit
        return can_student_edit(self)


class ConfirmationRequestComment(models.Model):
    """Một lượt trao đổi giữa sinh viên và chuyên viên trên một yêu cầu giấy tờ.

    Bảng dùng chung với Dashboard (`documents.RequestComment`) — mỗi repo giữ model
    riêng, managed=False. Dòng phẳng theo thời gian, không phân cấp.
    """

    ROLE_STUDENT = "student"
    ROLE_STAFF = "staff"

    request = models.ForeignKey(
        ConfirmationRequest,
        on_delete=models.CASCADE,
        db_column="request_id",
        db_constraint=False,
        related_name="comments",
    )
    author_role = models.CharField(max_length=16)
    author_user_id = models.BigIntegerField(null=True, blank=True)
    author_name = models.CharField(max_length=255)
    body = models.TextField()
    # Hai cờ do Dashboard đặt; Hub chỉ ĐỌC và luôn lọc bỏ khi trả cho sinh viên.
    is_internal = models.BooleanField(default=False)
    is_removed = models.BooleanField(default=False)
    event = models.CharField(max_length=32, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        managed = False
        db_table = "hub_confirmation_request_comments"
        ordering = ["id"]

    def __str__(self):
        return f"#{self.request_id} {self.author_role}: {self.body[:40]}"

    @classmethod
    def visible_qs(cls):
        """Chỉ những lượt sinh viên được thấy — dùng ở MỌI chỗ prefetch."""
        return cls.objects.filter(is_internal=False, is_removed=False)


class HubStudent(models.Model):
    """
    Lưu thông tin student đã từng đăng nhập hub.
    Không liên quan tới django.contrib.auth.
    Tạo/update tự động khi login thành công lần đầu.

    SQL tạo bảng:
        CREATE TABLE hub_students (
            id           BIGINT       NOT NULL AUTO_INCREMENT,
            ldap_uid     VARCHAR(64)  NOT NULL UNIQUE,
            student_id   BIGINT       NULL,
            last_login_at DATETIME(6) NULL,
            login_count  INT          NOT NULL DEFAULT 0,
            created_at   DATETIME(6)  NOT NULL,
            PRIMARY KEY (id),
            KEY idx_hub_student_id (student_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    """

    # ⚠️ Tên cột là di sản: từ 2026-08-09 nó lưu **MSSV hiện tại**, không phải
    # chuỗi người dùng gõ và cũng không riêng gì LDAP — đăng nhập bằng Microsoft
    # cũng ghi vào đây (MSSV lấy từ tiền tố email, mã cũ đã được ánh xạ sang mã
    # mới). Không đổi tên vì model managed=False: đổi cột phải ALTER trên prod
    # TRƯỚC rồi mới deploy, đắt hơn giá trị thu được. Xem docs/AUTH_FLOW.md.
    CHANNEL_LDAP = "LDAP"
    CHANNEL_MICROSOFT = "Microsoft"

    # Kênh đăng nhập → cột giữ mốc thời gian của kênh đó. Bảng ánh xạ này là nơi
    # DUY NHẤT biết chuyện đó; thêm kênh thứ ba = thêm 1 dòng ở đây + 1 cột.
    _CHANNEL_FIELD = {
        CHANNEL_LDAP: "last_login_ldap_at",
        CHANNEL_MICROSOFT: "last_login_ms_at",
    }

    ldap_uid = models.CharField(max_length=64, unique=True)
    # NULL chỉ còn ở các dòng cũ: từ khi có login_policy, đăng nhập được nghĩa là
    # chắc chắn có hồ sơ sinh viên.
    student_id = models.BigIntegerField(null=True, blank=True)  # soft ref → students.id
    last_login_at = models.DateTimeField(null=True, blank=True)   # lần cuối, kênh nào cũng tính
    last_login_ldap_at = models.DateTimeField(null=True, blank=True)
    last_login_ms_at = models.DateTimeField(null=True, blank=True)
    login_count = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        managed = False
        db_table = "hub_students"

    def __str__(self):
        return self.ldap_uid

    @classmethod
    def record_login(cls, *, student_code: str, student_id: int, channel: str) -> "HubStudent":
        """Ghi nhận một lần đăng nhập thành công. Đường DUY NHẤT chạm vào bảng này.

        `student_code` phải là MSSV HIỆN TẠI (xem ghi chú ở `ldap_uid`), không phải
        chuỗi người dùng gõ hay tiền tố email.
        """
        field = cls._CHANNEL_FIELD[channel]  # kênh lạ = lỗi lập trình, để nó nổ
        now = timezone.now()

        row, _ = cls.objects.get_or_create(ldap_uid=student_code)
        row.student_id = student_id
        row.last_login_at = now
        setattr(row, field, now)
        row.login_count = (row.login_count or 0) + 1
        row.save(update_fields=["student_id", "last_login_at", field, "login_count"])
        return row


import os
import re
from django.db import models
from django.utils import timezone

# 1. Hàm hỗ trợ xóa dấu tiếng Việt
def remove_vietnamese_accents(s):
    if not s:
        return ""
    s = re.sub(r'[àáạảãâầấậẩẫăằắặẳẵ]', 'a', s)
    s = re.sub(r'[ÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴ]', 'A', s)
    s = re.sub(r'[èéẹẻẽêềếệểễ]', 'e', s)
    s = re.sub(r'[ÈÉẸẺẼÊỀẾỆỂỄ]', 'E', s)
    s = re.sub(r'[òóọỏõôồốộổỗơờớợởỡ]', 'o', s)
    s = re.sub(r'[ÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠ]', 'O', s)
    s = re.sub(r'[ìíịỉĩ]', 'i', s)
    s = re.sub(r'[ÌÍỊỈĨ]', 'I', s)
    s = re.sub(r'[ùúụủũưừứựửữ]', 'u', s)
    s = re.sub(r'[ÙÚỤỦŨƯỪỨỰỬỮ]', 'U', s)
    s = re.sub(r'[ỳýỵỷỹ]', 'y', s)
    s = re.sub(r'[ỲÝỴỶỸ]', 'Y', s)
    s = re.sub(r'[đ]', 'd', s)
    s = re.sub(r'[Đ]', 'D', s)
    return s

# 2. Hàm định dạng tên file chuẩn
def get_registration_filename(instance, filename, suffix):
    from uuid import uuid4
    ext = filename.rsplit('.', 1)[-1].lower()
    return f"insurance_private/{timezone.now():%Y/%m}/{uuid4().hex}_{suffix}.{ext}"

# 3. Các hàm con gắn vào từng FileField
def cccd_front_path(instance, filename): return get_registration_filename(instance, filename, "CCCD_Front")
def cccd_back_path(instance, filename): return get_registration_filename(instance, filename, "CCCD_Back")
def receipt_path(instance, filename): return get_registration_filename(instance, filename, "Bill")
def bhyt_path(instance, filename): return get_registration_filename(instance, filename, "BHYT")

# ==========================================
# MODEL CHÍNH
# ==========================================
class HealthInsuranceRegistration(models.Model):
    PERIOD_CHOICES = [
        ("MAIN", "Đợt 1"),
        ("Q2", "Đợt 2"),
        ("Q3", "Đợt 3"),
        ("Q4", "Đợt 4"),
    ]
    from .insurance_contract import STATUS_LABELS
    STATUS_CHOICES = list(STATUS_LABELS.items())

    student = models.ForeignKey(
        "students.Student", on_delete=models.DO_NOTHING,
        db_column="student_id"
    )
    
    registration_year = models.IntegerField()
    registration_period = models.CharField(max_length=32, choices=PERIOD_CHOICES)

    # --- CÁC TRƯỜNG LƯU TRỮ SNAPSHOT THÔNG TIN CÁ NHÂN TỪ FORM ---
    full_name = models.CharField(max_length=255, blank=True, null=True)
    student_code = models.CharField(max_length=64, blank=True, null=True)
    gender = models.CharField(max_length=10, blank=True, null=True)
    dob = models.DateField(blank=True, null=True)
    ethnicity = models.CharField(max_length=64, blank=True, null=True)
    phone_number = models.CharField(max_length=20, blank=True, null=True)
    citizen_id = models.CharField(max_length=20, blank=True, null=True)
    social_insurance_number = models.CharField(max_length=20, blank=True, null=True)
    
    permanent_province = models.CharField(max_length=32, blank=True, null=True)
    permanent_ward = models.CharField(max_length=32, blank=True, null=True)
    permanent_street = models.CharField(max_length=255, blank=True, null=True)
    # ----------------------------------------------------------------

    hospital_code = models.CharField(max_length=16)

    cccd_image = models.FileField(max_length=500, upload_to=cccd_front_path, blank=True, null=True)
    cccd_image_back = models.FileField(max_length=500, upload_to=cccd_back_path, blank=True, null=True)
    bhyt_image = models.FileField(max_length=500, upload_to=bhyt_path, blank=True, null=True)
    payment_receipt_image = models.FileField(max_length=500, upload_to=receipt_path)

    change_log = models.JSONField(blank=True, null=True)
    # Ảnh chụp cấu hình thanh toán tại thời điểm nộp. Bốn dòng config được tái
    # sử dụng qua nhiều năm nên không được tra config hiện tại để diễn giải đơn cũ.
    config_snapshot = models.JSONField(blank=True, null=True)
    
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="iu_processing")
    workflow_version = models.PositiveSmallIntegerField(default=2)
    # Không bắt buộc: SV ghi lại thông tin BHYT đang sai (đổi CCCD, khai sinh, ngày sinh,
    # tên…). Có nội dung thì Dashboard tô màu + nhãn "Có ghi chú".
    note = models.TextField(null=True, blank=True)
    supplement_pending = models.BooleanField(default=False)
    supplemented_at = models.DateTimeField(null=True, blank=True)
    supplement_reviewed_at = models.DateTimeField(null=True, blank=True)
    row_version = models.PositiveIntegerField(default=0)
    fee_amount_vnd = models.BigIntegerField(null=True, blank=True)
    rejection_reason_code = models.CharField(max_length=32, null=True, blank=True)
    rejection_reason = models.TextField(blank=True, null=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = "hub_insurance_registrations"
        ordering = ["-created_at"]

    def __str__(self):
        return f"Student {self.student_id} — {self.get_registration_period_display()} {self.registration_year} ({self.status})"

class CccdScan(models.Model):
    """Dữ liệu đọc từ mã QR trên thẻ CCCD, gom từ mọi luồng có thu thập.

    Bảng dùng CHUNG: `source` cho biết dòng này thu được ở đâu, `source_ref_id`
    trỏ về bản ghi ở luồng đó. Thêm luồng mới KHÔNG được xin thêm bảng.

    Ghi thêm dòng mỗi lần quét, không sửa đè — hai lần quét lệch nhau là thông
    tin đáng giá (đổi thẻ, quét nhầm thẻ người khác), gộp lại là mất.
    """

    SOURCE_BHYT_REGISTRATION = "bhyt_registration"

    student = models.ForeignKey(
        "students.Student", on_delete=models.DO_NOTHING, db_column="student_id",
        related_name="cccd_scans",
    )
    source = models.CharField(max_length=32)
    source_ref_id = models.BigIntegerField(null=True, blank=True)

    citizen_id = models.CharField(max_length=12)
    old_id_number = models.CharField(max_length=12, blank=True, null=True)
    full_name = models.CharField(max_length=255)
    date_of_birth = models.DateField(null=True, blank=True)
    gender = models.CharField(max_length=10, blank=True, null=True)
    # Nguyên văn trên thẻ, cơ cấu hành chính TRƯỚC sáp nhập 2025.
    # KHÔNG ánh xạ sang vn_provinces/vn_wards — xem core/cccd.py.
    residence_address = models.CharField(max_length=255, blank=True, null=True)
    issue_date = models.DateField(null=True, blank=True)
    # Giữ chuỗi gốc để dựng lại được nếu sau này phát hiện bộ đọc sai.
    raw_payload = models.CharField(max_length=512, blank=True, null=True)
    scanned_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        managed = False
        db_table = "hub_cccd_scans"
        ordering = ["-scanned_at"]

    def __str__(self):
        return f"{self.citizen_id} — {self.full_name}"


class HealthInsuranceBankAccount(models.Model):
    bank_name = models.CharField(max_length=255)
    bank_bin = models.CharField(max_length=6)
    account_number = models.CharField(max_length=64)
    account_name = models.CharField(max_length=255)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()

    class Meta:
        managed = False
        db_table = "hub_insurance_bank_accounts"


class HealthInsuranceConfig(models.Model):
    PERIOD_CHOICES = HealthInsuranceRegistration.PERIOD_CHOICES

    registration_period = models.CharField(
        max_length=32, choices=PERIOD_CHOICES, unique=True,
    )
    registration_year = models.IntegerField()
    registration_opens_at = models.DateTimeField()
    registration_closes_at = models.DateTimeField()
    # Hạn riêng cho học viên cao học; NULL thì dùng chung registration_closes_at.
    # Xem core/insurance_editing.py::closes_at.
    graduate_closes_at = models.DateTimeField(blank=True, null=True)
    is_active = models.BooleanField(default=False)
    bank_account = models.ForeignKey(
        HealthInsuranceBankAccount,
        on_delete=models.DO_NOTHING,
        db_column="bank_account_id",
        related_name="insurance_configs",
        blank=True,
        null=True,
    )
    description = models.TextField(blank=True, null=True)
    freshman_warning = models.TextField(blank=True, null=True)
    # Link "tra cứu bệnh viện" trên form; staff sửa trên Dashboard, rỗng = ẩn.
    hospital_lookup_url = models.CharField(max_length=500, blank=True, null=True)
    bank_name = models.CharField(max_length=255)
    # Mã BIN 6 số của Napas, dùng dựng VietQR. Bỏ trống thì frontend dò theo
    # `bank_name`; điền vào đây thì khỏi phải đoán.
    bank_bin = models.CharField(max_length=6, blank=True, null=True)
    bank_account_number = models.CharField(max_length=64)
    bank_account_name = models.CharField(max_length=255)
    insurance_fee = models.IntegerField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = "hub_insurance_configs"
        ordering = ["registration_period"]

    def __str__(self):
        return f"{self.get_registration_period_display()} {self.registration_year}"


from .insurance_history_models import InsuranceEvent, InsuranceAssessment, InsuranceEvidence  # noqa: E402,F401
from .student_image_models import StudentImage  # noqa: E402,F401
from .hospital_change_models import HospitalChangeConfig, HospitalChangeRequest  # noqa: E402,F401
from .diploma_models import DiplomaEvent, DiplomaRound, DiplomaSubmission  # noqa: E402,F401
from .graduation_models import Bank, GraduationRound, GraduationRoundStudent  # noqa: E402,F401
from .volunteer_models import VolunteerEvent, VolunteerEventStudent, VolunteerRegistration  # noqa: E402,F401
from .short_link_models import ShortLink  # noqa: E402,F401
from .civic_models import (  # noqa: E402,F401
    CivicParticipant, CivicQuizSubmission, CivicSession, CivicSessionStudent,
)
