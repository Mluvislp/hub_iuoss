"""Tạm ngưng nhận yêu cầu giấy tờ mới (core/request_pause.py).

Chạy: python manage.py test core.test_request_pause --settings=config.insurance_test_settings
"""
from datetime import date
from unittest import mock

from django.test import SimpleTestCase

from core import request_pause
from core.models import ConfirmationRequest
from core.test_request_edit import _RequestTestBase

PAUSE = {"start": date(2026, 12, 28), "reopen": date(2026, 12, 30), "title": "Tạm ngưng", "message": "Đổi con dấu."}


@mock.patch("core.request_pause.PAUSE", PAUSE)
class PauseWindowTests(SimpleTestCase):
    def test_chi_ngung_trong_khoang_va_tu_mo_lai(self):
        self.assertIsNone(request_pause.current(date(2026, 12, 27)))
        for d in (28, 29):
            self.assertEqual(request_pause.current(date(2026, 12, d)),
                             {"title": "Tạm ngưng", "message": "Đổi con dấu."})
        self.assertIsNone(request_pause.current(date(2026, 12, 30)))


class PauseApiTests(_RequestTestBase):
    BODY = dict(request_type="other", purpose_code="visa", dob="01/05/2002", citizen_id="079202000001")

    def _on(self, day):
        """Chạy như đang ở ngày `day`/12/2026 với đợt tạm ngưng 28–29/12."""
        for target, value in (("core.request_pause.PAUSE", PAUSE),
                              ("core.request_pause.timezone.localdate", lambda *a: date(2026, 12, day))):
            patcher = mock.patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_dang_ngung_thi_khong_tao_duoc(self):
        self._on(29)
        resp = self.client.post("/api/requests/", self.BODY, format="json")
        self.assertEqual(resp.status_code, 409)
        self.assertEqual(resp.json(), {"detail": "Tạm ngưng. Đổi con dấu.", "code": "paused"})
        self.assertFalse(ConfirmationRequest.objects.exists())
        self.assertEqual(self.client.get("/api/requests/availability/").json()["pause"]["title"], "Tạm ngưng")

    def test_mo_lai_dung_ngay(self):
        self._on(30)
        self.assertIsNone(self.client.get("/api/requests/availability/").json()["pause"])
        resp = self.client.post("/api/requests/", self.BODY, format="json")
        self.assertEqual(resp.status_code, 201, resp.content)

    def test_van_sua_duoc_yeu_cau_cho_bo_sung(self):
        req = self._await(self._create(purpose_code="visa"))
        self._on(29)
        resp = self.client.put(f"/api/requests/{req.pk}/", {**self.BODY, "note": "bổ sung"}, format="json")
        self.assertEqual(resp.status_code, 200, resp.content)
