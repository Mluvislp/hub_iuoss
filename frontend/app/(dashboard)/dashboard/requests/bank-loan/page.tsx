'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ArrowLeft, Check, AlertCircle, Loader2, Info, FileText } from 'lucide-react';
import { useT, type TFunction } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ReadonlyField, EditableField } from '@/components/editable-field';
import {
  validateDob, validateCccd, validateIssueDate, validateClassCode, validatePhone,
  isValidDob, isValidIssueDate, isValidClassCode, isValidPhone,
} from '@/lib/form-validators';
import { ui } from '@/lib/ui';
import type { BankLoanFormData } from '@/lib/types';
import { RequestConsent, ConsentGate, CONSENT_REQUIRED_MSG } from '@/components/request-consent';
import { RequestNoteField } from '@/components/request-note';
import { useDocumentPreview } from '@/components/request-preview';
import { QuotaGuard } from '@/components/request-quota';
import { useEditRequest, EditRequestBanner, submitOrUpdate, pendingValue } from '@/components/request-edit';

// Ô XIN SỬA (khóa sẵn, "Yêu cầu chỉnh sửa"; trống / không hợp lệ thì mở sẵn) —
// chuyên viên duyệt ở Dashboard. Các nhãn tiến độ học thuộc NHÓM CỨNG — chỉ xem.
type FieldKey = 'dob' | 'class_code' | 'phone_number' | 'citizen_id' | 'citizen_id_issue_date' | 'citizen_id_issue_place';
const FIELD_KEYS: FieldKey[] = ['dob', 'class_code', 'phone_number', 'citizen_id', 'citizen_id_issue_date', 'citizen_id_issue_place'];
const EMPTY: Record<FieldKey, string> = {
  dob: '', class_code: '', phone_number: '', citizen_id: '', citizen_id_issue_date: '', citizen_id_issue_place: '',
};

type FErr = Partial<Record<FieldKey, string>>;

export default function BankLoanRequestPage() {
  const t = useT();
  const [form, setForm] = useState<BankLoanFormData | null>(null);
  const [loadError, setLoadError] = useState('');

  const [values, setValues] = useState<Record<FieldKey, string>>(EMPTY);
  const [openFields, setOpenFields] = useState<Record<FieldKey, boolean>>(
    { dob: false, class_code: false, phone_number: false, citizen_id: false, citizen_id_issue_date: false, citizen_id_issue_place: false });
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FErr>({});

  // Sửa yêu cầu "Chờ bổ sung" (?edit=<id>) — điền lại ô từ yêu cầu cũ một lần khi cả hai đã nạp.
  const edit = useEditRequest('bank_loan');
  const preview = useDocumentPreview('bank_loan');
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, edit.request]);

  useEffect(() => {
    api.requests.bankloanForm()
      .then((data) => {
        const pf = data.prefill;
        setForm(data);
        setValues({
          dob: pf.dob,
          class_code: pf.class_code ?? '',
          phone_number: pf.phone_number ?? '',
          citizen_id: pf.citizen_id,
          citizen_id_issue_date: pf.citizen_id_issue_date,
          citizen_id_issue_place: pf.citizen_id_issue_place ?? '',
        });
        // Hồ sơ có giá trị hợp lệ thì khóa sẵn; trống hoặc không hợp lệ ⇒ mở sẵn.
        setOpenFields({
          dob: !isValidDob(pf.dob),
          class_code: !isValidClassCode(pf.class_code ?? ''),
          phone_number: !isValidPhone(pf.phone_number ?? ''),
          citizen_id: !pf.cccd_valid,
          citizen_id_issue_date: !pf.cccd_valid || !isValidIssueDate(pf.citizen_id_issue_date),
          // Nơi cấp luôn có giá trị (hồ sơ trống ⇒ cơ quan mặc định) ⇒ khóa sẵn.
          citizen_id_issue_place: !pf.citizen_id_issue_place,
        });
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : t('Không tải được thông tin sinh viên.')));
  }, []);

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
    const le = validateClassCode(values.class_code); if (le) errs.class_code = le;
    const te = validatePhone(values.phone_number); if (te) errs.phone_number = te;
    const ce = validateCccd(values.citizen_id, pf.citizen_id); if (ce) errs.citizen_id = ce;
    // Ngày cấp soi khi SV đổi số / đổi ngày, hoặc ngày trong hồ sơ không dùng được —
    // cùng điều kiện với build_bankloan_payload bên backend.
    const cidChanged = values.citizen_id.trim() !== pf.citizen_id.trim();
    const issueChanged = values.citizen_id_issue_date.trim() !== pf.citizen_id_issue_date.trim();
    if (cidChanged || issueChanged || !isValidIssueDate(pf.citizen_id_issue_date)) {
      const ie = validateIssueDate(values.citizen_id_issue_date); if (ie) errs.citizen_id_issue_date = ie;
    }
    if (!values.citizen_id_issue_place) errs.citizen_id_issue_place = 'Vui lòng chọn nơi cấp CCCD.';
    setFieldErrors(errs);
    if (Object.keys(errs).length) { setError(t('Vui lòng kiểm tra lại các trường được đánh dấu.')); return; }
    setError('');
    const data = {
      dob: values.dob.trim(),
      citizen_id: values.citizen_id.trim(),
      citizen_id_issue_date: values.citizen_id_issue_date.trim(),
      citizen_id_issue_place: values.citizen_id_issue_place,
      class_code: values.class_code.trim(),
      phone_number: values.phone_number.trim(),
      note: note.trim() || undefined,
    };
    if (previewing) { preview.show(data); return; }
    setLoading(true);
    try {
      await submitOrUpdate(edit, 'bank_loan', api.requests.createBankLoan, data);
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
  const originals: Record<FieldKey, string> = {
    dob: p.dob,
    class_code: p.class_code ?? '',
    phone_number: p.phone_number ?? '',
    citizen_id: p.citizen_id,
    citizen_id_issue_date: p.citizen_id_issue_date,
    citizen_id_issue_place: p.citizen_id_issue_place ?? '',
  };
  // Giá trị gốc hợp lệ thì có chỗ để quay về ⇒ khóa được + có nút hủy.
  const lockable: Record<FieldKey, boolean> = {
    dob: isValidDob(p.dob),
    class_code: isValidClassCode(p.class_code ?? ''),
    phone_number: isValidPhone(p.phone_number ?? ''),
    citizen_id: p.cccd_valid,
    citizen_id_issue_date: p.cccd_valid && isValidIssueDate(p.citizen_id_issue_date),
    citizen_id_issue_place: !!p.citizen_id_issue_place,
  };
  // Mã lớp so sau khi viết hoa — backend coi khác hoa/thường là không sửa.
  const editCount = FIELD_KEYS.filter((k) => (k === 'class_code'
    ? values[k].trim().toUpperCase() !== originals[k].trim().toUpperCase()
    : values[k].trim() !== originals[k].trim())).length;

  return (
    <div className="max-w-[760px] space-y-4">
      <nav className="flex items-center gap-1.5 text-meta text-muted">
        <Link href="/dashboard" className="hover:text-ink">{t('Bảng thông tin')}</Link>
        <ChevronRight size={14} className="text-faint" />
        <Link href="/dashboard/requests/new" className="hover:text-ink">{t('Yêu cầu giấy tờ')}</Link>
        <ChevronRight size={14} className="text-faint" />
        <span className="text-ink font-medium">{t('Vay vốn ngân hàng')}</span>
      </nav>

      <EditRequestBanner edit={edit} />

      <div className={ui.card}>
        <div className="px-6 py-5 border-b border-line">
          <h1 className="flex items-center gap-2 text-[1.05rem] font-semibold text-ink">
            <FileText size={17} className="text-slate-500" />
            {t('Giấy xác nhận sinh viên — Vay vốn ngân hàng')}
          </h1>
          <p className="text-sm text-muted mt-1">{t('Thông tin lấy từ hồ sơ. Kiểm tra, yêu cầu chỉnh sửa mã lớp, số điện thoại, CCCD nếu sai rồi gửi.')}</p>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-6">
          <QuotaGuard type="bank_loan" bypass={isEdit}>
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
              <ReadonlyField label={t('Giới tính')} value={t(p.sex)} />
              <ReadonlyField label={t('Khoa')} value={t(p.department)} />
              <ReadonlyField label={t('Ngành học')} value={p.major_name} />
              <ReadonlyField label={t('Trạng thái')} value={t(p.cur_status_vi)} />
              <ReadonlyField label={t('Niên khóa')} value={p.course_year} />
              <ReadonlyField label={t('Thời gian nhập học')} value={t(p.start_label)} />
              <ReadonlyField label={t('Ra trường đúng tiến độ')} value={t(p.graduation_label)} />
            </div>
          </div>

          {/* Mã lớp, số điện thoại — ô xin sửa, chuyên viên duyệt */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-4">
            <EditableField
              label={t('Mã lớp hiện tại')}
              value={values.class_code} original={originals.class_code}
              open={openFields.class_code} lockable={lockable.class_code}
              error={fieldErrors.class_code} maxLength={64}
              placeholder={t('Ví dụ: ITITIU20A1')}
              onChange={(v) => setValue('class_code', v)}
              onOpen={() => openField('class_code')}
              onCancel={() => cancelField('class_code', originals)}
            />
            <EditableField
              label={t('Số điện thoại')}
              value={values.phone_number} original={originals.phone_number}
              open={openFields.phone_number} lockable={lockable.phone_number}
              error={fieldErrors.phone_number} maxLength={20} inputMode="numeric"
              placeholder={t('10 chữ số')}
              onChange={(v) => setValue('phone_number', v)}
              onOpen={() => openField('phone_number')}
              onCancel={() => cancelField('phone_number', originals)}
            />
          </div>

          {/* Ngày sinh */}
          <div className="sm:max-w-[260px]">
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

          {/* CCCD — ô xin sửa, chuyên viên duyệt */}
          <div>
            <h2 className="text-meta font-semibold text-muted mb-2.5">{t('Căn cước công dân')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-4">
              <EditableField
                label={t('Số CCCD')}
                value={values.citizen_id} original={originals.citizen_id}
                open={openFields.citizen_id} lockable={lockable.citizen_id}
                error={fieldErrors.citizen_id}
                maxLength={12} inputMode="numeric" placeholder={t('12 chữ số')}
                onChange={(v) => setValue('citizen_id', v)}
                onOpen={() => openField('citizen_id')}
                onCancel={() => cancelField('citizen_id', originals)}
              />
              <EditableField
                label={t('Ngày cấp')}
                kind="date"
                value={values.citizen_id_issue_date} original={originals.citizen_id_issue_date}
                open={openFields.citizen_id_issue_date} lockable={lockable.citizen_id_issue_date}
                error={fieldErrors.citizen_id_issue_date}
                maxLength={10}
                onChange={(v) => setValue('citizen_id_issue_date', v)}
                onOpen={() => openField('citizen_id_issue_date')}
                onCancel={() => cancelField('citizen_id_issue_date', originals)}
              />
              <div className="sm:col-span-2">
                <EditableField
                  label={t('Nơi cấp')}
                  kind="select" options={form.issue_place_choices}
                  value={values.citizen_id_issue_place} original={originals.citizen_id_issue_place}
                  open={openFields.citizen_id_issue_place} lockable={lockable.citizen_id_issue_place}
                  error={fieldErrors.citizen_id_issue_place}
                  maxLength={255}
                  onChange={(v) => setValue('citizen_id_issue_place', v)}
                  onOpen={() => openField('citizen_id_issue_place')}
                  onCancel={() => cancelField('citizen_id_issue_place', originals)}
                />
              </div>
            </div>
            <p className="mt-2 text-xs text-muted">
              {p.cccd_valid
                ? t('Mã lớp, số điện thoại và thông tin CCCD mới được Phòng Công tác Sinh viên duyệt trước khi cập nhật vào hồ sơ.')
                : t('Hồ sơ chưa có CCCD hợp lệ (đang trống hoặc CMND cũ) — vui lòng nhập; thông tin được Phòng Công tác Sinh viên duyệt trước khi cập nhật vào hồ sơ.')}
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
              <button type="submit" disabled={loading || (isEdit && !edit.request)} className={cn(ui.btnPrimary, ui.formFooterBtn)}>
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
