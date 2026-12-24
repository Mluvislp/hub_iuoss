'use client';

import { useT } from '@/lib/i18n';

/**
 * Hướng dẫn nhập ô "Địa chỉ chi tiết" — dùng chung cho mọi form địa chỉ chuẩn
 * 2 cấp (khai báo ngoại trú, giấy hoãn NVQS). Lời văn chỉ viết ở đây.
 */
export const STREET_PLACEHOLDER = 'Ví dụ: 123 Nguyễn Văn Cừ, Khu phố 3';

export function StreetHint() {
  const t = useT();
  return (
    <ul className="mt-1.5 space-y-0.5 text-xs text-muted">
      <li>{t.rich('• Chỉ ghi <b>số nhà, tên đường, thôn/ấp/khu phố</b>.', { b: (c) => <b>{c}</b> })}</li>
      <li>{t.rich('• <b>Không</b> nhập lại phường/xã, quận/huyện, tỉnh/thành đã chọn ở trên.', { b: (c) => <b>{c}</b> })}</li>
      <li>{t.rich('• Viết hoa chữ cái đầu mỗi từ, <b>không viết tắt</b> (ghi “Khu phố 3”, không ghi “KP.3”).', { b: (c) => <b>{c}</b> })}</li>
    </ul>
  );
}

/**
 * Nhắc ở mục "Địa chỉ thường trú" của các giấy xác nhận (hoãn NVQS, bảng điểm rèn
 * luyện) — giấy in địa chỉ thường trú nên phải khớp CCCD. KHÔNG dùng cho form khai
 * báo ngoại trú (địa chỉ tạm trú không theo CCCD).
 */
export function PermanentAddressCccdNote() {
  const t = useT();
  return (
    <p className="-mt-1 mb-2.5 text-[0.78rem] font-medium text-warning-text">
      {t('Địa chỉ thường trú phải đúng với địa chỉ trên căn cước công dân.')}
    </p>
  );
}
