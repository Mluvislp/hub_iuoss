/**
 * Lõi dịch, không phụ thuộc React. KHÓA TRA = chính câu tiếng Việt trong code; thiếu bản dịch thì hiện nguyên
 * tiếng Việt, nên trang mới chưa dịch vẫn chạy bình thường.
 *
 * Tham số:  t('Còn {n} ngày', { n })          bản dịch: 'Còn {n} ngày': '{n} {n|day|days} left'
 *           {n|số ít|số nhiều} chỉ dùng trong BẢN DỊCH — chọn theo giá trị của n.
 */
import type { Locale } from './config';

export type Params = Record<string, string | number | boolean | null | undefined>;
export type Dictionary = Record<string, string>;

interface Pattern { re: RegExp; names: string[]; target: string }

let english: Dictionary | null = null;
let patterns: Pattern[] = [];
let loading: Promise<boolean> | null = null;
const matched = new Map<string, string>();

/** `{ten}` hoặc `{ten|số ít|số nhiều}`. */
const TOKEN = /\{(\w+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g;

const text = (v: unknown): string => (v === null || v === undefined || typeof v === 'boolean' ? '' : String(v));

export function fill(message: string, params?: Params): string {
  if (!params) return message;
  return message.replace(TOKEN, (whole, name: string, one?: string, many?: string) => {
    if (!(name in params)) return whole;
    if (one === undefined) return text(params[name]);
    return pluralOf(params[name], one, many ?? '');
  });
}

export function pluralOf(value: unknown, one: string, many: string): string {
  return Number(value) === 1 ? one : many;
}

function compile(source: string, target: string): Pattern {
  const names: string[] = [];
  let re = '';
  let at = 0;
  for (const m of source.matchAll(TOKEN)) {
    // {n1}, {n2}… chỉ khớp số; tên khác khớp chữ bất kỳ.
    re += escape(source.slice(at, m.index)) + (/^n\d$/.test(m[1]) ? '(\\d[\\d., ]*?)' : '([\\s\\S]*?)');
    names.push(m[1]);
    at = m.index + m[0].length;
  }
  return { re: new RegExp(`^${re}${escape(source.slice(at))}$`), names, target };
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Nạp từ điển tiếng Anh (chunk riêng — người dùng tiếng Việt không phải tải). `null` = đã sẵn sàng.
 * Tải hỏng thì dùng từ điển rỗng: giao diện hiện tiếng Việt thay vì treo.
 */
export function ensureDictionary(locale: Locale): Promise<boolean> | null {
  if (locale !== 'en' || english) return null;
  loading ??= import('./en').then(
    (m) => {
      english = m.default;
      patterns = Object.entries(m.serverPatterns).map(([source, target]) => compile(source, target));
      return true;
    },
    () => {
      loading = null;
      return false;
    },
  );
  return loading;
}

/** Từ điển tải hỏng lúc mở trang: chốt là rỗng để lần render sau không chờ mãi. */
export function giveUpDictionary(): void {
  english ??= {};
}

const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * Phần điền vào mẫu có thể lại là nhãn có bản dịch: đúng nguyên văn, đã bị backend viết thường ("học kỳ 1, …"),
 * hoặc nhiều nhãn nối nhau ("Đầu khóa · Cuối khóa"). Không nhận ra thì giữ nguyên (tên người, tên file…).
 */
function translatePart(part: string): string {
  const known = (s: string) => english?.[s] ?? (matchServer(s) === s ? undefined : matchServer(s));
  const direct = known(part);
  if (direct !== undefined) return direct;
  const label = upperFirst(part) === part ? undefined : known(upperFirst(part));
  if (label !== undefined) return lowerFirst(label);
  const list = / · |; |, /.exec(part);
  return list ? part.split(list[0]).map(translatePart).join(list[0]) : part;
}

/** Câu backend đã điền sẵn số liệu ("Mỗi file tối đa 5 MB.") → dò ngược về mẫu trong en/server.ts. */
function matchServer(source: string): string {
  const known = matched.get(source);
  if (known !== undefined) return known;
  let out = source;
  if (source.includes(' · ')) out = source.split(' · ').map(translatePart).join(' · ');
  for (const p of patterns) {
    const m = p.re.exec(source);
    if (!m) continue;
    const params: Params = {};
    p.names.forEach((name, i) => { params[name] = translatePart(m[i + 1]); });
    out = fill(p.target, params);
    break;
  }
  if (matched.size > 500) matched.clear();
  matched.set(source, out);
  return out;
}

/** Câu mẫu trong ngôn ngữ đang chọn, CHƯA điền tham số. Khoảng trắng đầu / cuối của câu gốc được giữ. */
export function lookup(locale: Locale, source: string): string {
  if (locale === 'vi' || !english || !source) return source;
  const key = source.trim();
  const hit = english[key];
  if (hit === undefined) return source;
  return key.length === source.length ? hit : source.replace(key, () => hit);
}

export function translate(locale: Locale, source: string | null | undefined, params?: Params): string {
  if (!source) return '';
  const found = lookup(locale, source);
  if (found === source && !params && locale !== 'vi' && english && !(source.trim() in english)) return matchServer(source);
  return fill(found, params);
}

/** Ngôn ngữ đang chọn cho code CHẠY Ở TRÌNH DUYỆT ngoài React (gọi API, vẽ canvas). Trong component dùng `useT()`. */
export function browserLocale(): Locale {
  return typeof document !== 'undefined' && document.documentElement.lang === 'en' ? 'en' : 'vi';
}

export function translateNow(source: string, params?: Params): string {
  return translate(browserLocale(), source, params);
}

/** Dịch mọi câu trong thân lỗi API (detail, lỗi từng ô…). Mã lỗi, số không có trong từ điển nên giữ nguyên. */
export function translateErrorData<T>(data: T): T {
  if (browserLocale() === 'vi') return data;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return translateNow(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(data) as T;
}
