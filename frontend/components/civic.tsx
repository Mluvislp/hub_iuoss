'use client';

/** Dùng chung trang Sinh hoạt công dân, trang chi tiết đợt và khối trên trang chủ. */

import { useT } from '@/lib/i18n';
import { badge } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { dmy, hm } from '@/components/volunteer';
import type { CivicProgress, CivicSessionSummary, CivicStatus } from '@/lib/types';

export const CIVIC_STATUS_BADGE: Record<CivicStatus, string> = {
  registered: badge.info,
  completed: badge.success,
  absent: badge.danger,
  failed: badge.danger,
  cancelled: badge.neutral,
};

/** Trạng thái từng cách ghi nhận (Có mặt / Chờ chấm / Đã duyệt…) → màu badge. */
export const METHOD_STATE_BADGE: Record<string, string> = {
  todo: badge.neutral, present: badge.success, partial: badge.warning, absent: badge.danger, excused: badge.warning, grading: badge.warning, passed: badge.success,
  failed: badge.danger, pending: badge.warning, approved: badge.success, rejected: badge.danger,
};

export const RESULT_BADGE: Record<CivicProgress['result'], string> = {
  done: badge.success,
  missing: badge.warning,
  unknown: badge.neutral,
  not_applicable: badge.neutral,
};

/** "07:30 – 11:30, 24/12/2026" (một ngày) hoặc "07:30 24/12 – 16:30 26/12/2026". */
export function civicRange(starts: string | null, ends: string | null) {
  if (!starts || !ends) return '—';
  if (dmy(starts) === dmy(ends)) return `${hm(starts)} – ${hm(ends)}, ${dmy(starts)}`;
  return `${hm(starts)} ${dmy(starts).slice(0, 5)} – ${hm(ends)} ${dmy(ends)}`;
}

/** Nhãn trạng thái của đợt với chính SV: đăng ký của mình, hoặc tình trạng nhận đăng ký. */
export function SessionBadge({ s }: { s: CivicSessionSummary }) {
  const t = useT();
  if (s.my && s.my.status !== 'cancelled') {
    return <span className={cn(badge.base, s.my.excused || s.my.partial ? badge.warning : CIVIC_STATUS_BADGE[s.my.status])}>{t(s.my.status_label)}</span>;
  }
  if (s.ended) return <span className={cn(badge.base, badge.neutral)}>{t('Đã kết thúc')}</span>;
  if (s.registration_state === 'open') return <span className={cn(badge.base, badge.success)}>{t('Đang nhận đăng ký')}</span>;
  if (s.registration_state === 'upcoming') return <span className={cn(badge.base, badge.neutral)}>{t('Chưa đến thời gian đăng ký')}</span>;
  return <span className={cn(badge.base, badge.neutral)}>{t('Đã đóng đăng ký')}</span>;
}

/** 4 ô Đầu khóa · Giữa khóa 1 · Giữa khóa 2 · Cuối khóa. */
export function ProgressGrid({ p, compact = false }: { p: CivicProgress; compact?: boolean }) {
  const t = useT();
  return (
    <div className={cn('grid gap-2', compact ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4')}>
      {p.items.map((it) => (
        <div key={it.component} className={cn('min-w-0 rounded-lg border px-3 py-2.5',
          it.done ? 'border-success-line' : it.missing ? 'border-warning-line' : 'border-line2 bg-[#f8fafc]')}>
          <p className="text-[0.75rem] font-medium text-muted">{t(it.label)}</p>
          <p className={cn('text-sm font-semibold', it.done ? 'text-success-text' : it.missing ? 'text-warning-text' : 'text-slate-400')}>
            {it.done ? t('Hoàn thành') : it.missing ? t('Còn thiếu') : it.required ? '—' : t('Không bắt buộc')}
          </p>
          {!compact && it.sessions.map((s, i) => (
            <p key={i} className="mt-0.5 truncate text-[0.75rem] text-muted" title={s.title}>
              {s.title}{s.date ? ` · ${dmy(s.date)}` : ''}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}
