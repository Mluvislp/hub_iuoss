'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ArrowLeft, Check, AlertCircle, Loader2, Info, FileText } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ui } from '@/lib/ui';
import type { OtherRequestFormData } from '@/lib/types';
import { RequestConsent, ConsentGate, CONSENT_REQUIRED_MSG } from '@/components/request-consent';
import { RequestNoteField } from '@/components/request-note';
import { ReadonlyField, EditableField } from '@/components/editable-field';
import { validateDob, validateCccd, isValidDob, isValidCccd } from '@/lib/form-validators';
import { useDocumentPreview } from '@/components/request-preview';
import { QuotaGuard, QuotaNotice, usePurposeLocks } from '@/components/request-quota';
import { useEditRequest, EditRequestBanner, submitOrUpdate, pendingValue, purposeOf } from '@/components/request-edit';


// Hai ô sinh viên có thể xin sửa. Giữ trùng key với payload.editable của backend.
// Niên khóa / thời gian đào tạo tối đa thuộc NHÓM CỨNG — chỉ xem.
type FieldKey = 'dob' | 'citizen_id';
const FIELD_KEYS: FieldKey[] = ['dob', 'citizen_id'];

type FieldErrors = Partial<Record<FieldKey | 'program_name', string>>;

export default function OtherRequestPage() {
  const t = useT();
  const [form, setForm] = useState<OtherRequestFormData | null>(null);
  const [loadError, setLoadError] = useState('');

  const [purposeCode, setPurposeCode] = useState('');
  const [programName, setProgramName] = useState('');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  const [values, setValues] = useState<Record<FieldKey, string>>({ dob: '', citizen_id: '' });
  const [openFields, setOpenFields] = useState<Record<FieldKey, boolean>>({ dob: false, citizen_id: false });

  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  // Sửa yêu cầu "Chờ bổ sung" (?edit=<id>) — điền lại ô từ yêu cầu cũ một lần khi cả hai đã nạp.
  const edit = useEditRequest('other');
  const preview = useDocumentPreview('other');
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
    api.requests.otherForm()
      .then((data) => {
        const pf = data.prefill;
        setForm(data);
        setValues({ dob: pf.dob, citizen_id: pf.citizen_id });
        // Trống hoặc không hợp lệ ⇒ mở sẵn cho SV nhập lại (CCCD không đủ 12 số
        // thì backend cũng buộc nhập mới).
        setOpenFields({
          dob: !isValidDob(pf.dob),
          citizen_id: !isValidCccd(pf.citizen_id),
        });
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : t('Không tải được thông tin sinh viên.')));
  }, []);

  const isProgram = form ? purposeCode === form.program_purpose_code : false;
  // Lượt xin tính theo mục đích (backend core/request_quota.py) — mục đích đã xin trong học kỳ bị làm mờ.
  const purposeLocks = usePurposeLocks('other', isEdit);
  const purposeLock = purposeLocks[purposeCode];
  const cccdMustRenew = form ? !isValidCccd(form.prefill.citizen_id) : false;

  function setValue(key: FieldKey, v: string) {
    setValues((s) => ({ ...s, [key]: v }));
    setFieldErrors((f) => ({ ...f, [key]: undefined }));
  }

  function openField(key: FieldKey) {
    setOpenFields((s) => ({ ...s, [key]: true }));
  }

  function cancelField(key: FieldKey, originals: Record<FieldKey, string>) {
    setValues((s) => ({ ...s, [key]: originals[key] }));
    setFieldErrors((f) => ({ ...f, [key]: undefined }));
    setOpenFields((s) => ({ ...s, [key]: false }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Nút "Xem trước giấy" đi chung phần kiểm tra này, chưa cần tích cam đoan.
    const previewing = preview.consume();
    if (!form) return;
    const pf = form.prefill;

    if (!confirmed && !previewing) {
      setError(CONSENT_REQUIRED_MSG);
      return;
    }

    const errs: FieldErrors = {};
    const de = validateDob(values.dob); if (de) errs.dob = de;
    const ce = validateCccd(values.citizen_id, pf.citizen_id); if (ce) errs.citizen_id = ce;
    if (isProgram && !programName.trim()) errs.program_name = t('Vui lòng nhập tên chương trình.');
    setFieldErrors(errs);

    if (!purposeCode) { setError(t('Vui lòng chọn mục đích làm giấy.')); return; }
    if (Object.keys(errs).length) { setError(t('Vui lòng kiểm tra lại các trường được đánh dấu.')); return; }
    setError('');
    const data = {
      purpose_code: purposeCode,
      program_name: isProgram ? programName.trim() : undefined,
      dob: values.dob.trim(),
      citizen_id: values.citizen_id.trim(),
      note: note.trim() || undefined,
    };
    if (previewing) { preview.show(data); return; }
    setLoading(true);
    try {
      await submitOrUpdate(edit, 'other', api.requests.createOther, data);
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
          <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
          {t(loadError)}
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
  const originals: Record<FieldKey, string> = { dob: p.dob, citizen_id: p.citizen_id };
  const lockable: Record<FieldKey, boolean> = { dob: isValidDob(p.dob), citizen_id: !cccdMustRenew };
  const editCount = FIELD_KEYS.filter((k) => values[k].trim() !== originals[k].trim()).length;

  return (
    <div className="max-w-[760px] space-y-4">
      <nav className="flex items-center gap-1.5 text-meta text-muted">
        <Link href="/dashboard" className="hover:text-ink">{t('Bảng thông tin')}</Link>
        <ChevronRight size={14} className="text-faint" />
        <Link href="/dashboard/requests/new" className="hover:text-ink">{t('Yêu cầu giấy tờ')}</Link>
        <ChevronRight size={14} className="text-faint" />
        <span className="text-ink font-medium">{t('Lý do khác')}</span>
      </nav>

      <EditRequestBanner edit={edit} />

      <div className={ui.card}>
        <div className="px-6 py-5 border-b border-line">
          <h1 className="flex items-center gap-2 text-[1.05rem] font-semibold text-ink">
            <FileText size={17} className="text-slate-500" />
            {t('Giấy xác nhận sinh viên (lý do khác)')}
          </h1>
          <p className="text-sm text-muted mt-1">{t('Thông tin dưới đây lấy từ hồ sơ sinh viên. Kiểm tra, chỉnh sửa nếu cần rồi chọn mục đích.')}</p>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-6">
          <QuotaGuard type="other" bypass={isEdit}>
          {error && (
            <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-lg bg-danger-soft border border-danger-line text-danger-text text-sm">
              <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />{t(error)}
            </div>
          )}

          {/* Thông tin chỉ xem */}
          <div>
            <h2 className="text-meta font-semibold text-muted mb-2.5">{t('Thông tin sinh viên')}</h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <ReadonlyField label={t('Họ và tên')} value={p.student_name} />
              <ReadonlyField label={t('Mã số sinh viên')} value={p.student_id} />
              <ReadonlyField label={t('Khoa')} value={t(p.department)} />
              <ReadonlyField label={t('Trạng thái')} value={t(p.cur_status_vi)} />
              <ReadonlyField label={t('Niên khóa')} value={p.course_year} />
              <ReadonlyField label={t('Thời gian đào tạo tối đa')} value={t(p.max_year)} />
            </div>
          </div>

          {/* Thông tin có thể cập nhật */}
          <div>
            <h2 className="text-meta font-semibold text-muted mb-2.5">{t('Thông tin có thể cập nhật')}</h2>
            <div className="grid sm:grid-cols-2 gap-x-3 gap-y-4">
              <EditableField
                label={t('Ngày sinh')}
                kind="date"
                value={values.dob} original={originals.dob}
                open={openFields.dob} lockable={lockable.dob}
                error={fieldErrors.dob}
                maxLength={10}
                onChange={(v) => setValue('dob', v)}
                onOpen={() => openField('dob')}
                onCancel={() => cancelField('dob', originals)}
              />
              <EditableField
                label={t('Số CCCD')}
                value={values.citizen_id} original={originals.citizen_id}
                open={openFields.citizen_id} lockable={lockable.citizen_id}
                error={fieldErrors.citizen_id}
                hint={cccdMustRenew ? t('Hồ sơ chưa có CCCD 12 số — vui lòng nhập mới.') : undefined}
                maxLength={12} inputMode="numeric" placeholder={t('12 chữ số')}
                onChange={(v) => setValue('citizen_id', v)}
                onOpen={() => openField('citizen_id')}
                onCancel={() => cancelField('citizen_id', originals)}
              />
            </div>
            <p className="mt-3 text-xs text-muted leading-relaxed">
              {t.rich('Thông tin đã có trong hồ sơ được khóa sẵn — bấm <b>Yêu cầu chỉnh sửa</b> nếu cần sửa. Nội dung sửa sẽ được Phòng CTSV duyệt trước khi in lên giấy; riêng ngày sinh và CCCD nếu được duyệt sẽ cập nhật vào hồ sơ sinh viên.', { b: (c) => <strong className="font-medium text-ink">{c}</strong> })}
            </p>
          </div>

          {/* Mục đích */}
          <div>
            <label htmlFor="other-purpose" className={ui.fieldLabel}>{t('Mục đích làm giấy')} <span className="text-danger-text">*</span></label>
            <select
              id="other-purpose"
              value={purposeCode}
              onChange={(e) => setPurposeCode(e.target.value)}
              className={cn(ui.input, 'appearance-none bg-white')}
            >
              <option value="">{t('— Chọn mục đích —')}</option>
              {form.purpose_choices.map((c) => (
                <option key={c.code} value={c.code} disabled={!!purposeLocks[c.code]}>
                  {t(c.label)}{purposeLocks[c.code] ? t(' (đã xin trong học kỳ này)') : ''}
                </option>
              ))}
            </select>
            {purposeLock && <QuotaNotice reason={t(purposeLock.reason)} className="mt-2.5" />}

            {isProgram && (
              <div className="mt-2.5">
                <label htmlFor="other-program" className={ui.fieldLabel}>{t('Tên chương trình')} <span className="text-danger-text">*</span></label>
                <input
                  id="other-program"
                  aria-invalid={!!fieldErrors.program_name}
                  aria-describedby={fieldErrors.program_name ? 'other-program-error' : undefined}
                  type="text" value={programName} maxLength={200}
                  onChange={(e) => { setProgramName(e.target.value); setFieldErrors((f) => ({ ...f, program_name: undefined })); }}
                  placeholder={t('Nhập tên chương trình tham gia…')}
                  className={cn(ui.input, fieldErrors.program_name && ui.inputError)}
                />
                {fieldErrors.program_name && <p id="other-program-error" className="mt-1 text-xs text-danger-text">{t(fieldErrors.program_name)}</p>}
              </div>
            )}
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
