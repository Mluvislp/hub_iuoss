'use client';

/* Phần thân form khai báo — dùng chung cho 2 trang:
   - /dashboard/kham-suc-khoe       (phần 1 của đăng ký khám, variant 'address' từ 15/11/2026)
   - /dashboard/khai-bao-ngoai-tru  (Khai báo ngoại trú — tạm đóng, variant 'offcampus')
   Trang Thông tin cá nhân có form địa chỉ riêng (thong-tin-ca-nhan/AddressEdit.tsx, có duyệt).
   Hai variant chỉ khác phần tạm trú: 'address' luôn có 3 lựa chọn (TP.HCM / ngoài
   TP.HCM / không có tạm trú); 'offcampus' chỉ mở "không có tạm trú" khi thường trú
   ở TP.HCM. Server kiểm lại đúng luật đó (core/offcampus.py, `mode`).
   Trạng thái nằm trong hook `useDeclarationDraft`, trang nào cũng tự quyết khi
   nào gửi và gửi tới đâu; component chỉ vẽ 3 khối cá nhân / thường trú / tạm trú. */

import { useEffect, useState } from 'react';
import { Home, Lock, MapPin, User } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { accentIcon, ui } from '@/lib/ui';
import { cn, fromDateInput, toDateInput, todayInput } from '@/lib/utils';
import type { CccdValue, OffCampusForm, OffCampusSubmit, Province } from '@/lib/types';
import AddressFields, { AddressValue } from './AddressFields';
import IssuePlaceSelect, { normalizeIssuePlace } from '@/components/issue-place-select';
import PersonalField from './PersonalField';

const EMPTY_ADDRESS: AddressValue = { provinceCode: '', wardCode: '', street: '' };

export type DeclarationVariant = 'offcampus' | 'address';

/** Ô thông tin cá nhân chỉ xem, không có nút sửa (họ tên, email trường). */
export function ReadonlyField({ label, value, note }: { label: string; value: string; note?: string }) {
  const t = useT();
  return (
    <div>
      <div className="text-meta font-medium text-ink mb-1.5">{t(label)}</div>
      <div className={cn(
        'flex items-center gap-2 h-10 px-3 rounded-lg border border-line bg-surface-subtle text-sm',
        value ? 'text-ink' : 'text-muted italic',
      )}>
        <Lock size={13} className="text-faint flex-shrink-0" />
        {value || t('Chưa có thông tin')}
      </div>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}

/** Ô phụ chỉ xem (nơi cấp, ngày cấp CCCD) — cùng kiểu ô khoá nhưng thấp hơn. */
function LockedMini({ label, value }: { label: string; value: string }) {
  const t = useT();
  return (
    <div>
      <div className="block text-[0.75rem] text-muted mb-1">{t(label)}</div>
      <div className={cn(
        'flex items-center gap-2 h-9 px-3 rounded-lg border border-line bg-slate-50 text-[0.85rem]',
        value ? 'text-ink' : 'text-slate-400 italic',
      )}>
        <Lock size={12} className="text-slate-400 flex-shrink-0" />
        <span className="truncate" title={value}>{value || t('Chưa có thông tin')}</span>
      </div>
    </div>
  );
}

/** Tile chọn một phương án — theo khuôn option tile của DESIGN.md. */
export function ChoiceTile({
  active, title, desc, onClick, disabled, invalid,
}: { active: boolean; title: string; desc: string; onClick: () => void; disabled?: boolean; invalid?: boolean }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        'flex items-start gap-3 w-full text-left px-4 py-3 rounded-lg border transition-colors',
        'disabled:opacity-60 disabled:cursor-not-allowed',
        active
          ? 'border-primary bg-primary-soft ring-2 ring-primary-line'
          : cn('bg-white hover:bg-surface-subtle', invalid ? 'border-danger' : 'border-line'),
      )}
    >
      <span className={cn(
        'mt-0.5 w-4 h-4 rounded-full border-2 flex-shrink-0 flex items-center justify-center',
        active ? 'border-primary' : 'border-line-strong',
      )}>
        {active && <span className="w-2 h-2 rounded-full bg-primary" />}
      </span>
      <span>
        <span className={cn('block text-sm font-semibold', active ? 'text-primary-text' : 'text-ink')}>
          {title}
        </span>
        <span className="block text-xs text-muted mt-0.5">{t(desc)}</span>
      </span>
    </button>
  );
}

/** Toàn bộ trạng thái đang nhập của form khai báo. */
export function useDeclarationDraft(form: OffCampusForm | null, variant: DeclarationVariant = 'offcampus') {
  const t = useT();
  const [drafts, setDrafts] = useState<Record<string, string | undefined>>({});
  // CCCD gồm 3 phần; `drafts['student.citizen_id']` giữ số thẻ, 2 phần còn lại ở đây.
  const [cccdExtra, setCccdExtra] = useState({ issue_place: '', issue_date: '' });
  const [permanent, setPermanent] = useState<AddressValue>(EMPTY_ADDRESS);
  const [temporary, setTemporary] = useState<AddressValue>(EMPTY_ADDRESS);
  const [inHcmc, setInHcmc] = useState<boolean | null>(null);
  // "Không có tạm trú" — biểu mẫu ngoại trú chỉ mở khi thường trú ở TP.HCM.
  const [noTemp, setNoTemp] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Nạp giá trị ban đầu MỘT lần khi form về — tải lại form (sau khi gửi yêu cầu
  // mở lại…) không được xoá những gì SV đang gõ dở.
  const formKey = form ? 'ready' : '';
  useEffect(() => {
    if (!form) return;
    setPermanent({
      provinceCode: form.permanent.prefill.province_code,
      wardCode: form.permanent.prefill.ward_code,
      street: form.permanent.prefill.street,
    });
    setTemporary({
      provinceCode: form.temporary.prefill.province_code,
      wardCode: form.temporary.prefill.ward_code,
      street: form.temporary.prefill.street,
    });
    setInHcmc(form.temporary_in_hcmc);
    setNoTemp(!!form.temporary_none);
    const cccd = (form.fields['student.citizen_id']?.value ?? {}) as CccdValue;
    setCccdExtra({
      issue_place: normalizeIssuePlace(cccd.issue_place || ''),
      issue_date: toDateInput(cccd.issue_date || ''),
    });
    // Trường đang trống thì mở sẵn ô nhập — không bắt bấm "Bổ sung" mới nhập được.
    const open: Record<string, string | undefined> = {};
    Object.entries(form.fields).forEach(([key, f]) => {
      const shown = key === 'student.citizen_id'
        ? (f.value as CccdValue)?.number : (f.value as string);
      if (!shown) open[key] = '';
    });
    setDrafts(open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formKey]);

  // Ngoại trú: thường trú đổi khỏi TP.HCM thì "Không có tạm trú" hết hợp lệ —
  // bỏ chọn để SV phải trả lời lại câu hỏi tạm trú.
  const permanentInHcmc = !!form && permanent.provinceCode === form.hcmc_province_code;
  const noTempAllowed = variant === 'address' || permanentInHcmc;
  useEffect(() => {
    if (noTemp && !noTempAllowed) setNoTemp(false);
  }, [noTemp, noTempAllowed]);

  const clearError = (key: string) =>
    setFieldErrors((f) => { const next = { ...f }; delete next[key]; return next; });

  /** Chặn sớm ở client các ô bắt buộc; trả về map lỗi (rỗng = qua).
   *  `requireCccd`: luồng khám sức khỏe — hồ sơ chưa có CCCD 12 số thì bắt nhập. */
  function validate({ requireCccd = false } = {}): Record<string, string> {
    const local: Record<string, string> = {};
    if (requireCccd && form) {
      const onFile = ((form.fields['student.citizen_id']?.value ?? {}) as CccdValue).number || '';
      if (!/^\d{12}$/.test(onFile) && !drafts['student.citizen_id']?.trim())
        local.citizen_id = t('Bắt buộc nhập số CCCD để khai báo khám sức khỏe.');
    }
    if (!permanent.provinceCode) local.permanent_province = t('Vui lòng chọn tỉnh/thành.');
    if (!permanent.wardCode) local.permanent_ward = t('Vui lòng chọn phường/xã.');
    if (!permanent.street.trim()) local.permanent_street = t('Vui lòng nhập địa chỉ chi tiết.');
    if (noTemp) {
      if (!noTempAllowed) local.temporary_in_hcmc = t('Chỉ chọn “Không có tạm trú” khi thường trú tại TP.HCM.');
    } else if (inHcmc === null) local.temporary_in_hcmc = t('Vui lòng chọn một phương án.');
    else {
      if (!inHcmc && !temporary.provinceCode) local.temporary_province = t('Vui lòng chọn tỉnh/thành.');
      if (!temporary.wardCode) local.temporary_ward = t('Vui lòng chọn phường/xã.');
      if (!temporary.street.trim()) local.temporary_street = t('Vui lòng nhập địa chỉ chi tiết.');
    }
    return local;
  }

  function payload({ requireCccd = false } = {}): OffCampusSubmit {
    return {
      require_citizen_id: requireCccd || undefined,
      citizen_id: drafts['student.citizen_id']?.trim()
        ? {
            number: drafts['student.citizen_id']!.trim(),
            issue_place: cccdExtra.issue_place.trim(),
            issue_date: fromDateInput(cccdExtra.issue_date),
          }
        : undefined,
      personal_email: drafts['contact.personal_email']?.trim() || undefined,
      mobile_phone: drafts['contact.mobile_phone']?.trim() || undefined,
      permanent: {
        province_code: permanent.provinceCode,
        ward_code: permanent.wardCode,
        street: permanent.street,
      },
      temporary_in_hcmc: noTemp ? null : inHcmc,
      temporary_none: noTemp,
      temporary: noTemp ? undefined : {
        province_code: inHcmc ? (form?.hcmc_province_code ?? '') : temporary.provinceCode,
        ward_code: temporary.wardCode,
        street: temporary.street,
      },
    };
  }

  return {
    drafts, setDrafts, cccdExtra, setCccdExtra,
    permanent, setPermanent, temporary, setTemporary, inHcmc, setInHcmc,
    noTemp, setNoTemp, noTempAllowed, variant,
    fieldErrors, setFieldErrors, clearError, validate, payload,
  };
}

export type DeclarationDraft = ReturnType<typeof useDeclarationDraft>;

/** 3 khối nhập: cá nhân · thường trú · tạm trú. */
export function DeclarationFields({
  form, draft, provinces,
}: { form: OffCampusForm; draft: DeclarationDraft; provinces: Province[] }) {
  const t = useT();
  const {
    drafts, setDrafts, cccdExtra, setCccdExtra, permanent, setPermanent,
    temporary, setTemporary, inHcmc, setInHcmc, noTemp, setNoTemp, noTempAllowed, variant,
    fieldErrors, clearError,
  } = draft;
  const isAddress = variant === 'address';
  const cccdCurrent = (form.fields['student.citizen_id']?.value ?? {}) as CccdValue;
  const setDraft = (key: string, value: string | undefined) =>
    setDrafts((d) => ({ ...d, [key]: value }));

  return (
    <>
      {/* ── 1. Thông tin cá nhân ── */}
      <section>
        <h2 className="flex items-center gap-2 text-section font-semibold text-ink mb-1">
          <User size={15} className={accentIcon.primary} /> {t('Thông tin cá nhân')}
        </h2>
        <p className="text-xs text-muted mb-3">
          {t.rich('Thông tin lấy từ hồ sơ của trường. Cần sửa thì bấm <b>Yêu cầu chỉnh sửa</b> — thay đổi sẽ được phòng CTSV duyệt trước khi có hiệu lực.', { b: (c) => <b>{c}</b> })}
        </p>

        <div className="grid sm:grid-cols-2 gap-4">
          <ReadonlyField label={t('Họ và tên')} value={form.student.full_name} />
          <ReadonlyField label={t('Mã số sinh viên')} value={form.student.student_code} />
          <ReadonlyField label={t('Giới tính')} value={t(form.student.sex)} />
          <ReadonlyField
            label={t('Email trường cấp')}
            value={form.student.university_email}
            note={t('Do trường cấp, không tự sửa được.')}
          />
          <PersonalField
            field={{ ...form.fields['student.citizen_id'], value: cccdCurrent.number }}
            draft={drafts['student.citizen_id']}
            placeholder={t('12 chữ số')}
            onUnlock={() => setDraft('student.citizen_id', cccdCurrent.number || '')}
            onCancel={() => setDraft('student.citizen_id', undefined)}
            onChange={(v) => { setDraft('student.citizen_id', v); clearError('citizen_id'); }}
            error={fieldErrors.citizen_id}
            lockedExtra={
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                <LockedMini label={t('Nơi cấp')} value={t(cccdCurrent.issue_place)} />
                <LockedMini label={t('Ngày cấp')} value={cccdCurrent.issue_date || ''} />
              </div>
            }
            extra={
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                <div>
                  <label htmlFor="cccd-issue-place" className="block text-xs text-muted mb-1">{t('Nơi cấp')}</label>
                  <IssuePlaceSelect
                    id="cccd-issue-place"
                    value={cccdExtra.issue_place}
                    onChange={(v) => setCccdExtra((s) => ({ ...s, issue_place: v }))}
                    className="h-9 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="cccd-issue-date" className="block text-xs text-muted mb-1">{t('Ngày cấp')}</label>
                  <input
                    id="cccd-issue-date"
                    type="date"
                    value={cccdExtra.issue_date}
                    max={todayInput()}
                    onChange={(e) => setCccdExtra((s) => ({ ...s, issue_date: e.target.value }))}
                    className={cn(ui.input, 'h-9 text-sm')}
                  />
                </div>
              </div>
            }
          />
          <PersonalField
            field={{ ...form.fields['contact.personal_email'],
                     value: form.fields['contact.personal_email'].value as string }}
            draft={drafts['contact.personal_email']}
            placeholder="vidu@gmail.com"
            onUnlock={() => setDraft('contact.personal_email', form.fields['contact.personal_email'].value as string)}
            onCancel={() => setDraft('contact.personal_email', undefined)}
            onChange={(v) => { setDraft('contact.personal_email', v); clearError('personal_email'); }}
            error={fieldErrors.personal_email}
            hint={t('Không dùng email do trường cấp.')}
          />
          <PersonalField
            field={{ ...form.fields['contact.mobile_phone'],
                     value: form.fields['contact.mobile_phone'].value as string }}
            draft={drafts['contact.mobile_phone']}
            placeholder="0912345678"
            onUnlock={() => setDraft('contact.mobile_phone', form.fields['contact.mobile_phone'].value as string)}
            onCancel={() => setDraft('contact.mobile_phone', undefined)}
            onChange={(v) => { setDraft('contact.mobile_phone', v); clearError('mobile_phone'); }}
            error={fieldErrors.mobile_phone}
          />
        </div>
      </section>

      {/* ── 2. Thường trú ── */}
      <section>
        <h2 className="flex items-center gap-2 text-section font-semibold text-ink mb-1">
          <MapPin size={15} className={accentIcon.primary} /> {t('Địa chỉ thường trú')}
        </h2>
        <p className="text-xs text-muted mb-3">{t('Địa chỉ theo hộ khẩu / nơi ở lâu dài của gia đình.')}</p>
        <AddressFields
          idPrefix="perm"
          value={permanent}
          onChange={(v) => {
            setPermanent(v);
            ['permanent_province', 'permanent_ward', 'permanent_street', 'permanent_location']
              .forEach(clearError);
          }}
          provinces={provinces}
          errors={{
            province: fieldErrors.permanent_province || fieldErrors.permanent_location,
            ward: fieldErrors.permanent_ward,
            street: fieldErrors.permanent_street,
          }}
        />
      </section>

      {/* ── 3. Tạm trú ── */}
      <section>
        <h2 className="flex items-center gap-2 text-section font-semibold text-ink mb-1">
          <Home size={15} className={accentIcon.primary} /> {t('Nơi tạm trú hiện tại')}
        </h2>
        <p className="text-xs text-muted mb-3">
          {isAddress
            ? t('Nơi sinh viên đang tạm trú.')
            : t('Sinh viên hiện có đang tạm trú tại Thành phố Hồ Chí Minh hay không?')}
          <span className="text-danger-text"> *</span>
        </p>

        <div className={cn('grid gap-3', noTempAllowed ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
          <ChoiceTile
            active={!noTemp && inHcmc === true}
            title={isAddress ? t('Tạm trú tại TP. Hồ Chí Minh') : t('Có')}
            desc={isAddress ? t('Địa chỉ tạm trú thuộc TP. Hồ Chí Minh') : t('Đang tạm trú tại TP. Hồ Chí Minh')}
            onClick={() => {
              setNoTemp(false);
              setInHcmc(true);
              // Giữ phường đã có (bản đã khai hoặc phường đoán từ dữ liệu cũ) nếu nó thuộc TP.HCM —
              // xoá thẳng thì 2.152 SV có tạm trú cũ phải chọn lại phường dù hệ thống đã đoán đúng.
              setTemporary((t) => ({
                ...t, provinceCode: form.hcmc_province_code,
                wardCode: t.provinceCode === form.hcmc_province_code ? t.wardCode : '',
              }));
              ['temporary_in_hcmc', 'temporary_province', 'temporary_location']
                .forEach(clearError);
            }}
          />
          <ChoiceTile
            active={!noTemp && inHcmc === false}
            title={isAddress ? t('Tạm trú ngoài TP. Hồ Chí Minh') : t('Không')}
            desc={isAddress ? t('Địa chỉ tạm trú thuộc tỉnh/thành phố khác') : t('Đang ở tỉnh/thành phố khác')}
            onClick={() => {
              setNoTemp(false);
              setInHcmc(false);
              // Tỉnh/phường đang có thuộc tỉnh khác thì giữ; đang là TP.HCM (hoặc trống) thì xoá để chọn lại.
              setTemporary((t) => (t.provinceCode && t.provinceCode !== form.hcmc_province_code
                ? t : { ...t, provinceCode: '', wardCode: '' }));
              ['temporary_in_hcmc', 'temporary_province', 'temporary_location']
                .forEach(clearError);
            }}
          />
          {noTempAllowed && (
            <ChoiceTile
              active={noTemp}
              title={t('Không có tạm trú')}
              desc={t('Đang ở tại địa chỉ thường trú')}
              onClick={() => {
                setNoTemp(true);
                setInHcmc(null);
                ['temporary_in_hcmc', 'temporary_province', 'temporary_ward', 'temporary_street', 'temporary_location']
                  .forEach(clearError);
              }}
            />
          )}
        </div>
        {fieldErrors.temporary_in_hcmc && (
          <p className="mt-1.5 text-xs text-danger-text">{t(fieldErrors.temporary_in_hcmc)}</p>
        )}

        {!noTemp && inHcmc !== null && (
          <div className="mt-4">
            <AddressFields
              idPrefix="temp"
              value={temporary}
              onChange={(v) => {
                setTemporary(v);
                ['temporary_province', 'temporary_ward', 'temporary_street', 'temporary_location']
                  .forEach(clearError);
              }}
              /* Nhánh "Không" / "ngoài TP.HCM" không được phép chọn lại TP.HCM — để lại
                 trong danh sách là hai câu trả lời chọi nhau. */
              provinces={inHcmc
                ? provinces
                : provinces.filter((p) => p.code !== form.hcmc_province_code)}
              lockedProvinceCode={inHcmc ? form.hcmc_province_code : undefined}
              errors={{
                province: fieldErrors.temporary_province || fieldErrors.temporary_location,
                ward: fieldErrors.temporary_ward,
                street: fieldErrors.temporary_street,
              }}
            />
          </div>
        )}
      </section>
    </>
  );
}

/** Bản xem lại (form đã khóa): thông tin cá nhân + địa chỉ đã khai. */
export function DeclarationSummary({ form }: { form: OffCampusForm }) {
  const t = useT();
  // Điện thoại: nhãn TRÊN, giá trị DƯỚI (căn trái) — xếp ngang thì nhãn bị bóp gãy chữ và
  // địa chỉ dài canh phải khó đọc. Từ sm trở lên mới xếp hai cột.
  const row = (label: string, value: string) => (
    <div key={label}
         className="flex flex-col gap-0.5 py-2.5 border-b border-line2 last:border-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <span className="text-sm text-muted sm:w-40 sm:shrink-0">{t(label)}</span>
      <span className={cn('min-w-0 text-sm [overflow-wrap:anywhere] sm:text-right',
                          value ? 'font-medium text-ink' : 'italic text-muted')}>
        {value || t('Chưa có')}
      </span>
    </div>
  );
  return (
    <>
      <section>
        <h2 className="flex items-center gap-2 text-section font-semibold text-ink mb-2">
          <User size={15} className={accentIcon.primary} /> {t('Thông tin cá nhân')}
        </h2>
        <div className="rounded-lg border border-line px-4 py-1">
          {row(t('Họ và tên'), form.student.full_name)}
          {row(t('Mã số sinh viên'), form.student.student_code)}
          {row(t('Giới tính'), t(form.student.sex))}
          {row(t('Email trường cấp'), form.student.university_email)}
          {Object.entries(form.fields).flatMap(([key, f]) => {
            if (key !== 'student.citizen_id') return [row(f.label, f.value as string)];
            // CCCD tách 3 dòng — gộp một dòng thì quá dài trên điện thoại.
            const c = (f.value ?? {}) as CccdValue;
            return [row(f.label, c.number), row(t('Nơi cấp'), t(c.issue_place)), row(t('Ngày cấp'), c.issue_date)];
          })}
        </div>
      </section>

      <section>
        <h2 className="flex items-center gap-2 text-section font-semibold text-ink mb-2">
          <MapPin size={15} className={accentIcon.primary} /> {t('Địa chỉ đã khai')}
        </h2>
        <div className="rounded-lg border border-line px-4 py-1">
          {row(t('Thường trú'), form.permanent.display)}
          {row(t('Tạm trú'), form.temporary_none ? t('Không có tạm trú') : form.temporary.display)}
          {!form.temporary_none && form.temporary_in_hcmc !== null
            && row(t('Tạm trú tại TP.HCM'), form.temporary_in_hcmc ? t('Có') : t('Không'))}
        </div>
      </section>
    </>
  );
}
