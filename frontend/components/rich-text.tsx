/**
 * Hiển thị HTML đã lọc ở máy chủ (`core/richtext.py::sanitize` — chỉ p, br, đậm, nghiêng, gạch, danh sách, trích dẫn,
 * liên kết) — cùng kiểu chữ với khung soạn CKEditor bên Dashboard để nội dung nhìn khớp với lúc soạn.
 * Dùng cho mô tả đợt sinh hoạt công dân (trang trong Hub + trang công khai).
 */

export const RICH =
  'break-words text-[0.9rem] leading-relaxed text-ink ' +
  '[&_p]:mb-2 [&>*:last-child]:mb-0 [&_strong]:font-semibold [&_b]:font-semibold [&_em]:italic [&_i]:italic ' +
  '[&_u]:underline [&_s]:line-through ' +
  '[&_ul]:mb-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mb-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:mb-0.5 ' +
  '[&_blockquote]:mb-2 [&_blockquote]:border-l-[3px] [&_blockquote]:border-primary-line ' +
  '[&_blockquote]:bg-slate-50 [&_blockquote]:px-3 [&_blockquote]:py-1 [&_a]:text-primary-text [&_a]:underline';

export function RichText({ html, className }: { html: string; className?: string }) {
  // html đã lọc ở máy chủ — không nhận HTML từ nguồn khác.
  return <div className={className ? `${RICH} ${className}` : RICH} dangerouslySetInnerHTML={{ __html: html }} />;
}
