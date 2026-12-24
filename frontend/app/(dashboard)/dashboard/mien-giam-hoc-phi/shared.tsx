'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Camera, ChevronRight, FileText, FileUp, Home, Loader2, X } from 'lucide-react';
import { useT, type TFunction } from '@/lib/i18n';
import { badge, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { TuitionCategoryMode, TuitionCategoryReview, TuitionExemptionState, TuitionExemptionStatus } from '@/lib/types';

// Dùng chung cho các trang Miễn giảm học phí (tổng quan, nộp hồ sơ, chi tiết đơn).

export const BASE = '/dashboard/mien-giam-hoc-phi';

// Cùng bảng màu với pill trạng thái BHYT (components/insurance-status.tsx):
// đang xử lý ở trường = trung tính, chờ bước kế tiếp = info.
export const STATUS_BADGE: Record<TuitionExemptionStatus, string> = {
  processing: badge.neutral,
  awaiting_supplement: badge.warning,
  waiting_result: badge.info,
  done: badge.success,
  rejected: badge.danger,
};

export const REVIEW_BADGE: Record<TuitionCategoryReview, string> = {
  pending: badge.neutral,
  approved: badge.success,
  rejected: badge.neutral,
};

export const MODE_BADGE: Record<TuitionCategoryMode, string> = {
  confirm: badge.success,
  supplement: badge.warning,
  new: badge.info,
};

export const REVIEW_LABEL: Record<TuitionCategoryReview, string> = {
  pending: 'Chờ xét',
  approved: 'Đạt',
  rejected: 'Không đạt',
};

export function fmtDate(iso: string | null | undefined) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function fmtDateTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ' + fmtDate(iso);
}

/** Breadcrumb cùng khuôn form BHYT: Trang chủ › Miễn giảm học phí › trang hiện tại. */
export function Breadcrumb({ current }: { current: string }) {
  const t = useT();
  return (
    <nav className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted" aria-label="Breadcrumb">
      <Link href="/dashboard" className="hover:text-primary flex items-center gap-1.5">
        <Home size={14} /> {t('Trang chủ')}
      </Link>
      <ChevronRight size={14} />
      <Link href={BASE} className="hover:text-primary">{t('Miễn giảm học phí')}</Link>
      <ChevronRight size={14} />
      <span className="font-medium text-ink">{current}</span>
    </nav>
  );
}

export function ErrorBox({ text }: { text: string }) {
  const t = useT();
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger-text">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {t(text)}
    </div>
  );
}

/** Pill trạng thái đơn — cùng dáng `InsuranceStatus` (chấm màu + chữ). */
export function StatusBadge({ status, label }: { status: TuitionExemptionStatus; label: string }) {
  const t = useT();
  return (
    <span className={cn(badge.base, 'max-w-full whitespace-nowrap', STATUS_BADGE[status] ?? badge.neutral)}>
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-80" />
      {t(label)}
    </span>
  );
}

/** Chỉ báo đang tải có chữ (trình đọc màn hình đọc được), dùng chung các trang MGHP. */
export function LoadingBlock({ className }: { className?: string }) {
  const t = useT();
  return (
    <div role="status" className={cn('flex items-center justify-center gap-2 h-64 text-sm text-muted', className)}>
      <Loader2 size={20} className="animate-spin" aria-hidden /> {t('Đang tải…')}
    </div>
  );
}

/** Ngày hôm nay theo giờ máy (yyyy-mm-dd) — `toISOString()` là UTC, ở VN 00:00–07:00 sẽ lùi một ngày. */
export function todayLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

// ── Tải giấy tờ — dùng chung cho nộp hồ sơ (nop-ho-so) và bổ sung (application-detail) ──────

export type FileLimits = TuitionExemptionState['limits'];

export const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,.heic';
const PDF_EXT = /\.pdf$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|heic)$/i;

export function fmtSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const isPdf = (f: File) => f.type === 'application/pdf' || PDF_EXT.test(f.name);
// Một số trình duyệt để trống `type` của ảnh HEIC — nên xét cả đuôi file.
const isImage = (f: File) => /^image\/(jpeg|png|webp|heic|heif)$/.test(f.type) || IMAGE_EXT.test(f.name);

/** Lỗi của một file theo giới hạn server (`state.limits`); rỗng = hợp lệ. Thiếu `limits` thì chỉ xét loại file. */
export function fileProblem(f: File, limits: FileLimits | undefined, t: TFunction) {
  if (isPdf(f)) return limits && f.size > limits.max_pdf_mb * 1024 * 1024 ? t('quá {mb} MB', { mb: limits.max_pdf_mb }) : '';
  if (isImage(f)) return limits && f.size > limits.max_image_mb * 1024 * 1024 ? t('quá {mb} MB', { mb: limits.max_image_mb }) : '';
  return t('không phải PDF hoặc ảnh JPG/PNG/HEIC');
}

/** Ảnh thu nhỏ của file vừa chọn; HEIC/PDF (trình duyệt không vẽ được) hiện icon. */
function FileThumb({ file }: { file: File }) {
  const [url, setUrl] = useState('');
  const drawable = /^image\/(jpeg|png|webp)$/.test(file.type);
  useEffect(() => {
    if (!drawable) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file, drawable]);
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element -- blob: URL cục bộ, next/image không tối ưu được
    return <img src={url} alt="" className="h-12 w-12 shrink-0 rounded-md border border-line object-cover" />;
  }
  return (
    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-line bg-surface-subtle text-muted">
      <FileText size={18} aria-hidden />
    </span>
  );
}

/**
 * Một giấy tờ: trạng thái đủ/thiếu, nút chụp (chỉ trên thiết bị cảm ứng) + chọn file (chọn thêm, không
 * thay), danh sách file có ảnh thu nhỏ và dung lượng. Ô chọn file ẩn trực quan (`sr-only`, không `hidden`)
 * để Tab vẫn vào được; ô có `name` để form focus được khi báo lỗi.
 */
export function DocumentSlot({
  name, label, required, note, list, limits, error, onFiles, emptyLabel = 'Không bắt buộc',
}: {
  name: string;
  label: string;
  required: boolean;
  /** Nhãn khi giấy không bắt buộc và chưa chọn file (form bổ sung dùng "Chưa chọn"). */
  emptyLabel?: string;
  /** Dòng phụ dưới tên giấy, VD lý do cán bộ đánh dấu không hợp lệ. */
  note?: string;
  list: File[];
  limits?: FileLimits;
  error?: string;
  onFiles: (list: File[]) => void;
}) {
  const t = useT();
  const ok = list.length > 0 && list.every((f) => !fileProblem(f, limits, t));
  const add = (picked: FileList | null) => onFiles([...list, ...Array.from(picked ?? [])]);
  const labelId = `${name}-label`;
  const errorId = `${name}-error`;
  const pickerCls = cn(ui.btnOutline, 'cursor-pointer focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-1');

  return (
    <div className={cn('rounded-lg border bg-white px-4 py-3.5', error ? 'border-danger-line' : 'border-line')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div id={labelId} className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">
            {t(label)}{required && <span className="text-danger-text" aria-hidden> *</span>}
          </p>
          {note && <p className="mt-0.5 text-meta text-warning-text">{note}</p>}
        </div>
        <span className={cn(badge.base, ok ? badge.success : required ? badge.warning : badge.neutral)}>
          {ok ? t('Đã có') : required ? t('Còn thiếu') : t(emptyLabel)}
        </span>
      </div>

      {list.length > 0 && (
        <ul className="mt-3 space-y-2">
          {list.map((f, i) => {
            const problem = fileProblem(f, limits, t);
            return (
              <li key={`${f.name}-${f.size}-${i}`} className="flex items-center gap-3">
                <FileThumb file={f} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">{f.name}</span>
                  <span className={cn('block text-xs', problem ? 'text-danger-text' : 'text-muted')}>
                    {fmtSize(f.size)}{problem && ` · ${problem}`}
                  </span>
                </span>
                <button type="button" aria-label={t('Bỏ file {name}', { name: f.name })}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-subtle hover:text-danger-text"
                        onClick={() => onFiles(list.filter((_, j) => j !== i))}>
                  <X size={18} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <label className={cn(pickerCls, 'hidden coarse:inline-flex flex-1 sm:flex-none')}>
          <Camera size={16} aria-hidden /> {t('Chụp ảnh')}
          <input type="file" accept="image/*" capture="environment" className="sr-only" aria-describedby={labelId}
                 onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </label>
        <label className={cn(pickerCls, 'flex-1 sm:flex-none')}>
          <FileUp size={16} aria-hidden /> {list.length ? t('Thêm file') : t('Chọn file')}
          <input type="file" multiple accept={ACCEPT} name={name} className="sr-only"
                 aria-describedby={error ? `${labelId} ${errorId}` : labelId} aria-invalid={error ? true : undefined}
                 onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </label>
      </div>
      {error && <p id={errorId} className="mt-1 text-xs text-danger-text">{t(error)}</p>}
    </div>
  );
}
