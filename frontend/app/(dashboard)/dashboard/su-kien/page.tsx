'use client';

/**
 * Sự kiện phòng CTSV — danh sách sự kiện sinh viên được mời tham gia.
 * Một card, mỗi sự kiện một dòng (resource list); sự kiện đang nhận đăng ký đứng đầu.
 * Tab "Lịch sử tham gia" (29/12/2026): sự kiện đã kết thúc SV được chọn, không giới hạn thời gian (danh sách chính
 * chỉ giữ 120 ngày), mới nhất trước, kèm kết quả hoàn thành. Tab đang xem ghi ở `?tab=` + sessionStorage — quay lại
 * từ trang sự kiện (nút back hay nút "← Sự kiện phòng CTSV") vẫn đúng tab.
 */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, BadgeCheck, CalendarDays, CalendarHeart, ChevronRight, Clock, Loader2, MapPin } from 'lucide-react';
import { useT, type TFunction } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { badge, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { Cover, EventBadge, eventRange, hm, hmdmy, timeLeft } from '@/components/volunteer';
import type { VolunteerEventSummary, VolunteerHistoryItem, VolunteerOutcome } from '@/lib/types';

type Filter = 'all' | 'open' | 'mine' | 'history';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'Tất cả' },
  { key: 'open', label: 'Đang nhận đăng ký' },
  { key: 'mine', label: 'Đã đăng ký' },
  { key: 'history', label: 'Lịch sử tham gia' },
];
const TAB_KEY = 'su-kien-tab';

const OUTCOME: Record<VolunteerOutcome, { label: string; tone: string }> = {
  done: { label: 'Hoàn thành', tone: badge.success },
  todo: { label: 'Cần bổ sung', tone: badge.warning },
  pending: { label: 'Chờ xét', tone: badge.info },
  not_done: { label: 'Chưa hoàn thành', tone: badge.neutral },
  untracked: { label: 'Không xét hoàn thành', tone: badge.neutral },
};

/** Thứ tự: đang mở (hạn gần trước) → sắp mở → đã đóng chưa diễn ra → đã kết thúc. */
function rank(e: VolunteerEventSummary) {
  if (e.ended) return 3;
  return { open: 0, upcoming: 1, unset: 2, closed: 2 }[e.registration_state];
}

/** Dòng chi tiết của một sự kiện đã tham gia: điểm danh · ảnh minh chứng · bài thu hoạch · đã chốt. */
function resultParts(e: VolunteerHistoryItem, t: TFunction) {
  const { attendance: a, proof: p, report: r, finalized } = e.result;
  const at = (iso: string) => (e.day_count > 1 ? hmdmy(iso) : hm(iso));
  const parts: string[] = [];
  if (a) {
    if (!a.checkin_at) parts.push(t('Chưa điểm danh'));
    else if (a.mode === 'in_only' || a.checkout_at) parts.push(`Check-in ${at(a.checkin_at)}${a.checkout_at ? ` · Check-out ${at(a.checkout_at)}` : ''}`);
    else parts.push(t('Check-in {time} · chưa check-out', { time: at(a.checkin_at) }));
  }
  if (p) parts.push(`${t('Ảnh minh chứng')}: ${t(p.state_label)}`);
  if (r) parts.push(`${t('Bài thu hoạch')}: ${t(r.state_label)}${r.score != null && r.max_score != null ? ` · ${r.score}/${r.max_score}` : ''}`);
  if (finalized) parts.push(t('Đã chốt kết quả'));
  return parts;
}

function HistoryList({ items, t }: { items: VolunteerHistoryItem[]; t: TFunction }) {
  const done = items.filter((e) => e.result.outcome === 'done').length;
  return (
    <section className={cn(ui.card, 'divide-y divide-line2 overflow-hidden')}>
      <p className="px-4 py-3 text-[0.8rem] text-muted sm:px-5">
        {t('{count} sự kiện đã tham gia · {done} hoàn thành', { count: items.length, done })}
      </p>
      {items.map((e) => {
        const o = OUTCOME[e.result.outcome];
        const parts = resultParts(e, t);
        return (
          <Link key={e.id} href={`/dashboard/su-kien/${e.id}`}
            className="group flex gap-4 px-4 py-4 transition-colors hover:bg-[#f9fafb] sm:px-5">
            <Cover path={e.cover_url} className="aspect-video w-28 shrink-0 rounded-md border border-line2 sm:w-44" iconSize={22} />
            <div className="min-w-0 flex-1">
              <div className="mb-1"><span className={cn(badge.base, o.tone)}>{t(o.label)}</span></div>
              <h2 className="line-clamp-2 text-[0.95rem] font-semibold leading-snug text-ink group-hover:text-primary-text">{e.title}</h2>
              <div className="mt-1.5 space-y-1 text-[0.8rem] text-muted">
                <p className="flex items-start gap-1.5"><CalendarDays size={14} className="mt-0.5 shrink-0" />
                  <span>{eventRange(e)} <span className="text-slate-400">{t('· {dayCount} ngày', { dayCount: e.day_count })}</span></span></p>
                {e.location && <p className="flex items-start gap-1.5"><MapPin size={14} className="mt-0.5 shrink-0" /><span className="line-clamp-1">{e.location}</span></p>}
                {parts.length > 0 && (
                  <p className="flex items-start gap-1.5"><BadgeCheck size={14} className="mt-0.5 shrink-0" /><span>{parts.join(' · ')}</span></p>
                )}
              </div>
            </div>
            <ChevronRight size={18} className="hidden shrink-0 self-center text-slate-300 group-hover:text-primary sm:block" />
          </Link>
        );
      })}
    </section>
  );
}

export default function VolunteerEventsPage() {
  const t = useT();
  const [rows, setRows] = useState<VolunteerEventSummary[] | null>(null);
  const [history, setHistory] = useState<VolunteerHistoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    // Nút "← Sự kiện phòng CTSV" ở trang chi tiết không kèm ?tab= ⇒ nhớ tab trong phiên trình duyệt.
    const tab = new URLSearchParams(window.location.search).get('tab') ?? sessionStorage.getItem(TAB_KEY);
    if (FILTERS.some((f) => f.key === tab)) setFilter(tab as Filter);
    api.volunteer.list()
      .then((d) => { setRows(d.events); setHistory(d.history ?? []); })
      .catch((err) => setError(err instanceof ApiError ? err.message : t('Không tải được danh sách sự kiện.')));
  }, []);

  function pick(key: Filter) {
    setFilter(key);
    sessionStorage.setItem(TAB_KEY, key);
    const url = new URL(window.location.href);
    if (key === 'all') url.searchParams.delete('tab'); else url.searchParams.set('tab', key);
    window.history.replaceState(null, '', url);
  }

  const sorted = useMemo(() => [...(rows ?? [])].sort((a, b) => rank(a) - rank(b)
    || (a.registration_closes_at ?? a.starts_at).localeCompare(b.registration_closes_at ?? b.starts_at)), [rows]);
  const counts: Record<Filter, number> = {
    all: sorted.length,
    open: sorted.filter((e) => !e.ended && e.registration_state === 'open').length,
    mine: sorted.filter((e) => e.my_status && e.my_status !== 'cancelled').length,
    history: history.length,
  };
  // Tab trống (VD ?tab= cũ, hoặc chỉ còn sự kiện quá 120 ngày) ⇒ tab đầu tiên có sự kiện.
  const active: Filter = counts[filter] > 0 ? filter : (FILTERS.find((f) => counts[f.key] > 0)?.key ?? 'all');
  const visible = sorted.filter((e) => active === 'all'
    || (active === 'open' ? !e.ended && e.registration_state === 'open' : e.my_status && e.my_status !== 'cancelled'));

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold text-ink">{t('Sự kiện phòng CTSV')}</h1>

      {error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-danger-line bg-danger-soft px-4 py-3">
          <AlertCircle size={16} className="mt-0.5 shrink-0 text-danger-text" />
          <p className="text-sm text-danger-text">{t(error)}</p>
        </div>
      )}

      {rows === null && !error && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted">
          <Loader2 size={16} className="animate-spin" />{t('Đang tải…')}
        </div>
      )}

      {rows !== null && rows.length === 0 && history.length === 0 && (
        <section className={ui.card}>
          <div className="px-5 py-14 text-center">
            <CalendarHeart size={24} className="mx-auto mb-2 text-slate-300" />
            <p className="text-sm font-medium text-ink">{t('Chưa có sự kiện')}</p>
            <p className="mt-1 text-sm text-muted">{t('Sự kiện sinh viên được mời tham gia sẽ hiện ở đây.')}</p>
          </div>
        </section>
      )}

      {rows !== null && (rows.length > 0 || history.length > 0) && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map(({ key, label }) => (counts[key] === 0 ? null : (
              <button key={key} type="button" onClick={() => pick(key)}
                className={cn('inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[0.8rem] font-medium transition-colors sm:h-8',
                  active === key ? 'border-primary bg-primary-soft text-primary-text' : 'border-line bg-white text-slate-600 hover:bg-slate-50')}>
                {t(label)}
                <span className={cn('rounded-full px-1.5 text-[0.7rem]', active === key ? 'bg-white text-primary-text' : 'bg-slate-100 text-slate-500')}>{counts[key]}</span>
              </button>
            )))}
          </div>

          {active === 'history' ? <HistoryList items={history} t={t} /> : (
          <section className={cn(ui.card, 'divide-y divide-line2 overflow-hidden')}>
            {visible.map((e) => (
              <Link key={e.id} href={`/dashboard/su-kien/${e.id}`}
                className={cn('group flex gap-4 px-4 py-4 transition-colors hover:bg-[#f9fafb] sm:px-5', e.ended && 'opacity-70')}>
                <Cover path={e.cover_url} className="aspect-video w-28 shrink-0 rounded-md border border-line2 sm:w-44" iconSize={22} />
                <div className="min-w-0 flex-1">
                  <div className="mb-1"><EventBadge e={e} /></div>
                  <h2 className="line-clamp-2 text-[0.95rem] font-semibold leading-snug text-ink group-hover:text-primary-text">{e.title}</h2>
                  <div className="mt-1.5 space-y-1 text-[0.8rem] text-muted">
                    <p className="flex items-start gap-1.5"><CalendarDays size={14} className="mt-0.5 shrink-0" />
                      <span>{eventRange(e)} <span className="text-slate-400">{t('· {dayCount} ngày', { dayCount: e.day_count })}</span></span></p>
                    {e.location && <p className="flex items-start gap-1.5"><MapPin size={14} className="mt-0.5 shrink-0" /><span className="line-clamp-1">{e.location}</span></p>}
                    {!e.ended && e.registration_state === 'open' && (
                      <p className="flex items-start gap-1.5 text-[#b45309]"><Clock size={14} className="mt-0.5 shrink-0" />
                        <span>{t('Hạn đăng ký {date} · {timeLeft}', { date: hmdmy(e.registration_closes_at), timeLeft: timeLeft(e.registration_closes_at, t) })}</span></p>
                    )}
                    {!e.ended && e.registration_state === 'upcoming' && (
                      <p className="flex items-start gap-1.5"><Clock size={14} className="mt-0.5 shrink-0" /><span>{t('Mở đăng ký {registrationOpensAt}', { registrationOpensAt: hmdmy(e.registration_opens_at) })}</span></p>
                    )}
                  </div>
                </div>
                <ChevronRight size={18} className="hidden shrink-0 self-center text-slate-300 group-hover:text-primary sm:block" />
              </Link>
            ))}
            {visible.length === 0 && <p className="px-5 py-10 text-center text-sm text-muted">{t('Không có sự kiện ở mục này.')}</p>}
          </section>
          )}
        </>
      )}
    </div>
  );
}
