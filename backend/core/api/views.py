from core.insurance_submission import submission
from core.insurance_history import append_event
from core.insurance_files import inspect_upload
from core.insurance_contract import normalized, integer, safe_path
from django.http import FileResponse
from core.insurance_editing import closes_at
import logging
from django.conf import settings
from django.db import connection, transaction
from django.db.models import Prefetch
from django.utils import timezone
from rest_framework.parsers import MultiPartParser, FormParser
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework import status
from rest_framework.exceptions import NotFound
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from core import microsoft_auth
from core.auth import verify_ldap
from core.login_policy import check_login, is_bhyt_only
from core import address_service, cccd_rules
from core.models import (
    HubStudent,
    ConfirmationRequest,
    ConfirmationRequestComment,
    ExternalInsuranceDeclaration,
)
from core import document_preview, request_quota, request_edit, student_images
from core.documents import (
    OTHER_PURPOSE_CHOICES,
    PROGRAM_PURPOSE_CODE,
    build_other_payload,
    build_other_prefill,
    build_deferment_payload,
    build_deferment_prefill,
    build_thuongbinh_payload,
    build_thuongbinh_prefill,
    bankloan_block_reason,
    build_bankloan_payload,
    build_bankloan_prefill,
    build_english_payload,
    build_english_prefill,
    ENGLISH_PURPOSE_CHOICES,
    ENGLISH_PROGRAM_CODE,
    build_conduct_payload,
    build_conduct_prefill,
    conduct_semester_choices,
    conduct_scores_by_year,
    CONDUCT_DELIVERY_CHOICES,
)
from core import offcampus
from students.models import (
    Student, HealthInsuranceCard, Hospital, VnProvince, VnWard, VnEthnicity,
    StudentContactPoint, StudentIdentityDocument, StudentAddress,
)
from .authentication import IsHubAuthenticated
from .tokens import HubRefreshToken
from .serializers import (
    StudentSerializer,
    HealthInsuranceCardSerializer,
    ConfirmationRequestSerializer,
    ConfirmationRequestDetailSerializer,
    RequestCommentSerializer,
    InsuranceRegistrationSerializer,
)
from core.models import HealthInsuranceRegistration, HealthInsuranceConfig, CccdScan
from core.cccd import parse_cccd_qr


logger = logging.getLogger(__name__)


def feature_flags() -> dict:
    """Cờ bật/tắt tính năng — xem settings.FEATURE_*. Mặc định tắt trên production."""
    return {
        "document_requests": settings.FEATURE_DOCUMENT_REQUESTS,
        "health_check": settings.FEATURE_HEALTH_CHECK,
        "tuition_waiver": settings.FEATURE_TUITION_WAIVER,
        "support_tickets": settings.FEATURE_SUPPORT_TICKETS,
        "personal_info": settings.FEATURE_PERSONAL_INFO,
        "diploma": settings.FEATURE_DIPLOMA,
        "direct_submissions": settings.FEATURE_DIRECT_SUBMISSIONS,
        "offcampus": settings.FEATURE_OFFCAMPUS,
        "volunteer_events": settings.FEATURE_VOLUNTEER_EVENTS,
        "civic_activities": settings.FEATURE_CIVIC_ACTIVITIES,
        # Không phải cờ FEATURE_* bật/tắt bằng tay: tự suy ra từ việc đã cấu hình
        # app registration hay chưa, để không bao giờ hiện nút dẫn tới endpoint chết.
        "microsoft_login": settings.MS_LOGIN_ENABLED,
    }


def ethnicity_name(raw) -> str:
    """`students.ethnicity` lưu dạng `NN_tên` (`01_Kinh`), còn form chọn theo TÊN
    trong danh mục `vn_ethnicities`. Trả về tên chuẩn của danh mục để hai bên
    khớp nhau.

    Tra theo TÊN trước, mã chỉ là phương án dự phòng: đã từng có dòng mang mã
    sai (`55_Người nước ngoài` trong khi 55 là "Ca dong"), tra theo mã sẽ đổi
    nhầm dân tộc của sinh viên.
    """
    if not raw:
        return ""
    code, _, name = str(raw).partition("_")
    if name:
        hit = (VnEthnicity.objects
               .filter(name=name, is_active=True)
               .values_list("name", flat=True).first())
        if hit:
            return hit
    if code.isdigit():
        hit = (VnEthnicity.objects
               .filter(code=code, is_active=True)
               .values_list("name", flat=True).first())
        if hit:
            return hit
    return name or str(raw)


def hospital_names(cards) -> dict:
    """Map {hospital_code: name} cho một nhóm thẻ BHYT — MỘT truy vấn, tránh N+1.

    `hospital_code` không có FK sang `hospitals`; mã lạ đơn giản là không có mặt
    trong map và frontend hiển thị mã thô.
    """
    codes = {c.hospital_code for c in cards if c and c.hospital_code}
    if not codes:
        return {}
    return dict(Hospital.objects.filter(code__in=codes).values_list("code", "name"))


class DocumentRequestsRequiredMixin:
    """Trả 404 cho mọi method khi FEATURE_DOCUMENT_REQUESTS tắt.

    Đặt ở `initial()` nên chạy sau xác thực và áp cho cả GET lẫn POST — tính năng
    bị ẩn thì endpoint phải biến mất, không chỉ ẩn nút ở giao diện.
    """

    def initial(self, request, *args, **kwargs):
        if not settings.FEATURE_DOCUMENT_REQUESTS:
            raise NotFound("Chức năng yêu cầu giấy tờ đang tạm ngưng.")
        super().initial(request, *args, **kwargs)


def issue_session(student, *, ip: str, channel: str) -> Response:
    """Ghi nhận lần đăng nhập rồi cấp cặp token — dùng chung cho LDAP và Microsoft.

    `ldap_uid` luôn là MSSV HIỆN TẠI, kể cả khi vào bằng mã cũ qua email Microsoft.
    Nhờ vậy `hub_students` và các bản ghi tra theo uid không bị tách đôi khi sinh
    viên đổi mã.
    """
    uid = student.current_student_code
    bhyt_only = is_bhyt_only(student)

    HubStudent.record_login(student_code=uid, student_id=student.pk, channel=channel)

    token = HubRefreshToken.for_student(
        ldap_uid=uid,
        student_id=student.pk,
        student_code=uid,
        full_name=student.full_name,
        bhyt_only=bhyt_only,
    )

    logger.info(
        "LOGIN_SUCCESS     | uid=%-20s | student_id=%-6s | qua=%-9s | ip=%s",
        uid, student.pk, channel, ip,
    )

    return Response({
        "access": str(token.access_token),
        "refresh": str(token),
        "student_session": {
            "ldap_uid": uid,
            "student_id": student.pk,
            "student_code": uid,
            "full_name": student.full_name,
            "bhyt_only": bhyt_only,
        },
    })


def _get_ip(request) -> str:
    return (
        request.META.get("HTTP_X_FORWARDED_FOR", request.META.get("REMOTE_ADDR", "-"))
        .split(",")[0]
        .strip()
    )


def _get_str(data, key) -> str:
    """Lấy field dạng chuỗi an toàn từ request.data.

    Client JSON có thể gửi list/dict/bool cho một field → `.strip()` sẽ ném
    AttributeError (không phải ValueError) và biến thành HTTP 500. Hàm này chuẩn
    hóa: chuỗi → strip; số → str(số); mọi kiểu khác (list/dict/bool/None) → ''.
    """
    v = data.get(key)
    if isinstance(v, str):
        return v.strip()
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return str(v)
    return ""


def _get_codes(data):
    """Danh sách mã năm học bảng điểm rèn luyện: `semester_codes` (mảng JSON) hoặc chuỗi cách
    nhau bằng dấu phẩy; lùi về `semester_code` của client cũ. Phần tử lạ bị bỏ."""
    raw = data.get("semester_codes")
    if raw is None:
        raw = data.get("semester_code")
    if isinstance(raw, str):
        raw = raw.split(",")
    if not isinstance(raw, (list, tuple)):
        return []
    return [v.strip() for v in raw if isinstance(v, str) and v.strip()][:20]


# ── GET /api/health/ ─────────────────────────────────────────────────────────
# Endpoint cho systemd / Nginx / Cloudflare / uptime monitor. Không cần auth.
# Kiểm tra kết nối DB → trả 200 nếu khoẻ, 503 nếu DB lỗi.

class HealthView(APIView):
    authentication_classes = []
    permission_classes = []

    def get(self, request):
        db_ok = True
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
                cursor.fetchone()
        except Exception as exc:  # noqa: BLE001 — health check phải nuốt mọi lỗi DB
            db_ok = False
            logger.error("HEALTH_DB_FAIL    | %s: %s", type(exc).__name__, exc)

        return Response(
            {
                "status": "ok" if db_ok else "degraded",
                "environment": settings.DJANGO_ENV,
                "database": db_ok,
            },
            status=status.HTTP_200_OK if db_ok else status.HTTP_503_SERVICE_UNAVAILABLE,
        )


# ── GET /api/features/ ───────────────────────────────────────────────────────
# Cờ tính năng cho frontend (ẩn menu/nút tương ứng). Không cần auth: frontend
# phải biết cờ TRƯỚC cả màn đăng nhập, và nội dung chỉ là true/false, không lộ
# dữ liệu gì. Backend vẫn tự chặn endpoint riêng — đây chỉ để giao diện khớp.

class FeaturesView(APIView):
    authentication_classes = []
    permission_classes = []

    def get(self, request):
        return Response(feature_flags())


# ── POST /api/auth/login/ ────────────────────────────────────────────────────

class LoginView(APIView):
    authentication_classes = []
    permission_classes = []
    # Rate-limit đăng nhập tạm TẮT theo yêu cầu — mở lại chỉ cần bỏ comment dòng dưới
    # (ngưỡng cấu hình sẵn ở settings.DEFAULT_THROTTLE_RATES["login"]).
    # throttle_scope = "login"   # giới hạn số lần thử đăng nhập/IP (chống brute-force)

    def post(self, request):
        uid = request.data.get("uid", "").strip()
        password = request.data.get("password", "")
        ip = _get_ip(request)

        if not uid or not password:
            return Response(
                {"detail": "Vui lòng nhập MSSV và mật khẩu."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        logger.info("LOGIN_ATTEMPT     | uid=%-20s | ip=%s", uid, ip)

        # KHÔNG thêm nhánh bỏ qua verify_ldap() cho môi trường dev. Từng có một
        # nhánh như vậy gắn với settings.DEBUG; mà DEBUG lại tự bật khi thiếu
        # DJANGO_ENV trong .env, nên toàn bộ an toàn treo vào một dòng cấu hình:
        # đặt sai là đăng nhập được bằng MSSV bất kỳ, không cần mật khẩu.
        if verify_ldap(uid, password) is None:
            logger.warning("LOGIN_FAIL        | uid=%-20s | ip=%s", uid, ip)
            return Response(
                {"detail": "Tài khoản hoặc mật khẩu không đúng."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        # Mật khẩu đúng nhưng chưa chắc được vào — xem core/login_policy.py.
        decision = check_login(uid)
        if not decision.allowed:
            logger.warning(
                "LOGIN_DENIED      | uid=%-20s | reason=%-18s | ip=%s",
                uid, decision.reason, ip,
            )
            return Response(
                {"detail": decision.message},
                status=status.HTTP_403_FORBIDDEN,
            )

        return issue_session(decision.student, ip=ip, channel=HubStudent.CHANNEL_LDAP)


# ── Đăng nhập bằng tài khoản Microsoft ───────────────────────────────────────

class MicrosoftLoginRequiredMixin:
    """404 khi chưa cấu hình app registration — endpoint biến mất thay vì lỗi 500."""

    def initial(self, request, *args, **kwargs):
        if not settings.MS_LOGIN_ENABLED:
            raise NotFound("Đăng nhập bằng tài khoản Microsoft chưa được bật.")
        super().initial(request, *args, **kwargs)


class MicrosoftStartView(MicrosoftLoginRequiredMixin, APIView):
    """GET /api/auth/microsoft/start/ — trả URL để frontend chuyển hướng sang Microsoft.

    Trả URL thay vì tự 302: frontend gọi bằng fetch nên redirect sẽ bị chính fetch
    nuốt mất, phải để trình duyệt tự đi bằng `window.location`.
    """

    authentication_classes = []
    permission_classes = []

    def get(self, request):
        # Tên miền khác cùng app (graduation.iuoss.com) quay về chính nó nếu đã khai ở Azure.
        redirect_uri = microsoft_auth.redirect_uri_for_host(request.get_host())
        return Response({"authorize_url": microsoft_auth.build_authorize_url(redirect_uri)})


class MicrosoftCallbackView(MicrosoftLoginRequiredMixin, APIView):
    """POST /api/auth/microsoft/callback/ — đổi `code` lấy phiên của Hub.

    Trang callback bên Next.js chỉ chuyển tiếp `code` + `state`; toàn bộ việc đổi
    token với Microsoft xảy ra ở đây, nơi giữ client secret.
    """

    authentication_classes = []
    permission_classes = []

    def post(self, request):
        ip = _get_ip(request)
        code = (request.data.get("code") or "").strip()
        state = (request.data.get("state") or "").strip()

        if not code or not state:
            return Response(
                {"detail": "Thiếu thông tin trả về từ Microsoft. Vui lòng đăng nhập lại."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            claims = microsoft_auth.exchange_code(code, state)
            uid = microsoft_auth.extract_student_code(claims)
        except microsoft_auth.MicrosoftAuthError as exc:
            logger.warning("MS_LOGIN_FAIL     | %s | ip=%s", exc, ip)
            return Response({"detail": str(exc)}, status=status.HTTP_401_UNAUTHORIZED)

        logger.info("MS_LOGIN_ATTEMPT  | uid=%-20s | oid=%s | ip=%s",
                    uid, claims.get("oid"), ip)

        # follow_old_code=True: email do trường cấp, sinh viên không sửa được mã
        # trong đó — xem giải thích ở core/login_policy.py.
        decision = check_login(uid, follow_old_code=True)
        if not decision.allowed:
            logger.warning(
                "LOGIN_DENIED      | uid=%-20s | reason=%-18s | qua=Microsoft | ip=%s",
                uid, decision.reason, ip,
            )
            return Response({"detail": decision.message},
                            status=status.HTTP_403_FORBIDDEN)

        if decision.remapped_from:
            logger.info(
                "MS_CODE_REMAPPED  | email=%-20s -> MSSV hien tai=%s",
                decision.remapped_from, decision.student.current_student_code,
            )

        return issue_session(decision.student, ip=ip, channel=HubStudent.CHANNEL_MICROSOFT)


# ── POST /api/auth/token/refresh/ ────────────────────────────────────────────

class HubTokenRefreshView(APIView):
    """Gia hạn phiên bằng refresh token, có xét LẠI điều kiện vào cổng.

    KHÔNG dùng `TokenRefreshView` của SimpleJWT: serializer của nó tra
    `get_user_model().objects.get(id=<claim>)`, mà Hub đặt `USER_ID_CLAIM` là
    `ldap_uid` (MSSV) và không dùng django.contrib.auth — nên endpoint cũ ném
    `ValueError: Field 'id' expected a number` với MỌI refresh token hợp lệ.
    Ở đây tự dựng lại cặp token từ hồ sơ sinh viên hiện tại.

    Xét lại điều kiện là bắt buộc: refresh token sống 7 ngày, nếu chỉ chặn ở màn
    đăng nhập thì sinh viên vừa bị đổi trạng thái vẫn dùng tiếp được gần một tuần.
    """

    authentication_classes = []
    permission_classes = []

    def post(self, request):
        expired = Response(
            {"detail": "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."},
            status=status.HTTP_401_UNAUTHORIZED,
        )

        try:
            uid = RefreshToken(request.data.get("refresh") or "").payload.get("ldap_uid")
        except TokenError:
            return expired
        if not uid:
            return expired

        decision = check_login(uid)
        if not decision.allowed:
            logger.warning(
                "REFRESH_DENIED    | uid=%-20s | reason=%-18s | ip=%s",
                uid, decision.reason, _get_ip(request),
            )
            return Response(
                {"detail": decision.message},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Dựng lại từ hồ sơ hiện tại → tên/mã đổi thì phiên mới cũng cập nhật theo.
        student = decision.student
        token = HubRefreshToken.for_student(
            ldap_uid=uid,
            student_id=student.pk,
            student_code=student.current_student_code,
            full_name=student.full_name,
            bhyt_only=is_bhyt_only(student),
        )
        return Response({"access": str(token.access_token), "refresh": str(token)})


# ── POST /api/auth/logout/ ───────────────────────────────────────────────────

class LogoutView(APIView):
    permission_classes = [IsHubAuthenticated]

    def post(self, request):
        logger.info(
            "LOGOUT            | uid=%-20s | ip=%s",
            request.user.ldap_uid,
            _get_ip(request),
        )
        return Response({"detail": "Đăng xuất thành công."})


# ── GET /api/dashboard/ ──────────────────────────────────────────────────────

class DashboardView(APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        student_id = request.user.student_id
        ldap_uid = request.user.ldap_uid

        student = None
        health_insurance = None

        if student_id:
            student = (
                Student.objects
                .select_related(
                    "current_department",
                    "current_degree_level",
                    "current_status",
                )
                .filter(pk=student_id)
                .first()
            )
            if student:
                health_insurance = (
                    HealthInsuranceCard.objects
                    .select_related("registration_type")
                    .filter(student=student)
                    .order_by("-id")
                    .first()
                )

        confirmation_requests = (
            list(ConfirmationRequest.objects.filter(ldap_uid=ldap_uid)
                 .prefetch_related(_visible_comments())[:10])
            if settings.FEATURE_DOCUMENT_REQUESTS else []
        )

        return Response({
            "student": StudentSerializer(student).data if student else None,
            "health_insurance": (
                HealthInsuranceCardSerializer(
                    health_insurance,
                    context={"hospital_names": hospital_names([health_insurance])},
                ).data
                if health_insurance else None
            ),
            "confirmation_requests": ConfirmationRequestSerializer(
                confirmation_requests, many=True
            ).data,
            "features": feature_flags(),
        })


# ── Cấu hình các đợt đăng ký BHYT ───────────────────────────────────────────

_PERIOD_NUMBER = {"MAIN": 1, "Q2": 2, "Q3": 3, "Q4": 4}
_PERIOD_SEQUENCE = ("MAIN", "Q2", "Q3", "Q4")


def _blocking_insurance_registration(student_id: int, year: int, period: str):
    """Đơn cùng năm ở đợt hiện tại hoặc sớm hơn đã bao phủ các đợt sau."""
    try:
        period_index = _PERIOD_SEQUENCE.index(period)
    except ValueError:
        return None
    return (
        HealthInsuranceRegistration.objects
        .filter(
            student_id=student_id,
            registration_year=year,
            registration_period__in=_PERIOD_SEQUENCE[:period_index + 1],
        )
        .order_by("created_at", "id")
        .first()
    )


def _already_covered_error(registration) -> str:
    period_number = _PERIOD_NUMBER.get(registration.registration_period)
    period_label = f"đợt {period_number}" if period_number else "một đợt trước"
    return (
        f"Bạn đã đăng ký BHYT {period_label} năm {registration.registration_year}. "
        "Đợt đăng ký sau chỉ dành cho sinh viên chưa đăng ký ở các đợt trước."
    )


def _coverage_dates(period: str, year: int):
    """Khoảng sử dụng: đầu quý của đợt đến hết năm hưởng BHYT."""
    from datetime import date

    start_month = {"MAIN": 1, "Q2": 4, "Q3": 7, "Q4": 10}[period]
    return date(year, start_month, 1), date(year, 12, 31)


def _insurance_config_status(cfg, now=None, student=None):
    now = now or timezone.now()
    if now > closes_at(cfg, student):
        return "expired"
    if now < cfg.registration_opens_at:
        return "upcoming"
    # Nằm trong lịch nhưng staff chưa bật thì vẫn hiện là "Chưa mở"; chỉ cờ
    # active + đúng thời gian mới cho phép vào form và nộp đơn.
    return "open" if cfg.is_active else "upcoming"


def _insurance_config_error(cfg, student=None):
    if cfg is None:
        return "Đợt đăng ký không tồn tại hoặc chưa được cấu hình."
    if not cfg.is_active:
        return "Đợt đăng ký hiện đang tắt."
    now = timezone.now()
    if now < cfg.registration_opens_at:
        return "Đợt đăng ký chưa mở."
    if now > closes_at(cfg, student):
        return "Đợt đăng ký đã kết thúc."
    return ""


def hospital_lookup_url(own=None):
    """Link "tra cứu bệnh viện" cho form. Ưu tiên link của chính đợt; trống (đợt đổi nơi KCB
    chưa nhập, snapshot đơn cũ…) thì lấy link của đợt đăng ký BHYT đang bật / sửa gần nhất."""
    own = (own or "").strip()
    if own:
        return own
    cfg = (HealthInsuranceConfig.objects.exclude(hospital_lookup_url__isnull=True)
           .exclude(hospital_lookup_url="").order_by("-is_active", "-updated_at", "-id").first())
    return cfg.hospital_lookup_url.strip() if cfg else ""


def _insurance_config_payload(cfg, *, include_payment, student=None):
    coverage_start, coverage_end = _coverage_dates(
        cfg.registration_period, cfg.registration_year,
    )
    payload = {
        "id": cfg.registration_period.lower(),
        "registration_period": cfg.registration_period,
        "registration_year": cfg.registration_year,
        "name": f"Đợt {_PERIOD_NUMBER[cfg.registration_period]} năm {cfg.registration_year}",
        "start_date": cfg.registration_opens_at.isoformat(),
        "end_date": closes_at(cfg, student).isoformat(),
        "coverage_start": coverage_start.isoformat(),
        "coverage_end": coverage_end.isoformat(),
        "status": _insurance_config_status(cfg, student=student),
        "is_active": cfg.is_active,
        "hospital_lookup_url": hospital_lookup_url(cfg.hospital_lookup_url),
        "freshman_warning": (
            cfg.freshman_warning or ""
            if student and student.academic_entry_year == timezone.localdate().year
            else ""
        ),
    }
    if include_payment:
        account = cfg.bank_account
        payload.update({
            "description": cfg.description or "",
            "bank_name": account.bank_name if account else cfg.bank_name,
            "bank_bin": account.bank_bin if account else (cfg.bank_bin or ""),
            "bank_account_number": account.account_number if account else cfg.bank_account_number,
            "bank_account_name": account.account_name if account else cfg.bank_account_name,
            "insurance_fee": cfg.insurance_fee,
        })
    return payload


# ── GET /api/health-insurance/ ───────────────────────────────────────────────
# Trang BHYT riêng: thẻ đang dùng + lịch sử các thẻ cũ.

class HealthInsuranceView(APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        student_id = request.user.student_id
        student = Student.objects.filter(pk=student_id).first() if student_id else None
        periods = [
            _insurance_config_payload(cfg, include_payment=False, student=student)
            for cfg in HealthInsuranceConfig.objects.select_related("bank_account").all()
        ]
        if not student_id:
            return Response({
                "is_eligible": False, "current": None, "history": [], "registrations": [],
                "external_declarations": [],
                "hospital_change": {"config": None, "has_source": False, "requests": []},
                "periods": periods,
            })

        cards = list(
            HealthInsuranceCard.objects
            .filter(student_id=student_id)
            .select_related("registration_type")
            .order_by("-id")
        )
        # Staff chọn thẻ ưu tiên bằng is_current; ngày tạo và hạn thẻ không được
        # tự ý thay quyết định đó.
        current = next((card for card in cards if card.is_current), None)
        # Dữ liệu lịch sử có nhiều dòng cũ chưa được gắn is_current. Nếu sinh viên
        # chỉ có đúng một record thì chính record đó là thông tin duy nhất có thể
        # hiển thị, kể cả khi thiếu mã thẻ/BHXH/KCB hoặc chỉ ghi nhận diện tham gia.
        if current is None and len(cards) == 1:
            current = cards[0]
        # Danh sách này cố ý giữ TẤT CẢ thẻ, kể cả thẻ đang được ưu tiên ở trên.
        # is_current chỉ điều khiển ô nổi bật, không làm mất một dòng lịch sử.
        history = cards

        regs = (
            HealthInsuranceRegistration.objects
            .filter(student_id=student_id)
            .defer("change_log", "config_snapshot", "cccd_image", "cccd_image_back", "bhyt_image", "payment_receipt_image")
            .order_by("-created_at")
        )
        reg_data = [{
            "id": r.id,
            "registration_year": r.registration_year,
            "registration_period": r.registration_period,
            "created_at": r.created_at,
            "status": normalized(r.status),
            "row_version": r.row_version,
            "rejection_reason_code": r.rejection_reason_code,
            "rejection_reason": r.rejection_reason,
        } for r in regs]
        external_rows = list(ExternalInsuranceDeclaration.objects.filter(
            student_id=student_id
        ).defer("snapshot", "images", "intake_snapshot").order_by("-created_at"))
        external_hospitals = dict(Hospital.objects.filter(
            code__in={row.hospital_code for row in external_rows if row.hospital_code}
        ).values_list("code", "name"))
        external_data = [{
            "id": row.id,
            "medical_insurance_code": row.medical_insurance_code,
            "social_insurance_code": row.social_insurance_code,
            "hospital_code": row.hospital_code,
            "hospital_name": external_hospitals.get(row.hospital_code),
            "valid_from": row.valid_from,
            "valid_until": row.valid_until,
            "registration_year": row.registration_year,
            "status": row.status,
            "review_note": row.review_note,
            "created_at": row.created_at,
            "reviewed_at": row.reviewed_at,

        } for row in external_rows]
        from core.hospital_change_models import HospitalChangeRequest
        from .hospital_change_views import active_config as change_config, config_payload, has_change_source
        change_rows = list(HospitalChangeRequest.objects.filter(student_id=student_id)
                           .defer("snapshot", "images", "intake_snapshot").order_by("-created_at"))
        change_hospitals = dict(Hospital.objects.filter(
            code__in={code for row in change_rows for code in (row.hospital_code, row.old_hospital_code) if code}
        ).values_list("code", "name"))
        open_change = change_config()
        hospital_change = {
            "config": config_payload(open_change) if open_change else None,
            # Chỉ thẻ đã mua tại trường (đơn Phát hành / thẻ ĐHQT còn hạn) mới đổi được nơi KCB.
            "has_source": has_change_source(student),
            "requests": [{
                "id": row.id,
                "old_hospital_code": row.old_hospital_code,
                "old_hospital_name": change_hospitals.get(row.old_hospital_code),
                "hospital_code": row.hospital_code,
                "hospital_name": change_hospitals.get(row.hospital_code),
                "intake_year": row.intake_year,
                "intake_period": row.intake_period,
                "status": row.status,
                "review_note": row.review_note,
                "created_at": row.created_at,
                "reviewed_at": row.reviewed_at,
            } for row in change_rows],
        }

        # Đợt 1 (MAIN) đăng ký BHYT cho năm kế tiếp nên mọi sinh viên đều
        # được đăng ký, bất kể thẻ hiện tại còn hạn bao lâu. Điều kiện thẻ
        # không được còn hạn quá 60 ngày chỉ áp dụng cho các đợt 2, 3, 4.
        is_main_period_open = any(
            period["registration_period"] == "MAIN" and period["status"] == "open"
            for period in periods
        )
        is_eligible = is_main_period_open or not (
            current
            and current.valid_until
            and (current.valid_until - timezone.localdate()).days > 60
        )

        ctx = {"hospital_names": hospital_names(cards)}
        return Response({
            "is_eligible": is_eligible,
            "current": HealthInsuranceCardSerializer(current, context=ctx).data if current else None,
            "history": HealthInsuranceCardSerializer(history, many=True, context=ctx).data,
            "registrations": reg_data,
            "external_declarations": external_data,
            "hospital_change": hospital_change,
            "periods": periods,
        })


# ── GET /api/hospitals/ ─────────────────────────────────────────────────────
# Danh mục cơ sở KCB để chọn trong form đăng ký BHYT.

# Đủ cho tỉnh đông nhất (Hà Nội 697 cơ sở) mà vẫn chặn được request quét cả
# bảng 11.843 dòng khi không chọn tỉnh.
HOSPITAL_PAGE_SIZE = 1000


class HospitalListView(APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        province_code = request.GET.get("province", "").strip()
        search = request.GET.get("q", "").strip()

        qs = Hospital.objects.filter(is_active=True)
        if province_code:
            qs = qs.filter(province_code=province_code)
        if search:
            qs = qs.filter(name__icontains=search)

        # Xếp theo TÊN, không theo mã. Meta ordering của model là
        # (province_code, code); với TP.HCM sau sáp nhập 2025 thì 271 cơ sở mang
        # mã 74xxx/77xxx đứng trước toàn bộ 376 cơ sở mã 79xxx — người dùng mở
        # danh sách ra chỉ thấy Bình Dương. Xếp theo tên cũng là điều kiện để
        # type-ahead của thẻ <select> dùng được.
        qs = qs.order_by("name", "code")
        return Response(list(qs.values("code", "name")[:HOSPITAL_PAGE_SIZE]))


class EthnicityListView(APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        qs = VnEthnicity.objects.filter(is_active=True).values("code", "name")
        return Response(list(qs))


# ── GET + POST /api/health-insurance/registrations/ ──────────────────────────
# GET  : dữ liệu điền sẵn form + cấu hình chuyển khoản.
# POST : sinh viên gửi đơn đăng ký BHYT (multipart, có ảnh).

class InsuranceRegistrationView(APIView):
    permission_classes = [IsHubAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def get_throttles(self):
        # Chỉ giới hạn thao tác TẠO; GET form không giới hạn.
        if self.request.method == "POST":
            self.throttle_scope = "create_request"
            return super().get_throttles()
        return []

    def _student(self, request):
        if not request.user.student_id:
            return None
        return Student.objects.filter(pk=request.user.student_id).first()

    def _snapshot(self, student) -> dict:
        """Ảnh chụp hồ sơ gốc — dùng CHUNG cho prefill (GET) và change_log (POST).

        Một đường đọc duy nhất; tách làm hai là change_log báo thay đổi giả.
        """
        phone_row = StudentContactPoint.objects.filter(
            student_id=student.id,
            contact_type=StudentContactPoint.TYPE_MOBILE_PHONE,
            is_current=True,
        ).first()
        # Nhiều dòng is_current thì id lớn thắng — cùng cách chọn với
        # documents.get_current_cccd_row / profile_changes._cccd_row.
        cccd_row = StudentIdentityDocument.objects.filter(
            student_id=student.id,
            document_type=StudentIdentityDocument.TYPE_CCCD,
            is_current=True,
        ).order_by("-id").first()
        addresses = {a.address_type: a for a in student.addresses.filter(is_current=True)}
        # Ưu tiên bản thường trú đã chuẩn hóa 2025; chưa có thì lùi về bản cũ.
        # Thứ tự do address_service.PERMANENT_TYPES giữ — đừng chép tay lại.
        perm = address_service.pick_permanent(addresses)
        card = student.health_insurance_cards.filter(is_current=True).first()

        return {
            "full_name": student.full_name or "",
            "student_code": student.current_student_code or "",
            "gender": student.sex or "",
            "dob": student.date_of_birth.strftime("%Y-%m-%d") if student.date_of_birth else "",
            "ethnicity": ethnicity_name(student.ethnicity),
            "phone_number": phone_row.contact_value if phone_row else "",
            "citizen_id": cccd_row.document_number if cccd_row else "",
            "social_insurance_number": card.social_insurance_code if card else "",
            "permanent_province": (perm.province_code or "") if perm else "",
            "permanent_ward": (perm.ward_code or "") if perm else "",
            "permanent_street": (perm.full_address or "") if perm else "",
        }

    def get(self, request):
        student = self._student(request)
        if not student:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        period = request.query_params.get("period", "").strip().upper()
        cfg = HealthInsuranceConfig.objects.select_related("bank_account").filter(
            registration_period=period,
        ).first()
        error = _insurance_config_error(cfg, student)
        if error:
            return Response({"detail": error}, status=status.HTTP_409_CONFLICT)
        blocking_registration = _blocking_insurance_registration(
            student.id, cfg.registration_year, cfg.registration_period,
        )
        if blocking_registration:
            return Response(
                {"detail": _already_covered_error(blocking_registration)},
                status=status.HTTP_409_CONFLICT,
            )
        return Response({
            "prefill": self._snapshot(student),
            "config": _insurance_config_payload(cfg, include_payment=True, student=student),
        })

    @submission
    def post(self, request):
        student = self._student(request)
        if not student:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        serializer = InsuranceRegistrationSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        data = serializer.validated_data

        cfg = HealthInsuranceConfig.objects.select_related("bank_account").filter(
            registration_period=data["registration_period"],
        ).first()
        config_error = _insurance_config_error(cfg, student)
        if config_error:
            return Response({"detail": config_error}, status=status.HTTP_409_CONFLICT)
        if data["registration_year"] != cfg.registration_year:
            return Response(
                {"detail": "Năm đăng ký không khớp với đợt đang mở."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Đơn ở đợt trước đã có thời hạn bao phủ các đợt bổ sung sau. Kiểm tra
        # này nằm trong transaction đã khóa student để không thể lách bằng API
        # hoặc hai request đồng thời.
        blocking_registration = _blocking_insurance_registration(
            student.id, data["registration_year"], data["registration_period"],
        )
        if blocking_registration:
            return Response(
                {"detail": _already_covered_error(blocking_registration)},
                status=status.HTTP_409_CONFLICT,
            )

        # change_log chỉ là NHẬT KÝ chênh lệch so với hồ sơ gốc — không tự ghi
        # đè hồ sơ. Nhân viên đối chiếu khi duyệt.
        old = self._snapshot(student)
        change_log = {}
        for field in ("full_name", "gender", "dob", "ethnicity", "phone_number",
                      "citizen_id", "social_insurance_number"):
            new_value = str(data.get(field) or "")
            if new_value and new_value != old[field]:
                change_log[field] = {"from": old[field], "to": new_value}

        new_perm = {
            "province": data.get("permanent_province", ""),
            "ward": data.get("permanent_ward", ""),
            "street": data.get("permanent_street", ""),
        }
        old_perm = {
            "province": old["permanent_province"],
            "ward": old["permanent_ward"],
            "street": old["permanent_street"],
        }
        if new_perm != old_perm:
            change_log["permanent_address"] = {"from": old_perm, "to": new_perm}

        reg = HealthInsuranceRegistration(
            student_id=student.id,
            registration_year=data["registration_year"],
            registration_period=data["registration_period"],
            
            # --- LƯU THÔNG TIN SINH VIÊN KHAI BÁO ---
            full_name=data.get("full_name"),
            student_code=data.get("student_code"),
            gender=data.get("gender"),
            dob=data.get("dob") or None,
            ethnicity=data.get("ethnicity"),
            phone_number=data.get("phone_number"),
            citizen_id=data.get("citizen_id"),
            social_insurance_number=data.get("social_insurance_number"),
            
            permanent_province=data.get("permanent_province"),
            permanent_ward=data.get("permanent_ward"),
            permanent_street=data.get("permanent_street"),
            # ----------------------------------------
            
            hospital_code=data["hospital_code"],
            note=(data.get("note") or "").strip() or None,
            change_log=change_log, # Giữ lại change_log để tiện xem chênh lệch
            config_snapshot=_insurance_config_payload(cfg, include_payment=True, student=student),
            status="iu_processing",
            fee_amount_vnd=integer(cfg.insurance_fee),
            workflow_version=2,
        )
        # CCCD + thẻ BHYT là ảnh profile: lưu vào kho student_images, cột của đơn ghi CÙNG
        # storage_key làm bản ghi lúc nộp (Dashboard đọc cột này). Biên lai gắn với đơn
        # này nên vẫn lưu riêng như trước.
        for field, kind in student_images.REGISTRATION_IMAGE_KINDS.items():
            upload = data.get(field)
            if not upload:
                continue
            image = student_images.save_image(
                student, kind, student_images.SELF, inspect_upload(upload),
                original_filename=upload.name, source=student_images.SOURCE_BHYT_REGISTRATION,
                written=request.insurance_written_files)
            setattr(reg, field, image.storage_key)
        reg.payment_receipt_image = data["payment_receipt_image"]
        # Save files explicitly so a later DB failure can clean up only new writes.
        from pathlib import Path
        file = reg.payment_receipt_image
        if file and not file._committed:
            ext = inspect_upload(file.file)[1]
            file.save(f"attachment.{ext}", file.file, save=False)
            request.insurance_written_files.append(Path(file.path))
        reg.save()
        append_event(reg, 'SUBMITTED', source='Hub', actor_id=student.pk,
            old=None, new='iu_processing', key=request.data.get('request_key'),
            payload={'request_digest': request.insurance_request_digest})

        # Dữ liệu QR trên thẻ đi vào bảng dùng chung, không nằm trong đơn.
        # Đọc được thì lưu, không đọc được thì thôi — không chặn nộp đơn.
        scanned = parse_cccd_qr(data.get("cccd_qr_raw"))
        if scanned:
            CccdScan.objects.create(
                student_id=student.id,
                source=CccdScan.SOURCE_BHYT_REGISTRATION,
                source_ref_id=reg.id,
                raw_payload=str(data.get("cccd_qr_raw"))[:512],
                **scanned,
            )
            logger.info(
                "CCCD_SCAN_SAVED   | student=%s | nguon=%s ref=%s",
                student.current_student_code, CccdScan.SOURCE_BHYT_REGISTRATION, reg.id,
            )

        logger.info(
            "BHYT_REG_CREATED  | student=%s | %s %s | changes=%d",
            student.current_student_code, data["registration_period"],
            data["registration_year"], len(change_log),
        )
        return Response({"id": reg.id, "status": "iu_processing"},
                        status=status.HTTP_201_CREATED)


# ── GET + POST /api/requests/ ────────────────────────────────────────────────

class RequestAvailabilityView(DocumentRequestsRequiredMixin, APIView):
    """GET /api/requests/availability/ — loại giấy nào còn lượt trong học kỳ hiện tại.

    Hub KHÔNG ẩn loại giấy hết lượt: chỉ làm mờ + nêu lý do (người dùng chốt 01/10/2026).
    """

    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        types = [t for t, _ in ConfirmationRequest.REQUEST_TYPES] + [
            "thuong_binh", "bank_loan", "english_form", request_quota.CONDUCT_TYPE]
        data = request_quota.availability(request.user.student_id, list(dict.fromkeys(types)))
        # Vay vốn: trạng thái học vụ không khớp giấy ⇒ khoá như hết lượt (cùng khuôn dữ liệu).
        student = (Student.objects.select_related("current_status").filter(pk=request.user.student_id).first()
                   if request.user.student_id else None)
        reason = bankloan_block_reason(student)
        if reason:
            data["types"]["bank_loan"] = {"blocked": True, "reason": reason, "blocking": None}
        return Response(data)


class RequestsView(DocumentRequestsRequiredMixin, APIView):
    permission_classes = [IsHubAuthenticated]

    # Sửa yêu cầu đang "Chờ bổ sung" (RequestDetailView.put) đi chung đường dựng
    # payload với lúc tạo: đặt `editing` là yêu cầu cũ thì `_persist` ghi đè nó.
    editing = None

    @property
    def _ok_status(self):
        return status.HTTP_200_OK if self.editing is not None else status.HTTP_201_CREATED

    def _persist(self, request, **fields):
        if self.editing is None:
            return ConfirmationRequest.objects.create(ldap_uid=request.user.ldap_uid, **fields)
        return request_edit.apply_student_edit(self.editing, request, fields)

    def get_throttles(self):
        # Chỉ giới hạn thao tác TẠO (POST) để chống spam; GET danh sách không giới hạn.
        if self.request.method == "POST":
            self.throttle_scope = "create_request"
            return super().get_throttles()
        return []

    def get(self, request):
        qs = (ConfirmationRequest.objects
              .filter(ldap_uid=request.user.ldap_uid)
              .prefetch_related(_visible_comments()))
        return Response(ConfirmationRequestSerializer(qs, many=True).data)

    def post(self, request):
        """Tạo yêu cầu — chặn theo hạn mức 1 lần / loại giấy / học kỳ (core/request_quota.py),
        trừ bảng điểm rèn luyện (không giới hạn); GXN "Khác" + tiếng Anh tính theo mục đích."""
        request_type = _get_str(request.data, "request_type")
        sid = request.user.student_id
        if not sid:
            return self._create(request, request_type)
        # Khoá theo SV: kiểm hạn mức + tạo yêu cầu là một bước, bấm gửi hai lần không lọt.
        # Bảng điểm rèn luyện không giới hạn số lần (request_quota.UNLIMITED_TYPES).
        with request_quota.student_lock(sid):
            reason = request_quota.check(sid, request_type, _get_str(request.data, "purpose_code"))
            if reason:
                return Response({"detail": reason, "code": "quota_exceeded"}, status=status.HTTP_409_CONFLICT)
            return self._create(request, request_type)

    def _create(self, request, request_type):
        if request_type == "other":
            return self._create_other(request)
        if request_type == "deferment":
            return self._create_deferment(request)
        if request_type == "thuong_binh":
            return self._create_thuongbinh(request)
        if request_type == "bank_loan":
            return self._create_bankloan(request)
        if request_type == "english_form":
            return self._create_english(request)
        if request_type == "conduct_score":
            return self._create_conduct(request)

        purpose = _get_str(request.data, "purpose")
        note = _get_str(request.data, "note")

        valid_types = dict(ConfirmationRequest.REQUEST_TYPES)
        errors = {}
        if not request_type or request_type not in valid_types:
            errors["request_type"] = "Vui lòng chọn loại giấy xác nhận hợp lệ."
        if not purpose:
            errors["purpose"] = "Vui lòng nhập mục đích yêu cầu."
        elif len(purpose) > 255:
            errors["purpose"] = "Mục đích quá dài (tối đa 255 ký tự)."
        if len(note) > 1000:
            errors["note"] = "Ghi chú quá dài (tối đa 1000 ký tự)."
        if errors:
            return Response(errors, status=status.HTTP_400_BAD_REQUEST)

        req = self._persist(request,
            student_id=request.user.student_id or 0,
            request_type=request_type,
            purpose=purpose,
            note=note or None,
        )

        logger.info(
            "CONFIRMATION_REQUEST | uid=%-20s | type=%s | purpose=%s",
            request.user.ldap_uid, request_type, purpose,
        )

        return Response(
            ConfirmationRequestSerializer(req).data,
            status=self._ok_status,
        )

    def _resolve_student(self, request):
        if not request.user.student_id:
            return None
        return (
            Student.objects
            .select_related("current_department", "current_status", "admission_term")
            .filter(pk=request.user.student_id)
            .first()
        )

    def _create_other(self, request):
        """GXN 'Lý do khác' — dựng payload snapshot + ghi nhận SV sửa DOB/CCCD."""
        student = self._resolve_student(request)
        if student is None:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        note = _get_str(request.data, "note")
        if len(note) > 1000:
            return Response(
                {"detail": "Ghi chú quá dài (tối đa 1000 ký tự)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            payload, purpose_label = build_other_payload(
                student,
                purpose_code=_get_str(request.data, "purpose_code"),
                program_name=_get_str(request.data, "program_name"),
                dob=_get_str(request.data, "dob"),
                citizen_id=_get_str(request.data, "citizen_id"),
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        req = self._persist(request,
            student_id=student.pk,
            request_type="other",
            purpose=purpose_label,
            note=note or None,
            payload=payload,
        )

        logger.info(
            "CONFIRMATION_REQUEST | uid=%-20s | type=other | purpose=%s",
            request.user.ldap_uid, purpose_label,
        )

        return Response(
            ConfirmationRequestSerializer(req).data,
            status=self._ok_status,
        )

    def _create_deferment(self, request):
        """GXN hoãn nghĩa vụ quân sự — snapshot + ghi nhận SV sửa DOB/địa chỉ."""
        student = self._resolve_student(request)
        if student is None:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        note = _get_str(request.data, "note")
        if len(note) > 1000:
            return Response({"detail": "Ghi chú quá dài (tối đa 1000 ký tự)."},
                            status=status.HTTP_400_BAD_REQUEST)

        try:
            payload, purpose_label = build_deferment_payload(
                student,
                dob=_get_str(request.data, "dob"),
                province_code=_get_str(request.data, "province_code"),
                ward_code=_get_str(request.data, "ward_code"),
                street=_get_str(request.data, "street"),
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        req = self._persist(request,
            student_id=student.pk,
            request_type="deferment",
            purpose=purpose_label,
            note=note or None,
            payload=payload,
        )
        logger.info(
            "CONFIRMATION_REQUEST | uid=%-20s | type=deferment | purpose=%s",
            request.user.ldap_uid, purpose_label,
        )
        return Response(ConfirmationRequestSerializer(req).data, status=self._ok_status)

    def _create_thuongbinh(self, request):
        """GXN thương binh (ưu đãi giáo dục) — snapshot + CCCD/ngày cấp (nếu chưa có)."""
        student = self._resolve_student(request)
        if student is None:
            return Response({"detail": "Không tìm thấy hồ sơ sinh viên."},
                            status=status.HTTP_400_BAD_REQUEST)

        note = _get_str(request.data, "note")
        if len(note) > 1000:
            return Response({"detail": "Ghi chú quá dài (tối đa 1000 ký tự)."},
                            status=status.HTTP_400_BAD_REQUEST)

        try:
            payload, purpose_label = build_thuongbinh_payload(
                student,
                citizen_id=_get_str(request.data, "citizen_id"),
                citizen_id_issue_date=_get_str(request.data, "citizen_id_issue_date"),
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        req = self._persist(request,
            student_id=student.pk,
            request_type="thuong_binh",
            purpose=purpose_label,
            note=note or None,
            payload=payload,
        )
        logger.info(
            "CONFIRMATION_REQUEST | uid=%-20s | type=thuong_binh | purpose=%s",
            request.user.ldap_uid, purpose_label,
        )
        return Response(ConfirmationRequestSerializer(req).data, status=self._ok_status)

    def _create_bankloan(self, request):
        """GXN vay vốn ngân hàng — snapshot + DOB/CCCD/ngày cấp + mã lớp + số điện thoại (SV nhập)."""
        student = self._resolve_student(request)
        if student is None:
            return Response({"detail": "Không tìm thấy hồ sơ sinh viên."},
                            status=status.HTTP_400_BAD_REQUEST)

        # Đang sửa yêu cầu đã gửi (Chờ bổ sung) ⇒ không chặn: Phòng CTSV quyết trên Dashboard (ô "Khác").
        reason = bankloan_block_reason(student) if self.editing is None else None
        if reason:
            return Response({"detail": reason, "code": "status_not_allowed"}, status=status.HTTP_409_CONFLICT)

        note = _get_str(request.data, "note")
        if len(note) > 1000:
            return Response({"detail": "Ghi chú quá dài (tối đa 1000 ký tự)."},
                            status=status.HTTP_400_BAD_REQUEST)

        try:
            payload, purpose_label = build_bankloan_payload(
                student,
                dob=_get_str(request.data, "dob"),
                citizen_id=_get_str(request.data, "citizen_id"),
                citizen_id_issue_date=_get_str(request.data, "citizen_id_issue_date"),
                class_code=_get_str(request.data, "class_code"),
                phone_number=_get_str(request.data, "phone_number"),
                citizen_id_issue_place=_get_str(request.data, "citizen_id_issue_place"),
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        req = self._persist(request,
            student_id=student.pk,
            request_type="bank_loan",
            purpose=purpose_label,
            note=note or None,
            payload=payload,
        )
        logger.info(
            "CONFIRMATION_REQUEST | uid=%-20s | type=bank_loan | purpose=%s",
            request.user.ldap_uid, purpose_label,
        )
        return Response(ConfirmationRequestSerializer(req).data, status=self._ok_status)

    def _create_english(self, request):
        """GXN tiếng Anh — snapshot (tên không dấu, School/Department…) + DOB + purpose."""
        student = self._resolve_student(request)
        if student is None:
            return Response({"detail": "Không tìm thấy hồ sơ sinh viên."},
                            status=status.HTTP_400_BAD_REQUEST)

        note = _get_str(request.data, "note")
        if len(note) > 1000:
            return Response({"detail": "Ghi chú quá dài (tối đa 1000 ký tự)."},
                            status=status.HTTP_400_BAD_REQUEST)

        try:
            payload, purpose_label = build_english_payload(
                student,
                dob=_get_str(request.data, "dob"),
                purpose_code=_get_str(request.data, "purpose_code"),
                program_name=_get_str(request.data, "program_name"),
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        req = self._persist(request,
            student_id=student.pk,
            request_type="english_form",
            purpose=purpose_label,
            note=note or None,
            payload=payload,
        )
        logger.info(
            "CONFIRMATION_REQUEST | uid=%-20s | type=english_form | purpose=%s",
            request.user.ldap_uid, purpose_label,
        )
        return Response(ConfirmationRequestSerializer(req).data, status=self._ok_status)

    def _create_conduct(self, request):
        """Bảng điểm rèn luyện — học kỳ + ô xin sửa (ngày sinh, CCCD, địa chỉ). Giấy xuất ở hệ thống ngoài."""
        student = self._resolve_student(request)
        if student is None:
            return Response({"detail": "Không tìm thấy hồ sơ sinh viên."},
                            status=status.HTTP_400_BAD_REQUEST)

        note = _get_str(request.data, "note")
        if len(note) > 1000:
            return Response({"detail": "Ghi chú quá dài (tối đa 1000 ký tự)."},
                            status=status.HTTP_400_BAD_REQUEST)

        # Sửa yêu cầu "Chờ bổ sung": giữ nguyên năm học / học kỳ đã xin.
        locked = ((self.editing.payload or {}).get("purpose") if self.editing is not None else None)
        try:
            payload, semester_label = build_conduct_payload(
                student,
                semester_codes=_get_codes(request.data),
                locked_purpose=locked,
                delivery=_get_str(request.data, "delivery"),
                dob=_get_str(request.data, "dob"),
                citizen_id=_get_str(request.data, "citizen_id"),
                citizen_id_issue_date=_get_str(request.data, "citizen_id_issue_date"),
                province_code=_get_str(request.data, "province_code"),
                ward_code=_get_str(request.data, "ward_code"),
                street=_get_str(request.data, "street"),
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        req = self._persist(request,
            student_id=student.pk,
            request_type="conduct_score",
            purpose=semester_label,
            note=note or None,
            payload=payload,
        )
        logger.info(
            "CONFIRMATION_REQUEST | uid=%-20s | type=conduct_score | purpose=%s",
            request.user.ldap_uid, semester_label,
        )
        return Response(ConfirmationRequestSerializer(req).data, status=self._ok_status)


# ── GET /api/requests/other/form/ — prefill cho form 'Lý do khác' ─────────────

def _visible_comments():
    """Prefetch chỉ những lượt sinh viên được thấy.

    Lọc Ở ĐÂY chứ không ở serializer: `comment_count` đếm trên cùng danh sách đã
    prefetch nên đếm và hiển thị không thể lệch nhau.
    """
    return Prefetch("comments", queryset=ConfirmationRequestComment.visible_qs())


class _PreviewCaptured(Exception):
    """Dừng đường tạo yêu cầu đúng ở bước ghi DB — mang theo các cột lẽ ra được lưu."""

    def __init__(self, fields):
        super().__init__("preview")
        self.fields = fields


class RequestPreviewView(RequestsView):
    """POST /api/requests/preview/ — xem trước giấy với thông tin SV vừa nhập, KHÔNG tạo yêu cầu.

    Đi chung TOÀN BỘ đường kiểm tra + dựng payload của `RequestsView` (cùng body như lúc gửi),
    chỉ chặn ở `_persist` ⇒ bản xem trước luôn khớp đúng yêu cầu sẽ gửi. Bỏ qua hạn mức (không
    tốn lượt). Ảnh do Dashboard dựng, đã đóng dấu chìm — core/document_preview.py.
    """

    def get_throttles(self):
        if self.request.method != "POST":
            return []
        self.throttle_scope = "preview_request"
        return super(RequestsView, self).get_throttles()

    def get(self, request):
        return Response({"enabled": document_preview.enabled(),
                         "types": sorted(document_preview.PREVIEW_TYPES)})

    def _persist(self, request, **fields):
        raise _PreviewCaptured(fields)

    def post(self, request):
        request_type = _get_str(request.data, "request_type")
        if request_type not in document_preview.PREVIEW_TYPES:
            return Response({"detail": "Loại giấy này chưa hỗ trợ xem trước."}, status=status.HTTP_400_BAD_REQUEST)
        if not document_preview.enabled():
            return Response({"detail": "Tính năng xem trước chưa được bật."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        try:
            resp = self._create(request, request_type)
        except _PreviewCaptured as cap:
            fields = cap.fields
        else:
            return resp   # lỗi kiểm tra dữ liệu (400) — trả y như lúc gửi thật
        student = self._resolve_student(request)
        viewer = (student.current_student_code if student else "") or request.user.ldap_uid or ""
        try:
            pages = document_preview.render(fields["request_type"], fields.get("student_id"),
                                            fields.get("payload") or {}, viewer)
        except document_preview.PreviewUnavailable as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
        logger.info("DOCUMENT_PREVIEW | uid=%-20s | type=%s | pages=%d", request.user.ldap_uid, request_type, len(pages))
        resp = Response({"pages": pages})
        resp["Cache-Control"] = "no-store"
        return resp


class _OwnRequestMixin(DocumentRequestsRequiredMixin):
    """Lấy yêu cầu THEO CHỦ SỞ HỮU.

    `ldap_uid` lấy từ JWT do server ký, không nhận từ client — nên không có IDOR
    dù endpoint có nhận id trên URL.
    """

    permission_classes = [IsHubAuthenticated]

    def get_own_request(self, request, pk):
        return (ConfirmationRequest.objects
                .filter(pk=pk, ldap_uid=request.user.ldap_uid)
                .prefetch_related(_visible_comments())
                .first())


class RequestSoftCopyView(_OwnRequestMixin, APIView):
    """GET /api/requests/<id>/soft-copy/ — PDF bản mềm do Phòng CTSV gửi.

    Chỉ yêu cầu của CHÍNH sinh viên, và chỉ khi đã gửi (`ConfirmationRequest.visible_soft_copy`).
    File nằm dưới MEDIA_ROOT của Hub (Dashboard ghi vào qua HUB_MEDIA_ROOT). Cần token nên frontend
    tải qua fetch.
    """

    def get(self, request, pk):
        req = self.get_own_request(request, pk)
        data = req.visible_soft_copy if req else None
        if data is None:
            raise NotFound("Không tìm thấy file.")
        path = safe_path(settings.MEDIA_ROOT, data.get("storage_key"))
        if path is None:
            raise NotFound("Không tìm thấy file.")
        response = FileResponse(open(path, "rb"), content_type="application/pdf",
                                filename=data.get("filename") or f"{req.code}.pdf")
        response["X-Content-Type-Options"] = "nosniff"
        response["Cache-Control"] = "private, no-store"
        return response


class RequestDetailView(_OwnRequestMixin, APIView):
    """Chi tiết một yêu cầu của chính sinh viên, kèm toàn bộ dòng trao đổi."""

    def get(self, request, pk):
        req = self.get_own_request(request, pk)
        if req is None:
            raise NotFound("Không tìm thấy yêu cầu này.")
        return Response(ConfirmationRequestDetailSerializer(req).data)

    def put(self, request, pk):
        """SV sửa lại yêu cầu đang "Chờ bổ sung thông tin" — cùng body với lúc tạo."""
        with transaction.atomic():
            req = (ConfirmationRequest.objects.select_for_update()
                   .filter(pk=pk, ldap_uid=request.user.ldap_uid).first())
            if req is None:
                raise NotFound("Không tìm thấy yêu cầu này.")
            if not request_edit.can_student_edit(req):
                return Response(
                    {"detail": "Chỉ sửa được yêu cầu đang ở trạng thái “Chờ bổ sung thông tin”."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            view = RequestsView()
            view.editing = req
            resp = view._create(request, req.request_type)
            if resp.status_code >= 400:
                transaction.set_rollback(True)
                return resp
        logger.info("REQUEST_EDIT | uid=%-20s | req=%s | type=%s",
                    request.user.ldap_uid, req.pk, req.request_type)
        return Response(ConfirmationRequestDetailSerializer(self.get_own_request(request, pk)).data)


class RequestCommentsView(_OwnRequestMixin, APIView):
    """Sinh viên gửi một lượt trao đổi trên yêu cầu của mình."""

    throttle_scope = "create_request"

    MAX_BODY_LEN = 2000

    def post(self, request, pk):
        req = self.get_own_request(request, pk)
        if req is None:
            raise NotFound("Không tìm thấy yêu cầu này.")

        if not req.student_can_comment:
            return Response(
                {"detail": f"Không gửi được trao đổi khi yêu cầu ở trạng thái "
                           f"“{req.get_status_display()}”."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        body = _get_str(request.data, "body")
        if not body:
            return Response({"body": "Vui lòng nhập nội dung trao đổi."},
                            status=status.HTTP_400_BAD_REQUEST)
        if len(body) > self.MAX_BODY_LEN:
            return Response({"body": f"Nội dung quá dài (tối đa {self.MAX_BODY_LEN} ký tự)."},
                            status=status.HTTP_400_BAD_REQUEST)

        comment = ConfirmationRequestComment.objects.create(
            request=req,
            author_role=ConfirmationRequestComment.ROLE_STUDENT,
            author_user_id=None,
            author_name=request.user.full_name or request.user.ldap_uid,
            body=body,
        )

        # SV đã trả lời ⇒ việc quay về phía văn phòng: `awaiting_info` → `pending`
        # (người dùng chốt 01/10/2026 — trước đó về `processing`, khiến SV bị khóa
        # không nhắn tiếp được). Đang `pending` thì giữ nguyên.
        if req.status == ConfirmationRequest.STATUS_AWAITING_INFO:
            req.status = ConfirmationRequest.STATUS_PENDING
            req.save(update_fields=["status", "updated_at"])

        logger.info("REQUEST_COMMENT | uid=%-20s | req=%s | len=%s",
                    request.user.ldap_uid, req.pk, len(body))

        return Response(
            {"comment": RequestCommentSerializer(comment).data,
             "status": req.status,
             "student_can_comment": req.student_can_comment},
            status=status.HTTP_201_CREATED,
        )


class OtherRequestFormView(DocumentRequestsRequiredMixin, APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        student = (
            Student.objects
            .select_related("current_department", "current_status", "admission_term")
            .filter(pk=request.user.student_id)
            .first()
            if request.user.student_id else None
        )
        if student is None:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response({
            "purpose_choices": OTHER_PURPOSE_CHOICES,
            "program_purpose_code": PROGRAM_PURPOSE_CODE,
            "prefill": build_other_prefill(student),
        })


# ── GET /api/requests/deferment/form/ — prefill cho form hoãn NVQS ────────────

class DefermentRequestFormView(DocumentRequestsRequiredMixin, APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        student = (
            Student.objects
            .select_related("current_department", "current_status", "admission_term")
            .filter(pk=request.user.student_id)
            .first()
            if request.user.student_id else None
        )
        if student is None:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response({"prefill": build_deferment_prefill(student)})


# ── GET /api/requests/thuong-binh/form/ — prefill cho form thương binh ────────

class ThuongBinhRequestFormView(DocumentRequestsRequiredMixin, APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        student = (
            Student.objects
            .select_related("current_department", "current_status", "admission_term")
            .filter(pk=request.user.student_id)
            .first()
            if request.user.student_id else None
        )
        if student is None:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response({"prefill": build_thuongbinh_prefill(student)})


# ── GET /api/requests/bank-loan/form/ — prefill cho form vay vốn ──────────────

class BankLoanRequestFormView(DocumentRequestsRequiredMixin, APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        student = (
            Student.objects
            .select_related("current_department", "current_status", "admission_term")
            .filter(pk=request.user.student_id)
            .first()
            if request.user.student_id else None
        )
        if student is None:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response({
            "prefill": build_bankloan_prefill(student),
            "issue_place_choices": list(cccd_rules.ISSUE_PLACES),
        })


# ── GET /api/requests/english/form/ — prefill cho form tiếng Anh ──────────────

class EnglishRequestFormView(DocumentRequestsRequiredMixin, APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        student = (
            Student.objects
            .select_related("current_department", "current_status", "admission_term")
            .filter(pk=request.user.student_id)
            .first()
            if request.user.student_id else None
        )
        if student is None:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response({
            "purpose_choices": ENGLISH_PURPOSE_CHOICES,
            "program_purpose_code": ENGLISH_PROGRAM_CODE,
            "prefill": build_english_prefill(student),
        })


# ── GET /api/requests/conduct-score/form/ — prefill cho form bảng điểm rèn luyện ─

class ConductScoreRequestFormView(DocumentRequestsRequiredMixin, APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        student = (
            Student.objects
            .select_related("current_department", "current_status", "admission_term")
            .filter(pk=request.user.student_id)
            .first()
            if request.user.student_id else None
        )
        if student is None:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        choices = conduct_semester_choices(student)
        return Response({
            "semester_choices": choices,
            "delivery_choices": CONDUCT_DELIVERY_CHOICES,
            "prefill": build_conduct_prefill(student),
            # Điểm rèn luyện từng năm học để SV xem trước khi xin (Phòng CTSV import ở Dashboard).
            "conduct_scores": conduct_scores_by_year(student, choices),
        })


# ── Danh mục đơn vị hành chính (cơ cấu 2025) ─────────────────────────────────

# ── Khai báo thông tin ngoại trú ─────────────────────────────────────────────

class OffCampusDeclarationView(APIView):
    """GET  — dữ liệu dựng form (thông tin cá nhân + 2 địa chỉ + gợi ý prefill)
    POST — ghi khai báo. Địa chỉ lẫn CCCD/email/SĐT đều ghi thẳng, không qua
           duyệt; mỗi thay đổi để lại một dòng nhật ký.

    Tạm đóng sau cờ FEATURE_OFFCAMPUS — tắt thì 404 mọi method. Lớp con
    `AddressDeclarationView` là biểu mẫu thay thế, không bị cờ chặn.
    """

    permission_classes = [IsHubAuthenticated]
    mode = offcampus.MODE_OFFCAMPUS
    log_tag = "OFFCAMPUS_DECLARED"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if self.mode == offcampus.MODE_OFFCAMPUS and not settings.FEATURE_OFFCAMPUS:
            raise NotFound("Khai báo ngoại trú đang tạm đóng.")

    def _student(self, request):
        if not request.user.student_id:
            return None
        return (
            Student.objects
            .select_related("current_department", "current_status")
            .filter(pk=request.user.student_id)
            .first()
        )

    def get(self, request):
        student = self._student(request)
        if student is None:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(offcampus.build_prefill(student))

    def post(self, request):
        student = self._student(request)
        if student is None:
            return Response(
                {"detail": "Không tìm thấy hồ sơ sinh viên."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        data = request.data if isinstance(request.data, dict) else {}
        try:
            result = offcampus.submit(student, data, mode=self.mode)
        except offcampus.DeclarationLocked as exc:
            return Response({"detail": str(exc), "locked": True},
                            status=status.HTTP_409_CONFLICT)
        except offcampus.DeclarationError as exc:
            # Trả lỗi theo từng ô để frontend tô đúng chỗ, không chỉ một câu chung.
            return Response(
                {"detail": "Vui lòng kiểm tra lại thông tin.", "errors": exc.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        logger.info(
            "%s | uid=%s | student_id=%s | fields=%s",
            self.log_tag, request.user.ldap_uid, student.pk, result.get("fields"),
        )
        return Response(result)


class AddressDeclarationView(OffCampusDeclarationView):
    """Khai báo địa chỉ toàn trường — cùng dữ liệu, cùng khoá với ngoại trú;
    khác ở luật tạm trú (xem `offcampus.MODE_ADDRESS`)."""

    mode = offcampus.MODE_ADDRESS
    log_tag = "ADDRESS_DECLARED"


class OffCampusReopenRequestView(APIView):
    """POST — sinh viên xin phòng CTSV mở lại biểu mẫu đã khai."""

    permission_classes = [IsHubAuthenticated]

    def post(self, request):
        student = (
            Student.objects.filter(pk=request.user.student_id).first()
            if request.user.student_id else None
        )
        if student is None:
            return Response({"detail": "Không tìm thấy hồ sơ sinh viên."},
                            status=status.HTTP_400_BAD_REQUEST)
        data = request.data if isinstance(request.data, dict) else {}
        try:
            result = offcampus.request_reopen(student, (data.get("reason") or "").strip())
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        logger.info("OFFCAMPUS_REOPEN_REQUEST | uid=%s | student_id=%s | new=%s",
                    request.user.ldap_uid, student.pk, result["created"])
        return Response(result)


class ProvinceListView(APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        rows = (
            VnProvince.objects.filter(is_active=True)
            .order_by("name").values("code", "name", "unit_type")
        )
        return Response(list(rows))


class WardListView(APIView):
    permission_classes = [IsHubAuthenticated]

    def get(self, request):
        province = (request.GET.get("province") or "").strip()
        if not province:
            return Response({"detail": "Thiếu tham số province."}, status=status.HTTP_400_BAD_REQUEST)
        rows = (
            VnWard.objects.filter(province_code=province, is_active=True)
            .order_by("name").values("code", "name", "unit_type")
        )
        return Response(list(rows))
