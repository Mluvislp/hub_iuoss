'use client';

import { useEffect } from 'react';
import { useT } from '@/lib/i18n';
import { ui } from '@/lib/ui';

/** Trang bị lỗi khi chạy (thay dòng "Application error…" tiếng Anh mặc định của Next.js). */
export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  const t = useT();
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <div role="alert" className="w-full max-w-[440px] rounded-lg border border-line bg-white px-6 py-8 text-center shadow-card">
        <h1 className="text-sm font-medium text-ink">{t('Trang gặp lỗi khi hiển thị.')}</h1>
        <p className="mt-1 text-meta text-muted">{t('Tải lại trang. Nếu vẫn lỗi, liên hệ Phòng Công tác Sinh viên.')}</p>
        <button type="button" onClick={() => window.location.reload()} className={`${ui.btnSecondary} mt-4`}>{t('Tải lại trang')}</button>
      </div>
    </div>
  );
}
