'use client';

/* Nhánh "Đã khám rồi": khai lại kết quả khám theo mẫu KSK, chia 5 bước.
     1. Thông tin cá nhân — form khai báo ngoại trú (đã khai thì chỉ xem). Bấm
        "Lưu và tiếp tục" là GỬI khai báo ngay qua /api/address-declaration/ (Khai báo địa
        chỉ — /api/offcampus/ đã tạm đóng từ 06/11/2026, gọi vào là 404), không đợi tới
        bước cuối — khai xong form khóa lại như khai ở trang riêng (chung khóa "đã khai").
     2–4. Lần khám · Khám lâm sàng · Cận lâm sàng — dựng từ result_schema
     5. Kết luận + ảnh minh chứng
   Chống nản: điền sẵn mọi giá trị mặc định được, xét nghiệm chi tiết gập lại và
   không bắt buộc, nháp tự lưu trên máy (tải lại trang không mất). */

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, Check, Loader2, Send } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { HealthCheckState, Province } from '@/lib/types';
import { DeclarationFields, DeclarationSummary, useDeclarationDraft } from '../khai-bao-ngoai-tru/DeclarationForm';
import { FormBusy } from '@/components/form-busy';
import { EvidenceGuide, EvidencePicker } from './Evidence';
import CccdForm from './CccdForm';
import ConsentBox from './ConsentBox';
import ResultSectionFields, {
  ResultValues, sectionFields, suggestHealthClass, validateSection,
} from './ResultFields';

interface Props {
  state: HealthCheckState;
  provinces: Province[];
  /** Nộp lại sau khi bị từ chối: nạp kết quả đã khai lần trước. */
  resubmit?: boolean;
  /** `other` = luồng "Dành cho đối tượng khác": cùng form, server kiểm SV ngoại tỉnh. */
  choice?: 'examined' | 'other';
  /** Hủy đăng ký khám tại trường của đợt khám trước (chưa khám) rồi nộp kết quả này thay vào. */
  replaceRegistration?: boolean;
  onDone: (next: HealthCheckState) => void;
  /** Cập nhật state trang mà không coi là đã nộp — dùng sau khi lưu khai báo ở bước 1. */
  onStateChange: (next: HealthCheckState) => void;
  onCancel?: () => void;
}

/** Nháp chỉ giữ ô SV đã TỰ SỬA (khác mặc định lúc gõ). Lưu cả mặc định thì mỗi lần
 *  đổi mặc định ở backend, nháp cũ lại nạp ngược giá trị cũ — đã dính với thị lực 10. */
interface Draft { edited: ResultValues; healthTouched: boolean }

function readDraft(key: string): Draft | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch { return null; }
}

export default function ExaminedWizard({
  state, provinces, resubmit, choice = 'examined', replaceRegistration, onDone, onStateChange, onCancel,
}: Props) {
  const t = useT();
  const schema = state.result_schema;
  const locked = state.offcampus.locked;
  // Có phiên bản danh mục trong khóa: đổi mẫu (KSK → PYT) thì nháp cũ tự bị bỏ, không
  // nạp giá trị cũ sai kiểu vào ô mới (đã dính: thị lực "10/10" → lỗi "Phải là số").
  const draftKey = `hc-draft:pyt3:${state.round?.id}:${state.offcampus.student.student_code}`;
  const steps = useMemo(() => [
    { key: 'declaration', title: t('Thông tin cá nhân') },
    ...schema.map((s) => ({ key: s.key, title: s.title })),
  ], [schema, t]);

  const declaration = useDeclarationDraft(state.offcampus, 'address');   // gửi qua /api/address-declaration/
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [values, setValues] = useState<ResultValues>(() => {
    const saved = readDraft(draftKey);
    const previous = resubmit ? state.response?.result ?? {} : {};
    // Chỉ nhận các khóa còn trong danh mục hiện hành.
    const known = (v: ResultValues) => Object.fromEntries(
      Object.entries(v).filter(([k]) => k in state.result_defaults));
    return { ...state.result_defaults, ...known(previous), ...known(saved?.edited ?? {}) };
  });
  // Phân loại sức khỏe tự theo phân loại cao nhất — cho tới khi SV tự chọn tay.
  const [healthTouched, setHealthTouched] = useState(() => readDraft(draftKey)?.healthTouched ?? !!resubmit);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<File[]>([]);
  // Cam kết + đồng ý cung cấp thông tin — không lưu vào nháp, mỗi lần gửi phải tích lại.
  const [dataConsent, setDataConsent] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const edited = Object.fromEntries(
      Object.entries(values).filter(([k, v]) => v !== (state.result_defaults[k] ?? '')));
    try { localStorage.setItem(draftKey, JSON.stringify({ edited, healthTouched })); } catch { /* bộ nhớ bị chặn */ }
  }, [draftKey, values, healthTouched, state.result_defaults]);

  useEffect(() => {
    if (healthTouched) return;
    const suggested = suggestHealthClass(schema, values);
    if (values.health_class !== suggested) setValues((v) => ({ ...v, health_class: suggested }));
  }, [schema, values, healthTouched]);

  const set = (k: string, v: string) => {
    if (k === 'health_class') setHealthTouched(true);
    setValues((cur) => ({ ...cur, [k]: v }));
    setErrors((e) => { if (!e[k]) return e; const n = { ...e }; delete n[k]; return n; });
  };

  const goTo = (i: number) => {
    setStep(i);
    setReached((r) => Math.max(r, i));
    setError('');
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  function validateStep(i: number): boolean {
    if (i === 0) {
      if (locked) {
        if (state.cccd_missing) { setError(t('Bổ sung số CCCD trước khi tiếp tục.')); return false; }
        return true;
      }
      const local = declaration.validate({ requireCccd: true });
      declaration.setFieldErrors(local);
      if (Object.keys(local).length) { setError(t('Vui lòng kiểm tra lại các ô được đánh dấu.')); return false; }
      return true;
    }
    const local = validateSection(schema[i - 1], values);
    setErrors((e) => ({ ...e, ...local }));
    if (Object.keys(local).length) { setError(t('Vui lòng kiểm tra lại các ô được đánh dấu.')); return false; }
    return true;
  }

  /** Bước 1 chưa khai: gửi khai báo ngoại trú ngay rồi mới sang bước 2. */
  async function saveDeclaration() {
    if (!validateStep(0)) return;
    setSaving(true); setBusyLabel(t('Đang lưu thông tin khai báo…')); setError('');
    try {
      await api.addressDeclaration.submit(declaration.payload({ requireCccd: true }));
      onStateChange(await api.healthCheck.state());
      goTo(1);
    } catch (e) {
      if (e instanceof ApiError && e.data?.errors) {
        declaration.setFieldErrors(e.data.errors as Record<string, string>);
        setError(t('Vui lòng kiểm tra lại các ô được đánh dấu.'));
      } else {
        setError(e instanceof ApiError ? e.message : t('Không lưu được thông tin khai báo.'));
      }
    } finally { setSaving(false); }
  }

  function next() {
    if (step === 0 && !locked) { saveDeclaration(); return; }
    if (validateStep(step)) goTo(step + 1);
  }

  async function submit() {
    for (let i = 0; i < steps.length; i++) {
      if (!validateStep(i)) { goTo(i); return; }
    }
    if (!files.length) { setErrors((e) => ({ ...e, evidence: t('Chưa có ảnh nào.') })); setError(t('Vui lòng tải lên ảnh minh chứng.')); return; }
    if (!dataConsent) {
      setErrors((e) => ({ ...e, data_consent: t('Chưa xác nhận.') }));
      setError(t('Vui lòng tích xác nhận cam kết và đồng ý cung cấp thông tin.'));
      return;
    }
    setSaving(true); setBusyLabel(t('Đang gửi kết quả khám…')); setError('');
    try {
      const fd = new FormData();
      files.forEach((f) => fd.append('files', f));
      fd.append('result', JSON.stringify(values));
      fd.append('data_consent', 'true');
      fd.append('choice', choice);
      if (replaceRegistration) fd.append('replace_registration', 'true');
      if (!locked) fd.append('declaration', JSON.stringify(declaration.payload()));
      const next = await api.healthCheck.submitEvidence(fd);
      try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
      onDone(next);
    } catch (e) {
      const errs = (e instanceof ApiError && e.data?.errors) as Record<string, string> | undefined;
      if (errs) {
        const resultErrs: Record<string, string> = {};
        const declErrs: Record<string, string> = {};
        Object.entries(errs).forEach(([k, v]) => {
          if (k.startsWith('result.')) resultErrs[k.slice(7)] = v;
          else if (k === 'evidence' || k === 'data_consent') resultErrs[k] = v;
          else declErrs[k] = v;
        });
        setErrors((cur) => ({ ...cur, ...resultErrs }));
        declaration.setFieldErrors(declErrs);
        // Nhảy về bước đầu tiên có lỗi.
        const first = Object.keys(declErrs).length ? 0
          : schema.findIndex((s) => sectionFields(s).some((f) => resultErrs[f.key])) + 1;
        if (first > 0 || Object.keys(declErrs).length) goTo(first);
      }
      setError(e instanceof ApiError ? e.message : t('Không gửi được kết quả khám.'));
    } finally { setSaving(false); }
  }

  const last = step === steps.length - 1;
  const section = step > 0 ? schema[step - 1] : null;

  return (
    <div ref={top} className={cn(ui.card, 'scroll-mt-4')}>
      {/* ── Thanh bước ── */}
      <div className="px-6 pt-5 pb-4 border-b border-line">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <div className="text-xs font-medium text-muted">{t('Bước {step}/{count}', { step: step + 1, count: steps.length })}</div>
            <h2 className="text-section font-semibold text-ink">{t(steps[step].title)}</h2>
          </div>
          {onCancel && <button type="button" onClick={onCancel} className="touch-target text-meta text-muted hover:text-ink">{t('Hủy')}</button>}
        </div>
        <ol className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
          {steps.map((s, i) => {
            const done = i < step || (i <= reached && i !== step);
            return (
              <li key={s.key}>
                <button type="button" disabled={i > reached || saving || (step === 0 && !locked && i > 0)}
                        onClick={() => { if (i < step || validateStep(step)) goTo(i); }}
                        className="w-full text-left disabled:cursor-default group" title={t(s.title)}>
                  <span className={cn('block h-1.5 rounded-full transition-colors',
                    i === step ? 'bg-primary' : done ? 'bg-primary/40' : 'bg-line')} />
                  <span className={cn('hidden md:flex items-center gap-1 mt-1.5 text-xs truncate',
                    i === step ? 'text-primary-text font-semibold' : 'text-muted')}>
                    {done && <Check size={11} />}{t(s.title)}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      <FormBusy busy={saving} label={t(busyLabel)} className="px-6 py-5 space-y-5">
        {error && (
          <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-lg bg-danger-soft border border-danger-line text-danger-text text-sm">
            <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />{t(error)}
          </div>
        )}

        {step === 0 && (
          <div className="space-y-6">
            {locked ? (
              <p className="text-meta text-muted">{t('Thông tin đã có trong hồ sơ, không chỉnh sửa tại đây. Cần thay đổi thì gửi tại trang Thông tin cá nhân.')}</p>
            ) : (
              <div className="rounded-lg border border-line bg-surface-subtle px-4 py-2.5 text-meta text-ink">
                {t.rich('Bấm <b>Lưu và tiếp tục</b> là thông tin được ghi ngay vào hồ sơ. Cần sửa sau đó thì gửi tại trang Thông tin cá nhân.', { b: (c) => <b>{c}</b> })}
              </div>
            )}
            {locked && state.cccd_missing && <CccdForm onSaved={(next) => { onStateChange(next); setError(''); }} />}
            {locked ? <DeclarationSummary form={state.offcampus} />
              : <DeclarationFields form={state.offcampus} draft={declaration} provinces={provinces} />}
          </div>
        )}

        {section && (
          <>
            <p className="text-meta text-muted -mt-1">{t(section.desc)}</p>
            {section.note && (
              <div className="rounded-lg border border-line bg-surface-subtle px-4 py-2.5 text-meta text-ink">
                {t(section.note)}
              </div>
            )}
            <ResultSectionFields section={section} values={values} set={set} errors={errors} />
          </>
        )}

        {last && (
          <section className="space-y-3 pt-2">
            <h3 className="text-sm font-semibold text-ink">{t('Ảnh minh chứng')}<span className="text-danger-text"> *</span></h3>
            <EvidencePicker files={files} max={state.max_evidence_files} error={errors.evidence}
                            onChange={(f) => { setFiles(f); setErrors(({ evidence: _, ...rest }) => rest); }} />
            <EvidenceGuide hcmc={state.residence.eligible}
                           year={(state.round?.academic_year ?? '').split('-')[0]} />
          </section>
        )}

        {last && (
          <ConsentBox checked={dataConsent} text={t(state.data_consent_text[choice])}
                      error={errors.data_consent}
                      onChange={(v) => { setDataConsent(v); setErrors(({ data_consent: _, ...rest }) => rest); }} />
        )}

        <div className="flex items-center justify-between gap-2 pt-4 border-t border-line2">
          {step > 0
            ? <button type="button" className={ui.btnGhost} onClick={() => goTo(step - 1)}><ArrowLeft size={15} /> {t('Quay lại')}</button>
            : <span className="text-xs text-muted">{t('Nháp được lưu tự động trên thiết bị này.')}</span>}
          {last ? (
            <button type="button" className={ui.btnPrimary} disabled={saving || !dataConsent} onClick={submit}>
              {saving ? <><Loader2 size={15} className="animate-spin" /> {t('Đang gửi…')}</>
                : <><Send size={15} /> {resubmit ? t('Gửi lại kết quả khám') : t('Gửi kết quả khám')}</>}
            </button>
          ) : (
            <button type="button" className={ui.btnPrimary} disabled={saving} onClick={next}>
              {saving ? <><Loader2 size={15} className="animate-spin" /> {t('Đang lưu…')}</>
                : <>{step === 0 && !locked ? t('Lưu và tiếp tục') : t('Tiếp tục')} <ArrowRight size={15} /></>}
            </button>
          )}
        </div>
      </FormBusy>
    </div>
  );
}
