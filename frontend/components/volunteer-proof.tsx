'use client';

/**
 * Ảnh minh chứng hoàn thành sự kiện phòng CTSV (chốt 23/12/2026).
 * - Staff đặt ở Dashboard: Nội dung (hiện ngay tại khung tải ảnh), Nhắc nhở minh chứng (popup MỖI lần SV bấm "Chọn ảnh";
 *   bấm "Đã đọc, chọn ảnh" mới mở hộp chọn file), giờ mở / đóng, giới hạn số ảnh.
 * - Trong giờ: còn Chờ duyệt thì thay ảnh được; bị từ chối (lý do + email) thì nộp lại; Đạt là khoá. Hết giờ ⇒ đóng hẳn.
 * Luật ở backend core/volunteer_form.py (proof_*) + core/volunteer_events.py (submit_proof).
 */

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, AlertTriangle, Hourglass, ImagePlus, Images, Loader2, Lock, Upload, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { badge, notice, noticeIcon, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { hmdmy, useBlobUrl } from '@/components/volunteer';
import type { VolunteerEventDetail, VolunteerProof } from '@/lib/types';

const STATE_BADGE: Record<string, string> = { submitted: badge.warning, rejected: badge.danger, passed: badge.success };

function fmtSize(n: number) {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

function SavedThumb({ url, name, onRemove }: { url: string | null; name: string; onRemove?: () => void }) {
  const src = useBlobUrl(url);
  return <Thumb src={src} name={name} onRemove={onRemove} />;
}

function NewThumb({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setSrc(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return <Thumb src={src} name={file.name} onRemove={onRemove} fresh />;
}

/** Ô ảnh vuông — bấm xem ảnh lớn; ✕ bỏ ảnh; ảnh vừa chọn (chưa nộp) có nhãn "Mới". */
function Thumb({ src, name, onRemove, fresh }: { src: string | null; name: string; onRemove?: () => void; fresh?: boolean }) {
  const t = useT();
  return (
    <div className={cn('relative aspect-square overflow-hidden rounded-lg border bg-slate-50', fresh ? 'border-primary' : 'border-line')}>
      {src
        ? <a href={src} target="_blank" rel="noreferrer" title={name}><img src={src} alt={name} className="h-full w-full object-cover" /></a>
        : <div className="h-full w-full animate-pulse bg-slate-100" />}
      {fresh && <span className="absolute bottom-1 left-1 rounded bg-primary px-1.5 py-0.5 text-[0.65rem] font-semibold text-white">{t('Mới')}</span>}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={t('Bỏ ảnh {name}', { name })}
          className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-white/95 text-slate-600 shadow hover:text-danger-text">
          <X size={16} />
        </button>
      )}
    </div>
  );
}

/** Popup nhắc nhở — Esc / nút đóng / bấm nền = thôi; "Đã đọc, chọn ảnh" mới mở hộp chọn file. */
function NoteModal({ note, onContinue, onClose }: { note: string; onContinue: () => void; onClose: () => void }) {
  const t = useT();
  const okRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
    document.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', onKey); };
  }, []);
  return createPortal(
    <div role="alertdialog" aria-modal="true" aria-labelledby="proof-note-title"
      className="fixed inset-0 z-[110] flex items-end justify-center bg-black/50 sm:items-center sm:p-6" onClick={onClose}>
      <div className="flex max-h-[calc(100dvh-1rem)] w-full min-w-0 flex-col overflow-hidden rounded-t-xl border border-warning-line bg-white text-left shadow-card sm:max-w-lg sm:rounded-lg"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-start gap-3 border-b border-warning-line bg-warning-soft px-4 py-3 text-warning-text">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium uppercase tracking-wide opacity-80">{t('Trước khi tải ảnh')}</p>
            <h2 id="proof-note-title" className="font-semibold leading-snug">{t('Nhắc nhở minh chứng')}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label={t('Đóng')} className="-mr-1 rounded-md p-1 hover:bg-white/60"><X size={18} /></button>
        </div>
        <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain p-4">
          <p className="whitespace-pre-line text-sm leading-6 text-slate-700">{note}</p>
        </div>
        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-line px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className={cn(ui.btnGhost, 'w-full sm:w-auto')}>{t('Thôi')}</button>
          <button ref={okRef} type="button" onClick={onContinue} className={cn(ui.btnPrimary, 'w-full sm:w-auto')}>
            <ImagePlus size={15} />{t('Đã đọc, chọn ảnh')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ProofBox({ eventId, proof, onSaved }: {
  eventId: number; proof: VolunteerProof; onSaved: (d: VolunteerEventDetail, message: string) => void;
}) {
  const t = useT();
  const sub = proof.submission;
  const saved = sub?.files ?? [];
  const editable = proof.can_submit;
  const [keep, setKeep] = useState<number[]>(saved.map((f) => f.idx));
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Lần nộp mới (hoặc staff vừa duyệt) ⇒ làm mới khung theo bài đã lưu.
  const stamp = `${sub?.submitted_at ?? ''}|${sub?.state ?? ''}`;
  useEffect(() => { setKeep((sub?.files ?? []).map((f) => f.idx)); setFiles([]); setError(null); }, [stamp]); // eslint-disable-line react-hooks/exhaustive-deps

  const count = keep.length + files.length;
  const room = proof.max_files - count;
  const dirty = files.length > 0 || keep.length !== saved.length;

  function choose() {
    if (room <= 0) return;
    if (proof.reminder.trim()) setModal(true);
    else inputRef.current?.click();
  }
  function picked(list: FileList | null) {
    if (!list?.length) return;
    const all = Array.from(list);
    const bad = all.find((f) => !f.type.startsWith('image/') && !/\.(heic|heif)$/i.test(f.name));
    if (bad) { setError(t('{name}: chỉ nhận ảnh.', { name: bad.name })); return; }
    const big = all.find((f) => f.size > proof.max_file_bytes);
    if (big) { setError(t('{name}: mỗi ảnh tối đa {maxFileBytes}.', { name: big.name, maxFileBytes: fmtSize(proof.max_file_bytes) })); return; }
    if (all.length > room) { setError(t('Chỉ còn chọn được {room} ảnh (tối đa {maxFiles}).', { room, maxFiles: proof.max_files })); return; }
    setFiles((s) => [...s, ...all]); setError(null);
  }
  function reset() { setKeep(saved.map((f) => f.idx)); setFiles([]); setError(null); }
  async function submit() {
    if (!count) { setError(t('Chọn ít nhất một ảnh minh chứng.')); return; }
    const fd = new FormData();
    fd.set('keep', JSON.stringify(keep));
    files.forEach((f) => fd.append('file', f));
    setBusy(true); setError(null);
    try {
      const d = await api.volunteer.proof(eventId, fd);
      onSaved(d, sub ? t('Đã nộp lại ảnh minh chứng.') : t('Đã nộp ảnh minh chứng.'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Không nộp được. Kiểm tra kết nối rồi thử lại.'));
    } finally { setBusy(false); }
  }

  // Một dòng trạng thái ngắn (nhãn trạng thái đã ở góc khung): lý do từ chối · giờ nộp · vì sao đang khoá.
  const status = sub?.state === 'rejected'
    ? { tone: 'error' as const, icon: AlertCircle, text: <><span className="font-medium">{t('Lý do từ chối:')} </span>{sub.note}</> }
    : sub?.state === 'submitted'
      ? { tone: 'info' as const, icon: Hourglass, text: <>{t('Đã nộp {submittedAt}.', { submittedAt: hmdmy(sub.submitted_at) })}</> }
      : !editable && sub?.state !== 'passed' && proof.blocker
          ? { tone: 'neutral' as const, icon: Lock, text: <>{t(proof.blocker)}{proof.opens_at && proof.blocker.includes('Chưa tới') ? t(' Mở lúc {opensAt}.', { opensAt: hmdmy(proof.opens_at) }) : ''}</> }
          : null;

  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}><Images size={16} className="text-slate-500" />{t('Ảnh minh chứng')}</h2>
        {sub && <span className={cn(badge.base, STATE_BADGE[sub.state] ?? badge.neutral)}>{t(sub.state_label)}</span>}
      </div>
      <div className="space-y-3 px-5 py-4">
        {proof.content && <p className="whitespace-pre-line text-[0.88rem] leading-relaxed text-ink">{proof.content}</p>}
        {status && (
          <div className={cn(notice.base, notice[status.tone])}><status.icon className={noticeIcon[status.tone]} /><p>{status.text}</p></div>
        )}
        {(count > 0 || editable) && (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {saved.filter((f) => keep.includes(f.idx)).map((f) => (
              <SavedThumb key={`k${f.idx}`} url={f.url} name={f.name}
                onRemove={editable ? () => setKeep((s) => s.filter((i) => i !== f.idx)) : undefined} />
            ))}
            {files.map((f, i) => <NewThumb key={`n${i}-${f.name}`} file={f} onRemove={() => setFiles((s) => s.filter((_, j) => j !== i))} />)}
            {editable && room > 0 && (
              <button type="button" onClick={choose}
                className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-line text-muted hover:border-primary hover:text-primary-text">
                <ImagePlus size={22} /><span className="text-[0.8rem] font-medium">{t('Thêm ảnh')}</span>
              </button>
            )}
          </div>
        )}
        {editable && (
          <p className="text-[0.78rem] text-muted">
            {t('{count}/{maxFiles} ảnh · mỗi ảnh tối đa {maxFileBytes}', { count, maxFiles: proof.max_files, maxFileBytes: fmtSize(proof.max_file_bytes) })}{proof.closes_at ? t(' · hạn nộp {closesAt}', { closesAt: hmdmy(proof.closes_at) }) : ''}
          </p>
        )}
        <input ref={inputRef} type="file" accept="image/*,.heic,.heif" multiple className="hidden"
          onChange={(e) => { picked(e.target.files); e.target.value = ''; }} />
        {error && <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{t(error)}</p></div>}
        {editable && dirty && (
          <div className="flex flex-col-reverse gap-2 border-t border-line pt-3 sm:flex-row sm:justify-end">
            {sub && <button type="button" className={ui.btnGhost} onClick={reset} disabled={busy}>{t('Hoàn tác')}</button>}
            <button type="button" className={cn(ui.btnPrimary, 'w-full sm:w-auto')} disabled={busy || !count} onClick={submit}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
              {!sub ? t('Nộp minh chứng') : sub.state === 'rejected' ? t('Nộp lại') : t('Lưu ảnh mới')}
            </button>
          </div>
        )}
      </div>
      {modal && <NoteModal note={proof.reminder} onClose={() => setModal(false)}
        onContinue={() => { setModal(false); inputRef.current?.click(); }} />}
    </section>
  );
}
