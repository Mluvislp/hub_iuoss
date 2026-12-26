import { redirect } from 'next/navigation';

/* Khai báo địa chỉ đã gộp vào Thông tin cá nhân (26/12/2026) — giữ đường link cho thư cũ, bookmark. */
export default function AddressDeclarationPage() {
  redirect('/dashboard/thong-tin-ca-nhan');
}
