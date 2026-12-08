'use client';

/**
 * Sinh hoạt công dân — tiến độ SHCD của sinh viên (hệ, đợt bắt buộc, đã đạt / còn thiếu) + các đợt được đăng ký.
 * Đợt chỉ hiện khi sinh viên đang thiếu đúng loại SHCD của đợt (hoặc được Phòng CTSV thêm vào danh sách).
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CalendarDays, ChevronRight, Clock, Flag, Info, Loader2, MapPin } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { accentIcon, badge, notice, noticeIcon, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { hmdmy, timeLeft } from '@/components/volunteer';
import { ProgressGrid, RESULT_BADGE, SessionBadge, civicRange } from '@/components/civic';
import type { CivicProgress, CivicSessionSummary } from '@/lib/types';

function rank(s: CivicSessionSummary) {
  if (s.ended) return 3;
  return { open: 0, upcoming: 1, unset: 2, closed: 2 }[s.registration_state];
}

export default function CivicPage() {
  const [data, setData] = useState<{ progress: CivicProgress; sessions: CivicSessionSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.civic.overview()
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Không tải được thông tin sinh hoạt công dân.'));
  }, []);

  if (error) {
    return <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{error}</p></div>;
  }
  if (!data) {
    return <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted"><Loader2 size={16} className="animate-spin" />Đang tải…</div>;
  }

  const p = data.progress;
  const sessions = [...data.sessions].sort((a, b) => rank(a) - rank(b));

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold text-ink">Sinh hoạt công dân</h1>

      <section className={ui.card}>
        <div className={ui.cardHeader}>
          <h2 className={ui.sectionTitle}><Flag size={16} className={accentIcon.primary} />Tiến độ</h2>
          <span className={cn(badge.base, RESULT_BADGE[p.result])}>{p.result_label}</span>
        </div>
        <div className="space-y-3 px-5 py-4">
          {p.track ? (
            <p className="text-sm text-muted">Hệ <span className="font-medium text-ink">{p.track}</span>{p.track_label && ` (${p.track_label})`} · {p.requirement}</p>
          ) : (
            <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} />
              <p>{p.result === 'not_applicable' ? 'Sinh hoạt công dân chỉ áp dụng cho sinh viên đại học.'
                : 'Chưa xác định được hệ đào tạo nên chưa tính được các đợt bắt buộc. Liên hệ Phòng Công tác Sinh viên nếu cần.'}</p></div>
          )}
          {p.result !== 'not_applicable' && <ProgressGrid p={p} />}
          {p.result === 'missing' && p.missing_groups.length > 0 && (
            <p className="text-[0.8rem] text-muted">Còn thiếu: <span className="font-medium text-ink">{p.missing_groups.join(' · ')}</span>. Đăng ký đợt phù hợp ở danh sách dưới khi Phòng CTSV mở đăng ký.</p>
          )}
        </div>
      </section>

      <section className={cn(ui.card, 'overflow-hidden')}>
        <div className={ui.cardHeader}><h2 className={ui.sectionTitle}><CalendarDays size={16} className={accentIcon.primary} />Đợt sinh hoạt công dân</h2></div>
        {sessions.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted">Hiện chưa có đợt nào dành cho sinh viên.</p>
        ) : (
          <div className="divide-y divide-line2">
            {sessions.map((s) => (
              <Link key={s.id} href={`/dashboard/sinh-hoat-cong-dan/${s.id}`}
                className={cn('group flex gap-3 px-4 py-4 transition-colors hover:bg-[#f9fafb] sm:px-5', s.ended && 'opacity-70')}>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <span className={cn(badge.base, badge.info)}>{s.component_label}</span>
                    <SessionBadge s={s} />
                  </div>
                  <h3 className="line-clamp-2 text-[0.95rem] font-semibold leading-snug text-ink group-hover:text-primary-text">{s.title}</h3>
                  <div className="mt-1.5 space-y-1 text-[0.8rem] text-muted">
                    <p className="flex items-start gap-1.5"><CalendarDays size={14} className="mt-0.5 shrink-0" />
                      <span>{civicRange(s.starts_at, s.ends_at)}{s.slot_count > 1 && <span className="text-slate-400"> · {s.slot_count} buổi / ca</span>}</span></p>
                    {s.location && <p className="flex items-start gap-1.5"><MapPin size={14} className="mt-0.5 shrink-0" /><span className="line-clamp-1">{s.location}</span></p>}
                    {!s.ended && s.registration_state === 'open' && !s.my && (
                      <p className="flex items-start gap-1.5 text-[#b45309]"><Clock size={14} className="mt-0.5 shrink-0" />
                        <span>Hạn đăng ký {hmdmy(s.registration_closes_at)} · {timeLeft(s.registration_closes_at)}</span></p>
                    )}
                    {s.my?.slot_label && s.my.status !== 'cancelled' && <p>Buổi đã chọn: <span className="text-ink">{s.my.slot_label}</span></p>}
                  </div>
                </div>
                <ChevronRight size={18} className="hidden shrink-0 self-center text-slate-300 group-hover:text-primary sm:block" />
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
