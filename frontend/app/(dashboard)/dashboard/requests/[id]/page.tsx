'use client';

/**
 * Chi tiết một yêu cầu giấy tờ + trao đổi với Phòng CTSV.
 *
 * Trao đổi hiển thị dạng dòng thời gian hai bên: thư của sinh viên nằm bên phải,
 * của chuyên viên bên trái. Lượt nào đi kèm một lần đổi trạng thái thì có nhãn
 * riêng — đó là quyết định hành chính, không phải câu chuyện trò.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertCircle, ArrowLeft, Download, FileText, Lock, Loader2, MessageSquare, PencilLine, Send, Ticket,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { openBlobInNewTab } from '@/lib/open-blob';
import { ui, badge, accentIcon, notice, noticeIcon } from '@/lib/ui';
import { cn, formatDate, formatDateTime } from '@/lib/utils';
import { editHref } from '@/components/request-edit';
import {
  REQUEST_TYPE_LABELS,
  REQUEST_STATUS_LABELS,
  REQUEST_STATUS_STYLES,
  type ConfirmationRequestDetail,
  type RequestComment,
} from '@/lib/types';
import { RequestCode } from '@/components/request-code';

/** Nhãn cho các ô sinh viên đã khai / xin sửa (khớp EDITABLE_FIELD_LABELS bên Dashboard). */
const FIELD_LABELS: Record<string, string> = {
  dob: 'Ngày sinh',
  citizen_id: 'Số CCCD',
  citizen_id_issue_date: 'Ngày cấp CCCD',
  citizen_id_issue_place: 'Nơi cấp CCCD',
  permanent_address: 'Địa chỉ thường trú',
  class_code: 'Mã lớp',
  phone_number: 'Số điện thoại',
};

/** Vay vốn gửi theo mẫu cũ (trước 24/12/2026) — lựa chọn của SV (`payload.student_choices`); mẫu mới không còn. */
const AID_LABELS: Record<string, Record<string, string>> = {
  fee_exemption: { none: 'Không miễn giảm', reduced: 'Giảm học phí', exempt: 'Miễn học phí' },
  orphan: { yes: 'Mồ côi', no: 'Không mồ côi' },
};
const AID_FIELDS: [string, string][] = [['fee_exemption', 'Thuộc diện'], ['orphan', 'Thuộc đối tượng']];

/** Nhãn cho lượt trao đổi sinh ra từ một lần đổi trạng thái. */
const EVENT_LABELS: Record<string, string> = {
  awaiting_info: 'Yêu cầu bổ sung thông tin',
  rejected: 'Từ chối yêu cầu',
  done: 'Hoàn thành',
  returned: 'Đã trả giấy',
  processing: 'Chuyển sang đang xử lý',
  // Lượt ẢO: ghi chú SV nhập lúc gửi yêu cầu, hiện đầu khung trao đổi (không phải dòng DB).
  request_note: 'Ghi chú khi gửi yêu cầu',
};

/** Màu nhãn sự kiện theo đúng nghĩa (trước đây mọi nhãn đều vàng, kể cả "Hoàn thành"). */
const EVENT_STYLES: Record<string, string> = {
  awaiting_info: badge.warning,
  rejected: badge.danger,
  done: badge.success,
  returned: badge.success,
  processing: badge.info,
  request_note: badge.neutral,
};

function fieldValue(info: unknown): string {
  if (info === null || info === undefined) return '';
  if (typeof info === 'string') return info;
  if (typeof info === 'object') {
    const rec = info as Record<string, unknown>;
    // Field đã được duyệt thì lấy giá trị sinh viên đề nghị, chưa thì giá trị gốc.
    const picked = rec.review === 'approved' ? rec.proposed : (rec.proposed ?? rec.original);
    if (picked && typeof picked === 'object') {
      return String((picked as Record<string, unknown>).full ?? '');
    }
    return picked == null ? '' : String(picked);
  }
  return String(info);
}

function Bubble({ c }: { c: RequestComment }) {
  const t = useT();
  const mine = c.author_role === 'student';
  return (
    <div className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[85%] rounded-lg border px-3.5 py-2.5',
          mine ? 'border-line bg-[#f8fafc]' : 'border-line bg-white',
        )}
      >
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <span className="text-[0.78rem] font-semibold text-ink">{c.author_name}</span>
          <span className={cn(badge.base, badge.neutral, 'py-0')}>
            {mine ? t('Sinh viên') : t('Phòng CTSV')}
          </span>
          {c.event && EVENT_LABELS[c.event] && (
            <span className={cn(badge.base, EVENT_STYLES[c.event] ?? badge.neutral, 'py-0')}>{t(EVENT_LABELS[c.event])}</span>
          )}
          <span className="ml-auto text-xs text-muted">{formatDateTime(c.created_at)}</span>
        </div>
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
          {c.body}
        </p>
      </div>
    </div>
  );
}

export default function RequestDetailPage() {
  const t = useT();
  const params = useParams<{ id: string }>();
  const id = Number(params?.id);

  const [data, setData] = useState<ConfirmationRequestDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const listEnd = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!Number.isFinite(id)) {
      setError(t('Mã yêu cầu không hợp lệ.'));
      return;
    }
    api.requests
      .detail(id)
      .then(setData)
      .catch((err) =>
        setError(err instanceof ApiError ? err.message : t('Không tải được yêu cầu này.')),
      );
  }, [id]);

  useEffect(() => {
    listEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [data?.comments.length]);

  async function submit() {
    const text = body.trim();
    if (!text || sending) return;
    setSending(true);
    setSendError(null);
    try {
      const res = await api.requests.addComment(id, text);
      setBody('');
      setData((prev) =>
        prev
          ? {
              ...prev,
              comments: [...prev.comments, res.comment],
              comment_count: prev.comment_count + 1,
              status: res.status,
              student_can_comment: res.student_can_comment,
            }
          : prev,
      );
    } catch (err) {
      setSendError(err instanceof ApiError ? err.message : t('Không gửi được. Vui lòng thử lại.'));
    } finally {
      setSending(false);
    }
  }

  if (error) {
    return (
      <div className="space-y-4">
        <Link href="/dashboard/requests" className={ui.btnSecondary}>
          <ArrowLeft size={15} />
          {t('Danh sách yêu cầu')}
        </Link>
        <div className={cn(notice.base, notice.error)}>
          <AlertCircle className={noticeIcon.error} />
          <p>{t(error)}</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" />
        {t('Đang tải…')}
      </div>
    );
  }

  const payload = (data.payload ?? {}) as Record<string, unknown>;
  const snapshot = (payload.snapshot ?? {}) as Record<string, unknown>;
  const editable = (payload.editable ?? {}) as Record<string, unknown>;
  const studentChoices = (payload.student_choices ?? {}) as Record<string, string>;

  // Ghi chú SV nhập lúc gửi yêu cầu = lượt ĐẦU TIÊN của khung trao đổi (09/10/2026). Chỉ hiển thị,
  // không phải dòng trao đổi thật — Dashboard dựng y hệt (document_request_detail.html).
  const noteText = (data.note ?? '').trim();
  const noteComment: RequestComment | null = noteText ? {
    id: -1,
    author_role: 'student',
    author_name: data.comments.find((c) => c.author_role === 'student')?.author_name
      || ((data.payload ?? {}) as { snapshot?: { student_name?: string } }).snapshot?.student_name
      || t('Sinh viên'),
    body: noteText,
    event: 'request_note',
    created_at: data.created_at,
  } : null;

  return (
    <div className="space-y-5">
      <div>
        <Link
          href="/dashboard/requests"
          className="inline-flex items-center gap-1.5 text-[0.82rem] font-medium text-muted hover:text-ink"
        >
          <ArrowLeft size={14} />
          {t('Yêu cầu giấy tờ')}
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="text-xl font-semibold text-ink">
            {t(REQUEST_TYPE_LABELS[data.request_type])}
          </h1>
          <span className={cn(badge.base, REQUEST_STATUS_STYLES[data.status])}>
            {t(REQUEST_STATUS_LABELS[data.status])}
          </span>
        </div>
        <p className="mt-1 text-sm text-muted">{t('Gửi lúc {createdAt}', { createdAt: formatDateTime(data.created_at) })}</p>
      </div>

      {data.student_can_edit && editHref(data) && (
        <section className={cn(notice.base, notice.warning, 'flex-wrap items-center justify-between gap-3 px-5 py-4')}>
          <div className="min-w-0">
            <p className="text-[0.88rem] font-semibold text-ink">{t('Phòng CTSV yêu cầu bổ sung thông tin')}</p>
            <p className="mt-0.5 text-[0.82rem] text-ink">
              {t('Sửa lại thông tin trên form theo nội dung trao đổi bên dưới, hoặc trả lời bằng tin nhắn.')}
            </p>
          </div>
          <Link href={editHref(data)!} className={cn(ui.btnPrimary, 'shrink-0')}>
            <PencilLine size={15} />
            {t('Sửa yêu cầu')}
          </Link>
        </section>
      )}

      {/* Bố cục trang chi tiết 2/3 + 1/3 (kiểu Polaris): nội dung chính bên trái, tóm tắt bên phải.
          Điện thoại: cột tóm tắt lên TRƯỚC vì mã Portal / bản mềm là thứ SV cần nhất. */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-5">
      <section className={ui.card}>
        <div className={ui.cardHeader}>
          <h2 className={ui.sectionTitle}>{t('Thông tin đã gửi')}</h2>
        </div>
        <div className="px-5 py-2">
          <div className={ui.dtRow}>
            <span className={ui.dtLabel}>{data.request_type === 'conduct_score' ? t('Học kỳ / năm học') : t('Mục đích')}</span>
            <span className={ui.dtValue}>{t(data.purpose)}</span>
          </div>
          {snapshot.delivery ? (
            <div className={ui.dtRow}>
              <span className={ui.dtLabel}>{t('Hình thức nhận')}</span>
              <span className={ui.dtValue}>{t(String(snapshot.delivery))}</span>
            </div>
          ) : null}
          {snapshot.student_name ? (
            <div className={ui.dtRow}>
              <span className={ui.dtLabel}>{t('Họ tên')}</span>
              <span className={ui.dtValue}>{String(snapshot.student_name)}</span>
            </div>
          ) : null}
          {snapshot.student_id ? (
            <div className={ui.dtRow}>
              <span className={ui.dtLabel}>{t('MSSV')}</span>
              <span className={ui.dtValue}>{String(snapshot.student_id)}</span>
            </div>
          ) : null}
          {snapshot.department ? (
            <div className={ui.dtRow}>
              <span className={ui.dtLabel}>{t('Khoa')}</span>
              <span className={ui.dtValue}>{t(String(snapshot.department))}</span>
            </div>
          ) : null}
          {Object.entries(FIELD_LABELS).map(([key, label]) => {
            const value = key === 'citizen_id_issue_place' ? t(fieldValue(editable[key])) : fieldValue(editable[key]);
            if (!value) return null;
            return (
              <div key={key} className={ui.dtRow}>
                <span className={ui.dtLabel}>{t(label)}</span>
                <span className={ui.dtValue}>{value}</span>
              </div>
            );
          })}
          {AID_FIELDS.map(([key, label]) => {
            const code = studentChoices[key];
            if (!code) return null;
            return (
              <div key={key} className={ui.dtRow}>
                <span className={ui.dtLabel}>{t(label)}</span>
                <span className={ui.dtValue}>{t(AID_LABELS[key][code] ?? code)}</span>
              </div>
            );
          })}
          {data.note ? (
            <div className={ui.dtRow}>
              <span className={ui.dtLabel}>{t('Ghi chú của sinh viên')}</span>
              <span className={ui.dtValue}>{data.note}</span>
            </div>
          ) : null}
        </div>
      </section>

      <section className={ui.card}>
        <div className={ui.cardHeader}>
          <h2 className={ui.sectionTitle}>
            <MessageSquare size={16} className={accentIcon.primary} />
            {t('Trao đổi với Phòng CTSV')}
          </h2>
          {data.comments.length > 0 && (
            <span className={cn(badge.base, badge.neutral)}>{data.comments.length}</span>
          )}
        </div>

        <div className="max-h-[520px] space-y-2.5 overflow-y-auto px-5 py-4">
          {noteComment && <Bubble c={noteComment} />}
          {data.comments.length === 0 && !noteComment ? (
            <p className="py-6 text-center text-sm text-muted">
              {t('Chưa có trao đổi.')}
            </p>
          ) : (
            data.comments.map((c) => <Bubble key={c.id} c={c} />)
          )}
          <div ref={listEnd} />
        </div>

        <div className="border-t border-line px-5 py-4">
          {data.student_can_comment ? (
            <>
              <label htmlFor="cmt" className={ui.fieldLabel}>
                {t('Nội dung trao đổi')}
              </label>
              <textarea
                id="cmt"
                rows={3}
                maxLength={2000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                disabled={sending}
                className={ui.textarea}
                placeholder={
                  data.status === 'awaiting_info'
                    ? t('Nội dung bổ sung theo yêu cầu…')
                    : t('Nội dung cần lưu ý với Phòng Công tác Sinh viên…')
                }
              />
              {sendError && (
                <p className="mt-1.5 text-meta text-danger-text">{t(sendError)}</p>
              )}
              <div className="mt-2.5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={submit}
                  disabled={sending || !body.trim()}
                  className={ui.btnPrimary}
                >
                  {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                  {t('Gửi trao đổi')}
                </button>
                <span className="text-xs text-muted">{t('{count}/2000 ký tự', { count: body.length })}</span>
              </div>
            </>
          ) : (
            <p className="flex items-start gap-2 text-sm text-muted">
              <Lock size={14} className="mt-0.5 shrink-0" />
              {t('Không gửi được trao đổi khi yêu cầu ở trạng thái “{requestStatus}”. Liên hệ Phòng Công tác Sinh viên (O1.105) nếu cần hỗ trợ.', { requestStatus: t(REQUEST_STATUS_LABELS[data.status]) })}
            </p>
          )}
        </div>
      </section>

      </div>

      <aside className="order-first space-y-5 lg:order-none">
        <section className={ui.card}>
          <div className={ui.cardHeader}>
            <h2 className={ui.sectionTitle}>{t('Tóm tắt')}</h2>
          </div>
          <dl className="px-5 py-1">
            <div className={ui.dtRow}>
              <dt className={ui.dtLabel}>{t('Mã yêu cầu')}</dt>
              <dd className={ui.dtValue}><RequestCode code={data.code} /></dd>
            </div>
            <div className={ui.dtRow}>
              <dt className={ui.dtLabel}>{t('Trạng thái')}</dt>
              <dd className={ui.dtValue}>{t(REQUEST_STATUS_LABELS[data.status])}</dd>
            </div>
            <div className={ui.dtRow}>
              <dt className={ui.dtLabel}>{t('Ngày gửi')}</dt>
              <dd className={ui.dtValue}>{formatDateTime(data.created_at)}</dd>
            </div>
            <div className={ui.dtRow}>
              <dt className={ui.dtLabel}>{t('Cập nhật')}</dt>
              <dd className={ui.dtValue}>{formatDate(data.updated_at)}</dd>
            </div>
          </dl>
        </section>

        {data.portal_code && (
          <section className={cn(ui.card, 'px-5 py-4')}>
            <p className="flex items-center gap-1.5 text-[0.8rem] font-medium text-muted">
              <Ticket size={14} className="text-slate-500" />
              {t('Mã hồ sơ Portal')}
            </p>
            <p className="mt-1.5 font-mono text-2xl font-bold tracking-wide text-ink">{data.portal_code}</p>
            <p className="mt-1.5 text-[0.8rem] leading-relaxed text-muted">
              {t('Xuất trình mã này khi đến nhận giấy tại Phòng Công tác Sinh viên (O1.105).')}
            </p>
          </section>
        )}

        {data.soft_copy && <SoftCopyCard id={data.id} code={data.code} file={data.soft_copy} />}
      </aside>
      </div>
    </div>
  );
}


/** Bản mềm PDF bảng điểm rèn luyện — Phòng CTSV tải lên, chỉ hiện khi yêu cầu đã Hoàn thành. */
function SoftCopyCard({ id, code, file }: { id: number; code: string; file: { filename: string; size: number; sent_at?: string } }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function open(download: boolean) {
    setBusy(true);
    setError('');
    try {
      if (download) {
        const blob = await api.requests.softCopy(id);
        const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = file.filename || `${code}.pdf`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        await openBlobInNewTab(() => api.requests.softCopy(id), 'application/pdf');
      }
    } catch {
      setError(t('Không tải được file. Vui lòng thử lại.'));
    } finally {
      setBusy(false);
    }
  }

  const size = file.size >= 1048576 ? `${(file.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`;
  return (
    <section className={cn(ui.card, 'flex flex-wrap items-center justify-between gap-3 px-5 py-4')}>
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-line bg-[#f8fafc]">
          <FileText size={16} className="text-slate-500" />
        </span>
        <div className="min-w-0">
          <p className="text-[0.8rem] font-medium text-muted">{t('Bản mềm (PDF)')}</p>
          <p className="mt-0.5 text-[0.88rem] font-medium text-ink break-all">{file.filename}</p>
          <p className="mt-0.5 text-[0.78rem] text-muted">{size}{file.sent_at && <> {t('· Gửi lúc {sentAt}', { sentAt: file.sent_at })}</>}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => open(false)} disabled={busy} className={ui.btnSecondary}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <FileText size={15} />} {t('Xem')}
        </button>
        <button type="button" onClick={() => open(true)} disabled={busy} className={ui.btnPrimary}>
          <Download size={15} /> {t('Tải về')}
        </button>
      </div>
      {error && <p className="w-full text-[0.8rem] text-danger-text">{t(error)}</p>}
    </section>
  );
}
