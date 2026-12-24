'use client';

import { Menu } from 'lucide-react';
import { LanguageSwitcher } from '@/components/language-switcher';
import { useT } from '@/lib/i18n';
import type { StudentSession } from '@/lib/types';

interface TopbarProps {
  title: string;
  session: StudentSession | null;
  onMenuClick: () => void;
}

export default function Topbar({ title, session, onMenuClick }: TopbarProps) {
  const t = useT();
  return (
    <header className="sticky top-0 z-30 h-[56px] flex items-center gap-3 px-5
                       bg-white border-b border-line">
      <button
        onClick={onMenuClick}
        className="touch-target lg:hidden -ml-1 p-1.5 rounded-md text-muted hover:text-ink hover:bg-surface-muted"
        aria-label={t('Mở menu')}
      >
        <Menu size={20} />
      </button>

      <h1 className="min-w-0 line-clamp-2 text-section font-semibold leading-tight text-ink">{t(title)}</h1>

      <div className="ml-auto flex shrink-0 items-center gap-2 text-sm">
        {session && (<>
          <span className="text-muted hidden sm:inline">
            {session.bhyt_only ? t('Mã số học viên') : t('Mã số sinh viên')}
          </span>
          {/* Dưới 360px nhường chỗ cho tiêu đề — MSSV vẫn có ở chân sidebar. */}
          <span className="hidden min-[360px]:inline font-medium text-ink bg-surface-muted border border-line-strong rounded-md
                           px-2.5 py-1 font-mono text-meta">
            {session.student_code}
          </span>
        </>)}
        <LanguageSwitcher className="[&>svg]:hidden min-[400px]:[&>svg]:block" />
      </div>
    </header>
  );
}
