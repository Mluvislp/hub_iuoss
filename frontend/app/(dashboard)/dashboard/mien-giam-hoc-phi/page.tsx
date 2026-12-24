'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FileCheck2, FileClock, FilePlus2, FileUp, History, Loader2, RefreshCw } from 'lucide-react';
import { RejectionNotice } from '@/components/rejection-notice';
import { useT, type TFunction } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { accentIcon, badge, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { TuitionExemptionApplication, TuitionExemptionAward, TuitionExemptionState } from '@/lib/types';
import { TuitionApplicationModal } from './application-detail';
import { AmountWithPercent, AwardCard } from './award';
import { BASE, ErrorBox, fmtDateTime, MODE_BADGE, StatusBadge } from './shared';

/**
 * Trang tổng quan Miễn giảm học phí — cùng khuôn trang BHYT: thẻ đơn của đợt hiện
 * tại, thẻ kết quả miễn giảm theo kỳ (Phòng CTSV nạp từ danh sách kèm quyết định), bảng
 * lịch sử đơn (nút "Chi tiết" mở pop-up), khối nộp hồ sơ theo đợt.
 * Nộp đơn ở `nop-ho-so/`. `?don=<id>` mở sẵn pop-up đơn đó (link cũ `ho-so/<id>`).
 */

const ACTION_ICON = { submit: FilePlus2, confirm: RefreshCw, supplement: FileUp };

/** Tiêu đề cột dùng chung cho bảng — như trang BHYT. */
const TH = 'px-5 py-2.5 text-left text-xs font-medium text-muted';
const THEAD_ROW = 'border-b border-line bg-surface-subtle';

const fmtMoney = (n: number | null | undefined, t: TFunction) => (n == null ? '' : t('{amount} đ', { amount: t.number(n) }));

const categoryNames = (app: TuitionExemptionApplication, t: TFunction) => app.categories.map((c) => t(c.name)).join(', ');

type AwardOf = (app: TuitionExemptionApplication) => TuitionExemptionAward | undefined;

/** Ô kết quả của một đơn: số được giảm (kèm %) khi đã có kết quả; đơn Hoàn thành mà chưa có thì báo chờ. */
function awardText(app: TuitionExemptionApplication, award: TuitionExemptionAward | undefined, t: TFunction): React.ReactNode {
  if (award) return <AmountWithPercent award={award} />;
  return app.status === 'done' ? t('Chờ danh sách chính thức') : '';
}

function DetailButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button type="button" className={ui.btnSecondary} onClick={onClick}>
      <FileClock className="h-4 w-4" />{t('Chi tiết')}
    </button>
  );
}

function DefRow({ label, value }: { label: string; value: React.ReactNode }) {
  const t = useT();
  return (
    <div className={ui.dtRow}>
      <span className={ui.dtLabel}>{t(label)}</span>
      <span className={ui.dtValue}>{value || <span className="italic font-normal text-muted">{t('Chưa cập nhật')}</span>}</span>
    </div>
  );
}

/** Thẻ đầu trang: đơn của đợt đang mở (giống thẻ "Thẻ bảo hiểm y tế"). */
function CurrentCard({ state, awardOf, onOpen }: {
  state: TuitionExemptionState; awardOf: AwardOf; onOpen: (id: number) => void;
}) {
  const t = useT();
  const r = state.round;
  const app = state.application;
  const award = app ? awardOf(app) : undefined;
  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <div>
          <h2 className={ui.sectionTitle}>
            <FileCheck2 size={16} className={accentIcon.success} />
            {t('Đơn miễn giảm học phí')}
          </h2>
          <p className="mt-1 text-xs font-normal text-muted">
            {t('Trạng thái đơn bạn đã nộp trong đợt đang nhận hồ sơ')}
          </p>
        </div>
        {app && <StatusBadge status={app.status} label={t(app.status_label)} />}
      </div>

      {app ? (
        <div className="px-5 py-5">
          <div className="rounded-lg border border-primary-line bg-primary-wash px-5 py-4">
            <div className={ui.label}>{t('Đợt nhận hồ sơ')}</div>
            <div className="mt-1.5 text-lg font-semibold text-ink">{app.round_title}</div>
            <div className="mt-2 text-meta text-muted">
              {t('Đơn {submissionKindLabel} · Nộp lúc {submittedAt}', { submissionKindLabel: t(app.submission_kind_label).toLowerCase(), submittedAt: fmtDateTime(app.submitted_at) })}
            </div>
          </div>

          {app.status === 'awaiting_supplement' && (
            <RejectionNotice className="mt-4" eyebrow={t('Chờ sinh viên bổ sung')}
                             title={t('{count} giấy tờ chưa hợp lệ — vui lòng nộp lại', { count: app.invalid_documents.length })}>
              <div className="flex flex-col gap-2 rounded-lg bg-primary-soft p-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-primary-text">
                  {app.invalid_documents.map((d) => d.label).join(', ')}
                </p>
                <button type="button" className={cn(ui.btnPrimary, 'w-full shrink-0 sm:w-auto')} onClick={() => onOpen(app.id)}>
                  <FileUp size={16} /> {t('Nộp lại giấy tờ')}
                </button>
              </div>
            </RejectionNotice>
          )}

          {app.can_supplement && app.status === 'rejected' && (
            <RejectionNotice className="mt-4" eyebrow={t('Đơn bị từ chối')} title={t(app.rejection_reason || t('Đơn bị từ chối'))}
                             note={app.review_note}>
              <div className="flex flex-col gap-2 rounded-lg bg-primary-soft p-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-primary-text">
                  {t('Bổ sung giấy tờ trước {supplementClosesAt} (giờ đóng đợt) để đơn được xử lý lại.', { supplementClosesAt: fmtDateTime(app.supplement_closes_at) })}
                </p>
                <button type="button" className={cn(ui.btnPrimary, 'w-full shrink-0 sm:w-auto')} onClick={() => onOpen(app.id)}>
                  <FileUp size={16} /> {t('Bổ sung giấy tờ')}
                </button>
              </div>
            </RejectionNotice>
          )}

          <dl className="mt-4">
            <DefRow label={t('Đối tượng')} value={categoryNames(app, t)} />
            {r && <DefRow label={t('Học kỳ')} value={t(r.term_label)} />}
            {r && <DefRow label={t('Hạn nộp hồ sơ')} value={fmtDateTime(r.closes_at)} />}
            {(award || app.status === 'done') && (
              <>
                {award && <DefRow label={t('Học phí kỳ này')} value={fmtMoney(award.base_fee_vnd ?? award.first_fee_vnd, t)} />}
                <DefRow label={t('Được giảm')} value={awardText(app, award, t)} />
                {award && <DefRow label={t('Còn phải đóng')} value={fmtMoney(award.payable_vnd, t)} />}
              </>
            )}
          </dl>

          <div className="mt-4 flex justify-end">
            <DetailButton onClick={() => onOpen(app.id)} />
          </div>
        </div>
      ) : (
        <div className="px-5 py-10 text-center">
          <p className="text-sm text-muted">
            {r ? t('Bạn chưa nộp đơn cho đợt này.') : t('Hiện chưa có đợt nhận hồ sơ nào đang mở.')}
          </p>
          <p className="mt-1.5 text-meta text-muted">
            {r
              ? t('Xem đợt đang mở và nộp hồ sơ ở mục bên dưới.')
              : t('Theo dõi thông báo của Phòng Công tác Sinh viên để biết thời gian nộp.')}
          </p>
        </div>
      )}
    </section>
  );
}

/** Lịch sử đơn: thẻ trên điện thoại, bảng trên màn hình rộng — như "Lịch sử đăng ký BHYT". */
function HistoryCard({ history, awardOf, onOpen }: {
  history: TuitionExemptionApplication[]; awardOf: AwardOf; onOpen: (id: number) => void;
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
      <div className="divide-y divide-line2 md:hidden">
        {history.map((app) => (
          <article key={app.id} className="space-y-3 px-4 py-4">
            <div className="flex min-w-0 items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-ink">{app.round_title}</p>
                <p className="mt-1 text-xs text-muted">{t('Nộp lúc {submittedAt}', { submittedAt: fmtDateTime(app.submitted_at) })}</p>
              </div>
              <StatusBadge status={app.status} label={t(app.status_label)} />
            </div>
            {app.categories.length > 0 && (
              <p className="text-xs text-ink-3"><span className="text-muted">{t('Đối tượng:')} </span>{categoryNames(app, t)}</p>
            )}
            {awardText(app, awardOf(app), t) && (
              <p className="text-xs text-ink-3"><span className="text-muted">{t('Được giảm:')} </span>{awardText(app, awardOf(app), t)}</p>
            )}
            <div className="flex [&>button]:w-full">
              <DetailButton onClick={() => onOpen(app.id)} />
            </div>
          </article>
        ))}
      </div>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className={THEAD_ROW}>
              <th className={cn(TH, 'w-[26%]')}>{t('Đợt')}</th>
              <th className={cn(TH, 'px-3')}>{t('Đối tượng')}</th>
              <th className={cn(TH, 'px-3')}>{t('Ngày nộp')}</th>
              <th className={cn(TH, 'px-3')}>{t('Trạng thái')}</th>
              <th className={cn(TH, 'px-3 text-right')}>{t('Được giảm')}</th>
              <th className={cn(TH, 'text-right')}>{t('Thao tác')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line2">
            {history.map((app) => (
              <tr key={app.id} className="hover:bg-surface-subtle transition-colors">
                <td className="px-5 py-3 text-sm font-medium text-ink">
                  {app.round_title}
                  <span className="mt-0.5 block text-xs font-normal text-muted">{t(app.submission_kind_label)}</span>
                </td>
                <td className="max-w-[240px] px-3 py-3 text-ink-3">
                  <span className="line-clamp-2" title={categoryNames(app, t) || undefined}>{categoryNames(app, t) || '—'}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-3 text-meta text-ink-3">{fmtDateTime(app.submitted_at)}</td>
                <td className="px-3 py-3"><StatusBadge status={app.status} label={t(app.status_label)} /></td>
                <td className="whitespace-nowrap px-3 py-3 text-right text-meta text-ink-3">{awardText(app, awardOf(app), t) || '—'}</td>
                <td className="px-5 py-3 text-right"><DetailButton onClick={() => onOpen(app.id)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Khối nộp hồ sơ: diện đang hưởng + ô đợt đang mở — như "Tham gia Bảo hiểm Y tế". */
function ApplyCard({ state }: { state: TuitionExemptionState }) {
  const t = useT();
  const r = state.round;
  const plan = state.plan;
  const app = state.application;
  const Icon = plan ? ACTION_ICON[plan.action] : FilePlus2;
  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}>{t('Nộp hồ sơ miễn giảm học phí')}</h2>
      </div>
      <div className="p-5 space-y-6">
        {plan && plan.renewals.length > 0 && (
          <div className="rounded-lg border border-primary-line bg-primary-soft p-4">
            <h3 className="text-sm font-semibold text-ink">{t('Diện bạn đang được hưởng')}</h3>
            <ul className="mt-2 divide-y divide-primary-line/60">
              {plan.renewals.map((c) => (
                <li key={c.code} className="flex flex-wrap items-center gap-2 py-2.5">
                  <div className="min-w-[180px] flex-1">
                    <div className="text-sm font-medium text-ink">{t(c.name)}</div>
                    {c.last_verified && <div className="text-xs text-muted">{t('Xác nhận gần nhất: {lastVerified}', { lastVerified: c.last_verified })}</div>}
                  </div>
                  <span className={cn(badge.base, MODE_BADGE[c.mode])}>
                    {c.mode === 'confirm' ? t('Chỉ cần xác nhận') : t('Cần bổ sung giấy tờ')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className={cn(plan && plan.renewals.length > 0 && 'border-t border-line2 pt-5')}>
          <h3 className="text-sm font-semibold text-ink">{t('Đợt nhận hồ sơ')}</h3>
          <p className="mb-4 text-sm text-muted">
            {t('Phòng Công tác Sinh viên nhận hồ sơ miễn giảm học phí theo từng đợt trong học kỳ.')}
          </p>
          {r ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col justify-between rounded-lg border border-line bg-surface-subtle p-4">
                <div>
                  <h3 className="text-sm font-semibold text-ink">{r.title}</h3>
                  <p className="mt-1 text-xs text-muted">{t('{termLabel} · Đang mở', { termLabel: t(r.term_label) })}</p>
                  <p className="mt-1 text-xs font-medium text-ink">{t('Hạn cuối nộp: {closesAt}', { closesAt: fmtDateTime(r.closes_at) })}</p>
                </div>
                <div className="mt-4">
                  {app ? (
                    <button disabled className={cn(ui.btnOutline, 'w-full cursor-not-allowed border-line bg-surface-muted text-faint')}>
                      {t('Đã nộp đơn đợt này')}
                    </button>
                  ) : plan ? (
                    <Link prefetch href={`${BASE}/nop-ho-so`} className={cn(ui.btnPrimary, 'w-full text-center')}>
                      <Icon size={16} /> {t(plan.action_label)}
                    </Link>
                  ) : (
                    <button disabled className={cn(ui.btnOutline, 'w-full cursor-not-allowed border-line bg-surface-muted text-faint')}>
                      {t('Chưa mở')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <p className="rounded-lg border border-line bg-surface-subtle px-4 py-3 text-sm text-muted">
              {t('Hiện chưa có đợt nhận hồ sơ nào đang mở.')}
            </p>
          )}
          {plan && plan.inactive_history.length > 0 && (
            <p className="mt-3 text-meta text-muted">
              {t('Diện không còn nhận hồ sơ ở đợt này: {inactiveHistory}.', { inactiveHistory: plan.inactive_history.map((c) => c.name).join(', ') })}
            </p>
          )}
        </div>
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
  // Một kết quả / kỳ: đơn nào thuộc kỳ đó thì hiện kết quả của kỳ.
  const awardOf = useCallback<AwardOf>(
    (app) => state?.awards.find((a) => a.term_code === app.term_code), [state]);
  const openApp = openId ? state?.history.find((a) => a.id === openId) : undefined;

  const load = useCallback(() => {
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

  function closeModal() {
    setOpenId(null);
    if (window.location.search) router.replace(BASE, { scroll: false });
  }

  if (!state && !error) {
    return (
      <div className="flex items-center justify-center h-64 text-muted">
        <Loader2 size={26} className="animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBox text={error} />}

      {state && (
        <>
          <CurrentCard state={state} awardOf={awardOf} onOpen={setOpenId} />
          {state.awards.length > 0 && <AwardCard awards={state.awards} />}
          {state.history.length > 0 && <HistoryCard history={state.history} awardOf={awardOf} onOpen={setOpenId} />}
          <ApplyCard state={state} />
        </>
      )}

      {openId && (
        <TuitionApplicationModal id={openId} award={openApp && awardOf(openApp)} onClose={closeModal} onUpdated={load} />
      )}

      <p className="text-xs text-muted">
        {t('Hồ sơ miễn giảm học phí do Phòng Công tác Sinh viên tiếp nhận và xét duyệt. Nếu thông tin có sai sót, vui lòng liên hệ Phòng Công tác Sinh viên để được hỗ trợ.')}
      </p>
    </div>
  );
}
