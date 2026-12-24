/**
 * Design tokens dạng className (Tailwind) — "university service portal":
 * border-first, shadow tối thiểu, radius 8px, màu thương hiệu có kiểm soát.
 */
export const ui = {
  // Panel / card
  card: 'bg-white border border-line rounded-lg shadow-card',
  cardHeader: 'flex items-center justify-between gap-3 px-5 py-3 border-b border-line',
  sectionTitle: 'flex items-center gap-2 text-section font-semibold text-ink',

  // Text
  label: 'text-meta font-medium text-muted',
  fieldLabel: 'block text-meta font-medium text-ink mb-1.5',

  // Form controls
  // Focus = viền 1px + ring 1px cùng màu primary → vạch 2px đặc (~5:1 trên nền
  // trắng). Ring /15 trước đây gần như vô hình.
  input:
    'w-full h-10 coarse:min-h-11 px-3 rounded-lg border border-line bg-white text-sm text-ink ' +
    'placeholder:text-muted transition-colors ' +
    'focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary',
  textarea:
    'w-full px-3 py-2.5 rounded-lg border border-line bg-white text-sm text-ink ' +
    'placeholder:text-muted resize-none transition-colors ' +
    'focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary',
  /** Ô đang lỗi — ghép sau `input`/`textarea`. Focus đậm màu lỗi, không nhạt đi. */
  inputError: 'border-danger-line focus:border-danger-text focus:ring-danger-text',

  // Buttons
  btnPrimary:
    'inline-flex items-center justify-center gap-2 h-10 coarse:min-h-11 px-4 rounded-lg ' +
    'bg-primary hover:bg-primary-hover text-white text-sm font-semibold ' +
    'transition-colors disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:bg-primary ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
  btnSecondary:
    'inline-flex items-center justify-center gap-2 h-9 coarse:min-h-11 px-3.5 rounded-lg ' +
    'border border-line bg-white text-sm font-medium text-primary-text hover:bg-surface-subtle transition-colors',
  btnGhost:
    'inline-flex items-center justify-center gap-2 h-10 coarse:min-h-11 px-4 rounded-lg ' +
    'text-sm font-medium text-muted hover:text-ink hover:bg-surface-muted transition-colors',
  btnOutline:
    'inline-flex items-center justify-center gap-2 h-10 coarse:min-h-11 px-4 rounded-lg ' +
    'border border-line bg-white text-sm font-medium text-ink hover:bg-surface-subtle transition-colors',

  // Thanh nút cuối form yêu cầu: điện thoại xếp dọc full-width (nút chính trên cùng — thứ tự DOM
  // là Quay lại · Xem trước · Gửi nên dùng flex-col-reverse), từ sm trở lên một hàng canh phải.
  formFooter:
    'flex flex-col-reverse gap-2 pt-2 border-t border-line -mx-6 px-6 -mb-5 pb-5 ' +
    'sm:flex-row sm:items-center sm:justify-end',
  formFooterBtn: 'w-full whitespace-nowrap sm:w-auto',

  // Definition list row (thông tin hành chính) — kiểu "summary list" của GOV.UK: nhãn và giá trị
  // cùng căn TRÁI theo hai cột cố định tỉ lệ, đọc dọc một mạch; không đẩy giá trị dạt mép phải.
  // Điện thoại: nhãn nhỏ phía trên giá trị (đỡ ép chữ vào nửa cột hẹp); từ sm: hai cột.
  dtRow: 'grid gap-0.5 py-2.5 border-b border-line2 last:border-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-4',
  dtLabel: 'text-sm text-muted',
  dtValue: 'text-sm font-medium text-ink break-words',
};

/** Badge trạng thái/section — viền hệ thống, tint nhẹ theo ngữ nghĩa. */
export const badge = {
  base: 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium',
  success: 'bg-success-soft text-success-text border-success-line',
  warning: 'bg-warning-soft text-warning-text border-warning-line',
  danger: 'bg-danger-soft text-danger-text border-danger-line',
  info: 'bg-primary-soft text-primary-text border-primary-line',
  neutral: 'bg-surface-subtle text-ink-3 border-line',
};

/**
 * Icon cạnh tiêu đề section — MỘT màu trung tính cho mọi section (16/10/2026). Trước đây mỗi
 * section một màu (xanh/lục/vàng) làm trang loang lổ; màu chỉ còn ở badge trạng thái & nút.
 * Giữ các khoá cũ để không phải sửa chỗ gọi.
 */
export const accentIcon = {
  primary: 'text-muted',
  success: 'text-muted',
  warning: 'text-muted',
  danger: 'text-muted',
  neutral: 'text-muted',
};

/**
 * Hộp thông báo / ghi chú trong trang. Nền TRẮNG, viền xám, màu ngữ nghĩa chỉ ở vạch trái 3px
 * và icon — không tô nền pastel. Lỗi chặn thao tác (form không gửi được) vẫn dùng `notice.error`.
 *   <div className={cn(notice.base, notice.warning)}><AlertCircle className={noticeIcon.warning} />…</div>
 */
export const notice = {
  base: 'flex items-start gap-2.5 rounded-lg border border-line bg-white px-4 py-3 text-sm text-ink border-l-[3px]',
  info: 'border-l-primary',
  warning: 'border-l-warning-accent',
  success: 'border-l-success-accent',
  neutral: 'border-l-line-strong',
  error: 'border-danger-line border-l-danger-text bg-danger-soft text-danger-text',
};
export const noticeIcon = {
  info: 'mt-0.5 h-4 w-4 shrink-0 text-primary',
  warning: 'mt-0.5 h-4 w-4 shrink-0 text-warning-accent',
  success: 'mt-0.5 h-4 w-4 shrink-0 text-success-accent',
  neutral: 'mt-0.5 h-4 w-4 shrink-0 text-faint',
  error: 'mt-0.5 h-4 w-4 shrink-0 text-danger-text',
};

/** Ô số liệu / khối phụ trong card: nền xám rất nhạt, không tô màu ngữ nghĩa. */
export const subtle = 'rounded-lg border border-line2 bg-surface-subtle';

// Backward-compat alias
export const statusChip = badge.base;
