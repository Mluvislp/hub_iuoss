'use client';

import { SubmittedInsuranceInfo } from '@/components/submitted-insurance-info';
import { InsuranceStatus } from '@/components/insurance-status';
import { InsuranceSupplement } from '@/components/insurance-supplement';
import { useEffect, useState } from 'react';
import { InsuranceModal } from '@/components/insurance-modal';
import { InsuranceTimeline, historyTimeline } from '@/components/insurance-timeline';
import { RejectionNotice } from '@/components/rejection-notice';
import { InfoTooltip } from '@/components/info-tooltip';
import Link from 'next/link';
import { useT, type TFunction } from '@/lib/i18n';
import { getVisibleInsurancePeriods } from '@/lib/insurance-periods';
import { AlertCircle, ClipboardCheck, FileClock, Globe, History, Hospital, Loader2, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { ui, accentIcon, notice, noticeIcon, subtle } from '@/lib/ui';
import { cn, formatDate } from '@/lib/utils';
import { HealthValidityBadge, daysLeft, validityState } from '@/components/health-insurance';
import type { ExternalInsuranceDeclaration, HealthInsuranceCard, HealthInsuranceData, HospitalChangeRequestRow } from '@/lib/types';

/** Ngưỡng nhắc gia hạn — dưới mức này thì hiện dòng lưu ý. */
const EXPIRING_SOON_DAYS = 60;

/** Mã đợt lưu trong DB → tên hiển thị. */
const PERIOD_LABELS: Record<string, string> = {
  MAIN: 'Đợt 1',
  Q2: 'Đợt 2',
  Q3: 'Đợt 3',
  Q4: 'Đợt 4',
};
const PERIOD_SEQUENCE = ['MAIN', 'Q2', 'Q3', 'Q4'];

/** Chú thích ngắn cho các chức năng dễ gây nhầm lẫn (hiện qua icon ⓘ cạnh tiêu đề cụm). */
const EXTERNAL_DECLARATION_HINT =
  'Dùng khi bạn đã có thẻ BHYT mua ở nơi khác (không qua trường) — khai báo để trường ghi nhận, tránh phải mua trùng thẻ tại trường.';
const HOSPITAL_CHANGE_HINT =
  '"Nơi khám chữa bệnh ban đầu" là cơ sở y tế ghi trên thẻ BHYT mà bạn đăng ký khám khi cần. Dùng chức năng này để đổi sang cơ sở khác — chỉ áp dụng với thẻ BHYT mua tại trường.';

/** Tiêu đề cột dùng chung cho mọi bảng trên trang. */
const TH = 'px-5 py-2.5 text-left text-xs font-medium text-muted';
const THEAD_ROW = 'border-b border-line bg-surface-subtle';

/** Tiêu đề phụ cho khối lịch sử lồng trong cụm (action + lịch sử chung 1 card). */
const SUBHEADING = 'flex items-center justify-between gap-3 border-t border-line2 px-5 py-3';
const SUBHEADING_TITLE = 'flex items-center gap-2 text-sm font-semibold text-ink';

function Empty() {
  const t = useT();
  return <span className="italic font-normal text-muted">{t('Chưa cập nhật')}</span>;
}

function DefRow({ label, value }: { label: string; value: React.ReactNode }) {
  const t = useT();
  return (
    <div className={ui.dtRow}>
      <span className={ui.dtLabel}>{t(label)}</span>
      <span className={ui.dtValue}>{value || <Empty />}</span>
    </div>
  );
}

/**
 * Nơi đăng ký KCB: ưu tiên TÊN cơ sở, mã xuống dòng phụ.
 * Mã không có trong danh mục `hospitals` → chỉ hiện mã, không bịa tên.
 */
function HospitalValue({ card }: { card: HealthInsuranceCard }) {
  if (!card.hospital_code) return null;
  if (!card.hospital_name) {
    return <span className="font-mono text-meta">{card.hospital_code}</span>;
  }
  return (
    <span className="block">
      <span className="block">{card.hospital_name}</span>
      <span className="block mt-0.5 font-mono text-xs font-normal text-muted">
        {card.hospital_code}
      </span>
    </span>
  );
}

/** Khoảng hiệu lực "từ – đến"; thiếu vế nào thì nói rõ vế đó. */
function periodText(card: HealthInsuranceCard, t: TFunction): string {
  if (!card.valid_from && !card.valid_until) return '';
  if (!card.valid_from) return t('Đến {date}', { date: formatDate(card.valid_until) });
  if (!card.valid_until) return t('Từ {date}', { date: formatDate(card.valid_from) });
  return `${formatDate(card.valid_from)} — ${formatDate(card.valid_until)}`;
}

function hideHistoricalCardDetails(card: HealthInsuranceCard): boolean {
  return !!card.registration_type_code && !['DHQT', 'KTX_DHQG', 'DHQT_DN_SV', 'NGOAI_TRUONG'].includes(card.registration_type_code);
}

function ExternalDeclarationDetail({ row }: { row: ExternalInsuranceDeclaration }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<import('@/lib/types').SubmittedInsurance | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let active = true;
    api.externalInsurance.detail(row.id).then(d => { if (active) setDetail(d); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [open, row.id]);
  const status = detail?.status || row.status;
  return <>
    <button type="button" className={ui.btnSecondary} onClick={() => { setError(''); setOpen(true); }}>
      <FileClock className="h-4 w-4" />{t('Chi tiết')}
    </button>
    {open && <InsuranceModal eyebrow={t('Khai báo BHYT tại nơi khác')} title={t('Bản khai #') + row.id} onClose={() => setOpen(false)}>
      {error && <p role="alert" className="mb-4 rounded-lg border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger-text">{t(error)}</p>}
      {detail ? <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-muted">{t('Trạng thái hiện tại')}</span><InsuranceStatus status={status} /></div>
        <RejectionNotice rejected={status === 'rejected'} eyebrow={t('Bản khai bị từ chối')} note={detail.review_note} />
        <SubmittedInsuranceInfo data={detail} external />
        <InsuranceTimeline items={historyTimeline(detail.history, 'external')} empty={t('Bản khai chưa có lịch sử chi tiết.')} />
      </div> : !error && <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted"><Loader2 size={16} className="animate-spin" />{t('Đang tải…')}</p>}
    </InsuranceModal>}
  </>;
}

function HospitalChangeDetail({ row, className }: { row: HospitalChangeRequestRow; className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<import('@/lib/types').SubmittedInsurance | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let active = true;
    api.hospitalChange.detail(row.id).then(d => { if (active) setDetail(d); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [open, row.id]);
  const status = detail?.status || row.status;
  const oldHospital = detail?.old_hospital?.name || detail?.old_hospital?.code || row.old_hospital_name || row.old_hospital_code || '—';
  const newHospital = detail?.display?.hospital_code || row.hospital_name || row.hospital_code;
  return <>
    <button type="button" className={cn(ui.btnSecondary, className)} onClick={() => { setError(''); setOpen(true); }}>
      <FileClock className="h-4 w-4" />{t('Chi tiết')}
    </button>
    {open && <InsuranceModal eyebrow={t('Đổi nơi khám chữa bệnh ban đầu')} title={t('Yêu cầu #') + row.id} onClose={() => setOpen(false)}>
      {error && <p role="alert" className="mb-4 rounded-lg border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger-text">{t(error)}</p>}
      {detail ? <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-muted">{t('Trạng thái hiện tại')}</span><InsuranceStatus status={status} /></div>
        <RejectionNotice rejected={status === 'rejected'} eyebrow={t('Yêu cầu bị từ chối')} note={detail.review_note} />
        <p className="rounded-lg border border-line bg-slate-50 px-4 py-3 text-sm">
          <span className="text-muted">{t('Nơi KCB ban đầu:')} </span>
          <span className="text-muted line-through">{oldHospital}</span>
          {' → '}<span className="font-medium text-ink">{newHospital}</span>
        </p>
        <SubmittedInsuranceInfo data={detail} hospitalChange />
        <InsuranceTimeline items={historyTimeline(detail.history, 'hospital-change')} empty={t('Yêu cầu chưa có lịch sử chi tiết.')} />
      </div> : !error && <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted"><Loader2 size={16} className="animate-spin" />{t('Đang tải…')}</p>}
    </InsuranceModal>}
  </>;
}

export default function HealthInsurancePage() {
  const t = useT();
  const [data, setData] = useState<HealthInsuranceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.healthInsurance.get()
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : t('Không thể tải dữ liệu.')))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64 text-muted">
        <Loader2 size={26} className="animate-spin" />
      </div>
    );
  }

  const current = data?.current ?? null;
  const history = data?.history ?? [];
  const showCoverage = current && !hideHistoricalCardDetails(current);
  const remaining = showCoverage ? daysLeft(current.valid_until) : null;
  const expiringSoon = remaining !== null && remaining <= EXPIRING_SOON_DAYS;
  const period = showCoverage ? periodText(current, t) : '';

  const hospitalChange = data?.hospital_change;
  const hospitalChangeOpen = !!hospitalChange?.config && hospitalChange.config.status === 'open';
  const hospitalChangeEnabled = hospitalChangeOpen && !!hospitalChange?.has_source;

  return (
    <div className="space-y-6">
      {error && (
        <div className={cn(notice.base, notice.warning)}>
          <AlertCircle className={noticeIcon.warning} />
          {t(error)}
        </div>
      )}

      {/* ══ Cụm 1 — Thẻ BHYT ════════════════════════════════ */}
      <section className={ui.card}>
        <div className={ui.cardHeader}>
          <div>
            <h2 className={ui.sectionTitle}>
              <ShieldCheck size={16} className={accentIcon.success} />
              {t('Thẻ bảo hiểm y tế')}
            </h2>
            <p className="mt-1 text-xs font-normal text-muted">
              {t('Cần cập nhật thông tin? Tạo yêu cầu tại mục "Tạo yêu cầu mới".')}
            </p>
          </div>
          {showCoverage && <HealthValidityBadge validUntil={current.valid_until} />}
        </div>

        {current ? (
          <div className="px-5 py-5">
            {/* Mã thẻ là thứ SV cần nhất khi đi khám → cho nổi lên trên cùng. */}
            <div className={cn(subtle, 'px-5 py-4')}>
              <div className={ui.label}>{t('Mã thẻ BHYT')}</div>
              <div className="mt-1.5 font-mono text-xl font-semibold text-ink tracking-wide break-all">
                {current.medical_insurance_code || <Empty />}
              </div>
              {period && <div className="mt-2 text-meta text-muted">{t('Giá trị sử dụng: {period}', { period })}</div>}
            </div>

            {expiringSoon && (
              <p className="mt-3 flex items-start gap-2 text-meta text-warning-text">
                <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
                <span>
                  {t('Thẻ còn hiệu lực {remaining} ngày. Vui lòng theo dõi thông báo gia hạn từ Phòng Công tác Sinh viên.', { remaining })}
                </span>
              </p>
            )}

            <dl className="mt-4">
              <DefRow
                label={t('Mã số BHXH')}
                value={
                  current.social_insurance_code && (
                    <span className="font-mono text-meta">{current.social_insurance_code}</span>
                  )
                }
              />
              {showCoverage && <DefRow
                label={t('Nơi đăng ký khám chữa bệnh')}
                // HospitalValue trả null khi thiếu mã, nhưng bản thân phần tử JSX luôn
                // "truthy" → DefRow không hiện "Chưa cập nhật". Kiểm tra ở đây.
                value={current.hospital_code ? <HospitalValue card={current} /> : null}
              />}
              <DefRow label={t('Diện đăng ký')} value={t(current.registration_type)} />
              <DefRow label={t('Năm tham gia')} value={current.registration_year} />
            </dl>
          </div>
        ) : (
          <div className="px-5 py-10 text-center">
            <p className="text-sm text-muted">{t('Chưa có thông tin bảo hiểm y tế.')}</p>
            <p className="mt-1.5 text-meta text-muted">
              {t('Trường hợp đã tham gia BHYT tại trường, vui lòng liên hệ Phòng Công tác Sinh viên để được cập nhật.')}
            </p>
          </div>
        )}

        {history.length > 0 && (
          <>
            <div className={SUBHEADING}>
              <h3 className={SUBHEADING_TITLE}>
                <History size={15} className={accentIcon.neutral} />
                {t('Các thẻ trước đây')}
              </h3>
              <span className="text-xs text-muted">{t('{count} thẻ', { count: history.length })}</span>
            </div>
            <div className="divide-y divide-line2 md:hidden">
              {history.map(card => (
                <article key={card.id} className="space-y-3 px-4 py-4">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm font-semibold text-ink">
                        {card.medical_insurance_code || t('Chưa có mã thẻ')}
                      </p>
                      <p className="mt-1 text-xs text-muted">{t(card.registration_type || t('Chưa xác định diện tham gia'))}</p>
                    </div>
                    <span className="shrink-0 rounded-full border border-line bg-surface-subtle px-2.5 py-1 text-xs font-medium text-ink-3">
                      {card.registration_year || '—'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    <div>
                      <span className="block text-muted">{t('Mã số BHXH')}</span>
                      <span className="mt-0.5 block break-all font-mono text-ink">{card.social_insurance_code || '—'}</span>
                    </div>
                    {!hideHistoricalCardDetails(card) && <div>
                      <span className="block text-muted">{t('Giá trị sử dụng')}</span>
                      <span className="mt-0.5 block text-ink">{periodText(card, t) || '—'}</span>
                    </div>}
                  </div>
                  {!hideHistoricalCardDetails(card) && (card.hospital_name || card.hospital_code) && (
                    <p className="border-t border-line2 pt-2 text-xs text-ink-3">
                      <span className="text-muted">{t('Nơi đăng ký KCB:')} </span>
                      {card.hospital_name || card.hospital_code}
                    </p>
                  )}
                </article>
              ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className={THEAD_ROW}>
                    <th className={TH}>{t('Mã thẻ')}</th>
                    <th className={cn(TH, 'px-3')}>{t('Mã số BHXH')}</th>
                    <th className={cn(TH, 'px-3')}>{t('Nơi đăng ký KCB')}</th>
                    <th className={cn(TH, 'px-3')}>{t('Diện đăng ký')}</th>
                    <th className={cn(TH, 'px-3')}>{t('Năm')}</th>
                    <th className={TH}>{t('Giá trị sử dụng')}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((card) => (
                    <tr
                      key={card.id}
                      className="border-b border-line2 last:border-0 hover:bg-surface-subtle transition-colors"
                    >
                      <td className="px-5 py-3 text-meta text-ink">
                        {card.medical_insurance_code || '—'}
                      </td>
                      <td className="px-3 py-3 text-meta text-ink">{card.social_insurance_code || '—'}</td>
                      <td className="px-3 py-3 text-ink-3 max-w-[220px]">
                        {!hideHistoricalCardDetails(card) && <span
                          className="line-clamp-2"
                          title={[card.hospital_name, card.hospital_code].filter(Boolean).join(' — ') || undefined}
                        >
                          {card.hospital_name || card.hospital_code || '—'}
                        </span>}
                      </td>
                      <td className="px-3 py-3 text-ink-3 max-w-[220px]">
                        <span className="line-clamp-2" title={t(card.registration_type ?? undefined)}>
                          {t(card.registration_type || '—')}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-ink-3">{card.registration_year || '—'}</td>
                      <td
                        className={cn(
                          'px-5 py-3 text-meta whitespace-nowrap',
                          validityState(card.valid_until) === 'expired' ? 'text-muted' : 'text-ink',
                        )}
                      >
                        {hideHistoricalCardDetails(card) ? null : periodText(card, t) || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* ══ Cụm 2 — Đăng ký BHYT tại trường + lịch sử ═══════ */}
      <section className={ui.card}>
        <div className={ui.cardHeader}>
          <h2 className={ui.sectionTitle}>
            <ClipboardCheck size={16} className={accentIcon.primary} />
            {t('Đăng ký BHYT tại trường')}
          </h2>
        </div>
        <div className="p-5">
          <div className="grid sm:grid-cols-2 gap-4">
            {getVisibleInsurancePeriods(data?.periods ?? []).map((p) => {
              const isOpen = p.status === 'open';
              // Mã đợt trong DB viết hoa ('MAIN'/'Q2'…), ở đây viết thường — so sánh cùng dạng.
              const periodCode = p.registration_period.toUpperCase();
              const periodIndex = PERIOD_SEQUENCE.indexOf(periodCode);
              const blockingRegistration = data?.registrations?.find((r) => {
                const registeredPeriodIndex = PERIOD_SEQUENCE.indexOf(r.registration_period?.toUpperCase());
                return r.registration_year === p.registration_year
                  && registeredPeriodIndex >= 0
                  && registeredPeriodIndex <= periodIndex;
              });
              const blockedByEarlierRegistration = !!blockingRegistration;
              const blocked = !data?.is_eligible || blockedByEarlierRegistration;
              return (
                <div key={`${p.id}-${p.registration_year}`} className="p-4 rounded-lg border border-line bg-white flex flex-col justify-between">
                  <div>
                    <h3 className="font-semibold text-ink text-sm">{p.name}</h3>
                    <p className="text-xs text-muted mt-1">
                      {isOpen
                        ? t('Đang mở · Hạn cuối {endDate}', { endDate: formatDate(p.end_date) })
                        : p.status === 'expired'
                          ? t('Đã kết thúc')
                          : t('Dự kiến mở từ {startDate}', { startDate: formatDate(p.start_date) })}
                    </p>
                  </div>
                  <div className="mt-4">
                    {isOpen && blocked ? (
                      // Nút xanh mờ 50% trông như lỗi hiển thị → dùng đúng kiểu nút vô hiệu như "Chưa mở".
                      <button disabled className={ui.btnOutline + " w-full bg-surface-muted text-faint border-line cursor-not-allowed"}>
                        {!data?.is_eligible ? t('Không đủ điều kiện') : t('Đã đăng ký đợt trước')}
                      </button>
                    ) : isOpen ? (
                      <Link prefetch
                        href={`/dashboard/bao-hiem-y-te/dang-ky?period=${p.id}`}
                        className={cn(ui.btnPrimary, "w-full text-center")}
                        onClick={(e) => {
                          if (blocked) e.preventDefault();
                        }}
                        aria-disabled={blocked}
                        style={blocked ? { pointerEvents: 'none', opacity: 0.5 } : {}}
                      >
                        {!data?.is_eligible
                          ? t('Không đủ điều kiện')
                          : blockedByEarlierRegistration
                            ? t('Đã đăng ký đợt trước')
                            : t('Đăng ký ngay')}
                      </Link>
                    ) : p.status === 'expired' ? (
                      <button disabled className={ui.btnOutline + " w-full bg-surface-muted text-faint border-line cursor-not-allowed"}>
                        {t('Đã kết thúc')}
                      </button>
                    ) : (
                      <button disabled className={ui.btnOutline + " w-full bg-surface-muted text-faint border-line cursor-not-allowed"}>
                        {t('Chưa mở')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {data?.registrations && data.registrations.length > 0 && (
          <>
            <div className={SUBHEADING}>
              <h3 className={SUBHEADING_TITLE}>
                <History size={15} className={accentIcon.neutral} />
                {t('Lịch sử đăng ký BHYT')}
              </h3>
            </div>
            <div className="divide-y divide-line2 md:hidden">
              {data.registrations.map(reg => (
                <article key={reg.id} className="space-y-3 px-4 py-4">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">
                        {t('{period} năm {registrationYear}', { period: t(PERIOD_LABELS[reg.registration_period?.toUpperCase()] ?? reg.registration_period), registrationYear: reg.registration_year })}
                      </p>
                      <p className="mt-1 text-xs text-muted">{t('Đăng ký lúc {createdAt}', { createdAt: new Date(reg.created_at).toLocaleString('vi-VN') })}</p>
                    </div>
                    <InsuranceStatus status={reg.status} />
                  </div>
                  <div className="flex [&>button]:w-full">
                    <InsuranceSupplement id={reg.id} onUpdated={() => { api.healthInsurance.get().then(setData).catch(e => setError(e.message)); }} />
                  </div>
                </article>
              ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className={THEAD_ROW}>
                    <th className={cn(TH, 'w-[28%]')}>{t('Đợt')}</th>
                    <th className={cn(TH, 'w-[28%]')}>{t('Ngày đăng ký')}</th>
                    <th className={cn(TH, 'w-[24%]')}>{t('Trạng thái')}</th>
                    <th className={cn(TH, 'text-right')}>{t('Thao tác')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line2">
                  {data.registrations.map(reg => (
                    <tr key={reg.id} className="hover:bg-surface-subtle transition-colors">
                      <td className="px-5 py-3 font-medium text-sm text-ink">
                        {t('{period} năm {registrationYear}', { period: t(PERIOD_LABELS[reg.registration_period?.toUpperCase()] ?? reg.registration_period), registrationYear: reg.registration_year })}
                      </td>
                      <td className="px-5 py-3 text-meta text-ink-3">{new Date(reg.created_at).toLocaleString('vi-VN')}</td>
                      <td className="px-5 py-3">
                        <InsuranceStatus status={reg.status} />
                      </td>
                      <td className="px-5 py-3 text-right"><InsuranceSupplement id={reg.id} onUpdated={() => { api.healthInsurance.get().then(setData).catch(e => setError(e.message)); }} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* ══ Cụm 3 — Khai báo BHYT tại nơi khác + lịch sử ════ */}
      <section className={ui.card}>
        <div className={cn(ui.cardHeader, 'flex-col items-start gap-2 sm:flex-row sm:items-center')}>
          <h2 className={ui.sectionTitle}>
            <Globe size={16} className={accentIcon.primary} />
            {t('Khai báo BHYT tại nơi khác')}
            <InfoTooltip text={t(EXTERNAL_DECLARATION_HINT)} />
          </h2>
          <Link prefetch href="/dashboard/bao-hiem-y-te/khai-noi-khac" className={cn(ui.btnOutline, 'w-full shrink-0 sm:w-auto')}>{t('Khai thông tin')}</Link>
        </div>
        <p className="px-5 py-3 text-meta text-muted">
          {t('Đã có thẻ BHYT mua ở nơi khác? Khai báo để trường ghi nhận và xác nhận.')}
        </p>

        {data?.external_declarations && data.external_declarations.length > 0 && (
          <>
            <div className={SUBHEADING}>
              <h3 className={SUBHEADING_TITLE}>
                <History size={15} className={accentIcon.neutral} />
                {t('Lịch sử khai báo BHYT tại nơi khác')}
              </h3>
            </div>
            <div className="divide-y divide-line2 md:hidden">
              {data.external_declarations.map(row => (
                <article key={row.id} className="space-y-3 px-4 py-4">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm font-semibold text-ink">{row.medical_insurance_code}</p>
                      <p className="mt-1 text-xs text-muted">{t('Khai lúc {createdAt}', { createdAt: new Date(row.created_at).toLocaleString('vi-VN') })}</p>
                    </div>
                    <InsuranceStatus status={row.status} />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-ink-3">{formatDate(row.valid_from)} — {formatDate(row.valid_until)}</p>
                    <ExternalDeclarationDetail row={row} />
                  </div>
                </article>
              ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead><tr className={THEAD_ROW}>
                  <th className={TH}>{t('Mã thẻ')}</th>
                  <th className={TH}>{t('Giá trị sử dụng')}</th>
                  <th className={TH}>{t('Ngày khai')}</th>
                  <th className={TH}>{t('Trạng thái')}</th>
                  <th className={cn(TH, 'text-right')}>{t('Thao tác')}</th>
                </tr></thead>
                <tbody className="divide-y divide-line2">
                  {data.external_declarations.map(row => (
                    <tr key={row.id} className="hover:bg-surface-subtle transition-colors">
                      <td className="px-5 py-3 text-meta font-mono">{row.medical_insurance_code}</td>
                      <td className="px-5 py-3 text-meta whitespace-nowrap">{formatDate(row.valid_from)} — {formatDate(row.valid_until)}</td>
                      <td className="px-5 py-3 text-meta whitespace-nowrap">{new Date(row.created_at).toLocaleString('vi-VN')}</td>
                      <td className="px-5 py-3"><InsuranceStatus status={row.status} /></td>
                      <td className="px-5 py-3 text-right"><ExternalDeclarationDetail row={row} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* ══ Cụm 4 — Đổi nơi khám chữa bệnh ban đầu + lịch sử ═ */}
      <section className={ui.card}>
        <div className={cn(ui.cardHeader, 'flex-col items-start gap-2 sm:flex-row sm:items-center')}>
          <h2 className={ui.sectionTitle}>
            <Hospital size={16} className={accentIcon.primary} />
            {t('Đổi nơi khám chữa bệnh ban đầu')}
            <InfoTooltip text={t(HOSPITAL_CHANGE_HINT)} />
          </h2>
          {hospitalChangeEnabled ? (
            <Link prefetch href="/dashboard/bao-hiem-y-te/doi-noi-kcb" className={cn(ui.btnOutline, 'w-full shrink-0 sm:w-auto')}>{t('Gửi yêu cầu')}</Link>
          ) : (
            <button disabled className={cn(ui.btnOutline, 'w-full shrink-0 cursor-not-allowed border-line bg-surface-muted text-faint sm:w-auto')}>
              {hospitalChangeOpen ? t('Chưa đủ điều kiện') : t('Chưa mở')}
            </button>
          )}
        </div>
        <p className="px-5 py-3 text-meta text-muted">
          {!hospitalChangeOpen
            ? t('Chưa mở đợt nhận yêu cầu.')
            : !hospitalChange?.has_source
              ? t('Chỉ áp dụng khi đã có thẻ BHYT mua tại trường (đơn đã Phát hành hoặc thẻ diện ĐHQT còn hạn).')
              : t('{name} · Hạn cuối {endDate}.', { name: hospitalChange.config!.name, endDate: formatDate(hospitalChange.config!.end_date) })}
        </p>

        {!!hospitalChange?.requests.length && (
          <>
            <div className={SUBHEADING}>
              <h3 className={SUBHEADING_TITLE}>
                <History size={15} className={accentIcon.neutral} />
                {t('Lịch sử yêu cầu đổi nơi khám chữa bệnh ban đầu')}
              </h3>
            </div>
            <div className="divide-y divide-line2 md:hidden">
              {hospitalChange.requests.map(row => (
                <article key={row.id} className="space-y-3 px-4 py-4">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">{t('{period} năm {intakeYear}', { period: t(PERIOD_LABELS[row.intake_period] ?? row.intake_period), intakeYear: row.intake_year })}</p>
                      <p className="mt-1 text-xs text-muted">{t('Gửi lúc {createdAt}', { createdAt: new Date(row.created_at).toLocaleString('vi-VN') })}</p>
                    </div>
                    <InsuranceStatus status={row.status} />
                  </div>
                  <p className="text-xs text-ink-3">
                    <span className="text-muted line-through">{row.old_hospital_name || row.old_hospital_code || '—'}</span>
                    {' → '}<span className="font-medium text-ink">{row.hospital_name || row.hospital_code}</span>
                  </p>
                  <HospitalChangeDetail row={row} className="w-full" />
                </article>
              ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead><tr className={THEAD_ROW}>
                  <th className={TH}>{t('Đợt')}</th>
                  <th className={TH}>{t('Nơi KCB cũ → mới')}</th>
                  <th className={TH}>{t('Ngày gửi')}</th>
                  <th className={TH}>{t('Trạng thái')}</th>
                  <th className={cn(TH, 'text-right')}>{t('Thao tác')}</th>
                </tr></thead>
                <tbody className="divide-y divide-line2">
                  {hospitalChange.requests.map(row => (
                    <tr key={row.id} className="hover:bg-surface-subtle transition-colors">
                      <td className="px-5 py-3 font-medium text-sm text-ink whitespace-nowrap">{t('{period} năm {intakeYear}', { period: t(PERIOD_LABELS[row.intake_period] ?? row.intake_period), intakeYear: row.intake_year })}</td>
                      <td className="px-5 py-3 text-meta text-ink-3 max-w-[320px]">
                        <span className="text-muted line-through">{row.old_hospital_name || row.old_hospital_code || '—'}</span>
                        {' → '}<span className="font-medium text-ink">{row.hospital_name || row.hospital_code}</span>
                      </td>
                      <td className="px-5 py-3 text-meta whitespace-nowrap">{new Date(row.created_at).toLocaleString('vi-VN')}</td>
                      <td className="px-5 py-3"><InsuranceStatus status={row.status} /></td>
                      <td className="px-5 py-3 text-right">
                        <HospitalChangeDetail row={row} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <p className="text-xs text-muted">
        {t('Thông tin BHYT do Phòng Công tác Sinh viên quản lý. Nếu phát hiện sai sót, vui lòng liên hệ Phòng Công tác Sinh viên để được điều chỉnh.')}
      </p>
    </div>
  );
}
