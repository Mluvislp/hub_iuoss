'use client';

import Link from 'next/link';
import { LanguageSwitcher } from '@/components/language-switcher';
import { useT } from '@/lib/i18n';

/** Đầu trang của các trang CÔNG KHAI (link / QR chia sẻ): sự kiện CTSV, đợt SHCD — không có menu, không cần đăng nhập. */
export function PublicBrand() {
  const t = useT();
  return (
    <header className="border-b border-line bg-white">
      <div className="h-1 bg-primary" />
      <div className="mx-auto flex h-14 max-w-content items-center justify-between px-4 sm:px-6">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-[0.82rem] font-bold tracking-tight text-white shadow-sm shadow-primary/25">IU</div>
          <div className="leading-tight">
            <div className="text-[0.9rem] font-semibold text-ink">IUOSS Hub</div>
            <div className="text-[0.68rem] text-muted">{t('Cổng dịch vụ sinh viên')}</div>
          </div>
        </Link>
        <LanguageSwitcher />
      </div>
    </header>
  );
}
