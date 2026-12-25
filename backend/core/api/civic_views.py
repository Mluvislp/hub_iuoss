"""API "Sinh hoạt công dân" — nghiệp vụ ở `core/civic.py`."""
import logging

from django.conf import settings
from django.http import Http404
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.exceptions import NotFound
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from core import civic

from .authentication import IsHubAuthenticated

logger = logging.getLogger(__name__)


class CivicRequiredMixin:
    """404 cho mọi method khi FEATURE_CIVIC_ACTIVITIES tắt."""

    permission_classes = [IsHubAuthenticated]

    def initial(self, request, *args, **kwargs):
        if not settings.FEATURE_CIVIC_ACTIVITIES:
            raise NotFound('Chức năng sinh hoạt công dân đang tạm ngưng.')
        super().initial(request, *args, **kwargs)

    def student(self, request):
        s = civic.load_student(request.user.student_id)
        if s is None:
            raise Http404
        return s

    def session(self, student, pk):
        found = civic.get_session(student, pk)
        if found is None:
            raise Http404
        return found


def _error(exc):
    if exc.code == 'not_found':
        raise Http404
    code = status.HTTP_409_CONFLICT if exc.code in ('closed', 'conflict', 'full') else status.HTTP_400_BAD_REQUEST
    body = {'detail': str(exc), 'code': exc.code}
    if exc.errors:
        body['errors'] = exc.errors
    return Response(body, status=code)


class PublicCivicSessionView(APIView):
    """Trang công khai của link / QR chia sẻ: không cần đăng nhập, không đọc token (token hỏng không làm 401)."""

    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request, pk):
        if not settings.FEATURE_CIVIC_ACTIVITIES:
            raise NotFound('Không tìm thấy đợt sinh hoạt công dân.')
        s = civic.public_session(pk)
        if s is None:
            raise Http404
        return Response(civic.serialize_public(s))


class CivicOverviewView(CivicRequiredMixin, APIView):
    def get(self, request):
        return Response(civic.overview(self.student(request)))


class CivicSessionDetailView(CivicRequiredMixin, APIView):
    def get(self, request, pk):
        student = self.student(request)
        s, part, reason = self.session(student, pk)
        return Response(civic.serialize(student, s, part, reason, detail=True))


class CivicRegisterView(CivicRequiredMixin, APIView):
    throttle_scope = 'create_request'

    def post(self, request, pk):
        student = self.student(request)
        s, _, _ = self.session(student, pk)
        try:
            part = civic.register(student, s, (request.data.get('slot_id') or '').strip())
        except civic.CivicError as exc:
            return _error(exc)
        logger.info('CIVIC_REGISTER | uid=%s | student_id=%s | session=%s | slot=%s',
                    request.user.ldap_uid, student.pk, s.pk, part.slot_id)
        s, part, reason = self.session(student, pk)
        return Response(civic.serialize(student, s, part, reason, detail=True))


class CivicCancelView(CivicRequiredMixin, APIView):
    def post(self, request, pk):
        student = self.student(request)
        s, _, _ = self.session(student, pk)
        try:
            civic.cancel(student, s)
        except civic.CivicError as exc:
            return _error(exc)
        logger.info('CIVIC_CANCEL | uid=%s | student_id=%s | session=%s', request.user.ldap_uid, student.pk, s.pk)
        s, part, reason = self.session(student, pk)
        return Response(civic.serialize(student, s, part, reason, detail=True))


class CivicQuizView(CivicRequiredMixin, APIView):
    """GET đề một bài kiểm tra (không đáp án) · POST {answers, auto} nộp bài một lần (`auto` = tự nộp lúc hết giờ)."""

    throttle_scope = 'create_request'

    def get(self, request, pk, zid):
        student = self.student(request)
        s, part, _ = self.session(student, pk)
        try:
            return Response(civic.quiz_for(student, s, part, zid))
        except civic.CivicError as exc:
            return _error(exc)

    def post(self, request, pk, zid):
        student = self.student(request)
        s, _, _ = self.session(student, pk)
        try:
            civic.submit_quiz(student, s, zid, request.data.get('answers') or {}, auto=request.data.get('auto') is True)
        except civic.CivicError as exc:
            return _error(exc)
        logger.info('CIVIC_QUIZ_SUBMIT | uid=%s | student_id=%s | session=%s | quiz=%s',
                    request.user.ldap_uid, student.pk, s.pk, zid)
        s, part, _ = self.session(student, pk)
        return Response(civic.quiz_for(student, s, part, zid))


class CivicQuizStartView(CivicRequiredMixin, APIView):
    """POST — bắt đầu lượt làm bài có giới hạn thời gian (ghi giờ máy chủ một lần) → đề + hạn nộp."""

    throttle_scope = 'create_request'

    def post(self, request, pk, zid):
        student = self.student(request)
        s, _, _ = self.session(student, pk)
        try:
            civic.start_quiz(student, s, zid)
        except civic.CivicError as exc:
            return _error(exc)
        logger.info('CIVIC_QUIZ_START | uid=%s | student_id=%s | session=%s | quiz=%s',
                    request.user.ldap_uid, student.pk, s.pk, zid)
        s, part, _ = self.session(student, pk)
        return Response(civic.quiz_for(student, s, part, zid))


class CivicEvidenceView(CivicRequiredMixin, APIView):
    """POST multipart `files` (nhiều file) — nộp / nộp lại minh chứng."""

    parser_classes = [MultiPartParser, FormParser, JSONParser]
    throttle_scope = 'create_request'

    def post(self, request, pk):
        student = self.student(request)
        s, _, _ = self.session(student, pk)
        try:
            civic.upload_evidence(student, s, request.FILES.getlist('files'))
        except civic.CivicError as exc:
            return _error(exc)
        logger.info('CIVIC_EVIDENCE | uid=%s | student_id=%s | session=%s', request.user.ldap_uid, student.pk, s.pk)
        s, part, reason = self.session(student, pk)
        return Response(civic.serialize(student, s, part, reason, detail=True))


class CivicMediaView(CivicRequiredMixin, APIView):
    """Ảnh minh hoạ ghi chú câu hỏi kiểm tra — chỉ của đợt SV được thấy."""

    def get(self, request, pk):
        import mimetypes
        from django.http import FileResponse
        student = self.student(request)
        s, part, _ = self.session(student, pk)
        mine = civic.my_quiz_ids(part)
        path = civic.note_image_path(s, request.query_params.get('key', ''), mine)
        if path is None or not path.exists():
            raise Http404
        response = FileResponse(path.open('rb'), content_type=mimetypes.guess_type(path.name)[0] or 'image/jpeg')
        response['Cache-Control'] = 'private, max-age=3600'
        response['X-Content-Type-Options'] = 'nosniff'
        return response
