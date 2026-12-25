'use client';

/**
 * Trang CÔNG KHAI của một đợt sinh hoạt công dân — đích của link / QR staff chia sẻ (Dashboard → Chia sẻ).
 *
 * - Không cần đăng nhập (middleware cho qua `/sinh-hoat-cong-dan/*`). Chỉ hiện thông tin chung: loại SHCD, thời
 *   gian, buổi / ca, địa điểm, mô tả, đối tượng + thời gian đăng ký (từng nhóm). KHÔNG có kết quả, bài kiểm tra,
 *   minh chứng, số chỗ đã đăng ký (API công khai không trả).
 * - Bấm Đăng ký: chưa đăng nhập ⇒ /login?next=/dashboard/sinh-hoat-cong-dan/<id>; đã đăng nhập ⇒ vào thẳng trang
 *   đợt trong Hub. Ai được đăng ký (đúng nhóm, đang thiếu loại SHCD này) do trang trong Hub xét.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertCircle, CalendarDays, Clock, Flag, Info, Loader2, LogIn, MapPin, Users } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { badge, notice, noticeIcon, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { hmdmy, timeLeft } from '@/components/volunteer';
import { civicRange } from '@/components/civic';
import { PublicBrand } from '@/components/public-brand';
import { RichText } from '@/components/rich-text';
import type { CivicSessionPublic } from '@/lib/types';

const AUDIENCE: Record<string, string> = {
  all: 'Sinh viên đại học đang học',
  list: 'Sinh viên trong danh sách Phòng Công tác Sinh viên mời',
};
const STATE_BADGE: Record<string, [string, string]> = {
  open: [badge.success, 'Đang nhận đăng ký'], upcoming: [badge.neutral, 'Chưa đến thời gian đăng ký'], closed: [badge.neutral, 'Đã đóng'],
};

export default function PublicCivicSessionPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const sessionId = Number(id);
  const [data, setData] = useState<CivicSessionPublic | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loggedIn, setLoggedIn] = useState(false);

  useEffect(() => {
    setLoggedIn(!!getToken());
    if (!Number.isInteger(sessionId) || sessionId <= 0) { setError(t('Không tìm thấy đợt sinh hoạt công dân.')); return; }
    api.civicPublic.get(sessionId)
      .then((d) => { setData(d); document.title = `${d.title} — IUOSS Hub`; })
      .catch((err) => setError(err instanceof ApiError && err.status === 404
        ? t('Không tìm thấy đợt sinh hoạt công dân, hoặc đợt đã ngừng hiện trên Hub.')
        : t('Không tải được thông tin đợt. Kiểm tra kết nối rồi thử lại.')));
  }, [sessionId]);

  const hubPath = `/dashboard/sinh-hoat-cong-dan/${sessionId}`;
  const loginHref = `/login?next=${encodeURIComponent(hubPath)}`;

  let cta: React.ReactNode = null;
  if (data) {
    const open = !data.ended && data.registration_state === 'open';
    const upcoming = !data.ended && data.registration_state === 'upcoming';
    const grouped = data.groups.length > 0;
    // Có nhóm: mốc gần nhất sắp mở (nhóm chưa mở); không nhóm: thời gian chung.
    const nextOpen = grouped
      ? data.groups.filter((g) => g.registration_state === 'upcoming').map((g) => g.registration_opens_at).sort()[0] ?? null
      : data.registration_opens_at;
    cta = (
      <section className={ui.card}>
        <div className="space-y-3 px-5 py-5">
          {open && (
            <>
              {!grouped && <p className="text-sm text-ink">{t('Đang nhận đăng ký tới')} <b>{hmdmy(data.registration_closes_at)}</b>
                <span className="text-[#b45309]"> · {timeLeft(data.registration_closes_at, t)}</span></p>}
              <Link href={loggedIn ? hubPath : loginHref} className={cn(ui.btnPrimary, 'w-full')}>
                {loggedIn ? t('Đăng ký tham dự') : <><LogIn size={16} />{t('Đăng nhập để đăng ký')}</>}
              </Link>
            </>
          )}
          {upcoming && (
            <>
              <div className={cn(notice.base, notice.info)}><Clock className={noticeIcon.info} />
                <p>{t.rich('Mở nhận đăng ký lúc <b>{nextOpen}</b>.', { nextOpen: hmdmy(nextOpen), b: (c) => <b>{c}</b> })}</p></div>
              <Link href={loggedIn ? hubPath : loginHref} className={cn(ui.btnOutline, 'w-full')}>
                {loggedIn ? t('Xem trong Hub') : <><LogIn size={16} />{t('Đăng nhập Hub')}</>}
              </Link>
            </>
          )}
          {!open && !upcoming && (
            <>
              <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} />
                <p>{data.ended ? t('Đợt đã kết thúc.') : t('Đợt đã hết thời gian nhận đăng ký.')}</p></div>
              <Link href={loggedIn ? hubPath : loginHref} className={cn(ui.btnOutline, 'w-full')}>
                {loggedIn ? t('Xem kết quả của tôi') : <><LogIn size={16} />{t('Đăng nhập để xem kết quả')}</>}
              </Link>
            </>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="min-h-screen bg-canvas">
      <PublicBrand />
      <main className="mx-auto max-w-content px-4 pb-24 pt-6 sm:px-6">
        {error && (
          <div className="mx-auto max-w-xl space-y-4 py-10 text-center">
            <div className={cn(notice.base, notice.error, 'text-left')}><AlertCircle className={noticeIcon.error} /><p>{t(error)}</p></div>
            <Link href="/dashboard" className={ui.btnSecondary}>{t('Vào IUOSS Hub')}</Link>
          </div>
        )}
        {!data && !error && (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted"><Loader2 size={16} className="animate-spin" />{t('Đang tải…')}</div>
        )}
        {data && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
              <h1 className="text-xl font-semibold leading-snug text-ink sm:text-2xl">{data.title}</h1>
              {!data.ended && data.registration_state === 'open' && <span className={cn(badge.base, badge.success, 'mt-1')}>{t('Đang nhận đăng ký')}</span>}
              {data.ended && <span className={cn(badge.base, badge.neutral, 'mt-1')}>{t('Đã kết thúc')}</span>}
            </div>

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
              {/* Điện thoại: thông tin + nút đăng ký lên trước (người quét QR thấy ngay). */}
              <aside className="space-y-4 lg:order-2">
                <section className={ui.card}>
                  <div className="space-y-3.5 px-5 py-4 text-sm">
                    <div className="flex gap-3"><Flag size={16} className="mt-0.5 shrink-0 text-slate-400" />
                      <div><p className="text-[0.75rem] text-muted">{t('Loại SHCD')}</p><p className="font-medium text-ink">{t(data.component_label)}</p></div></div>
                    <div className="flex gap-3"><CalendarDays size={16} className="mt-0.5 shrink-0 text-slate-400" />
                      <div><p className="text-[0.75rem] text-muted">{t('Thời gian')}</p><p className="font-medium text-ink">{civicRange(data.starts_at, data.ends_at)}</p>
                        {data.slots.length > 1 && <p className="text-[0.78rem] text-muted">{t('{count} buổi / ca', { count: data.slots.length })}</p>}</div></div>
                    {data.location && <div className="flex gap-3"><MapPin size={16} className="mt-0.5 shrink-0 text-slate-400" />
                      <div><p className="text-[0.75rem] text-muted">{t('Địa điểm')}</p><p className="font-medium text-ink">{data.location}</p></div></div>}
                    {!data.groups.length && (
                      <div className="flex gap-3"><Clock size={16} className="mt-0.5 shrink-0 text-slate-400" />
                        <div><p className="text-[0.75rem] text-muted">{t('Nhận đăng ký')}</p>
                          <p className="font-medium text-ink">{hmdmy(data.registration_opens_at)} – {hmdmy(data.registration_closes_at)}</p></div></div>
                    )}
                    {data.audience && AUDIENCE[data.audience] && (
                      <div className="flex gap-3"><Users size={16} className="mt-0.5 shrink-0 text-slate-400" />
                        <div><p className="text-[0.75rem] text-muted">{t('Đối tượng')}</p><p className="font-medium text-ink">{t(AUDIENCE[data.audience])}</p></div></div>
                    )}
                  </div>
                </section>
                {cta}
              </aside>

              <div className="min-w-0 space-y-4 lg:order-1">
                {data.description && (
                  <section className={ui.card}><div className="px-5 py-4"><RichText html={data.description} /></div></section>
                )}

                {data.groups.length > 0 && (
                  <section className={ui.card}>
                    <div className={ui.cardHeader}><h2 className={ui.sectionTitle}>{t('Đối tượng và thời gian đăng ký')}</h2></div>
                    <div className="divide-y divide-line">
                      {data.groups.map((g, i) => {
                        const [cls, label] = STATE_BADGE[g.registration_state] ?? [badge.neutral, ''];
                        return (
                          <div key={i} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-5 py-3.5 text-sm">
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-ink">{t(g.label)}</p>
                              {g.criteria && <p className="text-[0.8rem] text-muted">{t(g.criteria)}</p>}
                              {g.slots.length > 0 && <p className="mt-0.5 text-[0.8rem] text-ink">{t('Buổi: {slots}', { slots: g.slots.map((s) => t(s)).join(', ') })}</p>}
                              <p className="mt-0.5 text-[0.8rem] text-ink">{t('Đăng ký / hủy: {registrationOpensAt} – {registrationClosesAt}', { registrationOpensAt: hmdmy(g.registration_opens_at), registrationClosesAt: hmdmy(g.registration_closes_at) })}</p>
                            </div>
                            {label && <span className={cn(badge.base, cls)}>{t(label)}</span>}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {data.slots.length > 0 && (
                  <section className={ui.card}>
                    <div className={ui.cardHeader}><h2 className={ui.sectionTitle}>{data.slots.length > 1 ? t('Các buổi / ca') : t('Buổi sinh hoạt')}</h2></div>
                    <div className="divide-y divide-line">
                      {data.slots.map((s, i) => (
                        <div key={i} className="px-5 py-3 text-sm">
                          <p className="font-semibold text-ink">{t(s.label || 'Buổi sinh hoạt')}</p>
                          <p className="text-[0.8rem] text-muted">{civicRange(s.starts_at, s.ends_at)}{s.location && ` · ${s.location}`}</p>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
