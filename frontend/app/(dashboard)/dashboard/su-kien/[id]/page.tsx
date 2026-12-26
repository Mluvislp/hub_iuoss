'use client';

/**
 * Chi tiết sự kiện phòng CTSV + form đăng ký.
 * Bố cục 2/3 + 1/3 (Polaris): trái = ảnh, mô tả, đăng ký; phải = tóm tắt (thời gian, địa điểm, hạn).
 * Nội dung dài không đẩy việc cần làm xuống xa (26/12/2026): mô tả dài tự thu gọn (`LongContent`); khung tóm tắt
 * (điện thoại: ở đầu trang) có nút đi thẳng tới việc cần làm (`jump`); đã có đăng ký ⇒ các khung việc lên trước
 * ảnh bìa + mô tả.
 * Đăng ký: gửi mới · sửa khi còn Chờ duyệt · hủy trong thời gian đăng ký · đăng ký lại sau khi hủy.
 * Form nhiều phần (như Google Forms): mỗi phần một trang, Tiếp / Quay lại, đi theo rẽ nhánh của câu trả lời
 * (`sectionPath`); câu ở phần không đi qua không kiểm, không gửi (backend cũng bỏ).
 */

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import QRCode from 'react-qr-code';
import {
  AlertCircle, ArrowDown, ArrowLeft, ArrowRight, BadgeCheck, CalendarDays, QrCode, CheckCircle2, Clock, FileText, Hourglass, Info, Loader2, Lock, MapPin,
  Paperclip, Pencil, Upload, X,
} from 'lucide-react';
import { useT, type TFunction } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { badge, notice, noticeIcon, subtle, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { Cover, LongContent, MY_STATUS_BADGE, eventRange, hmdmy, sectionPath, timeLeft, useBlobUrl } from '@/components/volunteer';
import { ProofBox } from '@/components/volunteer-proof';
import type { VolunteerEventDetail, VolunteerFile, VolunteerQuestion, VolunteerSection } from '@/lib/types';

const OTHER = '__other__';
/** Chừa thanh đầu trang (ghim, cao 56 px) khi cuộn tới một khung. */
const JUMP_MT = 'scroll-mt-[72px]';
const RICH =
  'break-words text-[0.9rem] leading-relaxed text-ink ' +
  '[&_p]:mb-2 [&>*:last-child]:mb-0 [&_strong]:font-semibold [&_b]:font-semibold [&_em]:italic ' +
  '[&_ul]:mb-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mb-2 [&_ol]:list-decimal [&_ol]:pl-5 ' +
  '[&_blockquote]:mb-2 [&_blockquote]:border-l-[3px] [&_blockquote]:border-primary-line ' +
  '[&_blockquote]:bg-slate-50 [&_blockquote]:px-3 [&_blockquote]:py-1 [&_a]:text-primary-text [&_a]:underline';
const ACCEPT_ATTR = { image: 'image/*', pdf: 'application/pdf', any: 'image/*,application/pdf' };
const ACCEPT_LABEL = { image: 'Ảnh', pdf: 'PDF', any: 'Ảnh hoặc PDF' };

type Values = Record<string, string | string[]>;

function fmtSize(n: number) {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** Câu trả lời đã lưu → chữ đọc được (xem lại đăng ký). */
function answerText(q: VolunteerQuestion, answers: Record<string, unknown>, t: TFunction): string {
  const v = answers[q.id];
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return '';
  const label = (id: string) => (id === OTHER ? t('Khác: {text}', { text: String(answers[`${q.id}:other`] ?? '') }) : q.options?.find((o) => o.id === id)?.label ?? '');
  if (q.type === 'yes_no') {
    const reason = String(answers[`${q.id}:reason`] ?? '');
    return v === 'no' ? (reason ? t('Không — {reason}', { reason }) : t('Không')) : t('Có');
  }
  if (q.type === 'single' || q.type === 'dropdown') return label(String(v));
  if (q.type === 'multi') return (v as string[]).map(label).join('; ');
  if (q.type === 'date') { const [y, m, d] = String(v).split('-'); return `${d}/${m}/${y}`; }
  if (q.type === 'file') return (v as VolunteerFile[]).map((f) => f.name).join('; ');
  return String(v);
}

function NoteImage({ path }: { path: string }) {
  const url = useBlobUrl(path);
  if (!url) return <div className="mb-2 h-24 w-40 animate-pulse rounded-md bg-slate-100" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="mb-2 block w-fit">
      <img src={url} alt="" className="max-h-64 max-w-full rounded-md border border-line" />
    </a>
  );
}

export default function VolunteerEventPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const eventId = Number(id);
  const [data, setData] = useState<VolunteerEventDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Values>({});
  const [profile, setProfile] = useState<Record<string, string>>({});
  const [newFiles, setNewFiles] = useState<Record<string, File[]>>({});
  const [keep, setKeep] = useState<Record<string, number[]>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cOpen, setCOpen] = useState(false);          // khung Yêu cầu hủy (sau hạn đăng ký)
  const [cReason, setCReason] = useState('');
  const [cError, setCError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [pos, setPos] = useState(0);                 // trang (phần) đang xem trên đường đi
  // Bài thu hoạch (bộ state riêng, cùng cách nhập như form đăng ký)
  const [rValues, setRValues] = useState<Values>({});
  const [rErrors, setRErrors] = useState<Record<string, string>>({});
  const [rKeep, setRKeep] = useState<Record<string, number[]>>({});
  const [rNewFiles, setRNewFiles] = useState<Record<string, File[]>>({});
  const [rBusy, setRBusy] = useState(false);
  const [rError, setRError] = useState<string | null>(null);
  const [rOpen, setROpen] = useState(false);          // đang mở form làm / làm lại bài
  const formRef = useRef<HTMLDivElement>(null);

  const fillFrom = useCallback((d: VolunteerEventDetail) => {
    const answers = d.registration?.answers ?? {};
    const v: Values = {};
    const k: Record<string, number[]> = {};
    for (const q of d.form.questions) {
      const a = answers[q.id];
      if (q.type === 'file') k[q.id] = ((a as VolunteerFile[]) ?? []).map((f) => f.idx);
      else if (q.type === 'multi') v[q.id] = (a as string[]) ?? [];
      else v[q.id] = a == null ? '' : String(a);
      if (q.other) v[`${q.id}:other`] = String(answers[`${q.id}:other`] ?? '');
      if (q.type === 'yes_no') v[`${q.id}:reason`] = String(answers[`${q.id}:reason`] ?? '');
    }
    const saved = (answers.profile ?? {}) as Record<string, string>;
    setValues(v);
    setKeep(k);
    setNewFiles({});
    setProfile(Object.fromEntries(d.form.profile.filter((p) => p.editable).map((p) => [p.key, saved[p.key] ?? p.value])));
    setErrors({});
    setFormError(null);
    setPos(0);
  }, []);

  // Đang chờ được quét (có QR, chưa hoàn thành) ⇒ hỏi lại 20 giây / lần để SV thấy "Đã check-in" ngay tại cửa.
  const waitingScan = !!data?.registration?.attendance?.qr && !data?.registration?.attendance?.completed;
  useEffect(() => {
    if (!waitingScan || editing) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      api.volunteer.detail(eventId).then((d) => setData((cur) => (cur ? { ...cur, registration: d.registration } : d))).catch(() => {});
    }, 20000);
    return () => clearInterval(t);
  }, [waitingScan, editing, eventId]);

  useEffect(() => {
    api.volunteer.detail(eventId)
      .then((d) => { setData(d); fillFrom(d); })
      .catch((err) => setLoadError(err instanceof ApiError && err.status === 404
        ? t('Không tìm thấy sự kiện hoặc sinh viên không thuộc đối tượng của sự kiện.')
        : t('Không tải được sự kiện.')));
  }, [eventId, fillFrom]);

  if (loadError) {
    return (
      <div className="space-y-4">
        <Link href="/dashboard/su-kien" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} />{t('Sự kiện phòng CTSV')}</Link>
        <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{t(loadError)}</p></div>
      </div>
    );
  }
  if (!data) {
    return <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted"><Loader2 size={16} className="animate-spin" />{t('Đang tải…')}</div>;
  }

  const reg = data.registration;
  const creq = reg?.cancel_request;
  const state = data.registration_state;
  const showForm = state === 'open' && data.eligible && (!reg || editing || reg.status === 'cancelled');
  const set = (key: string, v: string | string[]) => { setValues((s) => ({ ...s, [key]: v })); setErrors((e) => ({ ...e, [key.split(':')[0]]: '' })); };

  // ── Phần + rẽ nhánh ──
  const sections: VolunteerSection[] = data.form.sections?.length ? data.form.sections : [{ id: '', title: '', description: '', next: '' }];
  const questions = data.form.questions.map((q) => (q.section ? q : { ...q, section: sections[0].id }));
  const multi = sections.length > 1;
  const qsOf = (sid: string) => questions.filter((q) => q.section === sid);
  const path = sectionPath(sections, questions, values);
  const page = Math.min(pos, path.length - 1);
  const curSection = sections.find((s) => s.id === path[page]) ?? sections[0];
  const isLast = page === path.length - 1;
  const onPath = new Set(path.flatMap((sid) => qsOf(sid).map((q) => q.id)));
  const numOf = new Map(path.flatMap(qsOf).map((q, i) => [q.id, i + 1]));      // đánh số theo đường đi
  const secNo = (sid: string) => sections.findIndex((s) => s.id === sid) + 1;

  function validate(only: Set<string>, withProfile: boolean): Record<string, string> {
    const e: Record<string, string> = {};
    for (const p of withProfile ? data!.form.profile : []) {
      if (!p.editable) continue;
      const v = (profile[p.key] ?? '').trim();
      if (!v) e[`profile.${p.key}`] = t('Vui lòng nhập thông tin này.');
      else if (p.key === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) e[`profile.${p.key}`] = t('Email không hợp lệ.');
      else if (p.key === 'phone' && !/^(\+?84|0)[0-9]{9,10}$/.test(v.replace(/[\s.-]/g, ''))) e[`profile.${p.key}`] = t('Số điện thoại không hợp lệ.');
    }
    for (const q of questions) {
      if (!only.has(q.id)) continue;
      const v = values[q.id];
      if (q.type === 'file') {
        const n = (keep[q.id]?.length ?? 0) + (newFiles[q.id]?.length ?? 0);
        if (q.required && !n) e[q.id] = t('Vui lòng tải file lên.');
        else if (n > (q.max_files ?? 1)) e[q.id] = t('Tối đa {maxFiles} file.', { maxFiles: q.max_files ?? 1 });
        continue;
      }
      const empty = Array.isArray(v) ? !v.length : !String(v ?? '').trim();
      if (q.required && empty) { e[q.id] = ['multi', 'single', 'dropdown', 'yes_no'].includes(q.type) ? t('Vui lòng chọn.') : t('Vui lòng trả lời câu hỏi này.'); continue; }
      if (empty) continue;
      const picked = Array.isArray(v) ? v : [String(v)];
      if (picked.includes(OTHER) && !String(values[`${q.id}:other`] ?? '').trim()) e[q.id] = t('Vui lòng ghi rõ lựa chọn Khác.');
      if (q.type === 'multi') {
        if (q.min && picked.length < q.min) e[q.id] = t('Chọn ít nhất {min} lựa chọn.', { min: q.min });
        if (q.max && picked.length > q.max) e[q.id] = t('Chọn tối đa {max} lựa chọn.', { max: q.max });
      }
      if (q.type === 'short_text' && q.format === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v).trim())) e[q.id] = t('Email không hợp lệ.');
      if (q.type === 'short_text' && q.format === 'phone' && !/^(\+?84|0)[0-9]{9,10}$/.test(String(v).replace(/[\s.-]/g, ''))) e[q.id] = t('Số điện thoại không hợp lệ.');
      if (q.type === 'number') {
        const n = Number(String(v).replace(',', '.'));
        if (Number.isNaN(n)) e[q.id] = t('Vui lòng nhập một số.');
        else if (q.integer && !Number.isInteger(n)) e[q.id] = t('Vui lòng nhập số nguyên.');
        else if (q.min != null && n < q.min) e[q.id] = t('Giá trị nhỏ nhất là {min}.', { min: q.min });
        else if (q.max != null && n > q.max) e[q.id] = t('Giá trị lớn nhất là {max}.', { max: q.max });
      }
    }
    return e;
  }

  /** Lỗi đầu tiên → chuyển tới trang chứa nó rồi cuộn tới ô. */
  function showErrors(e: Record<string, string>, message: string) {
    setErrors(e); setFormError(message);
    const first = Object.keys(e).find((k) => e[k]);
    if (!first) return;
    const sid = first.startsWith('profile.') ? path[0] : questions.find((q) => q.id === first)?.section;
    const target = sid !== undefined ? path.indexOf(sid) : -1;
    if (target >= 0) setPos(target);
    setTimeout(() => document.getElementById(`f-${first}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  }

  function goTo(next: number) {
    setPos(next); setFormError(null);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  }

  function nextPage() {
    const e = validate(new Set(qsOf(curSection.id).map((q) => q.id)), page === 0);
    if (Object.values(e).some(Boolean)) { showErrors(e, t('Vui lòng hoàn thành các câu được đánh dấu đỏ trước khi sang phần tiếp theo.')); return; }
    setErrors({});
    goTo(page + 1);
  }

  async function submit() {
    const e = validate(onPath, true);
    if (Object.values(e).some(Boolean)) {
      showErrors(e, t('Thông tin chưa hợp lệ, vui lòng kiểm tra các ô được đánh dấu đỏ.')); return;
    }
    const fd = new FormData();
    const answers: Record<string, unknown> = {};
    for (const q of questions) {
      if (!onPath.has(q.id)) continue;            // phần không đi qua (rẽ nhánh): không gửi
      if (q.type === 'file') {
        fd.set(`keep:${q.id}`, JSON.stringify(keep[q.id] ?? []));
        (newFiles[q.id] ?? []).forEach((f) => fd.append(`file:${q.id}`, f));
        continue;
      }
      answers[q.id] = values[q.id];
      if (q.other) answers[`${q.id}:other`] = values[`${q.id}:other`] ?? '';
      if (q.type === 'yes_no' && values[q.id] === 'no') answers[`${q.id}:reason`] = values[`${q.id}:reason`] ?? '';
    }
    fd.set('answers', JSON.stringify(answers));
    fd.set('profile', JSON.stringify(profile));
    setBusy(true); setFormError(null);
    try {
      const d = await api.volunteer.register(eventId, fd);
      setData(d); fillFrom(d); setEditing(false);
      const st = d.registration?.status;
      setFlash(reg && reg.status !== 'cancelled' ? t('Đã cập nhật đăng ký.')
        : st === 'approved' ? t('Đăng ký thành công — sinh viên được chọn tham gia sự kiện.')
          : st === 'waitlist' ? t('Đã gửi đăng ký. Sự kiện đã đủ số lượng: sinh viên nằm trong danh sách chờ và được chọn bổ sung tự động khi có người hủy.')
            : t('Đã gửi đăng ký. Phòng Công tác Sinh viên sẽ xét và cập nhật kết quả tại đây.'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err instanceof ApiError) {
        const fe = (err.data.errors ?? {}) as Record<string, string>;
        showErrors(fe, err.message);
        if (err.status === 409) api.volunteer.detail(eventId).then((d) => { setData(d); setEditing(false); });
      } else setFormError(t('Không gửi được đăng ký. Kiểm tra kết nối rồi thử lại.'));
    } finally { setBusy(false); }
  }

  async function requestCancel() {
    const reason = cReason.trim();
    if (!reason) { setCError(t('Nhập lý do hủy đăng ký.')); return; }
    setBusy(true); setCError(null);
    try {
      const d = await api.volunteer.requestCancel(eventId, reason);
      setData(d); setCOpen(false); setCReason(''); setFlash(t('Đã gửi yêu cầu hủy. Phòng Công tác Sinh viên sẽ xét và cập nhật tại đây.'));
    } catch (err) {
      setCError(err instanceof ApiError ? err.message : t('Không gửi được yêu cầu.'));
      if (err instanceof ApiError && err.status === 409) api.volunteer.detail(eventId).then(setData);
    } finally { setBusy(false); }
  }

  async function withdrawCancel() {
    if (!window.confirm(t('Rút yêu cầu hủy? Đăng ký giữ nguyên như cũ.'))) return;
    setBusy(true);
    try {
      const d = await api.volunteer.withdrawCancel(eventId);
      setData(d); setFlash(t('Đã rút yêu cầu hủy.'));
    } catch (err) {
      setFlash(null); setFormError(err instanceof ApiError ? err.message : t('Không rút được yêu cầu.'));
    } finally { setBusy(false); }
  }

  async function cancel() {
    if (!window.confirm(t('Hủy đăng ký tham gia sự kiện này? Có thể đăng ký lại trước khi hết hạn.'))) return;
    setBusy(true);
    try {
      const d = await api.volunteer.cancel(eventId);
      setData(d); fillFrom(d); setEditing(false); setFlash(t('Đã hủy đăng ký.'));
    } catch (err) {
      setFlash(null); setFormError(err instanceof ApiError ? err.message : t('Không hủy được.'));
    } finally { setBusy(false); }
  }

  type FormCtx = {
    values: Values; errors: Record<string, string>; set: (key: string, v: string | string[]) => void;
    keep: Record<string, number[]>; newFiles: Record<string, File[]>;
    setKeep: React.Dispatch<React.SetStateAction<Record<string, number[]>>>;
    setNewFiles: React.Dispatch<React.SetStateAction<Record<string, File[]>>>;
    setErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>;
    saved: (qid: string) => VolunteerFile[];
  };

  function pickFiles(c: FormCtx, q: VolunteerQuestion, list: FileList | null) {
    if (!list) return;
    const max = data!.form.max_file_bytes;
    const room = (q.max_files ?? 1) - (c.keep[q.id]?.length ?? 0) - (c.newFiles[q.id]?.length ?? 0);
    const files = Array.from(list);
    const tooBig = files.find((f) => f.size > max);
    if (tooBig) { c.setErrors((e) => ({ ...e, [q.id]: t('{name}: tối đa {max}.', { name: tooBig.name, max: fmtSize(max) }) })); return; }
    if (files.length > room) { c.setErrors((e) => ({ ...e, [q.id]: t('Tối đa {maxFiles} file.', { maxFiles: q.max_files ?? 1 }) })); return; }
    c.setNewFiles((s) => ({ ...s, [q.id]: [...(s[q.id] ?? []), ...files] }));
    c.setErrors((e) => ({ ...e, [q.id]: '' }));
  }

  const regCtx: FormCtx = { values, errors, set, keep, newFiles, setKeep, setNewFiles, setErrors,
    saved: (qid) => ((reg?.answers[qid] as VolunteerFile[]) ?? []) };
  const repSaved = (reg?.completion?.report?.submission?.answers ?? {}) as Record<string, unknown>;
  const repCtx: FormCtx = { values: rValues, errors: rErrors,
    set: (key, v) => { setRValues((s) => ({ ...s, [key]: v })); setRErrors((e) => ({ ...e, [key.split(':')[0]]: '' })); },
    keep: rKeep, newFiles: rNewFiles, setKeep: setRKeep, setNewFiles: setRNewFiles, setErrors: setRErrors,
    saved: (qid) => ((repSaved[qid] as VolunteerFile[]) ?? []) };

  function renderInput(q: VolunteerQuestion, c: FormCtx = regCtx) {
    const { values, errors, set, keep, newFiles, setKeep, setNewFiles } = c;
    const v = values[q.id];
    const err = !!errors[q.id];
    const inputCls = cn(ui.input, err && 'border-danger-text focus:border-danger-text focus:ring-danger-text/15');
    if (q.type === 'short_text') {
      return <input className={inputCls} value={String(v ?? '')} maxLength={500} onChange={(e) => set(q.id, e.target.value)}
        inputMode={q.format === 'phone' ? 'tel' : q.format === 'email' ? 'email' : undefined}
        placeholder={q.format === 'phone' ? t('VD: 0901234567') : q.format === 'email' ? 'ten@example.com' : t('Câu trả lời')} />;
    }
    if (q.type === 'long_text') {
      return (
        <div>
          <textarea className={cn(ui.textarea, err && 'border-danger-text')} rows={4} maxLength={5000} value={String(v ?? '')}
            onChange={(e) => set(q.id, e.target.value)} placeholder={t('Câu trả lời')} />
          <p className="mt-1 text-right text-[0.72rem] text-slate-400">{String(v ?? '').length}/5000</p>
        </div>
      );
    }
    if (q.type === 'date') return <input type="date" className={cn(inputCls, 'sm:max-w-[14rem]')} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)} />;
    if (q.type === 'number') {
      return <input type="number" inputMode="decimal" className={cn(inputCls, 'sm:max-w-[14rem]')} value={String(v ?? '')}
        step={q.integer ? 1 : 'any'} min={q.min ?? undefined} max={q.max ?? undefined} onChange={(e) => set(q.id, e.target.value)} />;
    }
    if (q.type === 'yes_no') {
      const reasonLabel = q.reason_label || t('Lý do không tham gia');
      return (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
            {([['yes', t('Có')], ['no', t('Không')]] as const).map(([val, label]) => (
              <label key={val} className={cn('flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors',
                v === val ? 'border-primary bg-primary-soft text-primary-text' : 'border-line bg-white text-ink hover:bg-slate-50',
                err && !v && 'border-danger-text')}>
                <input type="radio" name={q.id} className="h-4 w-4 accent-[#2563eb]" checked={v === val} onChange={() => set(q.id, val)} />
                {t(label)}
              </label>
            ))}
          </div>
          {v === 'no' && (
            <div>
              <label className={ui.fieldLabel}>{t(reasonLabel)} <span className="font-normal text-muted">{t('(không bắt buộc)')}</span></label>
              <textarea className={ui.textarea} rows={3} maxLength={5000}
                value={String(values[`${q.id}:reason`] ?? '')} onChange={(e) => set(`${q.id}:reason`, e.target.value)} />
            </div>
          )}
        </div>
      );
    }
    if (q.type === 'dropdown') {
      return (
        <select className={cn(inputCls, 'sm:max-w-md')} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)}>
          <option value="">{t('Chọn…')}</option>
          {q.options?.map((o) => <option key={o.id} value={o.id}>{t(o.label)}</option>)}
        </select>
      );
    }
    if (q.type === 'single' || q.type === 'multi') {
      const multi = q.type === 'multi';
      const picked = multi ? ((v as string[]) ?? []) : [String(v ?? '')];
      const toggle = (oid: string) => {
        if (!multi) return set(q.id, oid);
        set(q.id, picked.includes(oid) ? picked.filter((x) => x !== oid) : [...picked, oid]);
      };
      const opts = [...(q.options ?? []), ...(q.other ? [{ id: OTHER, label: t('Khác') }] : [])];
      return (
        <div className="space-y-1.5">
          {multi && (q.min || q.max) ? <p className="text-[0.75rem] text-muted">{q.min ? t('Chọn ít nhất {min}', { min: q.min }) : ''}{q.min && q.max ? ', ' : ''}{q.max ? t('tối đa {max}', { max: q.max }) : ''}.</p> : null}
          {opts.map((o) => {
            const on = picked.includes(o.id);
            return (
              <div key={o.id}>
                <label className={cn('flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors',
                  on ? 'border-primary bg-primary-soft text-ink' : 'border-line bg-white hover:bg-slate-50')}>
                  <input type={multi ? 'checkbox' : 'radio'} name={q.id} checked={on} onChange={() => toggle(o.id)}
                    className={cn('h-4 w-4 shrink-0 accent-[#2563eb]', !multi && 'rounded-full')} />
                  <span>{t(o.label)}</span>
                </label>
                {o.id === OTHER && on && (
                  <input className={cn(ui.input, 'mt-1.5')} autoFocus maxLength={500} placeholder={t('Ghi rõ…')}
                    value={String(values[`${q.id}:other`] ?? '')} onChange={(e) => set(`${q.id}:other`, e.target.value)} />
                )}
              </div>
            );
          })}
        </div>
      );
    }
    // file
    const kept = c.saved(q.id).filter((f) => keep[q.id]?.includes(f.idx));
    const fresh = newFiles[q.id] ?? [];
    const room = (q.max_files ?? 1) - kept.length - fresh.length;
    return (
      <div className="space-y-2">
        {[...kept.map((f) => ({ key: `k${f.idx}`, name: f.name, size: f.size, drop: () => setKeep((s) => ({ ...s, [q.id]: (s[q.id] ?? []).filter((x) => x !== f.idx) })) })),
          ...fresh.map((f, i) => ({ key: `n${i}`, name: f.name, size: f.size, drop: () => setNewFiles((s) => ({ ...s, [q.id]: (s[q.id] ?? []).filter((_, j) => j !== i) })) }))]
          .map((f) => (
            <div key={f.key} className={cn(subtle, 'flex items-center gap-2 px-3 py-2 text-sm')}>
              <Paperclip size={14} className="shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="shrink-0 text-[0.75rem] text-slate-400">{fmtSize(f.size)}</span>
              <button type="button" onClick={f.drop} className="-m-1.5 p-1.5 text-slate-400 hover:text-danger-text" aria-label={t('Bỏ file')}><X size={14} /></button>
            </div>
          ))}
        {room > 0 && (
          <label className={cn('flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-4 py-5 text-center text-sm transition-colors hover:border-primary hover:bg-primary-soft/40',
            err ? 'border-danger-text' : 'border-slate-300')}>
            <Upload size={18} className="text-slate-400" />
            <span className="font-medium text-primary-text">{t('Chọn file')}</span>
            <span className="text-[0.75rem] text-muted">{t('{accept} · tối đa {maxFiles} file · mỗi file ≤ {maxFileBytes}', { accept: t(ACCEPT_LABEL[q.accept ?? 'any']), maxFiles: q.max_files ?? 1, maxFileBytes: fmtSize(data!.form.max_file_bytes) })}</span>
            <input type="file" className="hidden" multiple={(q.max_files ?? 1) > 1} accept={ACCEPT_ATTR[q.accept ?? 'any']}
              onChange={(e) => { pickFiles(c, q, e.target.files); e.target.value = ''; }} />
          </label>
        )}
      </div>
    );
  }

  const att = reg?.attendance;
  const qrFirst = !!att?.qr && !att.completed && !editing;
  const attendanceBox = att && !editing && (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}><QrCode size={16} className="text-slate-500" />{t('Điểm danh')}</h2>
        {att.completed
          ? <span className={cn(badge.base, badge.success)}>{t('Xong điểm danh')}</span>
          : <span className={cn(badge.base, badge.neutral)}>{att.mode === 'in_only' ? t('Quét 1 lần') : 'Check-in + Check-out'}</span>}
      </div>
      <div className="flex flex-col items-center gap-4 px-5 py-5 sm:flex-row sm:items-start">
        {att.qr && !att.completed && (
          <div className="shrink-0 rounded-lg border border-line bg-white p-3">
            <QRCode value={att.qr} size={208} level="M" viewBox="0 0 256 256" style={{ width: 208, height: 208 }} />
          </div>
        )}
        {att.completed && <BadgeCheck size={56} className="shrink-0 text-[#16a34a]" />}
        <div className="w-full min-w-0 space-y-2 text-sm">
          {att.completed
            ? <p className="font-medium text-ink">{t('Sinh viên đã xong điểm danh.')}</p>
            : <p className="text-muted">{t('Đưa mã này cho Ban tổ chức quét {x}. Tăng độ sáng màn hình để quét nhanh hơn; không chia sẻ mã cho người khác.', { x: att.mode === 'in_only' ? t('khi đến') : t('khi đến (check-in) và khi về (check-out)') })}</p>}
          <div className={ui.dtRow}><span className={ui.dtLabel}>Check-in</span>
            <span className={cn(ui.dtValue, !att.checkin_at && 'font-normal text-slate-400')}>{att.checkin_at ? hmdmy(att.checkin_at) : t('Chưa')}</span></div>
          {att.mode === 'in_out' && <div className={ui.dtRow}><span className={ui.dtLabel}>Check-out</span>
            <span className={cn(ui.dtValue, !att.checkout_at && 'font-normal text-slate-400')}>{att.checkout_at ? hmdmy(att.checkout_at) : t('Chưa')}</span></div>}
        </div>
      </div>
    </section>
  );

  const comp = reg?.completion;
  const rep = comp?.report;
  const sub = rep?.submission;
  const STATE_BADGE: Record<string, string> = { submitted: badge.warning, revise: badge.info, passed: badge.success, failed: badge.danger };

  function openReport() {
    // Làm lại sau "Cần sửa": điền sẵn bài cũ.
    const old = (sub?.answers ?? {}) as Record<string, unknown>;
    const v: Values = {}; const k: Record<string, number[]> = {};
    for (const q of rep?.questions ?? []) {
      const a = old[q.id];
      if (q.type === 'file') k[q.id] = ((a as VolunteerFile[]) ?? []).map((f) => f.idx);
      else if (q.type === 'multi') v[q.id] = (a as string[]) ?? [];
      else v[q.id] = a == null ? '' : String(a);
      if (q.other) v[`${q.id}:other`] = String(old[`${q.id}:other`] ?? '');
      if (q.type === 'yes_no') v[`${q.id}:reason`] = String(old[`${q.id}:reason`] ?? '');
    }
    setRValues(v); setRKeep(k); setRNewFiles({}); setRErrors({}); setRError(null); setROpen(true);
  }

  async function submitReport() {
    const e: Record<string, string> = {};
    for (const q of rep?.questions ?? []) {
      const v = rValues[q.id];
      const n = q.type === 'file' ? (rKeep[q.id]?.length ?? 0) + (rNewFiles[q.id]?.length ?? 0) : 0;
      const empty = q.type === 'file' ? !n : Array.isArray(v) ? !v.length : !String(v ?? '').trim();
      if (q.required && empty) e[q.id] = q.type === 'file' ? t('Vui lòng tải file lên.') : t('Vui lòng trả lời câu hỏi này.');
    }
    if (Object.keys(e).length) {
      setRErrors(e); setRError(t('Bài làm chưa đủ, vui lòng kiểm tra các câu được đánh dấu đỏ.'));
      document.getElementById(`r-${Object.keys(e)[0]}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!window.confirm(t('Nộp bài thu hoạch? Đã nộp thì không sửa được (trừ khi được yêu cầu sửa).'))) return;
    const fd = new FormData();
    const answers: Record<string, unknown> = {};
    for (const q of rep?.questions ?? []) {
      if (q.type === 'file') {
        fd.set(`keep:${q.id}`, JSON.stringify(rKeep[q.id] ?? []));
        (rNewFiles[q.id] ?? []).forEach((f) => fd.append(`file:${q.id}`, f));
        continue;
      }
      answers[q.id] = rValues[q.id];
      if (q.other) answers[`${q.id}:other`] = rValues[`${q.id}:other`] ?? '';
      if (q.type === 'yes_no' && rValues[q.id] === 'no') answers[`${q.id}:reason`] = rValues[`${q.id}:reason`] ?? '';
    }
    fd.set('answers', JSON.stringify(answers));
    setRBusy(true); setRError(null);
    try {
      const d = await api.volunteer.report(eventId, fd);
      setData(d); setROpen(false); setFlash(t('Đã nộp bài thu hoạch.'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err instanceof ApiError) { setRErrors((err.data.errors ?? {}) as Record<string, string>); setRError(err.message); }
      else setRError(t('Không nộp được bài. Kiểm tra kết nối rồi thử lại.'));
    } finally { setRBusy(false); }
  }

  const steps = comp && [
    { key: 'reg', label: t('Đăng ký'), done: true, hint: t('Được chọn') },
    ...(comp.methods.includes('attendance') ? [{ key: 'att', label: t('Điểm danh'), done: !!comp.attendance_done,
      hint: comp.attendance_done ? t('Đã xong') : att?.checkin_at ? t('Chờ check-out') : t('Quét mã QR tại sự kiện') }] : []),
    ...(comp.methods.includes('report') ? [{ key: 'rep', label: t('Bài thu hoạch'), done: sub?.state === 'passed',
      hint: sub ? sub.state_label + (sub.score != null && rep?.mode === 'score' ? ` · ${sub.score}/${rep?.max_score}` : '') : (rep?.can_submit ? t('Đang mở') : t('Chưa làm')) }] : []),
    ...(comp.methods.includes('proof') ? [{ key: 'proof', label: t('Ảnh minh chứng'), done: comp.proof?.submission?.state === 'passed',
      hint: comp.proof?.submission ? comp.proof.submission.state_label : (comp.proof?.can_submit ? t('Đang mở nộp') : t('Chưa nộp')) }] : []),
    { key: 'done', label: t('Hoàn thành'), done: comp.done, hint: comp.done ? t('Đã ghi nhận') : '' },
  ];
  const progressBox = comp && !editing && steps && (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}><BadgeCheck size={16} className="text-slate-500" />{t('Tiến độ hoàn thành')}</h2>
        {comp.done && <span className={cn(badge.base, badge.success)}>{t('Hoàn thành')}</span>}
      </div>
      {comp.finalized && <p className="px-5 pt-3 text-[0.78rem] text-muted">{t('Phòng CTSV đã chốt kết quả hoàn thành của sự kiện.')}</p>}
      <ol className={cn('grid grid-cols-2 gap-2 px-4 py-4', steps.length > 4 ? 'lg:grid-cols-5' : steps.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4')}>
        {steps.map((s, i) => (
          <li key={s.key} className={cn('flex items-center gap-2.5 rounded-lg border px-2.5 py-2', s.done ? 'border-[#86efac] bg-[#f0fdf4]' : 'border-line bg-white')}>
            <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[0.8rem] font-semibold',
              s.done ? 'bg-[#16a34a] text-white' : 'bg-slate-100 text-slate-500')}>{s.done ? <CheckCircle2 size={15} /> : i + 1}</span>
            <div className="min-w-0"><p className="text-sm font-medium text-ink">{t(s.label)}</p>{s.hint && <p className="truncate text-[0.75rem] text-muted">{t(s.hint)}</p>}</div>
          </li>
        ))}
      </ol>
    </section>
  );

  const reportBox = rep && !editing && (
    <section id="sk-report" className={cn(ui.card, JUMP_MT)}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}><FileText size={16} className="text-slate-500" />{t('Bài thu hoạch')}</h2>
        {sub && <span className={cn(badge.base, STATE_BADGE[sub.state ?? ''] ?? badge.neutral)}>{t(sub.state_label)}</span>}
      </div>
      <div className="space-y-4 px-5 py-4">
        {rep.instructions && <p className="whitespace-pre-line border-l-[3px] border-primary-line pl-3 text-[0.85rem] text-muted">{rep.instructions}</p>}
        <p className="text-[0.8rem] text-muted">
          {rep.mode === 'score' ? t('Chấm điểm · đạt từ {passScore}/{maxScore} điểm', { passScore: rep.pass_score, maxScore: rep.max_score }) : t('Phòng CTSV duyệt Đạt / Không đạt')}
          {rep.closes_at ? t(' · hạn nộp {closesAt}', { closesAt: hmdmy(rep.closes_at) }) : ''}
        </p>
        {sub?.note && <div className={cn(notice.base, sub.state === 'revise' ? notice.warning : notice.neutral)}><Info className={sub.state === 'revise' ? noticeIcon.warning : noticeIcon.neutral} />
          <p><span className="font-medium">{sub.state === 'revise' ? t('Cần sửa: ') : t('Nhận xét: ')}</span>{sub.note}</p></div>}
        {sub && sub.state === 'submitted' && <div className={cn(notice.base, notice.info)}><Hourglass className={noticeIcon.info} /><p>{t('Đã nộp lúc {submittedAt}. Phòng CTSV đang {x} bài.', { submittedAt: hmdmy(sub.submitted_at), x: rep.mode === 'score' ? t('chấm') : t('duyệt') })}</p></div>}
        {sub && sub.score != null && rep.mode === 'score' && sub.state !== 'submitted' && <p className="text-sm">{t.rich('Điểm: <span>{score}</span> / {maxScore}', { score: sub.score, span: (c) => <span className="font-semibold text-ink">{c}</span>, maxScore: rep.max_score })}</p>}
        {sub && !rOpen && (
          <div>
            {rep.questions.map((q) => {
              const text = answerText(q, sub.answers, t);
              return <div key={q.id} className={ui.dtRow}><span className={ui.dtLabel}>{q.title}</span>
                <span className={cn(ui.dtValue, 'whitespace-pre-line', !text && 'font-normal italic text-slate-400')}>{text || t('Không trả lời')}</span></div>;
            })}
          </div>
        )}
        {!rOpen && rep.can_submit && (
          <button type="button" className={cn(ui.btnPrimary, 'w-full sm:w-auto')} onClick={openReport}>
            <Pencil size={14} />{sub?.state === 'revise' ? t('Sửa và nộp lại') : t('Làm bài thu hoạch')}
          </button>
        )}
        {!rOpen && !rep.can_submit && !sub && rep.blocker && (
          <div className={cn(notice.base, notice.neutral)}><Lock className={noticeIcon.neutral} /><p>{t(rep.blocker)}{rep.opens_at && rep.blocker.includes('giờ mở') ? t(' Mở lúc {opensAt}.', { opensAt: hmdmy(rep.opens_at) }) : ''}</p></div>
        )}
        {rOpen && (
          <div className="space-y-5">
            {rep.questions.map((q, i) => (
              <div key={q.id} id={`r-${q.id}`} className={cn(i > 0 && 'border-t border-line2 pt-5')}>
                <p className="mb-1.5 text-[0.9rem] font-semibold text-ink">{i + 1}. {q.title}{q.required && <span className="ml-0.5 text-danger-text">*</span>}
                  {rep.mode === 'score' && q.points != null && <span className="ml-1 font-normal text-muted">{t('({points} điểm)', { points: q.points })}</span>}</p>
                {q.note && <p className="mb-2 whitespace-pre-line border-l-[3px] border-primary-line pl-3 text-[0.8rem] text-muted">{q.note}</p>}
                {q.note_image_url && <NoteImage path={q.note_image_url} />}
                {renderInput(q, repCtx)}
                {rErrors[q.id] && <p className="mt-1.5 flex items-center gap-1 text-[0.78rem] text-danger-text"><AlertCircle size={13} />{rErrors[q.id]}</p>}
              </div>
            ))}
            {rError && <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{t(rError)}</p></div>}
            <div className={ui.formFooter}>
              <button type="button" className={cn(ui.btnGhost, ui.formFooterBtn)} onClick={() => setROpen(false)}>{t('Thôi')}</button>
              <button type="button" className={cn(ui.btnPrimary, ui.formFooterBtn)} disabled={rBusy} onClick={submitReport}>
                {rBusy && <Loader2 size={15} className="animate-spin" />}{t('Nộp bài')}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );

  const statusBox = reg && reg.status !== 'cancelled' && !editing && (
    <section id="sk-status" className={cn(ui.card, JUMP_MT)}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}><CheckCircle2 size={16} className="text-slate-500" />{t('Đăng ký của sinh viên')}</h2>
        <span className={cn(badge.base, MY_STATUS_BADGE[reg.status])}>{t(reg.status_label)}</span>
      </div>
      <div className="space-y-4 px-5 py-4">
        {reg.status === 'pending' && <div className={cn(notice.base, notice.info)}><Hourglass className={noticeIcon.info} /><p>{t('Đã gửi {x}. Đang chờ Phòng CTSV xét duyệt', { x: hmdmy(reg.submitted_at).slice(0, 11) })}</p></div>}
        {reg.status === 'approved' && <div className={cn(notice.base, notice.success)}><CheckCircle2 className={noticeIcon.success} /><p>{t('Sinh viên được chọn tham gia sự kiện. Đề nghị có mặt đúng giờ tại địa điểm tổ chức.')}</p></div>}
        {reg.status === 'waitlist' && <div className={cn(notice.base, notice.warning)}><Info className={noticeIcon.warning} /><p>{data.auto_approve && !reg.review_note
          ? t('Sự kiện đã đủ số lượng — sinh viên nằm trong danh sách chờ, được chọn bổ sung tự động theo thứ tự gửi khi có người hủy.')
          : t('Sinh viên nằm trong danh sách chờ — được chọn bổ sung nếu còn chỗ.')}</p></div>}
        {reg.status === 'rejected' && <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} /><p>{t('Sinh viên không được chọn ở sự kiện này.')}</p></div>}
        {reg.review_note && <div className={cn(subtle, 'px-4 py-3 text-sm')}><p className="mb-0.5 text-[0.75rem] font-medium text-muted">{t('Ghi chú của Phòng Công tác Sinh viên')}</p><p className="whitespace-pre-line text-ink">{reg.review_note}</p></div>}
        {creq?.state === 'pending' && (
          <div className={cn(notice.base, notice.warning)}><Hourglass className={noticeIcon.warning} /><div>
            <p>{t('Đã gửi yêu cầu hủy {at} — đang chờ Phòng CTSV xét. Trước khi được chấp thuận, sinh viên vẫn trong danh sách tham gia.', { at: hmdmy(creq.at) })}</p>
            <p className="mt-1 text-[0.8rem]">{t('Lý do: {reason}', { reason: creq.reason })}</p>
            <button type="button" disabled={busy} onClick={withdrawCancel} className="mt-1.5 text-[0.8rem] font-medium underline underline-offset-2">{t('Rút yêu cầu')}</button>
          </div></div>
        )}
        {creq?.state === 'rejected' && (
          <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} /><div>
            <p>{t('Phòng CTSV không chấp thuận yêu cầu hủy — đăng ký giữ nguyên.')}</p>
            {creq.note && <p className="mt-1 text-[0.8rem]">{t('Ghi chú: {note}', { note: creq.note })}</p>}
          </div></div>
        )}
        {cOpen && reg.can_request_cancel && (
          <div className="rounded-lg border border-line px-4 py-3">
            <p className="text-[0.88rem] font-semibold text-ink">{t('Yêu cầu hủy đăng ký')}</p>
            <p className="mb-2 mt-0.5 text-[0.8rem] text-muted">{t('Đã hết thời gian đăng ký nên không tự hủy được. Phòng Công tác Sinh viên sẽ xét yêu cầu và cập nhật kết quả tại đây.')}</p>
            <textarea className={cn(ui.input, 'h-auto min-h-[5rem] py-2', cError && 'border-danger-text')} maxLength={500} value={cReason}
              placeholder={t('Lý do hủy (bắt buộc)')} onChange={(e) => { setCReason(e.target.value); setCError(null); }} />
            {cError && <p className="mt-1 text-[0.78rem] text-danger-text">{t(cError)}</p>}
            <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className={ui.btnGhost} onClick={() => { setCOpen(false); setCError(null); }}>{t('Thôi')}</button>
              <button type="button" disabled={busy} onClick={requestCancel} className={ui.btnPrimary}>{busy && <Loader2 size={15} className="animate-spin" />}{t('Gửi yêu cầu')}</button>
            </div>
          </div>
        )}
        <div>
          {data.form.profile.map((p) => (
            <div key={p.key} className={ui.dtRow}><span className={ui.dtLabel}>{t(p.label)}</span>
              <span className={ui.dtValue}>{(reg.answers.profile as Record<string, string> | undefined)?.[p.key] ?? p.value ?? '—'}</span></div>
          ))}
          {sectionPath(sections, questions, reg.answers).map((sid) => {
            const s = sections.find((x) => x.id === sid)!;
            return (
              <Fragment key={sid}>
                {multi && qsOf(sid).length > 0 && <p className="mb-1 mt-4 text-[0.78rem] font-semibold text-primary-text">{s.title || t('Phần {sid}', { sid: secNo(sid) })}</p>}
                {qsOf(sid).map((q) => {
                  const text = answerText(q, reg.answers, t);
                  return (
                    <div key={q.id} className={ui.dtRow}><span className={ui.dtLabel}>{q.title}</span>
                      <span className={cn(ui.dtValue, 'whitespace-pre-line', !text && 'font-normal italic text-slate-400')}>{text || t('Không trả lời')}</span></div>
                  );
                })}
              </Fragment>
            );
          })}
        </div>
        {(reg.can_edit || reg.can_cancel || (reg.can_request_cancel && !cOpen)) && (
          <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
            {reg.can_cancel && <button type="button" disabled={busy} onClick={cancel} className={cn(ui.btnGhost, 'text-danger-text hover:text-danger-text')}>{t('Hủy đăng ký')}</button>}
            {reg.can_request_cancel && !cOpen && <button type="button" disabled={busy} onClick={() => { setCOpen(true); setFlash(null); }} className={cn(ui.btnGhost, 'text-danger-text hover:text-danger-text')}>{t('Yêu cầu hủy đăng ký')}</button>}
            {reg.can_edit && <button type="button" disabled={busy} onClick={() => { setEditing(true); setFlash(null); setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth' }), 50); }} className={ui.btnSecondary}><Pencil size={14} />{t('Sửa đăng ký')}</button>}
          </div>
        )}
      </div>
    </section>
  );

  const form = showForm && (
    <section id="sk-form" className={cn(ui.card, JUMP_MT)} ref={formRef}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}><FileText size={16} className="text-slate-500" />{editing ? t('Sửa đăng ký') : t('Đăng ký tham gia')}</h2>
        {data.registration_closes_at && <span className="text-[0.78rem] text-muted">{t('Hạn {registrationClosesAt}', { registrationClosesAt: hmdmy(data.registration_closes_at) })}</span>}
      </div>
      {multi && (
        <div className="border-b border-line px-5 pb-3 pt-3">
          <div className="mb-1.5 flex items-center justify-between text-[0.75rem] text-muted">
            <span>{t('Phần {page} / {count}', { page: page + 1, count: path.length })}</span>
            <span>{Math.round(((page + 1) * 100) / path.length)}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${((page + 1) * 100) / path.length}%` }} />
          </div>
        </div>
      )}
      <div className="space-y-5 px-5 py-5">
        {multi && (curSection.title || curSection.description) && (
          <div className="rounded-lg border border-line border-t-[3px] border-t-primary px-4 py-3">
            {curSection.title && <p className="text-[0.95rem] font-semibold text-ink">{curSection.title}</p>}
            {curSection.description && <p className="mt-1 whitespace-pre-line text-[0.82rem] text-muted">{curSection.description}</p>}
          </div>
        )}
        {page === 0 && <div>
          <p className="mb-2 text-[0.82rem] font-semibold text-ink">{t('Thông tin sinh viên')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {data.form.profile.map((p) => (
              <div key={p.key} id={`f-profile.${p.key}`} className="min-w-0">
                <label className={ui.fieldLabel}>{t(p.label)}{p.editable && <span className="ml-0.5 text-danger-text">*</span>}</label>
                {p.editable ? (
                  <>
                    <input className={cn(ui.input, errors[`profile.${p.key}`] && 'border-danger-text')} value={profile[p.key] ?? ''}
                      inputMode={p.key === 'phone' ? 'tel' : 'email'} onChange={(e) => { setProfile((s) => ({ ...s, [p.key]: e.target.value })); setErrors((x) => ({ ...x, [`profile.${p.key}`]: '' })); }} />
                    {errors[`profile.${p.key}`] && <p className="mt-1 text-[0.78rem] text-danger-text">{t(errors[`profile.${p.key}`])}</p>}
                  </>
                ) : (
                  <div className={cn(subtle, 'flex h-10 items-center gap-2 px-3 text-sm text-ink')}>
                    <Lock size={12} className="shrink-0 text-slate-400" /><span className="truncate">{p.value || '—'}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
          <p className="mt-2 text-[0.75rem] text-muted">{t('Lấy từ hồ sơ sinh viên. Thông tin sai lệch: cập nhật ở mục Thông tin cá nhân.')}</p>
        </div>}

        {qsOf(curSection.id).map((q, i) => (
          <div key={q.id} id={`f-${q.id}`} className={cn(page === 0 || i > 0 ? 'border-t border-line2 pt-5' : '')}>
            <p className="mb-1.5 text-[0.9rem] font-semibold text-ink">{numOf.get(q.id)}. {q.title}{q.required && <span className="ml-0.5 text-danger-text">*</span>}</p>
            {q.note && <p className="mb-2 whitespace-pre-line border-l-[3px] border-primary-line pl-3 text-[0.8rem] text-muted">{q.note}</p>}
            {q.note_image_url && <NoteImage path={q.note_image_url} />}
            {renderInput(q)}
            {errors[q.id] && <p className="mt-1.5 flex items-center gap-1 text-[0.78rem] text-danger-text"><AlertCircle size={13} />{t(errors[q.id])}</p>}
          </div>
        ))}

        {formError && <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{t(formError)}</p></div>}

        <div className={ui.formFooter}>
          {page > 0 && <button type="button" className={cn(ui.btnSecondary, ui.formFooterBtn, 'sm:mr-auto')} onClick={() => goTo(page - 1)}><ArrowLeft size={15} />{t('Quay lại')}</button>}
          {editing && <button type="button" className={cn(ui.btnGhost, ui.formFooterBtn)} onClick={() => { fillFrom(data); setEditing(false); }}>{t('Thôi')}</button>}
          {isLast ? (
            <button type="button" className={cn(ui.btnPrimary, ui.formFooterBtn)} disabled={busy} onClick={submit}>
              {busy && <Loader2 size={15} className="animate-spin" />}{editing ? t('Lưu thay đổi') : t('Gửi đăng ký')}
            </button>
          ) : (
            <button type="button" className={cn(ui.btnPrimary, ui.formFooterBtn)} onClick={nextPage}>{t('Tiếp')}<ArrowRight size={15} /></button>
          )}
        </div>
      </div>
    </section>
  );

  const closedNotice = !showForm && !(reg && reg.status !== 'cancelled') && (
    <div className={cn(notice.base, notice.neutral)}>
      <Clock className={noticeIcon.neutral} />
      <p>{!data.eligible ? t('Sinh viên không còn thuộc đối tượng được đăng ký sự kiện này.')
        : state === 'upcoming' ? t('Mở nhận đăng ký lúc {registrationOpensAt}.', { registrationOpensAt: hmdmy(data.registration_opens_at) })
          : t('Sự kiện đã hết thời gian nhận đăng ký.')}</p>
    </div>
  );

  // Đã có đăng ký ⇒ việc cần làm (tiến độ, điểm danh, bài thu hoạch, minh chứng, đăng ký) lên trước; ảnh bìa + mô tả
  // (đã đọc lúc đăng ký) xuống sau, có tiêu đề riêng cho dễ nhận ra.
  const registered = !!reg && reg.status !== 'cancelled';
  const proof = comp?.proof;
  // Nút trong khung tóm tắt — đi thẳng tới việc cần làm lúc này (điện thoại: khung tóm tắt ở đầu trang).
  const jump = editing ? null
    : showForm ? { to: 'sk-form', label: t('Đăng ký tham gia') }
    : proof?.can_submit ? { to: 'sk-proof', label: !proof.submission ? t('Nộp minh chứng')
      : proof.submission.state === 'rejected' ? t('Nộp lại minh chứng') : t('Xem minh chứng') }
    : rep?.can_submit ? { to: 'sk-report', label: sub?.state === 'revise' ? t('Sửa và nộp lại') : t('Làm bài thu hoạch') }
    : registered ? { to: 'sk-status', label: t('Xem đăng ký của tôi') }
    : null;
  const about = (
    <>
      {data.cover_url && <Cover path={data.cover_url} className="aspect-video w-full rounded-lg border border-line" />}
      {data.description && (
        <section className={ui.card}>
          {registered && <div className={ui.cardHeader}><h2 className={ui.sectionTitle}><Info size={16} className="text-slate-500" />{t('Thông tin sự kiện')}</h2></div>}
          <div className="px-5 py-4"><LongContent html={data.description} className={RICH} /></div>
        </section>
      )}
    </>
  );

  return (
    <div className="space-y-4">
      <Link href="/dashboard/su-kien" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} />{t('Sự kiện phòng CTSV')}</Link>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold leading-snug text-ink">{data.title}</h1>
        {reg && reg.status !== 'cancelled'
          ? <span className={cn(badge.base, MY_STATUS_BADGE[reg.status], 'mt-1')}>{t(reg.status_label)}</span>
          : state === 'open' && !data.ended && <span className={cn(badge.base, badge.success, 'mt-1')}>{t('Đang nhận đăng ký')}</span>}
      </div>

      {flash && <div className={cn(notice.base, notice.success)}><CheckCircle2 className={noticeIcon.success} /><p>{t(flash)}</p></div>}

      {/* Được chọn + còn phải quét ⇒ mã QR lên đầu trang (mở là đưa staff quét ngay, không phải cuộn). */}
      {qrFirst && attendanceBox}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* Điện thoại: cột tóm tắt lên trước. */}
        <aside className="space-y-4 lg:order-2">
          <section className={ui.card}>
            <div className="space-y-3.5 px-5 py-4 text-sm">
              <div className="flex gap-3"><CalendarDays size={16} className="mt-0.5 shrink-0 text-slate-400" />
                <div><p className="text-[0.75rem] text-muted">{t('Thời gian')}</p><p className="font-medium text-ink">{eventRange(data)}</p>
                  <p className="text-[0.78rem] text-muted">{t('{dayCount} ngày', { dayCount: data.day_count })}</p></div></div>
              {data.location && <div className="flex gap-3"><MapPin size={16} className="mt-0.5 shrink-0 text-slate-400" />
                <div><p className="text-[0.75rem] text-muted">{t('Địa điểm')}</p><p className="font-medium text-ink">{data.location}</p></div></div>}
              <div className="flex gap-3"><Clock size={16} className="mt-0.5 shrink-0 text-slate-400" />
                <div><p className="text-[0.75rem] text-muted">{t('Nhận đăng ký')}</p>
                  <p className="font-medium text-ink">{hmdmy(data.registration_opens_at)} – {hmdmy(data.registration_closes_at)}</p>
                  {state === 'open' && <p className="text-[0.78rem] text-[#b45309]">{timeLeft(data.registration_closes_at, t)}</p>}</div></div>
              <div className="flex gap-3"><CheckCircle2 size={16} className="mt-0.5 shrink-0 text-slate-400" />
                <div><p className="text-[0.75rem] text-muted">{t('Xét duyệt')}</p>
                  <p className="font-medium text-ink">{data.auto_approve ? t('Tự động — gửi là được chọn') : t('Phòng CTSV xét duyệt')}</p>
                  {data.auto_approve && <p className="text-[0.78rem] text-muted">{data.capacity ? t('Theo thứ tự gửi đến khi đủ số lượng; sau đó vào danh sách chờ.') : t('Không giới hạn số lượng.')}</p>}</div></div>
            </div>
            {jump && (
              <div className="border-t border-line px-5 py-4">
                <button type="button" className={cn(ui.btnPrimary, 'w-full')}
                  onClick={() => document.getElementById(jump.to)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                  {jump.label}<ArrowDown size={15} />
                </button>
              </div>
            )}
          </section>
        </aside>

        <div className="min-w-0 space-y-4 lg:order-1">
          {!registered && about}
          {progressBox}
          {!qrFirst && attendanceBox}
          {reportBox}
          {proof && !editing && <div id="sk-proof" className={JUMP_MT}><ProofBox eventId={eventId} proof={proof}
            onSaved={(d, message) => { setData(d); setFlash(message); window.scrollTo({ top: 0, behavior: 'smooth' }); }} /></div>}
          {statusBox}
          {reg?.status === 'cancelled' && !showForm && (
            <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} /><p>{reg.cancel_request?.state === 'approved'
              ? t('Phòng Công tác Sinh viên đã chấp thuận yêu cầu hủy đăng ký{x}.', { x: reg.cancel_request.decided_at ? ` (${hmdmy(reg.cancel_request.decided_at)})` : '' })
              : reg.cancelled_by_staff
              ? t('Phòng Công tác Sinh viên đã hủy đăng ký của sinh viên.{x}', { x: reg.review_note ? t(' Lý do: {reviewNote}', { reviewNote: reg.review_note }) : '' })
              : t('Sinh viên đã hủy đăng ký sự kiện này.')}</p></div>
          )}
          {reg?.status === 'cancelled' && showForm && (
            <div className={cn(notice.base, notice.info)}><Info className={noticeIcon.info} /><p>{reg.cancelled_by_staff
              ? t('Phòng Công tác Sinh viên đã hủy đăng ký trước của sinh viên{x}. Gửi lại form dưới đây nếu muốn đăng ký lại.', { x: reg.review_note ? t(' (lý do: {reviewNote})', { reviewNote: reg.review_note }) : '' })
              : t('Đăng ký trước đã hủy. Gửi lại form dưới đây để đăng ký lại.')}</p></div>
          )}
          {form}
          {closedNotice}
          {registered && about}
        </div>
      </div>
    </div>
  );
}
