'use client';

/**
 * Lịch sử yêu cầu giấy tờ của sinh viên.
 *
 * Danh sách chỉ trả lời hai câu: "yêu cầu của tôi đang ở đâu" và "tôi có việc gì
 * phải làm không". Nên chỉ đánh dấu thứ BẤT THƯỜNG — cần bổ sung thông tin, hoặc
 * đã có mã hồ sơ portal để đi nhận giấy; còn lại để trung tính.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle, ChevronRight, FileText, Loader2, MessageSquare, Plus, Ticket,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { ui, badge, accentIcon, notice, noticeIcon } from '@/lib/ui';
import { cn, formatDateTime } from '@/lib/utils';
import {
  REQUEST_TYPE_LABELS,
  REQUEST_STATUS_LABELS,
  REQUEST_STATUS_STYLES,
  type ConfirmationRequest,
  type RequestStatus,
} from '@/lib/types';
import { RequestCode } from '@/components/request-code';

const FILTERS: { key: 'all' | RequestStatus; label: string }[] = [
  { key: 'all', label: 'Tất cả' },
  { key: 'pending', label: 'Chờ xử lý' },
  { key: 'processing', label: 'Đang xử lý' },
  { key: 'awaiting_info', label: 'Cần bổ sung' },
  { key: 'done', label: 'Hoàn thành' },
  { key: 'returned', label: 'Đã trả giấy' },
  { key: 'rejected', label: 'Từ chối' },
];

export default function RequestHistoryPage() {
  const t = useT();
  const [rows, setRows] = useState<ConfirmationRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | RequestStatus>('all');

  useEffect(() => {
    api.requests
      .list()
      .then(setRows)
      .catch((err) =>
        setError(err instanceof ApiError ? err.message : t('Không tải được danh sách yêu cầu.')),
      );
  }, []);

  const counts = (rows ?? []).reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});
  const visible = (rows ?? []).filter((r) => filter === 'all' || r.status === filter);
  const needsAction = (rows ?? []).filter((r) => r.status === 'awaiting_info').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-title font-semibold text-ink">{t('Yêu cầu giấy tờ')}</h1>
          <p className="mt-1 text-sm text-muted">
            {t('Danh sách yêu cầu đã gửi, trạng thái xử lý và trao đổi với Phòng Công tác Sinh viên.')}
          </p>
        </div>
        <Link prefetch href="/dashboard/requests/new" className={ui.btnPrimary}>
          <Plus size={15} />
          {t('Tạo yêu cầu')}
        </Link>
      </div>

      {needsAction > 0 && (
        <div className={cn(notice.base, notice.warning)}>
          <AlertCircle className={noticeIcon.warning} />
          <p>
            {t.rich('<b>{n}</b> yêu cầu cần bổ sung thông tin. Phản hồi trong phần trao đổi của yêu cầu để được xử lý tiếp.', { n: needsAction, b: (c) => <strong>{c}</strong> })}
          </p>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-danger-line bg-danger-soft px-4 py-3">
          <AlertCircle size={16} className="mt-0.5 shrink-0 text-danger-text" />
          <p className="text-sm text-danger-text">{t(error)}</p>
        </div>
      )}

      {rows === null && !error && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted">
          <Loader2 size={16} className="animate-spin" />
          {t('Đang tải…')}
        </div>
      )}

      {rows !== null && rows.length === 0 && (
        <section className={ui.card}>
          <div className="px-5 py-12 text-center">
            <FileText size={22} className="mx-auto mb-2 text-line-strong" aria-hidden="true" />
            <p className="text-sm text-muted">{t('Chưa có yêu cầu giấy tờ nào.')}</p>
            <Link
              href="/dashboard/requests/new"
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary-text hover:underline"
            >
              <Plus size={15} />
              {t('Tạo yêu cầu')}
            </Link>
          </div>
        </section>
      )}

      {rows !== null && rows.length > 0 && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map(({ key, label }) => {
              const n = key === 'all' ? rows.length : counts[key] ?? 0;
              if (key !== 'all' && n === 0) return null;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[0.8rem] font-medium transition-colors sm:h-8',
                    filter === key
                      ? 'border-primary bg-primary-soft text-primary-text'
                      : 'border-line bg-white text-slate-600 hover:bg-slate-50',
                  )}
                >
                  {t(label)}
                  <span
                    className={cn(
                      'rounded-full px-1.5 text-[0.7rem]',
                      filter === key ? 'bg-white text-primary-text' : 'bg-slate-100 text-slate-500',
                    )}
                  >
                    {n}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Một danh sách liền có vạch ngăn (resource list) thay cho chồng card rời. */}
          <div className={cn(ui.card, 'divide-y divide-line2 overflow-hidden')}>
            {visible.map((req) => (
              <Link
                key={req.id}
                href={`/dashboard/requests/${req.id}`}
                className="block px-5 py-4 transition-colors hover:bg-[#f9fafb]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink">
                        {t(REQUEST_TYPE_LABELS[req.request_type])}
                      </span>
                      <span className={cn(badge.base, REQUEST_STATUS_STYLES[req.status])}>
                        {t(REQUEST_STATUS_LABELS[req.status])}
                      </span>
                      {req.comment_count > 0 && (
                        <span className={cn(badge.base, badge.neutral)}>
                          <MessageSquare size={12} />
                          {req.comment_count}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-1 text-sm text-ink-3" title={t(req.purpose)}>
                      {t(req.purpose)}
                    </p>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.78rem] text-muted">
                      <RequestCode code={req.code} />
                      <span>{t('Gửi {createdAt}', { createdAt: formatDateTime(req.created_at) })}</span>
                      {req.portal_code && (
                        <span className="inline-flex items-center gap-1">
                          <Ticket size={13} className="text-slate-400" />
                          {t('Portal')} <span className="font-mono font-semibold text-ink">{req.portal_code}</span>
                        </span>
                      )}
                    </p>
                  </div>
                  <ChevronRight size={16} className="mt-1 shrink-0 text-faint" />
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
