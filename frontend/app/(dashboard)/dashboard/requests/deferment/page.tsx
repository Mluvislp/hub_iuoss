'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ArrowLeft, Check, AlertCircle, Loader2, Info, FileText } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ui } from '@/lib/ui';
import type { DefermentFormData, Province, Ward } from '@/lib/types';
import { RequestConsent, ConsentGate, CONSENT_REQUIRED_MSG } from '@/components/request-consent';
import { RequestNoteField } from '@/components/request-note';
import {
  ReadonlyField, EditableField, LockedBox, RequestEditButton, CancelEditButton, ChangedTag,
} from '@/components/editable-field';
import { validateDob, isValidDob } from '@/lib/form-validators';
import { PermanentAddressCccdNote, STREET_PLACEHOLDER, StreetHint } from '@/components/street-hint';
import { useDocumentPreview } from '@/components/request-preview';
import { QuotaGuard } from '@/components/request-quota';
import { useEditRequest, EditRequestBanner, submitOrUpdate, pendingValue, pendingAddress } from '@/components/request-edit';

// Ba mốc thời gian học thuộc NHÓM CỨNG — chỉ xem.
type FieldKey = 'dob';
const FIELD_KEYS: FieldKey[] = ['dob'];

type FErr = Partial<Record<FieldKey | 'province' | 'ward' | 'street', string>>;

export default function DefermentRequestPage() {
  const t = useT();
  const [form, setForm] = useState<DefermentFormData | null>(null);
  const [loadError, setLoadError] = useState('');

  const [values, setValues] = useState<Record<FieldKey, string>>({ dob: '' });
  const [openFields, setOpenFields] = useState<Record<FieldKey, boolean>>({ dob: false });

  const [provinces, setProvinces] = useState<Province[]>([]);
  const [wards, setWards] = useState<Ward[]>([]);
  const [wardsLoading, setWardsLoading] = useState(false);
  const [provinceCode, setProvinceCode] = useState('');
  const [wardCode, setWardCode] = useState('');
  const [street, setStreet] = useState('');
  const [addressOpen, setAddressOpen] = useState(false);
  const pendingWardRef = useRef('');   // ward_code prefill, set sau khi nạp xong danh sách xã

  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FErr>({});

  // Sửa yêu cầu "Chờ bổ sung" (?edit=<id>) — điền lại ô từ yêu cầu cũ một lần khi cả hai đã nạp.
  const edit = useEditRequest('deferment');
  const preview = useDocumentPreview('deferment');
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
    const a = pendingAddress(r);
    if (a) {
      setStreet(a.street);
      setAddressOpen(true);
      // Danh sách xã có thể chưa nạp xong ⇒ để effect nạp xã chọn giúp; đã nạp thì chọn luôn.
      pendingWardRef.current = a.ward_code;
      if (a.province_code === provinceCode) setWardCode(a.ward_code);
      else setProvinceCode(a.province_code);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, edit.request]);

  useEffect(() => {
    api.requests.defermentForm()
      .then((data) => {
        const pf = data.prefill;
        setForm(data);
        setValues({ dob: pf.dob });
        // Ô nào hồ sơ đã có dữ liệu thì khóa sẵn; trống thì mở sẵn (không có gì để khóa).
        // Trống hoặc không hợp lệ ⇒ mở sẵn cho SV nhập lại.
        setOpenFields({ dob: !isValidDob(pf.dob) });
        setStreet(pf.street);
        pendingWardRef.current = pf.ward_code || '';
        setProvinceCode(pf.province_code || '');   // trigger nạp xã + pre-select
        // Chỉ khóa cụm địa chỉ khi hồ sơ đã CHUẨN HÓA và đủ cả 3 phần. Bản đoán
        // từ dữ liệu cũ không đáng tin nên để mở cho SV chọn lại.
        setAddressOpen(!(pf.address_standardized && pf.province_code && pf.ward_code && pf.street.trim()));
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : t('Không tải được thông tin sinh viên.')));
    api.locations.provinces().then(setProvinces).catch(() => {});
  }, []);

  // Nạp phường/xã khi đổi tỉnh; pre-select nếu có prefill khớp
  useEffect(() => {
    if (!provinceCode) { setWards([]); setWardCode(''); return; }
    setWardsLoading(true);
    api.locations.wards(provinceCode)
      .then((ws) => {
        setWards(ws);
        const pending = pendingWardRef.current;
        pendingWardRef.current = '';
        setWardCode((prev) => {
          if (pending && ws.some((w) => w.code === pending)) return pending;
          return prev && ws.some((w) => w.code === prev) ? prev : '';
        });
      })
      .catch(() => { setWards([]); setWardCode(''); })
      .finally(() => setWardsLoading(false));
  }, [provinceCode]);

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

  function cancelAddress() {
    if (!form) return;
    const pf = form.prefill;
    setStreet(pf.street);
    pendingWardRef.current = pf.ward_code || '';
    setProvinceCode(pf.province_code || '');
    setFieldErrors((f) => ({ ...f, province: undefined, ward: undefined, street: undefined }));
    setAddressOpen(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Nút "Xem trước giấy" đi chung phần kiểm tra này, chưa cần tích cam đoan.
    const previewing = preview.consume();
    if (!form) return;
    if (!confirmed && !previewing) { setError(CONSENT_REQUIRED_MSG); return; }
    const pf = form.prefill;

    const errs: FErr = {};
    const de = validateDob(values.dob); if (de) errs.dob = de;
    // Địa chỉ luôn bắt buộc đủ 3 phần — backend cũng vậy, kể cả khi ô đang khóa.
    if (!provinceCode) errs.province = t('Vui lòng chọn tỉnh/thành.');
    if (!wardCode) errs.ward = t('Vui lòng chọn phường/xã.');
    if (!street.trim()) errs.street = t('Vui lòng nhập địa chỉ chi tiết.');

    setFieldErrors(errs);
    if (Object.keys(errs).length) { setError(t('Vui lòng kiểm tra lại các trường được đánh dấu.')); return; }
    setError('');
    const data = {
      dob: values.dob.trim(),
      province_code: provinceCode,
      ward_code: wardCode,
      street: street.trim(),
      note: note.trim() || undefined,
    };
    if (previewing) { preview.show(data); return; }
    setLoading(true);
    try {
      await submitOrUpdate(edit, 'deferment', api.requests.createDeferment, data);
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
  const addressLockable = !!(p.address_standardized && p.province_code && p.ward_code && p.street.trim());
  const addressChanged =
    provinceCode !== p.province_code || wardCode !== p.ward_code || street.trim() !== p.street.trim();
  const editCount =
    FIELD_KEYS.filter((k) => values[k].trim() !== originals[k].trim()).length + (addressChanged ? 1 : 0);

  return (
    <div className="max-w-[760px] space-y-4">
      <nav className="flex items-center gap-1.5 text-meta text-muted">
        <Link href="/dashboard" className="hover:text-ink">{t('Bảng thông tin')}</Link>
        <ChevronRight size={14} className="text-faint" />
        <Link href="/dashboard/requests/new" className="hover:text-ink">{t('Yêu cầu giấy tờ')}</Link>
        <ChevronRight size={14} className="text-faint" />
        <span className="text-ink font-medium">{t('Hoãn nghĩa vụ quân sự')}</span>
      </nav>

      <EditRequestBanner edit={edit} />

      <div className={ui.card}>
        <div className="px-6 py-5 border-b border-line">
          <h1 className="flex items-center gap-2 text-[1.05rem] font-semibold text-ink">
            <FileText size={17} className="text-slate-500" />
            {t('Giấy xác nhận sinh viên — Hoãn nghĩa vụ quân sự')}
          </h1>
          <p className="text-sm text-muted mt-1">{t('Kiểm tra thông tin, chuẩn hóa lại địa chỉ thường trú theo đơn vị hành chính hiện hành rồi gửi yêu cầu.')}</p>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-6">
          <QuotaGuard type="deferment" bypass={isEdit}>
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
              <ReadonlyField label={t('Thời gian nhập học')} value={t(p.start_label)} />
              <ReadonlyField label={t('Ra trường đúng tiến độ')} value={t(p.graduation_label)} />
              <ReadonlyField label={t('Thời gian đào tạo tối đa')} value={t(p.max_label)} />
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
            </div>
          </div>

          {/* Địa chỉ thường trú — luôn sửa được, tách riêng 3 ô */}
          <div>
            <h2 className="text-meta font-semibold text-muted mb-2.5">
              {t('Địa chỉ thường trú')}
              {addressChanged && <ChangedTag />}
            </h2>
            <PermanentAddressCccdNote />

            {addressOpen ? (
              <>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="def-province" className={ui.fieldLabel}>{t('Tỉnh / Thành phố')} <span className="text-danger-text">*</span></label>
                    <select
                      id="def-province"
                      aria-invalid={!!fieldErrors.province}
                      aria-describedby={fieldErrors.province ? 'def-province-error' : undefined}
                      value={provinceCode}
                      onChange={(e) => { setProvinceCode(e.target.value); setFieldErrors((f) => ({ ...f, province: undefined, ward: undefined })); }}
                      className={cn(ui.input, 'bg-white', fieldErrors.province && 'border-danger-line')}
                    >
                      <option value="">{t('— Chọn tỉnh/thành —')}</option>
                      {provinces.map((pv) => <option key={pv.code} value={pv.code}>{pv.name}</option>)}
                    </select>
                    {fieldErrors.province && <p id="def-province-error" className="mt-1 text-xs text-danger-text">{t(fieldErrors.province)}</p>}
                  </div>
                  <div>
                    <label htmlFor="def-ward" className={ui.fieldLabel}>{t('Phường / Xã')} <span className="text-danger-text">*</span></label>
                    <select
                      id="def-ward"
                      aria-invalid={!!fieldErrors.ward}
                      aria-describedby={fieldErrors.ward ? 'def-ward-error' : undefined}
                      value={wardCode}
                      disabled={!provinceCode || wardsLoading}
                      onChange={(e) => { setWardCode(e.target.value); setFieldErrors((f) => ({ ...f, ward: undefined })); }}
                      className={cn(ui.input, 'bg-white disabled:bg-surface-subtle disabled:text-faint', fieldErrors.ward && 'border-danger-line')}
                    >
                      <option value="">{!provinceCode ? t('— Chọn tỉnh trước —') : wardsLoading ? t('Đang tải…') : t('— Chọn phường/xã —')}</option>
                      {wards.map((w) => <option key={w.code} value={w.code}>{w.name}</option>)}
                    </select>
                    {fieldErrors.ward && <p id="def-ward-error" className="mt-1 text-xs text-danger-text">{t(fieldErrors.ward)}</p>}
                  </div>
                </div>
                <div className="mt-3">
                  <label htmlFor="def-street" className={ui.fieldLabel}>{t('Địa chỉ chi tiết')} <span className="text-danger-text">*</span></label>
                  <input
                    id="def-street"
                    aria-invalid={!!fieldErrors.street}
                    aria-describedby={fieldErrors.street ? 'def-street-error' : undefined}
                    type="text" value={street} maxLength={255}
                    onChange={(e) => { setStreet(e.target.value); setFieldErrors((f) => ({ ...f, street: undefined })); }}
                    placeholder={t(STREET_PLACEHOLDER)}
                    className={cn(ui.input, fieldErrors.street && 'border-danger-line')}
                  />
                  {fieldErrors.street
                    ? <p id="def-street-error" className="mt-1 text-xs text-danger-text">{t(fieldErrors.street)}</p>
                    : <StreetHint />}
                </div>
                {addressLockable && <CancelEditButton onClick={cancelAddress} />}
                <p className="mt-2 text-xs text-muted">
                  {p.address_standardized
                    ? t('Địa chỉ mới được Phòng Công tác Sinh viên duyệt trước khi cập nhật vào hồ sơ.')
                    : t('Hồ sơ chưa có địa chỉ theo đơn vị hành chính hiện hành — vui lòng chọn lại. Địa chỉ chuẩn hóa sẽ được Phòng CTSV duyệt và cập nhật vào hồ sơ.')}
                </p>
              </>
            ) : (
              <>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <div className={ui.label}>{t('Tỉnh / Thành phố')}</div>
                    <div className="mt-1"><LockedBox value={p.province_name} /></div>
                  </div>
                  <div>
                    <div className={ui.label}>{t('Phường / Xã')}</div>
                    <div className="mt-1"><LockedBox value={p.ward_name} /></div>
                  </div>
                </div>
                <div className="mt-3">
                  <div className={ui.label}>{t('Địa chỉ chi tiết')}</div>
                  <div className="mt-1"><LockedBox value={p.street} /></div>
                </div>
                <RequestEditButton onClick={() => setAddressOpen(true)} />
              </>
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
