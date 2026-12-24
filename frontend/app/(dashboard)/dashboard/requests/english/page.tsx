'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ArrowLeft, Check, AlertCircle, Loader2, Info, FileText } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ui } from '@/lib/ui';
import type { EnglishFormData } from '@/lib/types';
import { RequestConsent, ConsentGate, CONSENT_REQUIRED_MSG } from '@/components/request-consent';
import { RequestNoteField } from '@/components/request-note';
import { ReadonlyField, EditableField } from '@/components/editable-field';
import { validateDob, isValidDob } from '@/lib/form-validators';
import { useDocumentPreview } from '@/components/request-preview';
import { QuotaGuard, QuotaNotice, usePurposeLocks } from '@/components/request-quota';
import { useEditRequest, EditRequestBanner, submitOrUpdate, pendingValue, purposeOf } from '@/components/request-edit';

// Mốc nhập học / ra trường thuộc NHÓM CỨNG — chỉ xem.
type FieldKey = 'dob';
const FIELD_KEYS: FieldKey[] = ['dob'];

type FErr = Partial<Record<FieldKey | 'purpose_code' | 'program_name', string>>;

export default function EnglishRequestPage() {
  const t = useT();
  const [form, setForm] = useState<EnglishFormData | null>(null);
  const [loadError, setLoadError] = useState('');

  const [values, setValues] = useState<Record<FieldKey, string>>({ dob: '' });
  const [openFields, setOpenFields] = useState<Record<FieldKey, boolean>>({ dob: false });
  const [purposeCode, setPurposeCode] = useState('');
  const [programName, setProgramName] = useState('');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FErr>({});

  // Sửa yêu cầu "Chờ bổ sung" (?edit=<id>) — điền lại ô từ yêu cầu cũ một lần khi cả hai đã nạp.
  const edit = useEditRequest('english_form');
  const preview = useDocumentPreview('english_form');
  const isEdit = edit.id !== null;
  const editApplied = useRef(false);
  useEffect(() => {
    const r = edit.request;
    if (!form || !r || editApplied.current) return;
    editApplied.current = true;
    setNote(r.note ?? '');
    FIELD_KEYS.forEach((k) => {
      const v = pendingValue(r, k);
      if (v !== null) {
        setValues((s) => ({ ...s, [k]: v }));
        setOpenFields((s) => ({ ...s, [k]: true }));
      }
    });
    const pu = purposeOf(r);
    setPurposeCode(pu.code);
    setProgramName(pu.program_name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, edit.request]);

  useEffect(() => {
    api.requests.englishForm()
      .then((data) => {
        const pf = data.prefill;
        setForm(data);
        setValues({ dob: pf.dob });
        // Trống hoặc không hợp lệ ⇒ mở sẵn cho SV nhập lại.
        setOpenFields({ dob: !isValidDob(pf.dob) });
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : t('Không tải được thông tin sinh viên.')));
  }, []);

  const isProgram = !!form && purposeCode === form.program_purpose_code;
  // Lượt xin tính theo mục đích (backend core/request_quota.py) — mục đích đã xin trong học kỳ bị làm mờ.
  const purposeLocks = usePurposeLocks('english_form', isEdit);
  const purposeLock = purposeLocks[purposeCode];

  function setValue(key: FieldKey, v: string) {
    setValues((s) => ({ ...s, [key]: v }));
    setFieldErrors((f) => ({ ...f, [key]: undefined }));
  }
  function openField(key: FieldKey) { setOpenFields((s) => ({ ...s, [key]: true })); }
  function cancelField(key: FieldKey, originals: Record<FieldKey, string>) {
    setValues((s) => ({ ...s, [key]: originals[key] }));
    setFieldErrors((f) => ({ ...f, [key]: undefined }));
    setOpenFields((s) => ({ ...s, [key]: false }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Nút "Xem trước giấy" đi chung phần kiểm tra này, chưa cần tích cam đoan.
    const previewing = preview.consume();
    if (!confirmed && !previewing) { setError(CONSENT_REQUIRED_MSG); return; }
    if (!form) return;
    const pf = form.prefill;
    const errs: FErr = {};
    const de = validateDob(values.dob); if (de) errs.dob = de;
    if (!purposeCode) errs.purpose_code = t('Vui lòng chọn mục đích.');
    if (isProgram && !programName.trim()) errs.program_name = t('Vui lòng nhập tên chương trình.');
    setFieldErrors(errs);
    if (Object.keys(errs).length) { setError(t('Vui lòng kiểm tra lại các trường được đánh dấu.')); return; }
    setError('');
    const data = {
      dob: values.dob.trim(),
      purpose_code: purposeCode,
      program_name: isProgram ? programName.trim() : undefined,
      note: note.trim() || undefined,
    };
    if (previewing) { preview.show(data); return; }
    setLoading(true);
    try {
      await submitOrUpdate(edit, 'english_form', api.requests.createEnglish, data);
      setSuccess(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Gửi yêu cầu thất bại. Vui lòng thử lại.'));
    } finally {
      setLoading(false);
    }
  }

  if (loadError) {
    return (
      <div className="max-w-[760px]">
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-danger-soft border border-danger-line text-danger-text text-sm">
          <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />{t(loadError)}
        </div>
      </div>
    );
  }
  if (!form) {
    return <div className="flex items-center justify-center py-20 text-muted"><Loader2 size={22} className="animate-spin mr-2" /> {t('Đang tải…')}</div>;
  }

  if (success) {
    return (
      <div className="max-w-[760px]">
        <div className={cn(ui.card, 'p-8 text-center')}>
          <div className="w-11 h-11 rounded-full bg-success-soft border border-success-line flex items-center justify-center mx-auto mb-4">
            <Check size={22} className="text-success-text" />
          </div>
          <h2 className="text-title font-semibold text-ink">{isEdit ? t('Đã cập nhật yêu cầu') : t('Đã gửi yêu cầu')}</h2>
          <p className="text-sm text-muted mt-2">{t('Phòng CTSV sẽ phản hồi trong thời gian sớm nhất.')}</p>
          <div className="mt-6"><Link href={isEdit ? `/dashboard/requests/${edit.id}` : '/dashboard'} className={ui.btnPrimary}>{isEdit ? t('Xem yêu cầu') : t('Về Bảng thông tin')}</Link></div>
        </div>
      </div>
    );
  }

  const p = form.prefill;
  const originals: Record<FieldKey, string> = { dob: p.dob };
  const lockable: Record<FieldKey, boolean> = { dob: isValidDob(p.dob) };
  const editCount = FIELD_KEYS.filter((k) => values[k].trim() !== originals[k].trim()).length;

  return (
    <div className="max-w-[760px] space-y-4">
      <nav className="flex items-center gap-1.5 text-meta text-muted">
        <Link href="/dashboard" className="hover:text-ink">{t('Bảng thông tin')}</Link>
        <ChevronRight size={14} className="text-faint" />
        <Link href="/dashboard/requests/new" className="hover:text-ink">{t('Yêu cầu giấy tờ')}</Link>
        <ChevronRight size={14} className="text-faint" />
        <span className="text-ink font-medium">{t('Xác nhận (mẫu tiếng Anh)')}</span>
      </nav>

      <EditRequestBanner edit={edit} />

      <div className={ui.card}>
        <div className="px-6 py-5 border-b border-line">
          <h1 className="flex items-center gap-2 text-[1.05rem] font-semibold text-ink">
            <FileText size={17} className="text-slate-500" />
            {t('Giấy xác nhận sinh viên — Mẫu tiếng Anh')}
          </h1>
          <p className="text-sm text-muted mt-1">
            {t('Giấy được lập bằng tiếng Anh. Thông tin lấy từ hồ sơ; chọn mục đích và kiểm tra ngày sinh rồi gửi.')}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-6">
          <QuotaGuard type="english_form" bypass={isEdit}>
          {error && (
            <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-lg bg-danger-soft border border-danger-line text-danger-text text-sm">
              <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />{t(error)}
            </div>
          )}

          {/* Thông tin chỉ xem */}
          <div>
            <h2 className="text-meta font-semibold text-muted mb-2.5">{t('Thông tin sinh viên')}</h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <ReadonlyField label={t('Họ và tên (không dấu)')} value={p.student_name} />
              <ReadonlyField label={t('Mã số sinh viên')} value={p.student_id} />
              <ReadonlyField label={t('Trạng thái (Status)')} value={p.cur_status_en} />
              <ReadonlyField label={t('Đơn vị (School / Department)')} value={t(p.academic_unit_label)} />
              <ReadonlyField label={t('Thời gian nhập học')} value={t(p.start_label)} />
              <ReadonlyField label={t('Ra trường đúng tiến độ')} value={t(p.graduation_label)} />
            </div>
          </div>

          {/* Mục đích — chọn từ danh sách tiếng Anh */}
          <div>
            <label htmlFor="eng-purpose" className={ui.fieldLabel}>{t('Mục đích (Purpose)')} <span className="text-danger-text">*</span></label>
            <select
              id="eng-purpose"
              aria-invalid={!!fieldErrors.purpose_code}
              aria-describedby={fieldErrors.purpose_code ? 'eng-purpose-error' : undefined}
              value={purposeCode}
              onChange={(e) => { setPurposeCode(e.target.value); setFieldErrors((f) => ({ ...f, purpose_code: undefined, program_name: undefined })); }}
              className={cn(ui.input, fieldErrors.purpose_code && ui.inputError)}
            >
              <option value="">{t('— Chọn mục đích —')}</option>
              {form.purpose_choices.map((c) => (
                <option key={c.code} value={c.code} disabled={!!purposeLocks[c.code]}>
                  {t(c.label)}{purposeLocks[c.code] ? t(' (đã xin trong học kỳ này)') : ''}
                </option>
              ))}
            </select>
            {purposeLock && <QuotaNotice reason={t(purposeLock.reason)} className="mt-2.5" />}
            {fieldErrors.purpose_code && <p className="mt-1 text-[0.75rem] text-danger-text">{t(fieldErrors.purpose_code)}</p>}

            {isProgram && (
              <div className="mt-3">
                <label htmlFor="eng-program" className={ui.fieldLabel}>{t('Tên chương trình (Program name)')} <span className="text-danger-text">*</span></label>
                <input
                  id="eng-program"
                  aria-invalid={!!fieldErrors.program_name}
                  aria-describedby={fieldErrors.program_name ? 'eng-program-error' : undefined}
                  type="text" value={programName} maxLength={255}
                  onChange={(e) => { setProgramName(e.target.value); setFieldErrors((f) => ({ ...f, program_name: undefined })); }}
                  placeholder={t('Ví dụ: Master of Computer Science')}
                  className={cn(ui.input, fieldErrors.program_name && ui.inputError)}
                />
                {fieldErrors.program_name && <p id="eng-program-error" className="mt-1 text-xs text-danger-text">{t(fieldErrors.program_name)}</p>}
              </div>
            )}
          </div>

          {/* Thông tin có thể cập nhật */}
          <div>
            <h2 className="text-meta font-semibold text-muted mb-2.5">{t('Thông tin có thể cập nhật')}</h2>
            <div className="grid sm:grid-cols-2 gap-x-3 gap-y-4">
              <EditableField
                label={t('Ngày sinh')} kind="date"
                value={values.dob} original={originals.dob}
                open={openFields.dob} lockable={lockable.dob}
                error={fieldErrors.dob} maxLength={10}
                onChange={(v) => setValue('dob', v)}
                onOpen={() => openField('dob')}
                onCancel={() => cancelField('dob', originals)}
              />
            </div>
            <p className="mt-3 text-xs text-muted leading-relaxed">
              {t.rich('Thông tin đã có trong hồ sơ được khóa sẵn — bấm <b>Yêu cầu chỉnh sửa</b> nếu cần sửa. Nội dung sửa sẽ được Phòng CTSV duyệt trước khi in lên giấy.', { b: (c) => <strong className="font-medium text-ink">{c}</strong> })}
            </p>
          </div>

          {/* Ghi chú — component dùng chung cho 5 form */}
          <RequestNoteField value={note} onChange={setNote} />

          {/* Cam đoan — chưa tích thì chưa hiện nút gửi */}
          <RequestConsent
            checked={confirmed}
            editCount={editCount}
            onChange={(v) => { setConfirmed(v); if (v) setError(''); }}
          />

          {/* Footer */}
          {preview.note}

          <div className={ui.formFooter}>
            <Link href="/dashboard/requests/new" className={cn(ui.btnGhost, ui.formFooterBtn)}>
              <ArrowLeft size={15} /> {t('Quay lại')}
            </Link>
            {preview.button}
            {preview.modal}
            <ConsentGate checked={confirmed} className={ui.formFooterBtn}>
              <button type="submit" disabled={loading || (isEdit && !edit.request) || !!purposeLock} className={cn(ui.btnPrimary, ui.formFooterBtn)}>
                {loading && <Loader2 size={15} className="animate-spin" />}
                {loading ? t('Đang gửi…') : isEdit ? t('Cập nhật yêu cầu') : t('Gửi yêu cầu')}
              </button>
            </ConsentGate>
          </div>
        </QuotaGuard>
        </form>
      </div>

      <div className="flex items-start gap-3 px-4 py-3 rounded-lg border border-line bg-surface-subtle">
        <Info size={16} className="text-primary flex-shrink-0 mt-0.5" />
        <p className="text-sm text-ink-3 leading-relaxed">
          {t.rich('Thời gian xử lý: <b>2–3 ngày làm việc</b>.', { b: (c) => <strong className="text-ink font-medium">{c}</strong> })}
        </p>
      </div>
    </div>
  );
}
