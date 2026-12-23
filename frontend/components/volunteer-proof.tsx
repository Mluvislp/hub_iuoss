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
import { AlertCircle, AlertTriangle, CheckCircle2, Hourglass, ImagePlus, Images, Loader2, Lock, Upload, X } from 'lucide-react';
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

function Thumb({ src, name, onRemove, fresh }: { src: string | null; name: string; onRemove?: () => void; fresh?: boolean }) {
  return (
    <div className={cn('relative overflow-hidden rounded-lg border bg-slate-50', fresh ? 'border-primary-line' : 'border-line')}>
      {src
        ? <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={name} className="h-32 w-full object-contain" /></a>
        : <div className="h-32 w-full animate-pulse bg-slate-100" />}
      <p className="truncate border-t border-line px-2 py-1 text-[0.72rem] text-muted">{fresh ? 'Mới · ' : ''}{name}</p>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Bỏ ảnh ${name}`}
          className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-slate-600 shadow hover:text-danger-text">
          <X size={15} />
        </button>
      )}
    </div>
  );
}

/** Popup nhắc nhở — Esc / nút đóng / bấm nền = thôi; "Đã đọc, chọn ảnh" mới mở hộp chọn file. */
function NoteModal({ note, onContinue, onClose }: { note: string; onContinue: () => void; onClose: () => void }) {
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
            <p className="text-xs font-medium uppercase tracking-wide opacity-80">Trước khi tải ảnh</p>
            <h2 id="proof-note-title" className="font-semibold leading-snug">Nhắc nhở minh chứng</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng" className="-mr-1 rounded-md p-1 hover:bg-white/60"><X size={18} /></button>
        </div>
        <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain p-4">
          <p className="whitespace-pre-line text-sm leading-6 text-slate-700">{note}</p>
          <p className="mt-3 text-[0.8rem] text-muted">Ảnh không đúng yêu cầu sẽ bị từ chối và phải nộp lại trước khi hết hạn.</p>
        </div>
        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-line px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className={cn(ui.btnGhost, 'w-full sm:w-auto')}>Thôi</button>
          <button ref={okRef} type="button" onClick={onContinue} className={cn(ui.btnPrimary, 'w-full sm:w-auto')}>
            <ImagePlus size={15} />Đã đọc, chọn ảnh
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
  const sub = proof.submission;
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState<number[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const saved = sub?.files ?? [];
  const room = proof.max_files - keep.length - files.length;

  function start() {
    setKeep(sub?.state === 'rejected' ? [] : saved.map((f) => f.idx));   // bị từ chối: bắt đầu lại, ảnh cũ chọn giữ nếu muốn
    setFiles([]); setError(null); setOpen(true);
  }
  function choose() {
    if (room <= 0) { setError(`Tối đa ${proof.max_files} ảnh — bỏ bớt ảnh trước khi thêm.`); return; }
    if (proof.reminder.trim()) setModal(true);
    else inputRef.current?.click();
  }
  function picked(list: FileList | null) {
    if (!list?.length) return;
    const all = Array.from(list);
    const bad = all.find((f) => !f.type.startsWith('image/') && !/\.(heic|heif)$/i.test(f.name));
    if (bad) { setError(`${bad.name}: chỉ nhận ảnh.`); return; }
    const big = all.find((f) => f.size > proof.max_file_bytes);
    if (big) { setError(`${big.name}: mỗi ảnh tối đa ${fmtSize(proof.max_file_bytes)}.`); return; }
    if (all.length > room) { setError(`Tối đa ${proof.max_files} ảnh.`); return; }
    setFiles((s) => [...s, ...all]); setError(null);
  }
  async function submit() {
    if (!keep.length && !files.length) { setError('Chọn ít nhất một ảnh minh chứng.'); return; }
    const fd = new FormData();
    fd.set('keep', JSON.stringify(keep));
    files.forEach((f) => fd.append('file', f));
    setBusy(true); setError(null);
    try {
      const d = await api.volunteer.proof(eventId, fd);
      setOpen(false);
      onSaved(d, sub ? 'Đã nộp lại ảnh minh chứng.' : 'Đã nộp ảnh minh chứng.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không nộp được. Kiểm tra kết nối rồi thử lại.');
    } finally { setBusy(false); }
  }

  const windowText = proof.opens_at && proof.closes_at ? `Nộp từ ${hmdmy(proof.opens_at)} đến ${hmdmy(proof.closes_at)}` : '';

  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}><Images size={16} className="text-slate-500" />Ảnh minh chứng</h2>
        {sub && <span className={cn(badge.base, STATE_BADGE[sub.state] ?? badge.neutral)}>{sub.state_label}</span>}
      </div>
      <div className="space-y-4 px-5 py-4">
        {proof.content && <p className="whitespace-pre-line border-l-[3px] border-primary-line pl-3 text-[0.85rem] text-ink">{proof.content}</p>}
        <p className="text-[0.8rem] text-muted">
          {windowText}{windowText ? ' · ' : ''}tối đa {proof.max_files} ảnh, mỗi ảnh tối đa {fmtSize(proof.max_file_bytes)}
        </p>
        {sub?.state === 'rejected' && (
          <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><div>
            <p><span className="font-medium">Minh chứng bị từ chối: </span>{sub.note}</p>
            {proof.can_submit && <p className="mt-1 text-[0.8rem]">Nộp lại ảnh đúng yêu cầu{proof.closes_at ? ` trước ${hmdmy(proof.closes_at)}` : ''}.</p>}
          </div></div>
        )}
        {sub?.state === 'submitted' && (
          <div className={cn(notice.base, notice.info)}><Hourglass className={noticeIcon.info} />
            <p>Đã nộp lúc {hmdmy(sub.submitted_at)}. Phòng CTSV đang duyệt{proof.can_submit ? ' — trước khi được duyệt vẫn thay ảnh được.' : '.'}</p></div>
        )}
        {sub?.state === 'passed' && (
          <div className={cn(notice.base, notice.success)}><CheckCircle2 className={noticeIcon.success} /><p>Minh chứng đã được duyệt.</p></div>
        )}
        {sub && !open && saved.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {saved.map((f) => <SavedThumb key={f.idx} url={f.url} name={f.name} />)}
          </div>
        )}
        {!open && proof.can_submit && (
          <button type="button" className={cn(ui.btnPrimary, 'w-full sm:w-auto')} onClick={start}>
            <Upload size={14} />{!sub ? 'Nộp ảnh minh chứng' : sub.state === 'rejected' ? 'Nộp lại minh chứng' : 'Thay ảnh'}
          </button>
        )}
        {!open && !proof.can_submit && proof.blocker && sub?.state !== 'passed' && (
          <div className={cn(notice.base, notice.neutral)}><Lock className={noticeIcon.neutral} />
            <p>{proof.blocker}{proof.opens_at && proof.blocker.includes('Chưa tới') ? ` Mở lúc ${hmdmy(proof.opens_at)}.` : ''}</p></div>
        )}
        {open && (
          <div className="space-y-3">
            {(keep.length > 0 || files.length > 0) && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {saved.filter((f) => keep.includes(f.idx)).map((f) => (
                  <SavedThumb key={`k${f.idx}`} url={f.url} name={f.name} onRemove={() => setKeep((s) => s.filter((i) => i !== f.idx))} />
                ))}
                {files.map((f, i) => <NewThumb key={`n${i}-${f.name}`} file={f} onRemove={() => setFiles((s) => s.filter((_, j) => j !== i))} />)}
              </div>
            )}
            {sub?.state === 'rejected' && saved.some((f) => !keep.includes(f.idx)) && (
              <p className="text-[0.78rem] text-muted">Ảnh đã nộp lần trước:{' '}
                {saved.filter((f) => !keep.includes(f.idx)).map((f) => (
                  <button key={f.idx} type="button" className="mr-2 underline underline-offset-2" onClick={() => setKeep((s) => [...s, f.idx])}>giữ {f.name}</button>
                ))}
              </p>
            )}
            <button type="button" onClick={choose} disabled={room <= 0}
              className="flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line px-4 py-5 text-sm text-muted hover:border-primary-line hover:text-ink disabled:opacity-50">
              <ImagePlus size={20} /><span className="font-medium">Chọn ảnh</span>
              <span className="text-[0.75rem]">Còn chọn được {Math.max(0, room)} ảnh</span>
            </button>
            <input ref={inputRef} type="file" accept="image/*,.heic,.heif" multiple className="hidden"
              onChange={(e) => { picked(e.target.files); e.target.value = ''; }} />
            {error && <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{error}</p></div>}
            <div className={ui.formFooter}>
              <button type="button" className={cn(ui.btnGhost, ui.formFooterBtn)} onClick={() => setOpen(false)}>Thôi</button>
              <button type="button" className={cn(ui.btnPrimary, ui.formFooterBtn)} disabled={busy} onClick={submit}>
                {busy && <Loader2 size={15} className="animate-spin" />}{sub ? 'Nộp lại' : 'Nộp minh chứng'}
              </button>
            </div>
          </div>
        )}
      </div>
      {modal && <NoteModal note={proof.reminder} onClose={() => setModal(false)}
        onContinue={() => { setModal(false); inputRef.current?.click(); }} />}
    </section>
  );
}
