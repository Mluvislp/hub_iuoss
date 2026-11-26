'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarClock, FileClock, FilePlus2, FileUp, History, Loader2, RefreshCw } from 'lucide-react';
import { RejectionNotice } from '@/components/rejection-notice';
import { api, ApiError } from '@/lib/api';
import { accentIcon, subtle, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { TuitionExemptionApplication, TuitionExemptionAward, TuitionExemptionRoundSlot, TuitionExemptionState } from '@/lib/types';
import { TuitionApplicationModal } from './application-detail';
import { AmountWithPercent, AwardCard } from './award';
import { BASE, ErrorBox, fmtDateTime, StatusBadge } from './shared';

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

const categoryNames = (app: TuitionExemptionApplication) => app.categories.map((c) => c.name).join(', ');

type AwardOf = (app: TuitionExemptionApplication) => TuitionExemptionAward | undefined;

/** Ô kết quả của một đơn: số được giảm (kèm %) khi đã có kết quả; đơn Hoàn thành mà chưa có thì báo chờ. */
function awardText(app: TuitionExemptionApplication, award: TuitionExemptionAward | undefined): React.ReactNode {
  if (award) return <AmountWithPercent award={award} />;
  return app.status === 'done' ? 'Chờ danh sách chính thức' : '';
}

/** `label` = tên đợt: nhiều nút "Chi tiết" trên một trang thì trình đọc màn hình vẫn phân biệt được. */
function DetailButton({ onClick, label, className }: { onClick: () => void; label: string; className?: string }) {
  return (
    <button type="button" className={cn(ui.btnSecondary, 'whitespace-nowrap', className)} onClick={onClick}
            aria-label={`Chi tiết đơn — ${label}`}>
      <FileClock className="h-4 w-4" aria-hidden="true" />Chi tiết
    </button>
  );
}

/** Nhắc việc cho đơn của đợt đang mở: nộp lại giấy chưa hợp lệ / bổ sung sau khi bị từ chối. */
function ActionNotice({ app, onOpen }: { app: TuitionExemptionApplication; onOpen: (id: number) => void }) {
  const needsResubmit = app.status === 'awaiting_supplement';
  if (!needsResubmit && !(app.can_supplement && app.status === 'rejected')) return null;
  return (
    <RejectionNotice
      eyebrow={needsResubmit ? 'Chờ sinh viên bổ sung' : 'Đơn bị từ chối'}
      title={needsResubmit
        ? `${app.invalid_documents.length} giấy tờ chưa hợp lệ — vui lòng nộp lại`
        : app.rejection_reason || 'Đơn bị từ chối'}
      note={needsResubmit ? undefined : app.review_note}>
      <div className={cn(subtle, 'flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between')}>
        <p className="text-sm text-ink">
          {needsResubmit
            ? app.invalid_documents.map((d) => d.label).join(', ')
            : `Bổ sung giấy tờ trước ${fmtDateTime(app.supplement_closes_at)} (giờ đóng đợt) để đơn được xử lý lại.`}
        </p>
        <button type="button" className={cn(ui.btnPrimary, 'w-full shrink-0 sm:w-auto')} onClick={() => onOpen(app.id)}>
          <FileUp size={16} /> {needsResubmit ? 'Nộp lại giấy tờ' : 'Bổ sung giấy tờ'}
        </button>
      </div>
    </RejectionNotice>
  );
}

/** Lịch sử đơn: thẻ dưới xl, bảng từ xl — 6 cột cần ~1000px; ở md/lg (sidebar chiếm chỗ) bảng bị ép cột. */
function HistoryCard({ history, awardOf, onOpen }: {
  history: TuitionExemptionApplication[]; awardOf: AwardOf; onOpen: (id: number) => void;
}) {
  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}>
          <History size={16} className={accentIcon.primary} />
          Lịch sử nộp đơn
        </h2>
        <span className="text-xs text-muted">{history.length} đơn</span>
      </div>
      <div className="divide-y divide-line2 xl:hidden">
        {history.map((app) => (
          <article key={app.id} className="space-y-3 px-4 py-4">
            <div className="flex min-w-0 items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-ink">{app.round_title}</p>
                <p className="mt-1 text-xs text-muted">Nộp lúc {fmtDateTime(app.submitted_at)}</p>
              </div>
              <StatusBadge status={app.status} label={app.status_label} />
            </div>
            {app.categories.length > 0 && (
              <p className="text-xs text-ink-3"><span className="text-muted">Đối tượng: </span>{categoryNames(app)}</p>
            )}
            {awardText(app, awardOf(app)) && (
              <p className="text-xs text-ink-3"><span className="text-muted">Được giảm: </span>{awardText(app, awardOf(app))}</p>
            )}
            <div className="flex sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
              <DetailButton label={app.round_title} onClick={() => onOpen(app.id)} />
            </div>
          </article>
        ))}
      </div>
      <div className="hidden overflow-x-auto xl:block">
        <table className="w-full text-sm">
          <thead>
            <tr className={THEAD_ROW}>
              <th className={cn(TH, 'w-[26%]')}>Đợt</th>
              <th className={cn(TH, 'px-3')}>Đối tượng</th>
              <th className={cn(TH, 'px-3')}>Ngày nộp</th>
              <th className={cn(TH, 'px-3')}>Trạng thái</th>
              <th className={cn(TH, 'px-3 text-right')}>Được giảm</th>
              <th className={cn(TH, 'text-right')}>Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line2">
            {history.map((app) => (
              <tr key={app.id} className="hover:bg-surface-subtle transition-colors">
                <td className="px-5 py-3 text-sm font-medium text-ink">
                  {app.round_title}
                  <span className="mt-0.5 block text-xs font-normal text-muted">{app.submission_kind_label}</span>
                </td>
                <td className="max-w-[240px] px-3 py-3 text-ink-3">
                  <span className="line-clamp-2" title={categoryNames(app) || undefined}>{categoryNames(app) || '—'}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-3 text-meta text-ink-3">{fmtDateTime(app.submitted_at)}</td>
                <td className="px-3 py-3"><StatusBadge status={app.status} label={app.status_label} /></td>
                <td className="whitespace-nowrap px-3 py-3 text-right text-meta text-ink-3">{awardText(app, awardOf(app)) || '—'}</td>
                <td className="px-5 py-3 text-right"><DetailButton label={app.round_title} onClick={() => onOpen(app.id)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Một ô đợt — cùng dáng ô đợt BHYT: tên, trạng thái / thời gian, một nút. */
function RoundSlot({ r, state, onOpen }: {
  r: TuitionExemptionRoundSlot; state: TuitionExemptionState; onOpen: (id: number) => void;
}) {
  const plan = state.plan;
  const Icon = plan ? ACTION_ICON[plan.action] : FilePlus2;
  return (
    <div className="flex flex-col justify-between rounded-lg border border-line bg-white p-4">
      <div>
        <h3 className="text-sm font-semibold text-ink">{r.title}</h3>
        <p className="mt-1 text-xs text-muted">
          {r.term_label} · {r.status === 'open'
            ? 'Đang mở'
            : r.status === 'expired'
              ? `Đã đóng lúc ${fmtDateTime(r.closes_at)}`
              : `Dự kiến mở từ ${fmtDateTime(r.opens_at)}`}
        </p>
        {r.status === 'open' && (
          <p className="mt-1 text-xs font-medium text-ink">Hạn cuối nộp: {fmtDateTime(r.closes_at)}</p>
        )}
      </div>
      <div className="mt-4">
        {r.application_id ? (
          <DetailButton label={r.title} className="w-full" onClick={() => onOpen(r.application_id!)} />
        ) : r.status === 'open' && plan ? (
          <Link href={`${BASE}/nop-ho-so`} className={cn(ui.btnPrimary, 'w-full text-center')}>
            <Icon size={16} /> {plan.action_label}
          </Link>
        ) : (
          <button disabled className={DISABLED_BTN}>
            {r.status === 'expired' ? 'Đã kết thúc' : 'Chưa mở'}
          </button>
        )}
      </div>
    </div>
  );
}

/** Đợt nhận hồ sơ — như "Đăng ký BHYT tại trường": đợt đang mở / vừa đóng + đợt kế tiếp. */
function RoundsCard({ state, onOpen }: { state: TuitionExemptionState; onOpen: (id: number) => void }) {
  const renewals = state.plan?.renewals ?? [];
  const hasUpcoming = state.rounds.some((r) => r.status === 'upcoming');
  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}>
          <CalendarClock size={16} className={accentIcon.primary} />
          Đợt nhận hồ sơ miễn giảm học phí
        </h2>
      </div>
      <div className="space-y-3 p-5">
        {renewals.length > 0 && (
          <p className="text-sm text-muted">
            Bạn đang hưởng: <span className="font-medium text-ink">{renewals.map((c) => c.name).join(', ')}</span>
          </p>
        )}
        {state.rounds.length > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {state.rounds.map((r) => <RoundSlot key={r.id} r={r} state={state} onOpen={onOpen} />)}
          </div>
        ) : (
          <p className="rounded-lg border border-line bg-surface-subtle px-4 py-3 text-sm text-muted">
            Chưa có đợt nhận hồ sơ nào — theo dõi thông báo của Phòng Công tác Sinh viên.
          </p>
        )}
        {state.rounds.length > 0 && !hasUpcoming && (
          <p className="text-meta text-muted">
            Chưa có lịch đợt tiếp theo — theo dõi thông báo của Phòng Công tác Sinh viên.
          </p>
        )}
      </div>
    </section>
  );
}

export default function TuitionWaiverPage() {
  const router = useRouter();
  const [state, setState] = useState<TuitionExemptionState | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  // Một kết quả / kỳ: đơn nào thuộc kỳ đó thì hiện kết quả của kỳ.
  const awardOf = useCallback<AwardOf>(
    (app) => state?.awards.find((a) => a.term_code === app.term_code), [state]);
  const openApp = openId ? state?.history.find((a) => a.id === openId) : undefined;

  const load = useCallback(() => {
    api.tuitionExemption.state()
      .then(setState)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Không tải được dữ liệu.'));
  }, []);

  useEffect(() => {
    load();
    // Đọc thẳng location thay vì useSearchParams: trang client không cần Suspense.
    const id = Number(new URLSearchParams(window.location.search).get('don'));
    if (id) setOpenId(id);
  }, [load]);

  function closeModal() {
    setOpenId(null);
    if (window.location.search) router.replace(BASE, { scroll: false });
  }

  if (!state && !error) {
    return (
      <div role="status" className="flex h-64 items-center justify-center gap-2 text-sm text-muted">
        <Loader2 size={20} className="animate-spin" aria-hidden="true" />Đang tải…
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
              <RefreshCw size={16} /> Thử lại
            </button>
          )}
        </div>
      )}

      {state && (
        <>
          {state.application && <ActionNotice app={state.application} onOpen={setOpenId} />}
          <AwardCard awards={state.awards} />
          {state.history.length > 0 && <HistoryCard history={state.history} awardOf={awardOf} onOpen={setOpenId} />}
          <RoundsCard state={state} onOpen={setOpenId} />
        </>
      )}

      {openId && (
        <TuitionApplicationModal id={openId} award={openApp && awardOf(openApp)} onClose={closeModal} onUpdated={load} />
      )}

      <p className="text-xs text-muted">
        Hồ sơ miễn giảm học phí do Phòng Công tác Sinh viên tiếp nhận và xét duyệt. Nếu thông tin có sai sót, vui
        lòng liên hệ Phòng Công tác Sinh viên để được hỗ trợ.
      </p>
    </div>
  );
}
