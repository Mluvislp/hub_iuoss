"""Sinh hoạt công dân — bảng dùng chung với Dashboard; imported by models.py for Django discovery.

Schema: dashboard_iuoss/docs/sql/20261208_civic_activities.sql. Bản đối ứng: dashboard_iuoss/civic/models.py — đổi cột
phải sửa cả hai. Hub chỉ ĐỌC đợt + danh sách; GHI `civic_participants` (SV đăng ký / hủy).
Nghiệp vụ: dashboard_iuoss/docs/CIVIC_ACTIVITIES.md.
"""
from django.db import models

from students.models import Student

from . import civic_completion as cp


class CivicSession(models.Model):
    KIND_REGISTER, KIND_RECORD = 'register', 'record'
    MODE_ALL, MODE_FILTER, MODE_LIST = 'all', 'filter', 'list'

    id = models.BigAutoField(primary_key=True)
    title = models.CharField(max_length=255)
    component = models.CharField(max_length=3)
    kind = models.CharField(max_length=8, default=KIND_REGISTER)
    description = models.TextField(null=True, blank=True)
    location = models.CharField(max_length=255, null=True, blank=True)
    held_on = models.DateField(null=True, blank=True)
    slots = models.JSONField(null=True, blank=True)
    completion = models.JSONField(null=True, blank=True)
    audience_mode = models.CharField(max_length=8, null=True, blank=True)
    audience_filter = models.JSONField(null=True, blank=True)
    registration_opens_at = models.DateTimeField(null=True, blank=True)
    registration_closes_at = models.DateTimeField(null=True, blank=True)
    published_at = models.DateTimeField(null=True, blank=True)
    created_by_id = models.IntegerField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = 'civic_sessions'


class CivicSessionStudent(models.Model):
    id = models.BigAutoField(primary_key=True)
    session = models.ForeignKey(CivicSession, on_delete=models.DO_NOTHING, related_name='audience')
    student = models.ForeignKey(Student, on_delete=models.DO_NOTHING, related_name='+')
    student_code = models.CharField(max_length=64)
    source = models.CharField(max_length=8, default='manual')
    added_by_id = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        managed = False
        db_table = 'civic_session_students'


class CivicParticipant(models.Model):
    REGISTERED, CANCELLED, COMPLETED, ABSENT, FAILED = 'registered', 'cancelled', 'completed', 'absent', 'failed'
    # Cùng nhãn Dashboard (civic/models.py).
    STATUS_LABELS = {REGISTERED: 'Đã đăng ký', CANCELLED: 'Đã hủy', COMPLETED: 'Hoàn thành', ABSENT: 'Vắng',
                     FAILED: 'Không đạt'}
    ACTIVE = (REGISTERED, COMPLETED, ABSENT, FAILED)

    id = models.BigAutoField(primary_key=True)
    session = models.ForeignKey(CivicSession, on_delete=models.DO_NOTHING, related_name='participants')
    student = models.ForeignKey(Student, on_delete=models.DO_NOTHING, related_name='+')
    student_code = models.CharField(max_length=64)
    slot_id = models.CharField(max_length=16, null=True, blank=True)
    status = models.CharField(max_length=10, default=REGISTERED)
    source = models.CharField(max_length=8, default='hub')
    note = models.CharField(max_length=500, null=True, blank=True)
    progress = models.JSONField(null=True, blank=True)
    registered_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    marked_by_id = models.IntegerField(null=True, blank=True)
    marked_at = models.DateTimeField(null=True, blank=True)
    created_by_id = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = 'civic_participants'

    @property
    def absent_kind(self):
        """`excused` (Vắng, có phép) | `partial` (Điểm danh thiếu) khi trạng thái chung là `absent`; còn lại None."""
        return cp.absent_kind(self.progress) if self.status == self.ABSENT else None

    @property
    def status_label(self):
        """Nhãn trạng thái chung; Vắng, có phép / Điểm danh thiếu thì ghi rõ (mã vẫn là `absent`)."""
        kind = self.absent_kind
        return cp.STATE_LABELS[cp.ATTENDANCE][kind] if kind else self.STATUS_LABELS.get(self.status, self.status)


class CivicQuizSubmission(models.Model):
    """Bài làm một bài kiểm tra của một SV (nộp một lần) — Hub tạo khi SV nộp, Dashboard chấm. Tóm tắt (trạng thái,
    điểm) nằm ở `CivicParticipant.progress["quizzes"]`, ghi cùng giao dịch (`civic_completion.quiz_summary`)."""

    id = models.BigAutoField(primary_key=True)
    participant = models.ForeignKey(CivicParticipant, on_delete=models.DO_NOTHING, related_name='+')
    session = models.ForeignKey(CivicSession, on_delete=models.DO_NOTHING, related_name='+')
    student = models.ForeignKey(Student, on_delete=models.DO_NOTHING, related_name='+')
    quiz_id = models.CharField(max_length=16)
    answers = models.JSONField(default=dict)
    scores = models.JSONField(default=dict)
    submitted_at = models.DateTimeField()
    graded_by_id = models.IntegerField(null=True, blank=True)
    graded_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        managed = False
        db_table = 'civic_quiz_submissions'
        unique_together = ('participant', 'quiz_id')
