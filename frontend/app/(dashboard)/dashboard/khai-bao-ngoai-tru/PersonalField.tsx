'use client';

import { useId } from 'react';
import { Lock, PencilLine } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { OffCampusField } from '@/lib/types';

interface Props {
  /** `value` luôn là chuỗi để hiển thị — target có cấu trúc thì page rút gọn trước. */
  field: Omit<OffCampusField, 'value' | 'pending_value'> & { value: string };
  /** Giá trị đang nhập; undefined = đang khóa */
  draft?: string;
  onUnlock: () => void;
  onChange: (value: string) => void;
  onCancel: () => void;
  error?: string;
  placeholder?: string;
  hint?: string;
  /** Ô phụ hiện thêm khi mở khóa (CCCD có nơi cấp + ngày cấp) */
  extra?: React.ReactNode;
  /** Bản chỉ xem của các ô phụ, hiện sẵn khi đang khóa — một nút sửa mở tất cả. */
  lockedExtra?: React.ReactNode;
}

export default function PersonalField({
  field, draft, onUnlock, onChange, onCancel, error, placeholder, hint, extra, lockedExtra,
}: Props) {
  const t = useT();
  const unlocked = draft !== undefined;
  const blank = !field.value;
  const id = useId();
  const msgId = `${id}-msg`;
  const hasMsg = !!error || (!!hint && !unlocked);

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label htmlFor={unlocked ? id : undefined} className="text-meta font-medium text-ink">{t(field.label)}</label>

        {unlocked ? (
          <button type="button" onClick={onCancel}
                  className="touch-target text-xs font-medium text-muted hover:text-ink">
            {t('Hủy sửa')}
          </button>
        ) : (
          <button type="button" onClick={onUnlock}
                  className="touch-target inline-flex items-center gap-1 text-xs font-medium text-primary-text hover:underline">
            <PencilLine size={11} />
            {blank ? t('Bổ sung') : t('Yêu cầu chỉnh sửa')}
          </button>
        )}
      </div>

      {unlocked ? (
        <>
          <input
            id={id}
            aria-invalid={!!error}
            aria-describedby={hasMsg ? msgId : undefined}
            type="text"
            value={draft}
            placeholder={t(placeholder)}
            onChange={(e) => onChange(e.target.value)}
            className={cn(ui.input, error ? 'border-danger-line' : 'border-warning-line')}
            autoFocus
          />
          {extra}
        </>
      ) : (
        <div className={cn(
          'flex items-center gap-2 h-10 px-3 rounded-lg border text-sm',
          blank ? 'border-line bg-surface-subtle text-muted italic' : 'border-line bg-surface-subtle text-ink',
        )}>
          <Lock size={13} className="text-faint flex-shrink-0" />
          {field.value || t('Chưa có thông tin')}
        </div>
      )}
      {!unlocked && lockedExtra}

      {error && <p id={msgId} className="mt-1 text-xs text-danger-text">{t(error)}</p>}
      {hint && !error && !unlocked && (
        <p id={msgId} className="mt-1 text-xs text-muted">{t(hint)}</p>
      )}
    </div>
  );
}
