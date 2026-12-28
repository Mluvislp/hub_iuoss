'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ArrowLeft, Check, AlertCircle, Loader2, Info, FileText } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ui } from '@/lib/ui';
import type { ConductScoreFormData, ConductYearScore, Province, Ward } from '@/lib/types';
import { RequestConsent, ConsentGate, CONSENT_REQUIRED_MSG } from '@/components/request-consent';
import { RequestNoteField } from '@/components/request-note';
import {
  ReadonlyField, EditableField, LockedBox, RequestEditButton, CancelEditButton, ChangedTag,
} from '@/components/editable-field';
import {
  validateDob, validateCccd, validateIssueDate,
  isValidDob, isValidIssueDate,
} from '@/lib/form-validators';
import { PermanentAddressCccdNote, STREET_PLACEHOLDER, StreetHint } from '@/components/street-hint';
import { QuotaGuard } from '@/components/request-quota';
import { useEditRequest, EditRequestBanner, submitOrUpdate, pendingValue, purposeOf, pendingAddress } from '@/components/request-edit';

// Bảng điểm rèn luyện: Phòng CTSV xuất từ hệ thống khác. Ngày sinh / CCCD + ngày cấp /
// địa chỉ thường trú là ô XIN SỬA như các loại giấy khác (khóa sẵn, "Yêu cầu chỉnh
// sửa"; trống / không hợp lệ thì mở sẵn) — chuyên viên duyệt ở Dashboard.
// Họ tên, MSSV, khoa, khóa học thuộc NHÓM CỨNG — chỉ xem.
type FieldKey = 'dob' | 'citizen_id' | 'citizen_id_issue_date';
const FIELD_KEYS: FieldKey[] = ['dob', 'citizen_id', 'citizen_id_issue_date'];

type FErr = Partial<Record<FieldKey | 'semester' | 'delivery' | 'province' | 'ward' | 'street', string>>;

export default function ConductScoreRequestPage() {
  const t = useT();
  const [form, setForm] = useState<ConductScoreFormData | null>(null);
  const [loadError, setLoadError] = useState('');

  // Năm học cấp bảng điểm — tích được nhiều năm (từ 09/10/2026; bỏ học kỳ lẻ).
  const [selectedYears, setSelectedYears] = useState<string[]>([]);
  // Sửa yêu cầu "Chờ bổ sung": năm học / học kỳ đã xin giữ nguyên — chỉ hiện nhãn.
  const [lockedLabel, setLockedLabel] = useState('');
  const [delivery, setDelivery] = useState('');
  const [values, setValues] = useState<Record<FieldKey, string>>(
    { dob: '', citizen_id: '', citizen_id_issue_date: '' });
  const [openFields, setOpenFields] = useState<Record<FieldKey, boolean>>(
    { dob: false, citizen_id: false, citizen_id_issue_date: false });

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
  const edit = useEditRequest('conduct_score');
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
    const prevPurpose = ((r.payload ?? {}) as { purpose?: { label?: string } }).purpose;
    setLockedLabel(prevPurpose?.label || r.purpose || purposeOf(r).code);
    const prevDelivery = ((r.payload ?? {}) as { delivery?: { code?: string } }).delivery?.code;
    if (prevDelivery) setDelivery(prevDelivery);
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
    api.requests.conductScoreForm()
      .then((data) => {
        const pf = data.prefill;
        setForm(data);
        setValues({
          dob: pf.dob,
          citizen_id: pf.citizen_id,
          citizen_id_issue_date: pf.citizen_id_issue_date,
        });
        // Hồ sơ có giá trị hợp lệ thì khóa sẵn; trống hoặc không hợp lệ ⇒ mở sẵn.
        setOpenFields({
          dob: !isValidDob(pf.dob),
          citizen_id: !pf.cccd_valid,
          citizen_id_issue_date: !pf.cccd_valid || !isValidIssueDate(pf.citizen_id_issue_date),
        });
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
  function openField(key: FieldKey) { setOpenFields((s) => ({ ...s, [key]: true })); }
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
    if (!form) return;
    if (!confirmed) { setError(CONSENT_REQUIRED_MSG); return; }
    const pf = form.prefill;

    const errs: FErr = {};
    if (!isEdit && selectedYears.length === 0) errs.semester = t('Vui lòng chọn ít nhất một năm học.');
    if (!delivery) errs.delivery = t('Vui lòng chọn hình thức nhận.');
    const de = validateDob(values.dob); if (de) errs.dob = de;
    const ce = validateCccd(values.citizen_id, pf.citizen_id); if (ce) errs.citizen_id = ce;
    // Ngày cấp soi khi SV đổi số / đổi ngày, hoặc ngày trong hồ sơ không dùng được —
    // cùng điều kiện với `_cccd_fields` bên backend.
    const cidChanged = values.citizen_id.trim() !== pf.citizen_id.trim();
    const issueChanged = values.citizen_id_issue_date.trim() !== pf.citizen_id_issue_date.trim();
    if (cidChanged || issueChanged || !isValidIssueDate(pf.citizen_id_issue_date)) {
      const ie = validateIssueDate(values.citizen_id_issue_date); if (ie) errs.citizen_id_issue_date = ie;
    }
    // Địa chỉ luôn bắt buộc đủ 3 phần — backend cũng vậy, kể cả khi ô đang khóa.
    if (!provinceCode) errs.province = t('Vui lòng chọn tỉnh/thành.');
    if (!wardCode) errs.ward = t('Vui lòng chọn phường/xã.');
    if (!street.trim()) errs.street = t('Vui lòng nhập địa chỉ chi tiết.');

    setFieldErrors(errs);
    if (Object.keys(errs).length) { setError(t('Vui lòng kiểm tra lại các trường được đánh dấu.')); return; }
    setError('');
    setLoading(true);
    try {
      await submitOrUpdate(edit, 'conduct_score', api.requests.createConductScore, {
        semester_codes: selectedYears,
        delivery,
        dob: values.dob.trim(),
        citizen_id: values.citizen_id.trim(),
        citizen_id_issue_date: values.citizen_id_issue_date.trim(),
        province_code: provinceCode,
        ward_code: wardCode,
        street: street.trim(),
        note: note.trim() || undefined,
      });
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
          <h2 className="text-lg font-semibold text-ink">{isEdit ? t('Đã cập nhật yêu cầu') : t('Đã gửi yêu cầu')}</h2>
          <p className="text-sm text-muted mt-2">{t('Phòng CTSV sẽ phản hồi trong thời gian sớm nhất.')}</p>
          <div className="mt-6"><Link href={isEdit ? `/dashboard/requests/${edit.id}` : '/dashboard'} className={ui.btnPrimary}>{isEdit ? t('Xem yêu cầu') : t('Về Bảng thông tin')}</Link></div>
        </div>
      </div>
    );
  }

  const p = form.prefill;
  const noSemester = form.semester_choices.length === 0;
  const originals: Record<FieldKey, string> = {
    dob: p.dob,
    citizen_id: p.citizen_id,
    citizen_id_issue_date: p.citizen_id_issue_date,
  };
  // Giá trị gốc hợp lệ thì có chỗ để quay về ⇒ khóa được + có nút hủy.
  const lockable: Record<FieldKey, boolean> = {
    dob: isValidDob(p.dob),
    citizen_id: p.cccd_valid,
    citizen_id_issue_date: p.cccd_valid && isValidIssueDate(p.citizen_id_issue_date),
  };
  const addressLockable = !!(p.address_standardized && p.province_code && p.ward_code && p.street.trim());
  const addressChanged =
    provinceCode !== p.province_code || wardCode !== p.ward_code || street.trim() !== p.street.trim();
  const editCount =
    FIELD_KEYS.filter((k) => values[k].trim() !== originals[k].trim()).length + (addressChanged ? 1 : 0);

  return (
    <div className="max-w-[760px] space-y-4">
      <nav className="flex items-center gap-1.5 text-[0.82rem] text-muted">
        <Link href="/dashboard" className="hover:text-ink">{t('Bảng thông tin')}</Link>
        <ChevronRight size={14} className="text-slate-400" />
        <Link href="/dashboard/requests/new" className="hover:text-ink">{t('Yêu cầu giấy tờ')}</Link>
        <ChevronRight size={14} className="text-slate-400" />
        <span className="text-ink font-medium">{t('Bảng điểm rèn luyện')}</span>
      </nav>

      <EditRequestBanner edit={edit} />

      <div className={ui.card}>
        <div className="px-6 py-5 border-b border-line">
          <h1 className="flex items-center gap-2 text-[1.05rem] font-semibold text-ink">
            <FileText size={17} className="text-slate-500" />
            {t('Bảng điểm rèn luyện')}
          </h1>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-6">
          <QuotaGuard type="conduct_score" bypass={isEdit}>
          {error && (
            <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-lg bg-danger-soft border border-danger-line text-danger-text text-sm">
              <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />{t(error)}
            </div>
          )}

          {/* Thông tin chỉ xem */}
          <div>
            <h2 className="text-[0.82rem] font-semibold text-muted mb-2.5">{t('Thông tin sinh viên')}</h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <ReadonlyField label={t('Họ và tên')} value={p.student_name} />
              <ReadonlyField label={t('Mã số sinh viên')} value={p.student_id} />
              <ReadonlyField label={t('Khoa')} value={t(p.department)} />
              <ReadonlyField label={t('Khóa học')} value={p.course_year} />
            </div>
          </div>

          {/* Năm học — tích được nhiều năm */}
          <div className="sm:max-w-[480px]">
            <span className={ui.fieldLabel}>{t('Năm học cấp bảng điểm rèn luyện')} <span className="text-red-500">*</span></span>
            {isEdit ? (
              <>
                <LockedBox value={t(lockedLabel)} />
                <p className="mt-1 text-[0.75rem] text-muted">{t('Năm học đã xin không đổi được khi cập nhật yêu cầu.')}</p>
              </>
            ) : noSemester ? (
              <p className="text-[0.85rem] text-muted">
                {t('Chưa có năm học nào kết thúc để cấp bảng điểm rèn luyện. Liên hệ Phòng CTSV nếu cần hỗ trợ.')}
              </p>
            ) : (
              <>
                <p className="mb-2 text-[0.78rem] text-muted">{t('Chọn một hoặc nhiều năm học. Năm học đang diễn ra chưa có bảng điểm.')}</p>
                <div className="space-y-1.5">
                  {form.semester_choices.map((c) => {
                    const checked = selectedYears.includes(c.code);
                    return (
                      <div
                        key={c.code}
                        className={cn(
                          'rounded-lg border text-sm transition-colors',
                          checked
                            ? 'border-primary bg-primary-soft text-primary-text'
                            : 'border-line bg-white text-ink hover:border-slate-400',
                          fieldErrors.semester && !checked && 'border-danger-line',
                        )}
                      >
                        <label className={cn('flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5', checked && 'font-medium')}>
                          <input
                            type="checkbox" value={c.code} checked={checked}
                            onChange={() => {
                              setSelectedYears((s) => (s.includes(c.code) ? s.filter((x) => x !== c.code) : [...s, c.code]));
                              setFieldErrors((f) => ({ ...f, semester: undefined }));
                            }}
                            className="accent-primary"
                          />
                          <span className="flex-1">{t(c.label)}</span>
                        </label>
                        {checked && <ConductYearScores score={form.conduct_scores?.[c.code]} />}
                      </div>
                    );
                  })}
                </div>
                {fieldErrors.semester && <p className="mt-1 text-[0.75rem] text-danger-text">{t(fieldErrors.semester)}</p>}
              </>
            )}
          </div>

          {/* Hình thức nhận */}
          <div>
            <span className={ui.fieldLabel}>{t('Hình thức nhận')} <span className="text-red-500">*</span></span>
            <div className="grid sm:grid-cols-2 gap-2 sm:max-w-[480px]">
              {form.delivery_choices.map((d) => (
                <label
                  key={d.code}
                  className={cn(
                    'flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border text-sm cursor-pointer transition-colors',
                    delivery === d.code
                      ? 'border-primary bg-primary-soft text-primary-text font-medium'
                      : 'border-line bg-white text-ink hover:border-slate-400',
                    fieldErrors.delivery && delivery !== d.code && 'border-danger-line',
                  )}
                >
                  <input
                    type="radio" name="delivery" value={d.code}
                    checked={delivery === d.code}
                    onChange={() => { setDelivery(d.code); setFieldErrors((f) => ({ ...f, delivery: undefined })); }}
                    className="accent-primary"
                  />
                  {t(d.label)}
                </label>
              ))}
            </div>
            {fieldErrors.delivery && <p className="mt-1 text-[0.75rem] text-danger-text">{t(fieldErrors.delivery)}</p>}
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
            <h2 className="text-[0.82rem] font-semibold text-muted mb-2.5">{t('Căn cước công dân')}</h2>
            <div className="grid sm:grid-cols-2 gap-x-3 gap-y-4">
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
            </div>
            <p className="mt-2 text-[0.78rem] text-muted">
              {p.cccd_valid
                ? t('Ngày sinh và thông tin CCCD mới được Phòng Công tác Sinh viên duyệt trước khi cập nhật vào hồ sơ.')
                : t('Hồ sơ chưa có CCCD hợp lệ (trống hoặc CMND cũ) — vui lòng nhập số CCCD 12 chữ số và ngày cấp.')}
            </p>
          </div>

          {/* Địa chỉ thường trú — luôn sửa được, tách riêng 3 ô */}
          <div>
            <h2 className="text-[0.82rem] font-semibold text-muted mb-2.5">
              {t('Địa chỉ thường trú')}
              {addressChanged && <ChangedTag />}
            </h2>
            <PermanentAddressCccdNote />

            {addressOpen ? (
              <>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className={ui.fieldLabel}>{t('Tỉnh / Thành phố')} <span className="text-red-500">*</span></label>
                    <select
                      value={provinceCode}
                      onChange={(e) => { setProvinceCode(e.target.value); setFieldErrors((f) => ({ ...f, province: undefined, ward: undefined })); }}
                      className={cn(ui.input, 'bg-white', fieldErrors.province && 'border-danger-line')}
                    >
                      <option value="">{t('— Chọn tỉnh/thành —')}</option>
                      {provinces.map((pv) => <option key={pv.code} value={pv.code}>{pv.name}</option>)}
                    </select>
                    {fieldErrors.province && <p className="mt-1 text-[0.75rem] text-danger-text">{t(fieldErrors.province)}</p>}
                  </div>
                  <div>
                    <label className={ui.fieldLabel}>{t('Phường / Xã')} <span className="text-red-500">*</span></label>
                    <select
                      value={wardCode}
                      disabled={!provinceCode || wardsLoading}
                      onChange={(e) => { setWardCode(e.target.value); setFieldErrors((f) => ({ ...f, ward: undefined })); }}
                      className={cn(ui.input, 'bg-white disabled:bg-slate-50 disabled:text-slate-400', fieldErrors.ward && 'border-danger-line')}
                    >
                      <option value="">{!provinceCode ? t('— Chọn tỉnh trước —') : wardsLoading ? t('Đang tải…') : t('— Chọn phường/xã —')}</option>
                      {wards.map((w) => <option key={w.code} value={w.code}>{w.name}</option>)}
                    </select>
                    {fieldErrors.ward && <p className="mt-1 text-[0.75rem] text-danger-text">{t(fieldErrors.ward)}</p>}
                  </div>
                </div>
                <div className="mt-3">
                  <label className={ui.fieldLabel}>{t('Địa chỉ chi tiết')} <span className="text-red-500">*</span></label>
                  <input
                    type="text" value={street} maxLength={255}
                    onChange={(e) => { setStreet(e.target.value); setFieldErrors((f) => ({ ...f, street: undefined })); }}
                    placeholder={t(STREET_PLACEHOLDER)}
                    className={cn(ui.input, fieldErrors.street && 'border-danger-line')}
                  />
                  {fieldErrors.street
                    ? <p className="mt-1 text-[0.75rem] text-danger-text">{t(fieldErrors.street)}</p>
                    : <StreetHint />}
                </div>
                {addressLockable && <CancelEditButton onClick={cancelAddress} />}
                <p className="mt-2 text-[0.78rem] text-muted">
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

          {/* Ghi chú — component dùng chung cho mọi form */}
          <RequestNoteField value={note} onChange={setNote} />

          {/* Cam đoan — chưa tích thì nút gửi mờ và khóa */}
          <RequestConsent
            checked={confirmed}
            editCount={editCount}
            onChange={(v) => { setConfirmed(v); if (v) setError(''); }}
          />

          {/* Footer */}
          <div className={ui.formFooter}>
            <Link href="/dashboard/requests/new" className={cn(ui.btnGhost, ui.formFooterBtn)}>
              <ArrowLeft size={15} /> {t('Quay lại')}
            </Link>
            <ConsentGate checked={confirmed} className={ui.formFooterBtn}>
              <button type="submit" disabled={loading || noSemester || (isEdit && !edit.request)} className={cn(ui.btnPrimary, ui.formFooterBtn)}>
                {loading && <Loader2 size={15} className="animate-spin" />}
                {loading ? t('Đang gửi…') : isEdit ? t('Cập nhật yêu cầu') : t('Gửi yêu cầu')}
              </button>
            </ConsentGate>
          </div>
          </QuotaGuard>
        </form>
      </div>

      <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-slate-50 border-l-2 border-primary">
        <Info size={16} className="text-primary flex-shrink-0 mt-0.5" />
        <p className="text-[0.85rem] text-slate-600 leading-relaxed">
          {t.rich('Thời gian xử lý: <b>2–3 ngày làm việc</b>.', { b: (c) => <strong className="text-ink font-medium">{c}</strong> })}
        </p>
      </div>
    </div>
  );
}


// Điểm rèn luyện HK1/HK2 của một năm học, hiện ngay dưới năm học SV vừa tích.
// Không hiện điểm cả năm: con số tự tính có thể lệch bảng điểm chính thức (chốt 10/10/2026).
function ConductYearScores({ score }: { score?: ConductYearScore }) {
  const t = useT();
  if (!score || score.semester_count === 0) {
    return (
      <p className="mx-3.5 mb-3 rounded-md border border-line bg-white px-3 py-2 text-[0.78rem] font-normal text-muted">
        {t('Chưa có điểm rèn luyện của năm học này trong hệ thống. Phòng CTSV kiểm tra khi xử lý yêu cầu.')}
      </p>
    );
  }
  return (
    <div className="mx-3.5 mb-3 grid grid-cols-2 divide-x divide-line2 rounded-md border border-primary-line bg-white font-normal">
      {score.semesters.map((s) => (
        <div key={s.semester} className="px-2 py-2 text-center">
          <div className="text-[0.72rem] text-muted">{t('Học kỳ {semester}', { semester: s.semester })}</div>
          {s.score === null ? (
            <div className="mt-0.5 text-[0.8rem] italic text-slate-400">{t('Chưa có điểm')}</div>
          ) : (
            <>
              <div className="text-[1.05rem] font-semibold leading-tight text-ink">{s.score}</div>
              <div className="text-[0.72rem] text-muted">{t(s.rank)}</div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
