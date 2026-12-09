/**
 * Hiển thị HTML đã lọc ở máy chủ (`core/richtext.py::sanitize(…, rich=True)` — đoạn, tiêu đề h2–h4, đậm / nghiêng /
 * gạch, màu chữ + màu nền (span style), tô sáng (mark.marker-* / pen-*), căn lề, danh sách, trích dẫn, kẻ ngang, liên
 * kết) — cùng kiểu với khung soạn CKEditor bên Dashboard để nội dung nhìn khớp với lúc soạn.
 * Dùng cho mô tả đợt sinh hoạt công dân (trang trong Hub + trang công khai).
 */

export const RICH =
  'break-words text-[0.9rem] leading-relaxed text-ink ' +
  '[&_p]:mb-2 [&>*:last-child]:mb-0 [&_strong]:font-semibold [&_b]:font-semibold [&_em]:italic [&_i]:italic ' +
  '[&_u]:underline [&_s]:line-through ' +
  '[&_ul]:mb-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mb-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:mb-0.5 ' +
  '[&_blockquote]:mb-2 [&_blockquote]:border-l-[3px] [&_blockquote]:border-primary-line ' +
  '[&_blockquote]:bg-slate-50 [&_blockquote]:px-3 [&_blockquote]:py-1 [&_a]:text-primary-text [&_a]:underline ' +
  '[&_h2]:mb-2 [&_h2]:mt-3 [&_h2]:text-[1.15rem] [&_h2]:font-semibold [&_h3]:mb-2 [&_h3]:mt-3 [&_h3]:text-[1.02rem] ' +
  '[&_h3]:font-semibold [&_h4]:mb-1.5 [&_h4]:mt-2 [&_h4]:font-semibold [&>h2:first-child]:mt-0 [&>h3:first-child]:mt-0 ' +
  '[&_hr]:my-3 [&_hr]:border-line [&_mark]:rounded-sm [&_mark]:px-0.5 [&_mark]:text-inherit ' +
  // Màu tô sáng của CKEditor (Highlight) — giữ đúng mã màu mặc định.
  '[&_mark.marker-yellow]:bg-[#fdfd77] [&_mark.marker-green]:bg-[#62f962] [&_mark.marker-pink]:bg-[#fc7899] ' +
  '[&_mark.marker-blue]:bg-[#72ccfd] [&_mark.pen-red]:bg-transparent [&_mark.pen-red]:text-[#e71313] ' +
  '[&_mark.pen-green]:bg-transparent [&_mark.pen-green]:text-[#128a00]';

export function RichText({ html, className }: { html: string; className?: string }) {
  // html đã lọc ở máy chủ — không nhận HTML từ nguồn khác.
  return <div className={className ? `${RICH} ${className}` : RICH} dangerouslySetInnerHTML={{ __html: html }} />;
}
