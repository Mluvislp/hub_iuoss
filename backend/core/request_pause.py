"""Tạm ngưng nhận yêu cầu giấy tờ MỚI trong một khoảng ngày — tự mở lại, không cần deploy lần nữa.

Chỉ chặn TẠO (POST /api/requests/). Xem yêu cầu cũ, trao đổi, sửa yêu cầu "Chờ bổ sung" vẫn dùng được.
Lần sau cần tạm ngưng: sửa `PAUSE` (câu chữ đổi thì sửa cả bản dịch ở `frontend/lib/i18n/en/server.ts`).
Bỏ tạm ngưng trước hạn: đặt `PAUSE = None`.
"""

import datetime

from django.utils import timezone

PAUSE = {
    "start": datetime.date(2026, 12, 28),
    "reopen": datetime.date(2026, 12, 30),   # 00:00 ngày này nhận lại
    "title": "Tạm ngưng nhận yêu cầu giấy tờ",
    "message": (
        "Trong hai ngày 28 và 29/12/2026 (thứ Hai, thứ Ba), Nhà trường thực hiện thủ tục thay đổi con dấu. "
        "Chức năng yêu cầu giấy tờ mở lại từ thứ Tư, ngày 30/12/2026."
    ),
}


def current(today=None):
    """{title, message} nếu hôm nay đang tạm ngưng, ngược lại None. Ngày tính theo giờ Việt Nam."""
    if PAUSE is None:
        return None
    today = today or timezone.localdate()
    if not PAUSE["start"] <= today < PAUSE["reopen"]:
        return None
    return {"title": PAUSE["title"], "message": PAUSE["message"]}
