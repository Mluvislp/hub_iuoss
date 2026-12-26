'use client';

import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import { ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { Province, Ward } from '@/lib/types';
import { STREET_PLACEHOLDER, StreetHint } from '@/components/street-hint';

export interface AddressValue {
  provinceCode: string;
  wardCode: string;
  street: string;
}

interface Props {
  value: AddressValue;
  onChange: (next: AddressValue) => void;
  provinces: Province[];
  /** Khóa ô tỉnh (nhánh "tạm trú tại TP.HCM") */
  lockedProvinceCode?: string;
  errors?: { province?: string; ward?: string; street?: string };
  /** Nhắc khi tỉnh cũ đã bị sáp nhập, hoặc gợi ý khác */
  hint?: string;
  idPrefix: string;
}

export default function AddressFields({
  value, onChange, provinces, lockedProvinceCode, errors = {}, hint, idPrefix,
}: Props) {
  const t = useT();
  const [wards, setWards] = useState<Ward[]>([]);
  const [loading, setLoading] = useState(false);

  const provinceCode = lockedProvinceCode ?? value.provinceCode;

  useEffect(() => {
    if (!provinceCode) { setWards([]); return; }
    let alive = true;
    setLoading(true);
    api.locations
      .wards(provinceCode)
      .then((rows) => { if (alive) setWards(rows); })
      .catch(() => { if (alive) setWards([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [provinceCode]);

  const lockedProvince = lockedProvinceCode
    ? provinces.find((p) => p.code === lockedProvinceCode)
    : undefined;

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className={ui.fieldLabel} htmlFor={`${idPrefix}-province`}>
            {t('Tỉnh / Thành phố')} <span className="text-danger-text">*</span>
          </label>
          {lockedProvinceCode ? (
            <div className="flex items-center gap-2 h-10 px-3 rounded-lg border border-line bg-surface-subtle text-sm text-ink">
              <Lock size={13} className="text-faint flex-shrink-0" />
              {lockedProvince?.name ?? t('Thành phố Hồ Chí Minh')}
            </div>
          ) : (
            <select
              id={`${idPrefix}-province`}
              aria-invalid={!!errors.province}
              aria-describedby={errors.province ? `${idPrefix}-province-error` : undefined}
              value={value.provinceCode}
              onChange={(e) => onChange({ ...value, provinceCode: e.target.value, wardCode: '' })}
              className={cn(ui.input, 'bg-white', errors.province && cn(ui.inputError, 'border-danger'))}
            >
              <option value="">{t('— Chọn tỉnh/thành —')}</option>
              {provinces.map((p) => (
                <option key={p.code} value={p.code}>{p.name}</option>
              ))}
            </select>
          )}
          {errors.province && (
            <p id={`${idPrefix}-province-error`} className="mt-1 text-xs text-danger-text">{t(errors.province)}</p>
          )}
        </div>

        <div>
          <label className={ui.fieldLabel} htmlFor={`${idPrefix}-ward`}>
            {t('Phường / Xã')} <span className="text-danger-text">*</span>
          </label>
          <select
            id={`${idPrefix}-ward`}
            aria-invalid={!!errors.ward}
            aria-describedby={errors.ward ? `${idPrefix}-ward-error` : undefined}
            value={value.wardCode}
            disabled={!provinceCode || loading}
            onChange={(e) => onChange({ ...value, wardCode: e.target.value })}
            className={cn(
              ui.input,
              'bg-white disabled:bg-surface-subtle disabled:text-faint',
              errors.ward && cn(ui.inputError, 'border-danger'),
            )}
          >
            <option value="">
              {!provinceCode ? t('— Chọn tỉnh trước —') : loading ? t('Đang tải…') : t('— Chọn phường/xã —')}
            </option>
            {wards.map((w) => (
              <option key={w.code} value={w.code}>{w.name}</option>
            ))}
          </select>
          {errors.ward && <p id={`${idPrefix}-ward-error`} className="mt-1 text-xs text-danger-text">{t(errors.ward)}</p>}
        </div>
      </div>

      <div>
        <label className={ui.fieldLabel} htmlFor={`${idPrefix}-street`}>
          {t('Địa chỉ chi tiết')} <span className="text-danger-text">*</span>
        </label>
        <input
          id={`${idPrefix}-street`}
          aria-invalid={!!errors.street}
          aria-describedby={errors.street ? `${idPrefix}-street-error` : undefined}
          type="text"
          value={value.street}
          maxLength={255}
          placeholder={t(STREET_PLACEHOLDER)}
          onChange={(e) => onChange({ ...value, street: e.target.value })}
          className={cn(ui.input, errors.street && cn(ui.inputError, 'border-danger'))}
        />
        {errors.street ? (
          <p id={`${idPrefix}-street-error`} className="mt-1 text-xs text-danger-text">{t(errors.street)}</p>
        ) : (
          <StreetHint />
        )}
      </div>

      {hint && (
        <div className="flex gap-2 px-3 py-2 rounded-lg border border-line border-l-[3px] border-l-[#d97706] bg-white text-[0.78rem] text-ink">
          {t(hint)}
        </div>
      )}
    </div>
  );
}
