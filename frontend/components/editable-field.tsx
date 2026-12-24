'use client';

import { useId } from 'react';
import { Lock, PencilLine, RotateCcw } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { cn, toDateInput, fromDateInput, todayInput, DATE_INPUT_MIN } from '@/lib/utils';
import { ui } from '@/lib/ui';

/** Ô thông tin chỉ xem, không bao giờ sửa được (họ tên, MSSV, khoa…). */
export function ReadonlyField({ label, value }: { label: string; value: string }) {
  const t = useT();
  return (
    <div>
      <div className={ui.label}>{t(label)}</div>
      <div className="mt-1 rounded-lg border border-line bg-surface-subtle px-3 h-10 flex items-center text-sm text-ink">
        {value || '—'}
      </div>
    </div>
  );
}

/** Hộp hiển thị giá trị đang khóa — dùng cho cả ô đơn lẫn từng ô trong cụm địa chỉ. */
export function LockedBox({ value }: { value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface-subtle px-3 h-10 flex items-center justify-between gap-2 text-sm text-ink">
      <span className="truncate">{value || '—'}</span>
      <Lock size={13} className="flex-shrink-0 text-faint" />
    </div>
  );
}

/** Nút mở khóa một ô / một cụm ô. */
export function RequestEditButton({ onClick, label = 'Yêu cầu chỉnh sửa' }: { onClick: () => void; label?: string }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      // py-2 -my-2: vùng chạm ~35px trên điện thoại, giữ nguyên khoảng cách hiển thị.
      className="-mb-2 mt-[-2px] inline-flex items-center gap-1 py-2 text-[0.78rem] font-medium text-primary-text hover:underline"
    >
      <PencilLine size={12} /> {t(label)}
    </button>
  );
}

/** Nút trả ô/cụm về giá trị gốc rồi khóa lại. */
export function CancelEditButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      className="touch-target mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-ink transition-colors"
    >
      <RotateCcw size={12} /> {t('Hủy chỉnh sửa')}
    </button>
  );
}

/** Nhãn "sẽ gửi duyệt" gắn cạnh tên ô khi giá trị khác hồ sơ. */
export function ChangedTag() {
  const t = useT();
  return (
    <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs font-normal text-warning-text">
      <PencilLine size={11} /> {t('sẽ gửi duyệt')}
    </span>
  );
}

/**
 * Ô có thể xin sửa. Hồ sơ đã có dữ liệu ⇒ khóa sẵn, chỉ mở khi SV bấm
 * "Yêu cầu chỉnh sửa" — để không ai sửa nhầm thông tin vốn đã đúng.
 * Hồ sơ trống ⇒ `lockable=false`, ô mở sẵn và không có nút hủy vì không có
 * giá trị gốc nào để quay về.
 *
 * `kind="date"` render ô chọn lịch; state bên ngoài vẫn giữ chuỗi dd/mm/yyyy
 * đúng contract với backend.
 */
export function EditableField({
  label, value, original, open, lockable, error, hint,
  maxLength, placeholder, inputMode, kind = 'text', options, onChange, onOpen, onCancel,
}: {
  label: string;
  value: string;
  original: string;
  open: boolean;
  lockable: boolean;
  error?: string;
  hint?: string;
  maxLength: number;
  placeholder?: string;
  inputMode?: 'numeric' | 'text';
  /** 'select' ⇒ chọn trong `options` (vd. nơi cấp CCCD). */
  kind?: 'text' | 'date' | 'select';
  options?: string[];
  onChange: (v: string) => void;
  onOpen: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const changed = value.trim() !== original.trim();
  const id = useId();
  const msgId = `${id}-msg`;
  const a11y = { id, 'aria-invalid': !!error, 'aria-describedby': error || hint ? msgId : undefined };
  const inputCls = cn(
    ui.input,
    error ? ui.inputError : changed && 'border-warning-line',
  );

  return (
    <div>
      <label htmlFor={open ? id : undefined} className={ui.fieldLabel}>
        {t(label)}
        {changed && <ChangedTag />}
      </label>

      {open ? (
        <>
          {kind === 'date' ? (
            <input
              {...a11y}
              type="date"
              value={toDateInput(value)}
              min={DATE_INPUT_MIN}
              max={todayInput()}
              autoFocus={lockable}
              onChange={(e) => onChange(fromDateInput(e.target.value))}
              className={inputCls}
            />
          ) : kind === 'select' ? (
            <select
              value={value}
              autoFocus={lockable}
              onChange={(e) => onChange(e.target.value)}
              className={cn(inputCls, 'bg-white')}
            >
              {!value && <option value="">{t('— Chọn —')}</option>}
              {(options ?? []).map((o) => <option key={o} value={o}>{t(o)}</option>)}
            </select>
          ) : (
            <input
              {...a11y}
              type="text"
              value={value}
              maxLength={maxLength}
              inputMode={inputMode}
              placeholder={t(placeholder)}
              autoFocus={lockable}
              onChange={(e) => onChange(e.target.value)}
              className={inputCls}
            />
          )}
          {error
            ? <p id={msgId} className="mt-1 text-xs text-danger-text">{t(error)}</p>
            : hint && <p id={msgId} className="mt-1 text-xs text-warning-text">{t(hint)}</p>}
          {lockable && <CancelEditButton onClick={onCancel} />}
        </>
      ) : (
        <>
          <LockedBox value={kind === 'select' ? t(value) : value} />
          <RequestEditButton onClick={onOpen} />
        </>
      )}
    </div>
  );
}
