'use client';

import Link from 'next/link';
import { useT } from '@/lib/i18n';
import { ui } from '@/lib/ui';

/** Địa chỉ không có trang nào (thay màn hình "404" tiếng Anh mặc định của Next.js). */
export default function NotFound() {
  const t = useT();
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-[440px] rounded-lg border border-line bg-white px-6 py-8 text-center shadow-card">
        <h1 className="text-sm font-medium text-ink">{t('Không tìm thấy trang này.')}</h1>
        <p className="mt-1 text-meta text-muted">{t('Kiểm tra lại địa chỉ, hoặc trở về Hub.')}</p>
        <Link href="/dashboard" className={`${ui.btnSecondary} mt-4`}>{t('Vào IUOSS Hub')}</Link>
      </div>
    </div>
  );
}
