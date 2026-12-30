import { Contact, MapPin, Phone, type LucideIcon } from 'lucide-react';
import type { PersonalInfoKey } from './types';

export const PERSONAL_INFO_HREF = '/dashboard/thong-tin-ca-nhan';

export type CoreId = 'background' | 'contact' | 'address';

/** Ba cụm quan trọng của hồ sơ: dùng ở trang Thông tin cá nhân và cửa sổ nhắc khi vào Hub. Danh sách mục khớp
    backend `core/personal_info.py::IMPORTANT_KEYS`. */
export const CORE_SECTIONS: { id: CoreId; title: string; icon: LucideIcon; keys: PersonalInfoKey[] }[] = [
  { id: 'background', title: 'Lý lịch', icon: Contact, keys: ['ethnicity', 'nationality', 'place_of_birth'] },
  { id: 'contact', title: 'Liên hệ và giấy tờ', icon: Phone, keys: ['personal_email', 'mobile_phone', 'citizen_id'] },
  { id: 'address', title: 'Địa chỉ', icon: MapPin, keys: ['permanent_address', 'temporary_address'] },
];
