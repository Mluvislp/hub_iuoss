'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, FileClock, FilePlus2, FileUp, History, Loader2, RefreshCw } from 'lucide-react';
import { RejectionNotice } from '@/components/rejection-notice';
import { useT, type TFunction } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { accentIcon, notice, noticeIcon, subtle, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { TuitionExemptionApplication, TuitionExemptionAward, TuitionExemptionRoundSlot, TuitionExemptionState } from '@/lib/types';
import { TuitionApplicationModal } from './application-detail';
import { AmountWithPercent, AwardCard } from './award';
import { BASE, ErrorBox, fmtDate, fmtDateTime, StatusBadge } from './shared';

/**
 * Trang tổng quan Miễn giảm học phí — tối giản: thẻ kết quả miễn giảm theo kỳ (Phòng CTSV
 * nạp từ danh sách kèm quyết định), lịch sử đơn (nút "Chi tiết" mở pop-up), thẻ đợt nhận
 * hồ sơ cùng logic đợt BHYT (đợt đang mở / vừa đóng + đợt kế tiếp, backend `visible_rounds`).
 * Nhắc bổ sung giấy chỉ hiện khi đơn của đợt đang mở cần SV làm gì đó.
 * Nộp đơn ở `nop-ho-so/`. `?don=<id>` mở sẵn pop-up đơn đó (link cũ `ho-so/<id>`).
 */

const ACTION_ICON = { submit: FilePlus2, confirm: RefreshCw, supplement: FileUp };

/** Tiêu đề cột dùng chung cho bảng — như trang BHYT. */
const TH = 'px-5 py-2.5 text-left text-xs font-medium text-muted';
const THEAD_ROW = 'border-b border-line bg-surface-subtle';

const DISABLED_BTN = cn(ui.btnOutline, 'w-full cursor-not-allowed border-line bg-surface-muted text-faint');
/** "Đã nộp đơn" — cùng màu nút "Đã đăng ký đợt trước" ở trang BHYT (bao-hiem-y-te/page.tsx). */
const SUBMITTED_BTN = cn(ui.btnOutline, 'w-full cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500');

type AwardOf = (app: TuitionExemptionApplication) => TuitionExemptionAward | undefined;
type OpenApp = (id: number, supplement?: boolean) => void;

/** Ô kết quả của một đơn: số được giảm (kèm %) khi đã có kết quả; đơn Hoàn thành mà chưa có thì báo chờ. */
function awardText(app: TuitionExemptionApplication, award: TuitionExemptionAward | undefined, t: TFunction): React.ReactNode {
  if (award) return <AmountWithPercent award={award} className="flex-nowrap" />;
  return app.status === 'done' ? t('Chờ danh sách chính thức') : '';
}

/** `label` = tên đợt: nhiều nút "Chi tiết" trên một trang thì trình đọc màn hình vẫn phân biệt được. */
function DetailButton({ onClick, label, className }: { onClick: () => void; label: string; className?: string }) {
  const t = useT();
  return (
    <button type="button" className={cn(ui.btnSecondary, 'whitespace-nowrap', className)} onClick={onClick}
            aria-label={t('Chi tiết đơn — {label}', { label: t(label) })}>
      <FileClock className="h-4 w-4" aria-hidden="true" />{t('Chi tiết')}
    </button>
  );
}

/** Nhắc việc cho đơn của đợt đang mở: nộp lại giấy chưa hợp lệ / bổ sung sau khi bị từ chối. */
function ActionNotice({ app, onOpen }: { app: TuitionExemptionApplication; onOpen: (id: number) => void }) {
  const t = useT();
  const needsResubmit = app.status === 'awaiting_supplement';
  if (!needsResubmit && !(app.can_supplement && app.status === 'rejected')) return null;
  return (
    <RejectionNotice
      eyebrow={needsResubmit ? t('Chờ sinh viên bổ sung') : t('Đơn bị từ chối')}
      title={needsResubmit
        ? t('{count} giấy tờ chưa hợp lệ — vui lòng nộp lại', { count: app.invalid_documents.length })
        : t(app.rejection_reason || t('Đơn bị từ chối'))}
      note={needsResubmit ? undefined : app.review_note}>
      <div className={cn(subtle, 'flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between')}>
        <p className="text-sm text-ink">
          {needsResubmit
            ? app.invalid_documents.map((d) => t(d.label)).join(', ')
            : t('Bổ sung giấy tờ trước {supplementClosesAt} (giờ đóng đợt) để đơn được xử lý lại.', { supplementClosesAt: fmtDateTime(app.supplement_closes_at) })}
        </p>
        <button type="button" className={cn(ui.btnPrimary, 'w-full shrink-0 sm:w-auto')} onClick={() => onOpen(app.id)}>
          <FileUp size={16} /> {needsResubmit ? t('Nộp lại giấy tờ') : t('Bổ sung giấy tờ')}
        </button>
      </div>
    </RejectionNotice>
  );
}

/**
 * Lịch sử đơn — chỉ những gì phân biệt các đơn với nhau: học kỳ, loại đơn, ngày nộp, trạng thái,
 * số được giảm. Đối tượng và số liệu chi tiết đã có ở thẻ Kết quả và trong pop-up nên không lặp.
 * Danh sách dưới xl, bảng từ xl (bảng nhiều cột trong trang có sidebar bị ép cột ở md/lg).
 */
function HistoryCard({ history, awardOf, onOpen }: {
  history: TuitionExemptionApplication[]; awardOf: AwardOf; onOpen: OpenApp;
}) {
  const t = useT();
  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}>
          <History size={16} className={accentIcon.primary} />
          {t('Lịch sử nộp đơn')}
        </h2>
        <span className="text-xs text-muted">{t('{count} đơn', { count: history.length })}</span>
      </div>
      <ul className="divide-y divide-line2 xl:hidden">
        {history.map((app) => {
          const award = awardText(app, awardOf(app), t);
          return (
            <li key={app.id} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-semibold text-ink">{t(app.term_label)}</span>
                  <StatusBadge status={app.status} label={t(app.status_label)} />
                </div>
                <p className="text-xs text-muted">
                  {t(app.submission_kind_label)} · <span className="whitespace-nowrap">{t('Nộp ngày {submittedAt}', { submittedAt: fmtDate(app.submitted_at) })}</span>
                </p>
                {award && (
                  <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-3">
                    <span className="text-muted">{t('Được giảm')}</span>{award}
                  </p>
                )}
              </div>
              <DetailButton label={t(app.term_label)} className="shrink-0" onClick={() => onOpen(app.id)} />
            </li>
          );
        })}
      </ul>
      <div className="hidden overflow-x-auto xl:block">
        <table className="w-full text-sm">
          <thead>
            <tr className={THEAD_ROW}>
              <th className={TH}>{t('Học kỳ')}</th>
              <th className={cn(TH, 'px-3')}>{t('Ngày nộp')}</th>
              <th className={cn(TH, 'px-3')}>{t('Trạng thái')}</th>
              <th className={cn(TH, 'px-3')}>{t('Được giảm')}</th>
              <th className={TH}><span className="sr-only">{t('Thao tác')}</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line2">
            {history.map((app) => (
              <tr key={app.id} className="align-middle transition-colors hover:bg-surface-subtle">
                <td className="px-5 py-3 font-medium text-ink">
                  {t(app.term_label)}
                  <span className="mt-0.5 block text-xs font-normal text-muted">{t(app.submission_kind_label)}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-3 text-meta text-ink-3">{fmtDateTime(app.submitted_at)}</td>
                <td className="px-3 py-3"><StatusBadge status={app.status} label={t(app.status_label)} /></td>
                <td className="whitespace-nowrap px-3 py-3 text-meta text-ink-3">
                  {awardText(app, awardOf(app), t) || '—'}
                </td>
                <td className="w-px whitespace-nowrap px-5 py-3 text-right">
                  <DetailButton label={t(app.term_label)} onClick={() => onOpen(app.id)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Một ô đợt — cùng dáng ô đợt BHYT: tên đợt, thời gian, một nút. Đã nộp đơn trong đợt thì chỉ
 * báo "Đã nộp đơn" (xem đơn ở Lịch sử nộp đơn) — không lặp nút Chi tiết.
 */
function RoundSlot({ r, state }: { r: TuitionExemptionRoundSlot; state: TuitionExemptionState }) {
  const t = useT();
  const plan = state.plan;
  const Icon = plan ? ACTION_ICON[plan.action] : FilePlus2;
  return (
    <div className="flex flex-col justify-between rounded-lg border border-line bg-white p-4">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-ink">{r.title}</h3>
        <p className="mt-1 text-xs text-muted">
          {r.status === 'open'
            ? t('Đang mở')
            : r.status === 'expired'
              ? t('Đã kết thúc')
              : t('Dự kiến mở từ {opensAt}', { opensAt: fmtDateTime(r.opens_at) })}
        </p>
        {r.status === 'open' && (
          <p className="mt-1 text-xs font-medium text-ink">{t('Hạn cuối nộp: {closesAt}', { closesAt: fmtDateTime(r.closes_at) })}</p>
        )}
      </div>
      <div className="mt-4">
        {r.application_id ? (
          <button disabled className={SUBMITTED_BTN}>{t('Đã nộp đơn')}</button>
        ) : r.status === 'open' && plan ? (
          <Link prefetch href={`${BASE}/nop-ho-so`} className={cn(ui.btnPrimary, 'w-full text-center')}>
            <Icon size={16} /> {t(plan.action_label)}
          </Link>
        ) : (
          <button disabled className={DISABLED_BTN}>
            {r.status === 'expired' ? t('Đã kết thúc') : t('Chưa mở')}
          </button>
        )}
      </div>
    </div>
  );
}

/** Đợt nhận hồ sơ — như "Đăng ký BHYT tại trường": đợt đang mở / vừa đóng + đợt kế tiếp. */
function RoundsCard({ state }: { state: TuitionExemptionState }) {
  const t = useT();
  const renewals = state.plan?.renewals ?? [];
  const hasUpcoming = state.rounds.some((r) => r.status === 'upcoming');
  return (
    <section className={ui.card}>
      {/* Cùng khuôn thẻ "Tham gia Bảo hiểm Y tế" → "Đăng ký BHYT tại trường" (bao-hiem-y-te/page.tsx). */}
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}>{t('Nộp hồ sơ miễn giảm học phí')}</h2>
      </div>
      <div className="space-y-4 p-5">
        <div>
          <h3 className="text-sm font-semibold text-ink">{t('Đợt nhận hồ sơ')}</h3>
          <p className="text-sm text-muted">
            {t('Phòng Công tác Sinh viên nhận hồ sơ miễn giảm học phí theo từng đợt trong học kỳ.')}
            {renewals.length > 0 && (
              <> {t.rich('Bạn đang hưởng: <span>{renewals}</span>.', { renewals: renewals.map((c) => c.name).join(', '), span: (c) => <span className="font-medium text-ink">{c}</span> })}</>
            )}
          </p>
        </div>
        {state.plan?.inactive_notice && (
          <p className={cn(notice.base, notice.warning)} role="status">
            <AlertTriangle className={noticeIcon.warning} aria-hidden="true" />
            {t(state.plan.inactive_notice)}
          </p>
        )}
        {state.rounds.length > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {state.rounds.map((r) => <RoundSlot key={r.id} r={r} state={state} />)}
          </div>
        ) : (
          <p className="rounded-lg border border-line bg-surface-subtle px-4 py-3 text-sm text-muted">
            {t('Chưa có đợt nhận hồ sơ nào — theo dõi thông báo của Phòng Công tác Sinh viên.')}
          </p>
        )}
        {state.rounds.length > 0 && !hasUpcoming && (
          <p className="text-meta text-muted">
            {t('Chưa có lịch đợt tiếp theo — theo dõi thông báo của Phòng Công tác Sinh viên.')}
          </p>
        )}
      </div>
    </section>
  );
}

export default function TuitionWaiverPage() {
  const t = useT();
  const router = useRouter();
  const [state, setState] = useState<TuitionExemptionState | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [openSupplement, setOpenSupplement] = useState(false);
  // Một kết quả / kỳ: đơn nào thuộc kỳ đó thì hiện kết quả của kỳ.
  const awardOf = useCallback<AwardOf>(
    (app) => state?.awards.find((a) => a.term_code === app.term_code), [state]);
  const openApp = openId ? state?.history.find((a) => a.id === openId) : undefined;

  const load = useCallback(() => {
    setError('');
    api.tuitionExemption.state()
      .then(setState)
      .catch((e) => setError(e instanceof ApiError ? e.message : t('Không tải được dữ liệu.')));
  }, []);

  useEffect(() => {
    load();
    // Đọc thẳng location thay vì useSearchParams: trang client không cần Suspense.
    const id = Number(new URLSearchParams(window.location.search).get('don'));
    if (id) setOpenId(id);
  }, [load]);

  const open: OpenApp = (id, supplement = false) => {
    setOpenSupplement(supplement);
    setOpenId(id);
  };

  function closeModal() {
    setOpenId(null);
    setOpenSupplement(false);
    if (window.location.search) router.replace(BASE, { scroll: false });
  }

  if (!state && !error) {
    return (
      <div role="status" className="flex h-64 items-center justify-center gap-2 text-sm text-muted">
        <Loader2 size={20} className="animate-spin" aria-hidden="true" />{t('Đang tải…')}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="space-y-3">
          <ErrorBox text={error} />
          {!state && (
            <button type="button" className={ui.btnOutline} onClick={() => { setError(''); load(); }}>
              <RefreshCw size={16} /> {t('Thử lại')}
            </button>
          )}
        </div>
      )}

      {state && (
        <>
          {state.application && <ActionNotice app={state.application} onOpen={(id) => open(id, true)} />}
          <AwardCard awards={state.awards} />
          {state.history.length > 0 && <HistoryCard history={state.history} awardOf={awardOf} onOpen={open} />}
          <RoundsCard state={state} />
        </>
      )}

      {openId && (
        <TuitionApplicationModal id={openId} award={openApp && awardOf(openApp)} limits={state?.limits}
                                 startSupplement={openSupplement} onClose={closeModal} onUpdated={load} />
      )}

      <p className="text-xs text-muted">
        {t('Hồ sơ miễn giảm học phí do Phòng Công tác Sinh viên tiếp nhận và xét duyệt. Nếu thông tin có sai sót, vui lòng liên hệ Phòng Công tác Sinh viên để được hỗ trợ.')}
      </p>
    </div>
  );
}
