'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'react-qr-code';
import { AlertCircle, Check, CheckCircle2, Copy, Eye, FileText, Loader2, Plus, ReceiptText, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { buildVietQrPayload } from '@/lib/vietqr';
import {
  GradError, checkReceipt, deadlineText, formatMB, gradApi, type GradDeposit, type GradMember, type ReceiptSlot,
} from '@/lib/graduation';
import { g } from './styles';

// Tiền thế chân lễ phục: chuyển khoản vào tài khoản Phòng KHTC (số tiền theo nhóm, nội dung theo cú pháp KHTC —
// máy chủ tính, core/graduation.py::deposit_payload) rồi tải minh chứng. Bắt buộc khi đăng ký mới; người đã đăng
// ký trước khi có mục này nộp bổ sung ở DepositCard.

const dt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';

function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch { /* trình duyệt chặn clipboard — bôi đen chép tay */ }
      }}
      className="inline-flex items-center gap-1 text-xs font-medium text-[#a07d1c] hover:underline"
    >
      {done ? <><Check size={12} /> {t('Đã chép')}</> : <><Copy size={12} /> {t('Chép')}</>}
    </button>
  );
}

/** QR VietQR + thông tin chuyển khoản. Quá hạn ⇒ không hiện (máy chủ cũng không gửi thông tin). */
export function DepositInfo({ deposit }: { deposit: GradDeposit }) {
  const t = useT();
  const qr = useMemo(() => deposit.amount && deposit.bank_bin && deposit.account_number && !deposit.overdue
    ? buildVietQrPayload({ bin: deposit.bank_bin, accountNumber: deposit.account_number, amount: deposit.amount,
                           addInfo: deposit.reference ?? '' })
    : null, [deposit]);

  if (deposit.overdue) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
        {t('Đã hết hạn đóng tiền thế chân lễ phục ({deadline}).', { deadline: deadlineText(deposit.deadline, t) })}
      </div>
    );
  }
  if (!deposit.amount || !deposit.account_number) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900">
        {t('Chưa có mức tiền thế chân cho nhóm này — vui lòng liên hệ Phòng Công tác Sinh viên.')}
      </div>
    );
  }
  const rows: Array<[string, React.ReactNode, string?]> = [
    [t('Ngân hàng'), deposit.bank_name],
    [t('Số tài khoản'), <span key="a" className="font-mono tracking-wide">{deposit.account_number}</span>, deposit.account_number],
    [t('Chủ tài khoản'), deposit.account_name],
    [t('Nội dung'), <span key="r" className="break-words">{deposit.reference}</span>, deposit.reference ?? undefined],
  ];
  return (
    <div className="flex flex-col items-center gap-5 rounded-xl border border-line bg-[#fbfcfe] p-4 sm:p-5 md:flex-row md:items-start">
      <div className="shrink-0 text-center">
        {qr ? (
          <div className="rounded-lg border border-line bg-white p-3">
            <QRCode value={qr} size={148} level="M" style={{ height: 148, width: 148 }} />
          </div>
        ) : null}
        <p className="mt-2 text-xs text-muted">{t('Quét bằng app ngân hàng bất kỳ')}</p>
      </div>
      <div className="w-full min-w-0 flex-1">
        <div className="text-xs font-medium uppercase tracking-wider text-slate-400">{t('Số tiền')}</div>
        <div className="font-display text-[1.9rem] font-semibold leading-tight text-[#0f2a5c]">{t('{amount} đ', { amount: t.number(deposit.amount) })}</div>
        <dl className="mt-3 space-y-1.5 text-sm">
          {rows.map(([k, v, copy]) => (
            <div key={k} className="flex flex-wrap gap-x-2">
              <dt className="w-28 shrink-0 text-muted">{k}</dt>
              <dd className="min-w-0 flex-1 font-semibold text-ink">
                {v} {copy && <span className="ml-1 whitespace-nowrap"><CopyButton text={copy} /></span>}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted">
          {deposit.deadline ? t('Hạn cuối: {deadline}. ', { deadline: deadlineText(deposit.deadline, t) }) : ''}{t('Mã QR đã gồm sẵn số tài khoản, số tiền và nội dung — giữ nguyên nội dung để Phòng KHTC đối chiếu.')}
        </p>
      </div>
    </div>
  );
}

/** Ô chọn file minh chứng (ảnh / PDF) — kiểm sớm ở trình duyệt, máy chủ kiểm lại. */
export function ReceiptPicker({ file, onFile, disabled, compact }: {
  file: File | null; onFile: (f: File | null) => void; disabled?: boolean; compact?: boolean;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [preview, setPreview] = useState('');
  const isPdf = !!file && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name));

  useEffect(() => {
    if (!file || isPdf) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, isPdf]);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    e.target.value = '';
    setError('');
    if (!f) return;
    setChecking(true);
    const problem = await checkReceipt(f);
    setChecking(false);
    if (problem) { setError(problem); onFile(null); return; }
    onFile(f);
  }

  return (
    <div className="space-y-2">
      <input ref={input} type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" className="hidden" onChange={pick} />
      {file ? (
        <div className="flex items-center gap-3.5 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt={t('Minh chứng xem trước')} className="h-16 w-12 shrink-0 rounded border border-white object-cover shadow-sm" />
          ) : (
            <span className="flex h-16 w-12 shrink-0 items-center justify-center rounded border border-emerald-200 bg-white text-emerald-600"><FileText size={20} /></span>
          )}
          <div className="min-w-0 flex-1 text-sm">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-700"><CheckCircle2 size={15} /> {t('Đã chọn minh chứng')}</div>
            <div className="truncate text-muted">{file.name} · {formatMB(file.size)}</div>
          </div>
          <button type="button" className={g.btnGhost} onClick={() => input.current?.click()} disabled={disabled}>
            <RefreshCw size={14} /> {t('Đổi')}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={disabled || checking}
          className={cn(
            'group w-full rounded-xl border-2 border-dashed border-slate-300 bg-[#fbfcfe] px-5 text-center transition-colors',
            'hover:border-[#d4a72c] hover:bg-[#fffbf0] disabled:opacity-60',
            'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#d4a72c]/25',
            compact ? 'py-5' : 'py-7',
          )}
        >
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[#ecd9a0] bg-[#fdf6e3] text-[#a07d1c]">
            {checking ? <Loader2 size={20} className="animate-spin" /> : <Upload size={20} />}
          </span>
          <div className="mt-3 font-semibold text-ink">{checking ? t('Đang kiểm tra…') : t('Bấm để chọn minh chứng chuyển khoản')}</div>
          <div className="mt-0.5 text-sm text-muted">{t('Ảnh chụp màn hình / biên lai · JPG, PNG hoặc PDF · tối đa 10 MB')}</div>
        </button>
      )}
      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-danger-text"><AlertCircle size={15} className="mt-0.5 shrink-0" />{t(error)}</p>
      )}
    </div>
  );
}

async function openReceipt(slot: ReceiptSlot = 1) {
  const tab = window.open('', '_blank');
  try {
    const url = URL.createObjectURL(await gradApi.receiptBlob(slot));
    if (tab) tab.location.href = url; else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    tab?.close();
  }
}

/** Sau khi đăng ký: thông tin chuyển khoản + trạng thái minh chứng, nộp / thay minh chứng. */
export function DepositCard({ member, onChange }: { member: GradMember; onChange: (m: GradMember) => void }) {
  const t = useT();
  const d = member.deposit;
  const [file, setFile] = useState<File | null>(null);
  // Ô đang tải lên: 1 = minh chứng chính (nộp / thay), 2 = bổ sung (thêm / thay); null = không mở ô chọn file.
  const [target, setTarget] = useState<ReceiptSlot | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showInfo, setShowInfo] = useState(!d.has_receipt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const slot: ReceiptSlot | null = d.can_upload ? (d.has_receipt ? target : 1) : null;

  function close() { setTarget(null); setFile(null); setError(''); }

  async function upload() {
    if (!file || !slot) { setError(t('Vui lòng chọn file minh chứng.')); return; }
    setBusy(true); setError('');
    try {
      onChange(await gradApi.replaceReceipt(file, slot));
      close(); setShowInfo(false);
    } catch (err) {
      setError(err instanceof GradError ? err.message : t('Không gửi được minh chứng. Vui lòng thử lại.'));
    } finally { setBusy(false); }
  }

  async function remove2() {
    setBusy(true); setError('');
    try { onChange(await gradApi.removeReceipt2()); setConfirmRemove(false); } catch (err) {
      setError(err instanceof GradError ? err.message : t('Không gỡ được minh chứng bổ sung.'));
    } finally { setBusy(false); }
  }
  return (
    <div className={cn(g.card, 'p-6', !d.has_receipt && 'border-amber-300')}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className={g.eyebrow}>{t('Tiền thế chân lễ phục')}</p>
          <h4 className="mt-1 font-semibold text-ink">{t('Chuyển khoản & minh chứng')}</h4>
        </div>
        {d.has_receipt ? (
          <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">{t('Đã nộp minh chứng')}</span>
        ) : (
          <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">{t('Chưa nộp minh chứng')}</span>
        )}
      </div>

      {!d.has_receipt && (
        <div className="mt-3 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900">
          <AlertCircle size={16} className="mt-0.5 shrink-0 text-amber-600" />
          <span>{d.overdue
            ? <>{t('Đã hết hạn đóng tiền thế chân và nộp minh chứng ({deadline}). Liên hệ Phòng Công tác Sinh viên.', { deadline: deadlineText(d.deadline, t) })}</>
            : <>{t.rich('Minh chứng đã chuyển khoản tiền thế chân là <b>bắt buộc</b>.', { b: (c) => <b>{c}</b> })} {d.can_upload
              ? t('Chuyển khoản theo thông tin dưới đây rồi tải minh chứng lên{x}.', { x: d.deadline ? t(' trước {deadline}', { deadline: deadlineText(d.deadline, t) }) : '' })
              : t('Liên hệ Phòng Công tác Sinh viên.')}</>}</span>
        </div>
      )}

      {d.has_receipt && (
        <div className="mt-4 divide-y divide-line2 rounded-xl border border-line bg-[#fbfcfe]">
          <div className="flex flex-wrap items-center gap-3.5 p-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#fdf6e3] text-[#a07d1c]"><ReceiptText size={18} /></span>
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-semibold text-ink">{d.amount ? t('{amount} đ · ', { amount: t.number(d.amount) }) : ''}{t('minh chứng')} {d.receipt_is_pdf ? 'PDF' : t('ảnh')}</div>
              <div className="text-muted">{t('Nộp lúc {receiptUploadedAt}', { receiptUploadedAt: dt(d.receipt_uploaded_at) })}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={g.btnOutline} onClick={() => openReceipt(1)}><Eye size={15} /> {t('Xem')}</button>
              {d.can_upload && target !== 1 && (
                <button type="button" className={g.btnGhost} onClick={() => { close(); setTarget(1); }}><RefreshCw size={14} /> {t('Thay minh chứng')}</button>
              )}
            </div>
          </div>
          {d.has_receipt2 && (
            <div className="flex flex-wrap items-center gap-3.5 p-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#eef4ff] text-[#0f2a5c]"><Plus size={18} /></span>
              <div className="min-w-0 flex-1 text-sm">
                <div className="font-semibold text-ink">{t('Minh chứng bổ sung ·')} {d.receipt2_is_pdf ? 'PDF' : t('ảnh')}</div>
                <div className="text-muted">{t('Nộp lúc {receipt2UploadedAt}', { receipt2UploadedAt: dt(d.receipt2_uploaded_at) })}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={g.btnOutline} onClick={() => openReceipt(2)}><Eye size={15} /> {t('Xem')}</button>
                {d.can_upload && target !== 2 && !confirmRemove && (
                  <>
                    <button type="button" className={g.btnGhost} onClick={() => { close(); setTarget(2); }}><RefreshCw size={14} /> {t('Thay')}</button>
                    <button type="button" className={cn(g.btnGhost, 'text-danger-text')} onClick={() => { close(); setConfirmRemove(true); }}><Trash2 size={14} /> {t('Gỡ')}</button>
                  </>
                )}
                {confirmRemove && (
                  <span className="inline-flex items-center gap-2 text-sm">
                    {t('Gỡ minh chứng bổ sung?')}
                    <button type="button" className={cn(g.btnOutline, 'text-danger-text')} onClick={remove2} disabled={busy}>
                      {busy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} {t('Gỡ')}
                    </button>
                    <button type="button" className={g.btnGhost} onClick={() => setConfirmRemove(false)} disabled={busy}>{t('Thôi')}</button>
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {d.has_receipt && !d.has_receipt2 && d.can_upload && target === null && (
        <button type="button" onClick={() => setTarget(2)}
                className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-[#a07d1c] hover:underline">
          <Plus size={15} /> {t.rich('Tải thêm minh chứng bổ sung<span>(chuyển khoản thiếu, đã chuyển thêm)</span>', { span: (c) => <span className="font-normal text-muted">{c}</span> })}
        </button>
      )}

      {d.has_receipt && !showInfo && !d.overdue && (
        <button type="button" onClick={() => setShowInfo(true)} className="mt-3 text-sm font-medium text-[#a07d1c] hover:underline">
          {t('Xem lại thông tin chuyển khoản')}
        </button>
      )}
      {showInfo && !d.overdue && <div className="mt-4"><DepositInfo deposit={d} /></div>}

      {error && !slot && <p role="alert" className="mt-3 text-sm text-danger-text">{t(error)}</p>}
      {slot && (
        <div className="mt-4 space-y-3">
          {d.has_receipt && (
            <div className="text-sm font-medium text-ink">
              {slot === 1 ? t('Thay minh chứng chuyển khoản') : d.has_receipt2 ? t('Thay minh chứng bổ sung') : t('Minh chứng bổ sung')}
            </div>
          )}
          <ReceiptPicker file={file} onFile={setFile} disabled={busy} compact />
          {error && <p role="alert" className="text-sm text-danger-text">{t(error)}</p>}
          <div className="flex justify-end gap-2">
            {d.has_receipt && (
              <button type="button" className={g.btnGhost} disabled={busy} onClick={close}>{t('Thôi')}</button>
            )}
            <button type="button" className={cn(g.btnPrimary, 'h-11')} onClick={upload} disabled={busy || !file}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} {t('Gửi minh chứng')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
