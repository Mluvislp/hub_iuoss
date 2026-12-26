'use client';

/** Phần dùng chung 2 trang Sự kiện phòng CTSV: ảnh cần token, nhãn trạng thái, định dạng thời gian. */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CalendarHeart, ChevronDown, ChevronUp } from 'lucide-react';
import { useT, type TFunction } from '@/lib/i18n';
import { api } from '@/lib/api';
import { badge } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { VolunteerEventSummary, VolunteerQuestion, VolunteerSection, VolunteerStatus } from '@/lib/types';

export const SUBMIT = '__submit__';
const BRANCH_TYPES = ['single', 'dropdown', 'yes_no'];

type Frame = { targets: Set<number>; merge: number; chosen: number };

/**
 * Các phần SV đi qua theo câu trả lời hiện tại — GIỐNG `flow_step` / `section_path` ở backend
 * (`core/volunteer_form.py`). Chỉ nhảy tới phía sau ⇒ luôn dừng. Nhánh tự hợp lại: "Tiếp tục" ở cuối một nhánh
 * nhảy qua các nhánh anh em tới điểm hợp nhánh (`merge` của câu rẽ nhánh, mặc định = sau phần đích cuối).
 */
export function sectionPath(sections: VolunteerSection[], questions: VolunteerQuestion[], answers: Record<string, unknown>): string[] {
  const n = sections.length;
  const index = new Map(sections.map((s, i) => [s.id, i]));
  const branchQ = (sid: string) => questions.find((q) => q.section === sid && q.goto && BRANCH_TYPES.includes(q.type));
  const keysOf = (q: VolunteerQuestion) => (q.type === 'yes_no' ? ['yes', 'no']
    : [...(q.options ?? []).map((o) => o.id), ...(q.other ? ['__other__'] : [])]);
  const cont = (start: number, stack: Frame[]): [number, Frame[]] => {
    let nxt = start;
    const st = [...stack];
    while (st.length && nxt < n) {
      const top = st[st.length - 1];
      if (nxt >= top.merge) st.pop();
      else if (top.targets.has(nxt) && nxt !== top.chosen) { nxt = top.merge; st.pop(); }
      else break;
    }
    return [nxt, st];
  };
  const path: string[] = [];
  let stack: Frame[] = [];
  let i = 0;
  while (i < n) {
    const s = sections[i];
    path.push(s.id);
    const toIdx = (t: string | undefined): number | null => {
      if (t === SUBMIT) return n;
      const j = t ? index.get(t) : undefined;
      return j !== undefined && j > i ? j : null;
    };
    const explicit = toIdx(s.next || '');
    const base: [number, Frame[]] = explicit !== null ? [explicit, [...stack]] : cont(i + 1, stack);
    const bq = branchQ(s.id);
    if (!bq) { [i, stack] = base; continue; }
    const dest = (t: string | undefined): [number, Frame[]] => { const j = toIdx(t); return j !== null ? [j, [...stack]] : base; };
    const keys = keysOf(bq);
    let v = answers[bq.id];
    if (Array.isArray(v)) v = v[0] ?? '';
    const chosen = typeof v === 'string' && keys.includes(v) ? dest(bq.goto![v] || '') : base;
    const targets = new Set([...keys.map((k) => dest(bq.goto![k] || '')[0]), base[0]].filter((t) => t < n));
    const m = toIdx(bq.merge || '');
    const merge = m !== null ? m : (targets.size ? Math.max(...targets) + 1 : n);
    let [j, st] = chosen;
    if (j < n && targets.size) st = [...st, { targets: new Set([...targets].filter((t) => t < merge)), merge, chosen: j }];
    [i, stack] = [j, st];
  }
  return path;
}

/** Ảnh qua API có xác thực → blob URL (thu hồi khi đổi ảnh / rời trang). */
export function useBlobUrl(path: string | null | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setUrl(null); return; }
    let alive = true;
    let made: string | null = null;
    api.volunteer.media(path)
      .then((blob) => { if (alive) { made = URL.createObjectURL(blob); setUrl(made); } })
      .catch(() => alive && setUrl(null));
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  return url;
}

export function Cover({ path, className, iconSize = 28 }: { path: string | null; className?: string; iconSize?: number }) {
  const url = useBlobUrl(path);
  return (
    <div className={cn('relative overflow-hidden bg-[#f1f5f9]', className)}>
      {url
        ? <img src={url} alt="" className="h-full w-full object-cover" />
        : <div className="flex h-full w-full items-center justify-center text-slate-300"><CalendarHeart size={iconSize} /></div>}
    </div>
  );
}

/** Thu gọn còn ~12 dòng chữ mô tả; chỉ thu khi dư hơn ngần này nữa (không giấu vài dòng lẻ). */
const CLAMP_PX = 288;
const CLAMP_SLACK_PX = 160;

/**
 * Mô tả sự kiện (HTML staff soạn). Dài ⇒ chỉ hiện phần đầu, mờ dần ở cuối, kèm "Xem thêm" / "Thu gọn" — để form
 * đăng ký / khung nộp bài không bị đẩy xuống quá xa. Ngắn ⇒ hiện nguyên như cũ. Đo lại khi đổi bề rộng màn hình.
 */
export function LongContent({ html, className }: { html: string; className?: string }) {
  const t = useT();
  const wrap = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => setLong(el.scrollHeight > CLAMP_PX + CLAMP_SLACK_PX);   // scrollHeight = cao đủ, kể cả khi đang thu
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [html]);

  function toggle() {
    setOpen((o) => !o);
    // Thu gọn khi đã kéo xuống giữa bài ⇒ đưa đầu bài về lại tầm mắt (nếu không, nút và phần dưới nhảy lên khuất).
    if (open && wrap.current && wrap.current.getBoundingClientRect().top < 0) wrap.current.scrollIntoView({ block: 'start' });
  }

  const clamped = long && !open;
  return (
    <div ref={wrap} className="scroll-mt-[72px]">
      <div className="relative">
        <div ref={body} className={cn(className, clamped && 'overflow-hidden')} style={clamped ? { maxHeight: CLAMP_PX } : undefined}
          dangerouslySetInnerHTML={{ __html: html }} />
        {clamped && <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-white to-transparent" />}
      </div>
      {long && (
        <button type="button" aria-expanded={open} onClick={toggle}
          className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-primary-text hover:underline">
          {open ? <>{t('Thu gọn')}<ChevronUp size={15} /></> : <>{t('Xem thêm')}<ChevronDown size={15} /></>}
        </button>
      )}
    </div>
  );
}

export const MY_STATUS_BADGE: Record<VolunteerStatus, string> = {
  pending: badge.warning,
  approved: badge.success,
  waitlist: badge.info,
  rejected: badge.danger,
  cancelled: badge.neutral,
};

/** Một badge cho mỗi sự kiện: kết quả của SV nếu đã đăng ký, không thì trạng thái nhận đăng ký. */
export function EventBadge({ e }: { e: VolunteerEventSummary }) {
  const t = useT();
  if (e.my_status && e.my_status !== 'cancelled') {
    return <span className={cn(badge.base, MY_STATUS_BADGE[e.my_status])}>{t(e.my_status_label)}</span>;
  }
  if (e.ended) return <span className={cn(badge.base, badge.neutral)}>{t('Đã kết thúc')}</span>;
  if (e.registration_state === 'open') return <span className={cn(badge.base, badge.success)}>{t('Đang nhận đăng ký')}</span>;
  if (e.registration_state === 'upcoming') return <span className={cn(badge.base, badge.info)}>{t('Sắp mở đăng ký')}</span>;
  return <span className={cn(badge.base, badge.neutral)}>{t('Đã đóng đăng ký')}</span>;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const hm = (iso: string) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const dmy = (iso: string) => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
export const hmdmy = (iso: string | null) => (iso ? `${hm(iso)} ${dmy(iso)}` : '—');

/** "08:00 – 17:00, 24/11/2026" (một ngày) hoặc "08:00 24/11 – 17:00 25/11/2026". */
export function eventRange(e: Pick<VolunteerEventSummary, 'starts_at' | 'ends_at' | 'day_count'>) {
  if (e.day_count === 1) return `${hm(e.starts_at)} – ${hm(e.ends_at)}, ${dmy(e.starts_at)}`;
  const s = new Date(e.starts_at);
  return `${hm(e.starts_at)} ${pad(s.getDate())}/${pad(s.getMonth() + 1)} – ${hm(e.ends_at)} ${dmy(e.ends_at)}`;
}

/** "còn 2 ngày" / "còn 5 giờ" tới mốc. */
export function timeLeft(iso: string | null, t: TFunction) {
  if (!iso) return '';
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return '';
  const h = Math.floor(ms / 3_600_000);
  if (h >= 48) return t('còn {n} ngày', { n: Math.floor(h / 24) });
  if (h >= 1) return t('còn {n} giờ', { n: h });
  return t('còn {n} phút', { n: Math.max(1, Math.floor(ms / 60_000)) });
}
