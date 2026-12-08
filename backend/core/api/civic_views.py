"""API "Sinh hoạt công dân" — nghiệp vụ ở `core/civic.py`."""
import logging

from django.conf import settings
from django.http import Http404
from rest_framework import status
from rest_framework.exceptions import NotFound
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
    code = status.HTTP_409_CONFLICT if exc.code in ('closed', 'conflict', 'full') else status.HTTP_400_BAD_REQUEST
    return Response({'detail': str(exc), 'code': exc.code}, status=code)


class CivicOverviewView(CivicRequiredMixin, APIView):
    def get(self, request):
        return Response(civic.overview(self.student(request)))


class CivicSessionDetailView(CivicRequiredMixin, APIView):
    def get(self, request, pk):
        student = self.student(request)
        s, part, reason = self.session(student, pk)
        return Response(civic.serialize(s, part, reason, detail=True))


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
        return Response(civic.serialize(s, part, reason, detail=True))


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
        return Response(civic.serialize(s, part, reason, detail=True))
