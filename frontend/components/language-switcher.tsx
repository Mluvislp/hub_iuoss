'use client';

import { useState } from 'react';
import { Languages, Loader2 } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/**
 * Nút đổi Việt ⇄ Anh — ghi ngôn ngữ SẼ chuyển sang, bằng chính ngôn ngữ đó, để người không đọc được
 * thứ tiếng đang hiện vẫn tìm thấy. Đổi tại chỗ, không tải lại trang (form đang điền giữ nguyên).
 */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { t, setLocale } = useI18n();
  const [busy, setBusy] = useState(false);
  const next = t.locale === 'vi' ? 'en' : 'vi';
  // i18n-ignore: nhãn cố ý viết bằng ngôn ngữ sẽ chuyển sang.
  const label = next === 'en' ? 'Switch to English' : 'Chuyển sang tiếng Việt';

  return (
    <button
      type="button"
      lang={next}
      title={label}
      aria-label={label}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await setLocale(next);
        setBusy(false);
      }}
      className={cn(
        'touch-target inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line bg-white px-2 text-meta font-medium text-ink-3',
        'transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-60',
        className,
      )}
    >
      {busy ? <Loader2 size={14} className="animate-spin" /> : <Languages size={14} />}
      {next === 'en' ? 'EN' : 'VI'}
    </button>
  );
}
