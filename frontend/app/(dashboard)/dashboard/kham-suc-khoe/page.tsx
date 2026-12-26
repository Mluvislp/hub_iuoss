'use client';

import { RejectionNotice } from '@/components/rejection-notice';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle, AlertTriangle, CalendarClock, Check, ChevronRight, ClipboardCheck,
  HeartPulse, Loader2, Lock, MapPin, PencilLine, Repeat, Stethoscope, Users,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { badge, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { HealthCheckOptionState, HealthCheckResponse, HealthCheckState, Province } from '@/lib/types';
import {
  ChoiceTile, DeclarationFields, DeclarationSummary, useDeclarationDraft,
} from '../khai-bao-ngoai-tru/DeclarationForm';
import { FormBusy } from '@/components/form-busy';
import { EvidenceThumbs } from './Evidence';
import ExaminedWizard from './ExaminedWizard';
import CccdForm from './CccdForm';
import ConsentBox from './ConsentBox';
import SlotPicker from './SlotPicker';
import ExamTicket from './ExamTicket';
import CancelRequest from './CancelRequest';

const STATUS_BADGE: Record<string, string> = {
  pending: badge.warning,
  approved: badge.success,
  rejected: badge.danger,
  registered: badge.info,
  attended: badge.success,
  absent: badge.neutral,
  not_examined: badge.danger,
  outside_exam: badge.success,
  enterprise: badge.warning,
  card_ineligible: badge.warning,
};

function fmtDateTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ' +
    d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function Breadcrumb() {
  const t = useT();
  return (
    <nav className="flex items-center gap-1.5 text-meta text-muted">
      <Link href="/dashboard" className="hover:text-ink">{t('Bảng thông tin')}</Link>
      <ChevronRight size={14} className="text-faint" />
      <span className="text-ink font-medium">{t('Khám sức khỏe')}</span>
    </nav>
  );
}

function ErrorBox({ text }: { text: string }) {
  const t = useT();
  return (
    <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-lg bg-danger-soft border border-danger-line text-danger-text text-sm">
      <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />{t(text)}
    </div>
  );
}

/** Thông tin gói khám của đợt. */
function PackageInfo({ state }: { state: HealthCheckState }) {
  const t = useT();
  const r = state.round!;
  return (
    <div className="rounded-lg border border-line divide-y divide-line2 text-sm">
      <div className="px-4 py-3">
        <div className="text-xs font-medium text-muted mb-0.5">{t('Tên gói')}</div>
        <div className="font-semibold text-ink">{r.package_name}</div>
      </div>
      <div className="px-4 py-3">
        <div className="text-xs font-medium text-muted mb-1">{t('Nội dung')}</div>
        <div className="space-y-1.5 text-ink leading-relaxed">
          {r.package_lines.map((l, i) => l.bullet ? (
            <div key={i} className="flex gap-2 pl-1">
              <span className="text-primary mt-[0.55em] w-1.5 h-1.5 rounded-full bg-primary flex-shrink-0" />
              <span>{t(l.text)}</span>
            </div>
          ) : (
            <p key={i}>{t(l.text)}</p>
          ))}
        </div>
      </div>
      {r.schedule_note && (
        <div className="px-4 py-3 flex items-start gap-2">
          <CalendarClock size={15} className="text-slate-500 mt-0.5 flex-shrink-0" />
          <div>
            <div className="text-xs font-medium text-muted mb-0.5">{t('Thời gian và địa điểm dự kiến')}</div>
            <div className="text-ink">{r.schedule_note}</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Đối tượng khám tập trung tại trường — câu chữ ở backend `health_check.EXAM_ELIGIBILITY`. */
function EligibilityInfo({ state }: { state: HealthCheckState }) {
  const t = useT();
  const e = state.exam_eligibility;
  return (
    <div className="rounded-lg border border-line px-4 py-3 text-[0.86rem]">
      <div className="flex items-center gap-1.5 text-[0.75rem] font-medium text-muted mb-1">
        <Users size={14} className="text-slate-500" /> {t('Đối tượng khám')}
      </div>
      <p className="text-ink">{t(e.intro)}</p>
      <div className="space-y-1.5 text-ink leading-relaxed mt-1.5">
        {e.items.map((item, i) => (
          <div key={i} className="flex gap-2 pl-1">
            <span className="mt-[0.55em] w-1.5 h-1.5 rounded-full bg-primary flex-shrink-0" />
            <span>{t(item)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Ô lựa chọn: đang mở → bấm chọn được; không mở → làm mờ + nhãn ("Hết thời hạn đăng ký"…), không ẩn. */
function OptionTile({ option, active, title, desc, onClick }: {
  option: HealthCheckOptionState; active: boolean; title: string; desc: string; onClick: () => void;
}) {
  const t = useT();
  if (option.open) return <ChoiceTile active={active} title={title} desc={t(desc)} onClick={onClick} />;
  return (
    <div aria-disabled="true"
         className="flex items-start gap-3 w-full text-left px-4 py-3 rounded-lg border border-line bg-slate-50 opacity-75 cursor-not-allowed">
      <span className="mt-0.5 w-4 h-4 rounded-full border-2 border-slate-300 flex-shrink-0" />
      <span>
        <span className="block text-sm font-semibold text-slate-500">{title}</span>
        <span className="block text-[0.78rem] text-slate-400 mt-0.5">{t(desc)}</span>
        <span className="inline-flex items-center gap-1 mt-1.5 rounded border border-line bg-white px-1.5 py-0.5 text-[0.72rem] font-semibold text-slate-600">
          <Lock size={11} /> {t(option.label)}
        </span>
      </span>
    </div>
  );
}

/** Tóm tắt kết quả khám SV đã khai — các chỉ số chính, đủ để tự kiểm lại. */
function ResultSummary({ response }: { response: HealthCheckResponse }) {
  const t = useT();
  const r = response.result || {};
  if (!Object.keys(r).length) return null;
  const rows: [string, string][] = [
    [t('Ngày khám'), r.exam_date ? new Date(r.exam_date).toLocaleDateString('vi-VN') : ''],
    [t('Nơi khám'), r.exam_place],
    [t('Chiều cao · cân nặng · BMI'), [r.height_cm && `${r.height_cm} cm`, r.weight_kg && `${r.weight_kg} kg`, r.bmi && `BMI ${r.bmi}`].filter(Boolean).join(' · ')],
    [t('Nhịp tim · huyết áp'), [r.pulse && t('{pulse} lần/phút', { pulse: r.pulse }), r.blood_pressure && `${r.blood_pressure} mmHg`].filter(Boolean).join(' · ')],
    [t('Phân loại thể lực · sức khỏe'), [r.physical_class && t('Loại {physicalClass}', { physicalClass: r.physical_class }), t(r.health_class)].filter(Boolean).join(' · ')],
    [t('Kết luận của bác sĩ'), r.doctor_conclusion],
    [t('Các bệnh, tật'), r.diseases],
  ];
  return (
    <div>
      <div className="text-meta font-medium text-ink mb-2">{t('Kết quả khám đã khai')}</div>
      <div className="rounded-lg border border-line px-4 py-1">
        {rows.map(([k, v]) => (
          <div key={k} className={ui.dtRow}>
            <span className={ui.dtLabel}>{k}</span>
            <span className={ui.dtValue}>{v || '—'}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function HealthCheckPage() {
  const t = useT();
  const [state, setState] = useState<HealthCheckState | null>(null);
  const [provinces, setProvinces] = useState<Province[]>([]);
  const [loadError, setLoadError] = useState('');
  const [choice, setChoice] = useState<'examined' | 'register' | 'other' | null>(null);
  const [consent, setConsent] = useState(false);
  const [dataConsent, setDataConsent] = useState(false);
  const [examSlot, setExamSlot] = useState('');
  const [slotError, setSlotError] = useState('');
  const [error, setError] = useState('');
  const [resubmitting, setResubmitting] = useState(false);
  // Làm lại phản hồi để đăng ký khám tại trường:
  //   switch     — đã khai "đã khám"/"đối tượng khác" (chưa được xác nhận) → HỦY kết quả đó rồi đăng ký;
  //   reregister — đăng ký đợt khám trước chưa được ghi nhận đã khám → đăng ký đợt khám mới.
  //   result     — đăng ký đợt khám trước chưa khám → tự HỦY đăng ký đó rồi khai kết quả khám nơi khác.
  const [redo, setRedo] = useState<'switch' | 'reregister' | 'result' | null>(null);
  const [cancelRegistration, setCancelRegistration] = useState(false);
  const [cancelResult, setCancelResult] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const draft = useDeclarationDraft(state?.offcampus ?? null, 'address');

  useEffect(() => {
    api.healthCheck.state()
      .then(setState)
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : t('Không tải được dữ liệu.')));
    api.locations.provinces().then(setProvinces).catch(() => {});
  }, []);

  const declarationLocked = state?.offcampus.locked ?? false;
  const hcm = state?.offcampus.hcmc_province_code ?? '79';
  // Điều kiện mở phần 2 tính TRỰC TIẾP từ ô đang nhập ở phần 1: SV chọn TP.HCM
  // để mở phần 2 rồi quay lên đổi địa chỉ khác → phần 2 khóa lại ngay và bỏ tích
  // đồng ý. Server vẫn tính lại từ địa chỉ đã ghi lúc nộp, không tin giá trị này.
  const inHcm = declarationLocked
    ? !!state?.residence.eligible
    : draft.permanent.provinceCode === hcm || (!draft.noTemp && draft.inHcmc === true);
  // Đợt khám mở cho SV mọi nơi cư trú: không khóa phần 2 theo địa chỉ, chỉ ghi nhận.
  const eligible = state?.register_requires_hcm === false || inHcm;
  useEffect(() => { if (!eligible) setConsent(false); }, [eligible]);

  if (loadError) return <div className="max-w-[860px]"><ErrorBox text={loadError} /></div>;
  if (!state) {
    return (
      <div className="flex items-center justify-center py-20 text-muted">
        <Loader2 size={22} className="animate-spin mr-2" /> {t('Đang tải…')}
      </div>
    );
  }

  const round = state.round;
  const response = state.response;

  const header = round && (
    <div className="px-6 py-5 border-b border-line">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-[1.05rem] font-semibold text-ink">
            <HeartPulse size={17} className="text-slate-500" /> {round.title}
          </h1>
          <p className="text-sm text-muted mt-1">
            {t('Năm học {academicYear}', { academicYear: round.academic_year })}
          </p>
        </div>
      </div>
    </div>
  );

  // ── Chưa có đợt nào ──
  if (!round) {
    return (
      <div className="max-w-[860px] space-y-4">
        <Breadcrumb />
        <div className={cn(ui.card, 'p-8 text-center')}>
          <HeartPulse size={26} className="mx-auto text-faint mb-3" />
          <h2 className="text-base font-semibold text-ink">{t('Chưa có đợt khai báo khám sức khỏe')}</h2>
          <p className="text-sm text-muted mt-1">{t('Thông tin sẽ được cập nhật khi Nhà trường mở đợt khai báo.')}</p>
        </div>
      </div>
    );
  }

  const done = (next: HealthCheckState) => {
    setState(next); setJustSubmitted(true); setResubmitting(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Chỉ coi là đang làm lại khi server vẫn cho phép (đang nhận đăng ký, phản hồi cũ còn đủ điều kiện).
  const isSwitching = redo === 'switch' && !!response && state.can_switch_to_register;
  const isReregistering = redo === 'reregister' && !!response && state.can_reregister;
  const isToResult = redo === 'result' && !!response && state.can_replace_with_result;
  const isRedo = isSwitching || isReregistering || isToResult;
  const startRedo = (mode: 'switch' | 'reregister' | 'result') => {
    setRedo(mode); setChoice(mode === 'result' ? null : 'register'); setJustSubmitted(false);
    setCancelResult(false); setCancelRegistration(false);
    setConsent(false); setDataConsent(false); setExamSlot(''); setSlotError(''); setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const cancelSwitch = () => {
    setRedo(null); setChoice(null); setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const previousChoiceLabel = response?.choice === 'other' ? t('đã khám ở địa phương') : t('đã khám');
  const phaseText = state.exam_slots?.phase_label ? ` ${t(state.exam_slots.phase_label).toLowerCase()}` : t(' đợt mới');
  // Ngày khám (dd/mm/yyyy) của đăng ký đang có — dùng cho câu nhắc khi đăng ký lại đợt khám mới.
  const oldSlot = response?.exam_slot;
  const oldSlotDate = oldSlot ? oldSlot.date.split('-').reverse().join('/') : '';

  // ── Nộp lại sau khi bị từ chối: đi lại toàn bộ các bước, nạp sẵn lần khai trước ──
  if (response && resubmitting && state.can_resubmit) {
    return (
      <div className="max-w-[860px] space-y-4">
        <Breadcrumb />
        {response.review_note && (
          <div className="rounded-lg border px-4 py-3 text-sm bg-danger-soft border-danger-line text-danger-text">
            <div className="font-semibold mb-0.5">{t('Lý do chưa hợp lệ')}</div>{response.review_note}
          </div>
        )}
        <ExaminedWizard state={state} provinces={provinces} resubmit onDone={done}
                        choice={response.choice === 'other' ? 'other' : 'examined'}
                        onStateChange={setState} onCancel={() => setResubmitting(false)} />
      </div>
    );
  }

  // ── Đã có phản hồi: xem lại (+ nộp lại nếu bị từ chối, + chuyển sang đăng ký) ──
  if (response && !isRedo) {
    return (
      <div className="max-w-[860px] space-y-4">
        <Breadcrumb />
        {justSubmitted && (
          <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-lg bg-success-soft border border-success-line text-success-text text-sm">
            <Check size={16} className="flex-shrink-0 mt-0.5" />
            {response.choice === 'register'
              ? (response.superseded ? t('Đã chuyển sang đăng ký khám sức khỏe tại trường.')
                  : response.history.length ? t('Đã ghi nhận đăng ký khám sức khỏe đợt mới.') : t('Đã ghi nhận đăng ký khám sức khỏe.'))
              : t('Đã ghi nhận kết quả khám và minh chứng.')}
          </div>
        )}
        {state.exam_ticket && <ExamTicket ticket={state.exam_ticket} />}
        {state.attended_previous_phase && (
          <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-lg border border-success-line bg-success-soft text-sm text-success-text">
            <Check size={16} className="flex-shrink-0 mt-0.5" />
            <span>{t('Sinh viên đã khám sức khỏe tại trường{x}.', { x: oldSlotDate ? t(' ngày {oldSlotDate}', { oldSlotDate }) : '' })}</span>
          </div>
        )}
        {state.previous_phase_registration && (
          <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-lg border border-line bg-slate-50 text-sm text-ink">
            <AlertCircle size={16} className="flex-shrink-0 mt-0.5 text-slate-500" />
            <span>
              {t('Lịch khám{x} đã qua, phiếu khám cũ không còn sử dụng.', { x: oldSlotDate ? t(' ngày {oldSlotDate}', { oldSlotDate }) : '' })}
              {state.can_reregister ? t(' Đăng ký khám{phaseText} ở cuối trang.', { phaseText }) : ''}
            </span>
          </div>
        )}
        <div className={ui.card}>
          {header}
          <div className="px-6 py-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-muted">{t('Phản hồi đã gửi')}</div>
                <div className="text-sm font-semibold text-ink mt-0.5">
                  {response.choice === 'register'
                    ? t('Đăng ký khám sức khỏe miễn phí — khám tập trung tại trường')
                    : response.choice === 'other'
                      ? t('Đã khám ở địa phương')
                      : t('Đã khám theo chương trình khám sức khỏe toàn dân của TPHCM')}
                </div>
              </div>
              <span className={cn(badge.base, STATUS_BADGE[response.status] ?? badge.neutral)}>
                {t(response.status_label)}
              </span>
            </div>

            <div className="rounded-lg border border-line px-4 py-1">
              <div className={ui.dtRow}>
                <span className={ui.dtLabel}>{t('Thời điểm gửi')}</span>
                <span className={ui.dtValue}>
                  {fmtDateTime(response.submitted_at)}
                  {response.submit_count > 1 ? t(' (lần {submitCount})', { submitCount: response.submit_count }) : ''}
                </span>
              </div>
              {response.consent_at && (
                <div className={ui.dtRow}>
                  <span className={ui.dtLabel}>{t('Đồng ý tham gia khám')}</span>
                  <span className={ui.dtValue}>{fmtDateTime(response.consent_at)}</span>
                </div>
              )}
              {response.residence && response.choice === 'register' && (
                <>
                  <div className={ui.dtRow}>
                    <span className={ui.dtLabel}>{t('Thường trú')}</span>
                    <span className={ui.dtValue}>{response.residence.permanent || '—'}</span>
                  </div>
                  <div className={ui.dtRow}>
                    <span className={ui.dtLabel}>{t('Tạm trú')}</span>
                    <span className={ui.dtValue}>{response.residence.temporary || '—'}</span>
                  </div>
                </>
              )}
              {response.exam_slot && (
                <div className={ui.dtRow}>
                  <span className={ui.dtLabel}>{t('Ngày và ca khám')}</span>
                  <span className={ui.dtValue}>{t(response.exam_slot_label)}</span>
                </div>
              )}
              {response.superseded && (
                <div className={ui.dtRow}>
                  <span className={ui.dtLabel}>{t('Khai báo đã khám trước đó')}</span>
                  <span className={ui.dtValue}>
                    {t(response.superseded.label)}
                    {response.superseded.at ? t(' lúc {at}', { at: fmtDateTime(response.superseded.at) }) : ''}
                  </span>
                </div>
              )}
              {response.history.filter((h) => h.choice === 'register').map((h, i) => (
                <div key={i} className={ui.dtRow}>
                  <span className={ui.dtLabel}>{t('Đăng ký trước đó')}</span>
                  <span className={ui.dtValue}>
                    {t(h.exam_slot_label || 'Đăng ký khám tại trường')} — {t(h.status_label).toLowerCase()}
                    {h.label ? ` · ${t(h.label).toLowerCase()}` : ''}
                    {h.at ? t(' lúc {at}', { at: fmtDateTime(h.at) }) : ''}
                  </span>
                </div>
              ))}
              {response.data_consent_at && (
                <div className={ui.dtRow}>
                  <span className={ui.dtLabel}>{t('Cam kết, đồng ý cung cấp thông tin')}</span>
                  <span className={ui.dtValue}>{fmtDateTime(response.data_consent_at)}</span>
                </div>
              )}
              {response.reviewed_at && (
                <div className={ui.dtRow}>
                  <span className={ui.dtLabel}>{t('Thời điểm xử lý')}</span>
                  <span className={ui.dtValue}>{fmtDateTime(response.reviewed_at)}</span>
                </div>
              )}
            </div>

            <RejectionNotice
              rejected={response.status === 'rejected'}
              eyebrow={t('Hồ sơ bị từ chối')}
              noteLabel={t('Ghi chú của Phòng Công tác Sinh viên')}
              note={response.review_note}
            />

            {response.choice === 'register' && <PackageInfo state={state} />}

            {response.choice !== 'register' && <ResultSummary response={response} />}

            {response.choice !== 'register' && (
              <div>
                <div className="text-meta font-medium text-ink mb-2">{t('Minh chứng đã nộp')}</div>
                <EvidenceThumbs response={response} />
              </div>
            )}

            {state.can_resubmit && (
              <div className="flex justify-end pt-4 border-t border-line2">
                <button type="button" className={ui.btnPrimary} onClick={() => setResubmitting(true)}>
                  <PencilLine size={15} /> {t('Sửa kết quả và nộp lại minh chứng')}
                </button>
              </div>
            )}

            <CancelRequest state={state} onChange={(next) => { setState(next); setJustSubmitted(false); }} />

            {state.can_reregister && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-line2">
                <p className="text-[0.82rem] text-muted max-w-[520px]">
                  {t('Sinh viên chưa đến khám theo lịch đã đăng ký có thể đăng ký khám{phaseText}.', { phaseText })}
                </p>
                <button type="button" className={ui.btnPrimary} onClick={() => startRedo('reregister')}>
                  <CalendarClock size={15} /> {t('Đăng ký khám{phaseText}', { phaseText })}
                </button>
              </div>
            )}

            {state.can_replace_with_result && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-line2">
                <p className="text-[0.82rem] text-muted max-w-[520px]">
                  {t('Đã khám sức khỏe ở nơi khác? Sinh viên hủy đăng ký khám tại trường rồi khai kết quả khám.')}
                </p>
                <button type="button" className={ui.btnGhost} onClick={() => startRedo('result')}>
                  <Repeat size={15} /> {t('Hủy đăng ký, khai kết quả khám')}
                </button>
              </div>
            )}

            {state.can_switch_to_register && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-line2">
                <p className="text-[0.82rem] text-muted max-w-[520px]">
                  {t('Chưa khám theo chương trình của Thành phố? Sinh viên có thể hủy kết quả khám đã khai và đăng ký khám sức khỏe tập trung tại trường.')}
                </p>
                <button type="button" className={ui.btnGhost} onClick={() => startRedo('switch')}>
                  <Repeat size={15} /> {t('Hủy kết quả đã khai, đăng ký khám tại trường')}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── Đợt đang mở, chưa trả lời ──
  async function submitRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setSlotError(''); draft.setFieldErrors({});
    if (declarationLocked && state?.cccd_missing) {
      setError(t('Bổ sung số CCCD ở phần 1 trước khi gửi đăng ký.'));
      return;
    }
    if (!declarationLocked) {
      const local = draft.validate({ requireCccd: true });
      if (Object.keys(local).length) {
        draft.setFieldErrors(local);
        setError(t('Vui lòng kiểm tra lại các ô được đánh dấu ở phần 1.'));
        return;
      }
    }
    if (!eligible) { setError(t('Phần đăng ký khám chưa được mở.')); return; }
    if (state?.exam_slots && !examSlot) {
      setSlotError(t('Chưa chọn ca khám.'));
      setError(t('Vui lòng chọn ngày và ca khám.'));
      return;
    }
    if (!consent) { setError(t('Vui lòng tích xác nhận đồng ý tham gia khám sức khỏe tập trung.')); return; }
    if (!dataConsent) { setError(t('Vui lòng tích xác nhận cam kết và đồng ý cung cấp thông tin.')); return; }
    if (isSwitching && !cancelResult) { setError(t('Vui lòng tích xác nhận hủy kết quả khám đã khai.')); return; }
    setSaving(true);
    try {
      setState(await api.healthCheck.register({
        declaration: declarationLocked ? undefined : draft.payload({ requireCccd: true }),
        consent: true,
        data_consent: true,
        exam_slot: state?.exam_slots ? examSlot : undefined,
        switch_from_examined: isSwitching || undefined,
        cancel_previous_result: isSwitching ? cancelResult : undefined,
        reregister: isReregistering || undefined,
      }));
      setRedo(null);
      setJustSubmitted(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err instanceof ApiError && err.data?.errors) {
        draft.setFieldErrors(err.data.errors as Record<string, string>);
        const slotMsg = (err.data.errors as Record<string, string>).exam_slot;
        if (slotMsg) {
          // Ca vừa đầy / vừa qua giờ: tải lại lịch để SV thấy tình trạng mới rồi chọn ca khác.
          setSlotError(slotMsg); setExamSlot('');
          api.healthCheck.state().then(setState).catch(() => {});
        }
      }
      setError(err instanceof ApiError ? err.message : t('Không gửi được đăng ký.'));
    } finally { setSaving(false); }
  }

  return (
    <div className="max-w-[860px] space-y-4">
      <Breadcrumb />

      <div className={ui.card}>
        {header}
        {isSwitching ? (
          <div className="px-6 py-5">
            <div role="alert" className="flex items-start gap-3 rounded-lg border border-line bg-white px-4 py-3.5">
              <Repeat size={18} className="text-warning-text flex-shrink-0 mt-0.5" />
              <div className="text-sm text-ink">
                <div className="font-semibold">{t('Hủy kết quả khám đã khai, đăng ký khám sức khỏe tại trường')}</div>
                <p className="mt-1">
                  {t.rich('Khai báo {previousChoiceLabel} gửi lúc {submittedAt} sẽ <b>bị hủy, không còn được dùng</b>. Thông tin đã khai vẫn được Nhà trường lưu lại. Sau khi đăng ký, sinh viên không quay lại khai báo kết quả khám được nữa.', { previousChoiceLabel: t(previousChoiceLabel), submittedAt: fmtDateTime(response!.submitted_at), b: (c) => <b>{c}</b> })}
                </p>
                <label className={cn(
                  'flex items-start gap-2.5 mt-2.5 rounded-lg border px-3 py-2 cursor-pointer transition-colors',
                  cancelResult ? 'border-[#d97706] bg-[#fffbeb]' : 'border-line hover:bg-slate-50',
                )}>
                  <input type="checkbox" checked={cancelResult} onChange={(e) => setCancelResult(e.target.checked)}
                         className="mt-0.5 w-4 h-4 accent-[#d97706]" />
                  <span className="font-medium">{t('Xác nhận hủy kết quả khám đã khai')}</span>
                </label>
                <button type="button" className={cn(ui.btnGhost, 'mt-2')} onClick={cancelSwitch}>
                  {t('Giữ kết quả khám đã khai')}
                </button>
              </div>
            </div>
          </div>
        ) : isToResult ? (
          <div className="px-6 py-5 space-y-4">
            <div role="alert" className="flex items-start gap-3 rounded-lg border border-line border-l-[3px] border-l-[#d97706] bg-white px-4 py-3.5">
              <Repeat size={18} className="text-[#d97706] flex-shrink-0 mt-0.5" />
              <div className="text-sm text-ink">
                <div className="font-semibold">{t('Hủy đăng ký khám, khai kết quả khám nơi khác')}</div>
                <p className="mt-1">
                  {t('Đăng ký khám tại trường{x} sẽ bị hủy. Sau đó sinh viên khai kết quả khám và nộp ảnh minh chứng bên dưới.', { x: oldSlotDate ? t(' ngày {oldSlotDate}', { oldSlotDate }) : '' })}
                </p>
                <label className={cn(
                  'flex items-start gap-2.5 mt-2.5 rounded-lg border px-3 py-2 cursor-pointer transition-colors',
                  cancelRegistration ? 'border-[#d97706] bg-[#fffbeb]' : 'border-line hover:bg-slate-50',
                )}>
                  <input type="checkbox" checked={cancelRegistration}
                         onChange={(e) => { setCancelRegistration(e.target.checked); if (!e.target.checked) setChoice(null); }}
                         className="mt-0.5 w-4 h-4 accent-[#d97706]" />
                  <span className="font-medium">{t('Xác nhận hủy đăng ký khám tại trường')}</span>
                </label>
                <button type="button" className={cn(ui.btnGhost, 'mt-2')} onClick={cancelSwitch}>
                  {t('Giữ đăng ký khám')}
                </button>
              </div>
            </div>
            {cancelRegistration && (
              <div className="grid gap-3 sm:grid-cols-2">
                <OptionTile option={round.options.examined} active={choice === 'examined'} title={t('Đã khám theo chương trình khám sức khỏe toàn dân của TPHCM')}
                            desc={t('Khai kết quả khám theo phiếu và nộp ảnh minh chứng')}
                            onClick={() => { setChoice('examined'); setError(''); }} />
                <OptionTile option={round.options.other} active={choice === 'other'} title={t('Đã khám ở địa phương')}
                            desc={t('Sinh viên ngoại tỉnh chưa đăng ký tạm trú tại TP. Hồ Chí Minh — khai kết quả khám và nộp ảnh minh chứng')}
                            onClick={() => { setChoice('other'); setError(''); }} />
              </div>
            )}
          </div>
        ) : isReregistering ? (
          <div className="px-6 py-5">
            <div role="alert" className="flex items-start gap-3 rounded-lg border border-line border-l-[3px] border-l-primary bg-white px-4 py-3.5">
              <CalendarClock size={18} className="text-primary flex-shrink-0 mt-0.5" />
              <div className="text-sm text-ink">
                <div className="font-semibold">{t('Đăng ký khám{phaseText}', { phaseText })}</div>
                <p className="mt-1">
                  {oldSlotDate ? t('Sinh viên chưa đến khám theo lịch ngày {oldSlotDate}. ', { oldSlotDate }) : ''}
                  {t('Vui lòng chọn ngày và ca khám{phaseText} bên dưới.', { phaseText })}
                </p>
                <button type="button" className={cn(ui.btnGhost, 'mt-2')} onClick={cancelSwitch}>
                  {t('Quay lại')}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="px-6 py-5 space-y-5">
            <OptionTile option={round.options.register} active={choice === 'register'} title={t('Đăng ký khám sức khỏe miễn phí')}
                        desc={t('Đăng ký khám sức khỏe tập trung tại trường')}
                        onClick={() => { setChoice('register'); setError(''); }} />
            <div>
              <p className="text-section font-semibold text-ink mb-3">
                {t('Khai báo thông tin khám sức khỏe đối với các sinh viên đã thực hiện khám bên ngoài')}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <OptionTile option={round.options.examined} active={choice === 'examined'} title={t('Đã khám theo chương trình khám sức khỏe toàn dân của TPHCM')}
                            desc={t('Khai kết quả khám theo phiếu và nộp ảnh minh chứng')}
                            onClick={() => { setChoice('examined'); setError(''); }} />
                <OptionTile option={round.options.other} active={choice === 'other'} title={t('Đã khám ở địa phương')}
                            desc={t('Sinh viên ngoại tỉnh chưa đăng ký tạm trú tại TP. Hồ Chí Minh — khai kết quả khám và nộp ảnh minh chứng')}
                            onClick={() => { setChoice('other'); setError(''); }} />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Hủy đăng ký đợt khám trước để khai kết quả khám nơi khác ── */}
      {isToResult && cancelRegistration && (choice === 'examined' || choice === 'other') && (
        <ExaminedWizard key={`replace-${choice}`} choice={choice} replaceRegistration state={state} provinces={provinces}
                        onDone={(next) => { setRedo(null); done(next); }} onStateChange={setState} />
      )}

      {/* ── Nhánh "Đã khám rồi" ── */}
      {choice === 'examined' && !isRedo && state.can_submit_examined && (
        <ExaminedWizard key="examined" state={state} provinces={provinces} onDone={done} onStateChange={setState} />
      )}

      {/* ── Luồng "Dành cho đối tượng khác": cùng form 5 bước, thời hạn/công tắc riêng ── */}
      {choice === 'other' && !isRedo && state.can_submit_other && (
        <ExaminedWizard key="other" choice="other" state={state} provinces={provinces}
                        onDone={done} onStateChange={setState} />
      )}

      {/* ── Nhánh "Chưa khám": phần 1 khai báo + phần 2 đăng ký ── */}
      {choice === 'register' && (state.can_submit_register || isRedo) && (
        <form onSubmit={submitRegister} className="space-y-4">
          <FormBusy busy={saving} label={t('Đang gửi đăng ký…')} className="space-y-4">
            {error && <ErrorBox text={error} />}

            <div className={ui.card}>
              <div className="px-6 py-4 border-b border-line">
                <h2 className={ui.sectionTitle}>
                  <span className="w-6 h-6 rounded-md border border-primary-line bg-primary-soft text-primary-text text-xs font-bold flex items-center justify-center">1</span>
                  {t('Khai báo thông tin cá nhân')}
                </h2>
                <p className="text-xs text-muted mt-1">
                  {declarationLocked
                    ? t('Thông tin đã có trong hồ sơ, không chỉnh sửa tại đây. Cần thay đổi thì gửi tại trang Thông tin cá nhân.')
                    : t('Thông tin gửi kèm đăng ký được ghi ngay vào hồ sơ.')}
                </p>
              </div>
              <div className="px-6 py-5 space-y-7">
                {declarationLocked && state.cccd_missing && (
                  <CccdForm onSaved={(next) => { setState(next); setError(''); }} />
                )}
                {declarationLocked
                  ? <DeclarationSummary form={state.offcampus} />
                  : <DeclarationFields form={state.offcampus} draft={draft} provinces={provinces} />}
              </div>
            </div>

            <div className={cn(ui.card, !eligible && 'bg-surface-subtle')}>
              <div className="px-6 py-4 border-b border-line">
                <h2 className={cn(ui.sectionTitle, !eligible && 'text-muted')}>
                  <span className={cn(
                    'w-6 h-6 rounded-md border text-xs font-bold flex items-center justify-center',
                    eligible ? 'border-primary-line bg-primary-soft text-primary-text' : 'border-line bg-white text-muted',
                  )}>2</span>
                  {t('Thông tin và đăng ký khám')}
                  {!eligible && <Lock size={14} className="text-faint" />}
                </h2>
              </div>

              {/* Hiện cả khi phần 2 đang khóa — SV ngoài TP.HCM biết vì sao không đăng ký được. */}
              <div className="px-6 pt-5">
                <EligibilityInfo state={state} />
              </div>

              {!eligible ? (
                <div className="px-6 py-5">
                  <div role="alert" className="flex items-start gap-3 rounded-lg border border-line border-l-[3px] border-l-[#d97706] bg-white px-4 py-3.5">
                    <AlertTriangle size={18} className="text-[#d97706] flex-shrink-0 mt-0.5" />
                    <div className="text-sm text-ink">
                      <div className="font-semibold">{t('Phần đăng ký khám chưa mở')}</div>
                      <p className="mt-1">
                        {t.rich('Chỉ sinh viên có địa chỉ <b>thường trú</b> hoặc <b2>tạm trú</b2> tại Thành phố Hồ Chí Minh mới đăng ký được khám sức khỏe tập trung tại trường.', { b: (c) => <b>{c}</b>, b2: (c) => <b>{c}</b> })}
                      </p>
                      {declarationLocked ? (
                        <p className="mt-1">
                          {t.rich('Địa chỉ đã khai không thuộc Thành phố Hồ Chí Minh. Cần thay đổi thì gửi tại trang <link>Thông tin cá nhân</link>; phần này mở sau khi địa chỉ mới được duyệt.', { link: (c) => <Link href="/dashboard/thong-tin-ca-nhan" className="font-semibold underline">{c}</Link> })}
                        </p>
                      ) : (
                        <p className="mt-1">{t('Địa chỉ đang khai ở phần 1 không thuộc Thành phố Hồ Chí Minh.')}</p>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="px-6 py-5 space-y-4">
                  {/* SV ngoài TP.HCM (đợt khám nhận mọi nơi cư trú): không hiện dòng địa chỉ. */}
                  {inHcm && (
                    <div className="flex items-center gap-2 text-meta text-success-text">
                      <MapPin size={14} />
                      {(declarationLocked ? state.residence.permanent_hcm : draft.permanent.provinceCode === hcm)
                        && (declarationLocked ? state.residence.temporary_hcm : !draft.noTemp && draft.inHcmc === true)
                        ? t('Thường trú và tạm trú tại Thành phố Hồ Chí Minh')
                        : (declarationLocked ? state.residence.permanent_hcm : draft.permanent.provinceCode === hcm)
                          ? t('Thường trú tại Thành phố Hồ Chí Minh')
                          : t('Tạm trú tại Thành phố Hồ Chí Minh')}
                    </div>
                  )}
                  <PackageInfo state={state} />
                  {state.exam_slots && (
                    <SlotPicker options={state.exam_slots} value={examSlot} error={slotError}
                                onChange={(key) => { setExamSlot(key); setSlotError(''); }} />
                  )}
                  <label className={cn(
                    'flex items-start gap-3 rounded-lg border px-4 py-3 cursor-pointer transition-colors',
                    consent ? 'border-primary bg-primary-soft' : 'border-line hover:bg-surface-subtle',
                  )}>
                    <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)}
                           className="mt-0.5 w-4 h-4 accent-primary" />
                    <span className="text-sm font-medium text-ink">
                      {t('Đồng ý tham gia khám sức khỏe tập trung theo kế hoạch của Nhà trường')}
                    </span>
                  </label>
                  <ConsentBox checked={dataConsent} onChange={setDataConsent}
                              text={t(state.data_consent_text.register)} />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-line2">
                {isRedo
                  ? <button type="button" className={ui.btnGhost} onClick={cancelSwitch}>{t('Hủy')}</button>
                  : <Link href="/dashboard" className={ui.btnGhost}>{t('Hủy')}</Link>}
                <button type="submit" disabled={saving || !eligible || !consent || !dataConsent || (!!state.exam_slots && !examSlot) || (isSwitching && !cancelResult)} className={ui.btnPrimary}>
                  {saving ? <><Loader2 size={15} className="animate-spin" /> {t('Đang gửi…')}</>
                          : <><ClipboardCheck size={15} /> {isSwitching ? t('Hủy kết quả cũ và đăng ký khám') : t('Gửi đăng ký khám')}</>}
                </button>
              </div>
            </div>
          </FormBusy>
        </form>
      )}

      {!choice && (
        <p className="flex items-center gap-2 text-meta text-muted px-1">
          <Stethoscope size={14} /> {t('Chọn một phương án để tiếp tục.')}
        </p>
      )}
    </div>
  );
}
