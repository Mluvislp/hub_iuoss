'use client';

import { createContext, Fragment, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { DEFAULT_LOCALE, LOCALE_COOKIE, type Locale } from './config';
import { browserLocale, ensureDictionary, giveUpDictionary, lookup, pluralOf, translate, type Params } from './translate';

type RichValue = ReactNode | ((chunks: ReactNode) => ReactNode);

export interface TFunction {
  /** Dịch một câu. `null` / `undefined` → ''. Câu không có trong từ điển → trả nguyên văn. */
  (source: string | null | undefined, params?: Params): string;
  /** Câu có phần tử bên trong: `t.rich('Xem <b>{n}</b> file', { n, b: (c) => <strong>{c}</strong> })`. */
  rich(source: string, values: Record<string, RichValue>): ReactNode;
  /** Số theo cách viết của ngôn ngữ: 1.234.567 / 1,234,567. */
  number(value: number): string;
  locale: Locale;
}

const RICH = /<(\w+)>([\s\S]*?)<\/\1>|\{(\w+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g;

function renderRich(message: string, values: Record<string, RichValue>): ReactNode {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of message.matchAll(RICH)) {
    if (m.index > at) out.push(message.slice(at, m.index));
    at = m.index + m[0].length;
    const [, tag, inner, name, one, many] = m;
    if (tag) {
      const wrap = values[tag];
      const chunks = renderRich(inner, values);
      out.push(typeof wrap === 'function' ? wrap(chunks) : chunks);
    } else if (one !== undefined) {
      out.push(pluralOf(values[name], one, many));
    } else {
      const v = values[name];
      out.push(typeof v === 'function' ? null : v);
    }
  }
  if (at < message.length) out.push(message.slice(at));
  return out.map((node, i) => <Fragment key={i}>{node}</Fragment>);
}

function createT(locale: Locale): TFunction {
  const t = ((source, params) => translate(locale, source, params)) as TFunction;
  t.rich = (source, values) => renderRich(lookup(locale, source), values);
  t.number = (value) => value.toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN');
  t.locale = locale;
  return t;
}

const T: Record<Locale, TFunction> = { vi: createT('vi'), en: createT('en') };

interface I18nValue {
  t: TFunction;
  /** Trả false khi không tải được từ điển (mất mạng) — ngôn ngữ giữ nguyên. */
  setLocale: (next: Locale) => Promise<boolean>;
}

// Trang tiếng Anh: tải từ điển ngay khi file này chạy, không đợi tới lúc React dựng trang.
if (browserLocale() === 'en') void ensureDictionary('en');

const I18nContext = createContext<I18nValue>({ t: T[DEFAULT_LOCALE], setLocale: async () => false });

/** Bọc toàn site ở app/layout.tsx, bên trong <Suspense>. `initialLocale` đọc từ cookie ở server. */
export function I18nProvider({ initialLocale, children }: { initialLocale: Locale; children: ReactNode }) {
  const [locale, setLocaleState] = useState(initialLocale);
  const router = useRouter();

  // Chưa có từ điển: treo render (Suspense). Lúc hydrate React giữ nguyên HTML tiếng Anh server đã dựng.
  const pending = ensureDictionary(locale);
  if (pending) throw pending.then((ok) => { if (!ok) giveUpDictionary(); });

  const setLocale = useCallback(async (next: Locale) => {
    const ok = await (ensureDictionary(next) ?? true);
    if (!ok) return false;
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; SameSite=Lax${secure}`;
    document.documentElement.lang = next;
    // Đổi tại chỗ, KHÔNG tải lại trang: form đang điền dở phải còn nguyên.
    setLocaleState(next);
    router.refresh();   // chỉ để server trả lại <title> đúng ngôn ngữ
    return true;
  }, [router]);

  const value = useMemo(() => ({ t: T[locale], setLocale }), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}

export function useT(): TFunction {
  return useContext(I18nContext).t;
}

export type { Locale };
