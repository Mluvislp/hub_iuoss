'use client';

/**
 * Hạn mức xin giấy tờ: mỗi loại giấy 1 lần / 1 học kỳ (backend `core/request_quota.py`).
 *
 * Nguyên tắc người dùng chốt: KHÔNG ẩn loại giấy hết lượt — làm mờ + nêu rõ lý do + đề nghị
 * liên hệ qua email khi cần xin thêm. Backend vẫn chặn (409) nên giao diện chỉ để báo sớm.
 */

import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { Ban } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { notice, noticeIcon } from '@/lib/ui';
import type { QuotaTypeState, RequestAvailability } from '@/lib/types';

export function useRequestQuota(): RequestAvailability | null {
  const [data, setData] = useState<RequestAvailability | null>(null);
  useEffect(() => {
    let alive = true;
    api.requests
      .availability()
      .then((d) => alive && setData(d))
      .catch(() => {
        /* không tải được thì không chặn ở giao diện — backend vẫn kiểm khi gửi */
      });
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

/**
 * GXN "Khác" + tiếng Anh tính lượt theo MỤC ĐÍCH (không chặn cả loại): trả các mục đích đã hết
 * lượt trong học kỳ ⇒ form làm mờ đúng mục đích đó. Đang sửa yêu cầu cũ (`bypass`) ⇒ không chặn.
 */
export function usePurposeLocks(type: string, bypass = false): Record<string, QuotaTypeState> {
  const quota = useRequestQuota();
  if (bypass) return {};
  return quota?.types[type]?.purposes ?? {};
}

/** Khối thông báo lý do hết lượt (dùng ở trang chọn loại + đầu mỗi form). */
export function QuotaNotice({ reason, className }: { reason: string; className?: string }) {
  const t = useT();
  return (
    <div className={cn(notice.base, notice.warning, className)}>
      <Ban className={noticeIcon.warning} />
      <p className="text-[0.84rem] leading-relaxed">{t(reason)}</p>
    </div>
  );
}

/** Thông báo tạm ngưng nhận yêu cầu mới (trang chọn loại + đầu mỗi form). */
export function PauseNotice({ pause }: { pause: NonNullable<RequestAvailability['pause']> }) {
  const t = useT();
  return (
    <div role="status" className={cn(notice.base, notice.warning)}>
      <Ban className={noticeIcon.warning} />
      <div className="min-w-0 space-y-1">
        <p className="font-semibold">{t(pause.title)}</p>
        <p className="leading-relaxed">{t(pause.message)}</p>
      </div>
    </div>
  );
}

/**
 * Bọc nội dung form: đang tạm ngưng nhận yêu cầu hoặc loại giấy hết lượt ⇒ hiện lý do + khoá toàn
 * bộ ô nhập (fieldset disabled, làm mờ) thay vì ẩn form.
 */
export function QuotaGuard({ type, bypass = false, children }: {
  type: string;
  /** Đang sửa yêu cầu đã có (Chờ bổ sung) ⇒ không tốn thêm lượt, bỏ chặn. */
  bypass?: boolean;
  children: React.ReactNode;
}) {
  const t = useT();
  const quota = useRequestQuota();
  const state = quota?.types[type];
  const pause = bypass ? null : quota?.pause;
  const blocked = !!pause || (!bypass && !!state?.blocked);
  return (
    <>
      {pause ? <PauseNotice pause={pause} /> : blocked && <QuotaNotice reason={t(state!.reason)} />}
      <fieldset
        disabled={blocked}
        aria-disabled={blocked}
        className={cn('min-w-0 space-y-6', blocked && 'pointer-events-none select-none opacity-50')}
      >
        {children}
      </fieldset>
    </>
  );
}
