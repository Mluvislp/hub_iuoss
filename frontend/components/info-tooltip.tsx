'use client';

import { Info } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useId, useState } from 'react';

/**
 * Icon ⓘ nhỏ cạnh tiêu đề — hover/focus (desktop) hoặc tap (mobile) hiện chú thích ngắn.
 * Không dùng thư viện popover ngoài, theo đúng phong cách tự viết tay của codebase này.
 */
export function InfoTooltip({ text }: { text: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const id = useId();

  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-describedby={id}
        aria-expanded={open}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex rounded-full text-slate-400 transition-colors hover:text-slate-600 focus-visible:outline-none focus-visible:text-slate-600"
      >
        <Info size={14} />
        <span className="sr-only">{t('Giải thích')}</span>
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          className="absolute left-1/2 top-full z-20 mt-2 w-60 -translate-x-1/2 rounded-lg border border-line bg-ink px-3 py-2 text-xs leading-relaxed text-white shadow-lg sm:w-72"
        >
          {t(text)}
        </span>
      )}
    </span>
  );
}
