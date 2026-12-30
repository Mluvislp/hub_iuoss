'use client';

/**
 * Cửa sổ nhắc hồ sơ còn thiếu (Lý lịch, Liên hệ và giấy tờ, Địa chỉ), gắn ở layout của Hub.
 * Mỗi lần đăng nhập hoặc mở Hub ở thẻ mới nhắc một lần; chuyển trang, tải lại trong cùng thẻ thì không nhắc lại.
 * Đã gửi duyệt thì không tính là thiếu. Máy chủ quyết định mục nào thiếu (core/personal_info.py::missing_important).
 */

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import { AlertTriangle, X } from 'lucide-react';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { CORE_SECTIONS, PERSONAL_INFO_HREF } from '@/lib/personal-info';
import type { PersonalInfoKey } from '@/lib/types';
import { ui } from '@/lib/ui';
import { useDialog } from '@/lib/use-dialog';
import { cn } from '@/lib/utils';

type Missing = { key: PersonalInfoKey; label: string }[];

const SEEN_KEY = 'hub_profile_reminder';

/** Đuôi token = dấu của lần đăng nhập: đăng nhập lại thì nhắc lại. */
const loginMark = () => (getToken() ?? '').slice(-16);

function seen(): boolean {
  try { return sessionStorage.getItem(SEEN_KEY) === loginMark(); } catch { return false; }
}
function markSeen() {
  try { sessionStorage.setItem(SEEN_KEY, loginMark()); } catch { /* bộ nhớ bị chặn: lần tải sau nhắc lại */ }
}

export default function ProfileReminder() {
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;
  const asked = useRef(false);
  const [missing, setMissing] = useState<Missing>([]);

  useEffect(() => {
    if (asked.current) return;
    // Trang Thông tin cá nhân đã có thanh tình trạng ghi mục còn thiếu.
    if (pathname.startsWith(PERSONAL_INFO_HREF)) { asked.current = true; markSeen(); return; }
    // Đang làm bài kiểm tra: để tới trang sau.
    if (pathname.includes('/quiz/')) return;
    asked.current = true;
    if (seen()) return;
    api.personalInfo.missing()
      .then((res) => {
        markSeen();
        if (!pathRef.current.startsWith(PERSONAL_INFO_HREF)) setMissing(res.missing);
      })
      .catch(() => { /* không nhắc được thì thôi, không chặn việc khác */ });
  }, [pathname]);

  if (missing.length === 0) return null;
  return <ReminderDialog missing={missing} onClose={() => setMissing([])} />;
}

function ReminderDialog({ missing, onClose }: { missing: Missing; onClose: () => void }) {
  const t = useT();
  const router = useRouter();
  const titleId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);
  useDialog(boxRef, mainRef);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rows = CORE_SECTIONS
    .map((s) => ({ ...s, items: missing.filter((m) => s.keys.includes(m.key)).map((m) => t(m.label)) }))
    .filter((s) => s.items.length > 0);

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-scrim/50 sm:items-center sm:p-6">
      <div ref={boxRef} role="alertdialog" aria-modal="true" aria-labelledby={titleId}
           className="flex max-h-[calc(100dvh-1rem)] w-full min-w-0 flex-col overflow-hidden rounded-t-xl border border-warning-line bg-white text-left shadow-card sm:max-w-md sm:rounded-lg">
        <div className="flex shrink-0 items-start gap-3 border-b border-warning-line bg-warning-soft px-4 py-3 text-warning-text">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <h2 id={titleId} className="min-w-0 flex-1 font-semibold leading-snug">{t('Hồ sơ còn thiếu thông tin')}</h2>
          <button type="button" onClick={onClose} aria-label={t('Đóng')} className="-m-1.5 rounded-md p-1.5 hover:bg-white/60">
            <X size={18} />
          </button>
        </div>
        <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
          <p className="text-sm text-ink">{t('Phòng Công tác Sinh viên cần các thông tin sau để liên hệ và làm giấy tờ.')}</p>
          <dl className="mt-3 divide-y divide-line2 rounded-lg border border-line">
            {rows.map(({ id, title, icon: Icon, items }) => (
              <div key={id} className="flex items-start gap-2.5 px-3.5 py-2.5">
                <Icon size={16} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                <div className="min-w-0">
                  <dt className="text-sm font-semibold text-ink">{t(title)}</dt>
                  <dd className="text-meta text-warning-text">{t('Còn thiếu: {items}', { items: items.join(', ') })}</dd>
                </div>
              </div>
            ))}
          </dl>
        </div>
        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-line px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className={cn(ui.btnOutline, 'w-full sm:w-auto')}>{t('Để sau')}</button>
          <button ref={mainRef} type="button" className={cn(ui.btnPrimary, 'w-full sm:w-auto')}
                  onClick={() => { onClose(); router.push(PERSONAL_INFO_HREF); }}>
            {t('Cập nhật thông tin')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
