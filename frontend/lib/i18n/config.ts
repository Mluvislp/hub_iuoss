/**
 * Song ngữ Việt – Anh. Cách dùng và quy ước: docs/I18N.md.
 * File này không có 'use client' — app/layout.tsx (server) và trình duyệt cùng dùng.
 */
export type Locale = 'vi' | 'en';

export const DEFAULT_LOCALE: Locale = 'vi';

/** Cookie (không phải localStorage) để server dựng HTML đúng ngôn ngữ ngay lần đầu, không chớp tiếng Việt. */
export const LOCALE_COOKIE = 'hub_lang';

export function parseLocale(raw: string | null | undefined): Locale {
  return raw === 'en' ? 'en' : DEFAULT_LOCALE;
}
