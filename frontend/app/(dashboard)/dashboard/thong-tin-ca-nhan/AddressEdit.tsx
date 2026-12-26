'use client';

/* Hai mục địa chỉ của trang Thông tin cá nhân (gửi duyệt). Chọn từ danh mục hành chính 2025;
   thường trú có thêm "Ở nước ngoài" cho sinh viên nước ngoài. Server ép mã TP.HCM và kiểm lại
   mọi ô (core/profile_changes.py::_clean_address). */

import { useT } from '@/lib/i18n';
import { ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import SearchableSelect, { type SelectOption } from '@/components/searchable-select';
import type { AddressKind, PersonalAddressValue, PersonalInfoGroup, Province } from '@/lib/types';
import AddressFields from '../khai-bao-ngoai-tru/AddressFields';
import { ChoiceTile } from '../khai-bao-ngoai-tru/DeclarationForm';

export type AddressKey = 'permanent_address' | 'temporary_address';

export const EMPTY_ADDRESS: PersonalAddressValue = {
  kind: '', street: '', ward_code: '', ward: '', province_code: '', province: '', country: '', legacy: '',
};

export function isAddressKey(k: string): k is AddressKey {
  return k === 'permanent_address' || k === 'temporary_address';
}

/** Mục chưa có địa chỉ: mở sẵn, điền trước phần đoán được từ địa chỉ cũ. Tạm trú phải tự chọn phương án. */
export function blankAddressDraft(group: PersonalInfoGroup): PersonalAddressValue {
  return {
    ...EMPTY_ADDRESS,
    ...(group.value as PersonalAddressValue),
    ...group.suggestion,
    kind: group.key === 'permanent_address' ? 'vn' : '',
  };
}

/** Chuỗi để so hai địa chỉ: chỉ tính các ô có nghĩa với phương án đang chọn. Rỗng = chưa nhập gì. */
export function addressSignature(v: PersonalAddressValue): string {
  const street = v.street.trim();
  switch (v.kind) {
    case '': return '';
    case 'none': return 'none';
    case 'abroad': return `abroad|${v.country}|${street}`;
    case 'vn': return v.province_code || v.ward_code || street ? `vn|${v.province_code}|${v.ward_code}|${street}` : '';
    default: return `${v.kind}|${v.province_code}|${v.ward_code}|${street}`;
  }
}

export type AddressErrors = { kind?: string; country?: string; province?: string; ward?: string; street?: string };

/** Ô còn bỏ trống của phương án đang chọn; null = đã nhập đủ. */
export function addressGaps(v: PersonalAddressValue): AddressErrors | null {
  if (v.kind === 'none') return null;
  if (v.kind === '') return { kind: 'Vui lòng chọn một phương án.' };
  const e: AddressErrors = {};
  if (v.kind === 'abroad') {
    if (!v.country) e.country = 'Chưa chọn quốc gia.';
  } else {
    if (v.kind !== 'hcmc' && !v.province_code) e.province = 'Vui lòng chọn tỉnh/thành.';
    if (!v.ward_code) e.ward = 'Vui lòng chọn phường/xã.';
  }
  if (!v.street.trim()) e.street = 'Vui lòng nhập địa chỉ chi tiết.';
  return Object.keys(e).length ? e : null;
}

const PERMANENT_KINDS: { kind: AddressKind; label: string }[] = [
  { kind: 'vn', label: 'Tại Việt Nam' },
  { kind: 'abroad', label: 'Ở nước ngoài' },
];

const TEMPORARY_KINDS: { kind: AddressKind; title: string; desc: string }[] = [
  { kind: 'hcmc', title: 'Tạm trú tại TP. Hồ Chí Minh', desc: 'Địa chỉ tạm trú thuộc TP. Hồ Chí Minh' },
  { kind: 'other', title: 'Tạm trú ngoài TP. Hồ Chí Minh', desc: 'Địa chỉ tạm trú thuộc tỉnh/thành phố khác' },
  { kind: 'none', title: 'Không có tạm trú', desc: 'Đang ở tại địa chỉ thường trú' },
];

export default function AddressEdit({ k, value, legacy, onChange, provinces, countries, hcmcCode, errors = {} }: {
  k: AddressKey;
  value: PersonalAddressValue;
  /** Địa chỉ cũ đang có trong hồ sơ (chưa theo danh mục 2025), chỉ để đối chiếu. */
  legacy: string;
  onChange: (v: PersonalAddressValue) => void;
  provinces: Province[];
  countries: SelectOption[];
  hcmcCode: string;
  errors?: AddressErrors;
}) {
  const t = useT();
  const set = (p: Partial<PersonalAddressValue>) => onChange({ ...value, ...p });
  const permanent = k === 'permanent_address';

  /** Đổi phương án giữ lại phần đã nhập, chỉ bỏ tỉnh / phường không còn hợp với phương án mới. */
  const pickTemporary = (kind: AddressKind) => {
    const inHcmc = value.province_code === hcmcCode;
    if (kind === 'hcmc' && !inHcmc) set({ kind, province_code: hcmcCode, ward_code: '' });
    else if (kind === 'other' && inHcmc) set({ kind, province_code: '', ward_code: '' });
    else set({ kind });
  };

  return (
    <div className="space-y-3">
      {legacy && (
        <p className="rounded-lg border border-line bg-surface-subtle px-4 py-2.5 text-meta text-ink">
          {t.rich('Địa chỉ cũ trong hồ sơ: <b>{legacy}</b>. Cần khai lại theo tỉnh/thành, phường/xã hiện hành.', {
            legacy, b: (c) => <b className="font-semibold">{c}</b>,
          })}
        </p>
      )}

      {permanent ? (
        <div className="flex flex-wrap gap-2">
          {PERMANENT_KINDS.map((o) => (
            <button key={o.kind} type="button" aria-pressed={value.kind === o.kind}
                    onClick={() => set({ kind: o.kind })}
                    className={cn(
                      'inline-flex items-center h-9 px-3 rounded-lg border text-sm select-none transition-colors',
                      value.kind === o.kind
                        ? 'border-primary bg-primary-soft text-primary-text' : 'border-line text-ink hover:bg-slate-50',
                    )}>
              {t(o.label)}
            </button>
          ))}
        </div>
      ) : (
        <div>
          <div className="grid sm:grid-cols-3 gap-3">
            {TEMPORARY_KINDS.map((o) => (
              <ChoiceTile key={o.kind} active={value.kind === o.kind} title={t(o.title)} desc={t(o.desc)}
                          invalid={!!errors.kind} onClick={() => pickTemporary(o.kind)} />
            ))}
          </div>
          {errors.kind && <p className="mt-1.5 text-xs text-danger-text">{t(errors.kind)}</p>}
        </div>
      )}

      {value.kind === 'abroad' && (
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className={ui.fieldLabel}>{t('Quốc gia')}<span className="text-danger-text"> *</span></label>
            <SearchableSelect value={value.country} onChange={(country) => set({ country })} options={countries}
                              invalid={!!errors.country}
                              placeholder={t('Chọn quốc gia')} searchPlaceholder={t('Tìm quốc gia…')} />
            {errors.country && <p className="mt-1 text-xs text-danger-text">{t(errors.country)}</p>}
          </div>
          <div className="sm:col-span-2">
            <label className={ui.fieldLabel} htmlFor="pi-abroad-street">
              {t('Địa chỉ chi tiết')}<span className="text-danger-text"> *</span>
            </label>
            <input id="pi-abroad-street" type="text" value={value.street} maxLength={255}
                   aria-invalid={!!errors.street} className={cn(ui.input, errors.street && ui.inputError, errors.street && 'border-danger')}
                   placeholder={t('Số nhà, đường, thành phố, bang/tỉnh')}
                   onChange={(e) => set({ street: e.target.value })} />
            {errors.street && <p className="mt-1 text-xs text-danger-text">{t(errors.street)}</p>}
          </div>
        </div>
      )}

      {(value.kind === 'vn' || value.kind === 'hcmc' || value.kind === 'other') && (
        <AddressFields
          idPrefix={permanent ? 'pi-perm' : 'pi-temp'}
          value={{ provinceCode: value.province_code, wardCode: value.ward_code, street: value.street }}
          onChange={(v) => set({ province_code: v.provinceCode, ward_code: v.wardCode, street: v.street })}
          provinces={value.kind === 'other' ? provinces.filter((p) => p.code !== hcmcCode) : provinces}
          lockedProvinceCode={value.kind === 'hcmc' ? hcmcCode : undefined}
          errors={errors}
        />
      )}
    </div>
  );
}
