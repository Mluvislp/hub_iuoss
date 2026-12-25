'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Clock3, FileImage, History, Pencil } from 'lucide-react';
import { useT, type TFunction } from '@/lib/i18n';
import { api } from '@/lib/api';
import { accentIcon, badge, ui, notice, noticeIcon } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { SubmittedInsurance } from '@/lib/types';

export const INSURANCE_FIELD_LABELS: Record<string,string> = {
  full_name:'Họ tên', student_code:'MSSV', gender:'Giới tính', dob:'Ngày sinh',
  ethnicity:'Dân tộc', phone_number:'Số điện thoại', citizen_id:'CCCD',
  social_insurance_number:'Mã số BHXH', permanent_address:'Thường trú', permanent_province:'Tỉnh/thành thường trú',
  permanent_ward:'Phường/xã thường trú', permanent_street:'Địa chỉ thường trú',
  hospital_code:'Nơi khám chữa bệnh', note:'Ghi chú thông tin BHYT bị sai',
  medical_insurance_code:'Mã thẻ BHYT',
  valid_from:'Thẻ có hiệu lực từ', valid_until:'Thẻ có hiệu lực đến',
  cccd_image:'CCCD mặt trước', cccd_image_back:'CCCD mặt sau', bhyt_image:'Ảnh BHYT tại VssID/VNeID',
  payment_receipt_image:'Biên lai chuyển khoản',
};
const labels = INSURANCE_FIELD_LABELS;

/** Giá trị trước/sau trong lịch sử. Server đã đổi mã tỉnh/phường/bệnh viện sang tên. */
export function changeText(value: unknown) {
  if (value === null || value === undefined || value === '') return '—';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Giới tính là lựa chọn cố định nên dịch được; tên, địa chỉ, bệnh viện… giữ nguyên. */
const valueText = (field: string, value: unknown, t: TFunction) => field === 'gender' ? t(changeText(value)) : changeText(value);

/** Các trường sinh viên sửa và danh sách ảnh đã thay (server tách ảnh khỏi `changes`). */
export function ChangeList({changes, images, submitted = false, className}:{
  changes?: Record<string,{before:unknown; after:unknown}>; images?: string[]; submitted?: boolean; className?: string;
}) {
  const t = useT();
  const entries = Object.entries(changes || {});
  if (!entries.length && !images?.length) return null;
  return <dl className={className}>
    {entries.map(([field,change]) => <div key={field} className="flex flex-wrap gap-x-1.5">
      <dt className="text-muted">{t(labels[field] || field)}:</dt>
      <dd className="min-w-0"><span className="text-muted line-through">{valueText(field, change.before, t)}</span> → <span className="font-medium text-ink">{valueText(field, change.after, t)}</span></dd>
    </div>)}
    {!!images?.length && <div className="flex flex-wrap gap-x-1.5">
      <dt className="text-muted">{submitted ? t('Ảnh đã tải lên') : t('Ảnh đã thay mới')}:</dt>
      <dd className="min-w-0 font-medium text-ink">{images.map(field => t(labels[field] || field)).join(', ')}</dd>
    </div>}
  </dl>;
}

export function formatDateTime(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    day: '2-digit', month: '2-digit', year: 'numeric', hour12: false,
  }).formatToParts(date).reduce<Record<string,string>>((result, part) => {
    result[part.type] = part.value;
    return result;
  }, {});
  return `${parts.hour}:${parts.minute}:${parts.second} ${parts.day}/${parts.month}/${parts.year}`;
}

export function PrivateImage({url, label, caption = true}:{url:string; label:string; caption?:boolean}) {
  const t = useT();
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let objectUrl = '';
    api.insuranceRegistration.evidence(url).then(blob => {
      if (active) {
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      }
    }).catch(e => { if (active) setError(e.message); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  return <figure className="min-w-0">
    {caption && <figcaption className="mb-1.5 text-xs font-medium text-muted">{t(label)}</figcaption>}
    {src ? <a href={src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-line bg-surface-subtle">
      <img src={src} alt={t(label)} className="h-32 w-full object-contain" />
    </a> : <div className="flex h-32 items-center justify-center rounded-lg border border-dashed border-line bg-surface-subtle px-3 text-center text-xs text-muted">
      <FileImage size={16} className="mr-2 shrink-0" />{t(error || 'Đang tải ảnh đã nộp…')}
    </div>}
  </figure>;
}

export function SubmittedInsuranceInfo({data, external=false, hospitalChange=false, showEdit=true}:{data:SubmittedInsurance; external?:boolean; hospitalChange?:boolean; showEdit?:boolean}) {
  const t = useT();
  const canEdit = data.can_edit ?? data.window?.can_edit;
  const canResubmit = data.can_resubmit ?? data.status === 'rejected';
  // Khai nơi khác và đổi nơi KCB sửa/gửi lại trên trang form riêng của mình.
  const formPath = '/dashboard/bao-hiem-y-te/' + (hospitalChange ? 'doi-noi-kcb' : external ? 'khai-noi-khac' : 'dang-ky');
  const noun = hospitalChange ? t('yêu cầu') : external ? t('bản khai') : t('đơn');
  const displayValue = (key: string) => valueText(key, data.display?.[key] || data.prefill[key], t);
  return <section className={cn(ui.card, 'overflow-hidden')}>
    <div className={ui.cardHeader}>
      <div>
        <h3 className={ui.sectionTitle}><History size={16} className={accentIcon.primary} />{t('Thông tin hiện tại đã nộp')}</h3>
        <p className="mt-1 text-xs text-muted">{t('Gửi lúc {createdAt} · Cập nhật lúc {updatedAt}', { createdAt: formatDateTime(data.created_at), updatedAt: formatDateTime(data.updated_at) })}</p>
      </div>
      <span className={cn(badge.base, data.window?.can_edit ? badge.success : badge.neutral)}>
        {data.window?.can_edit ? t('Đợt đang mở') : t('Đợt đã đóng')}
      </span>
    </div>

    <div className="space-y-5 p-5">
      {data.edited_at && <div className={cn(notice.base, notice.warning)}>
        <AlertTriangle className={noticeIcon.warning} />
        <span>{t('Sinh viên đã chỉnh sửa vào lúc {editedAt}, không thể chỉnh sửa thêm', { editedAt: formatDateTime(data.edited_at) })}</span>
      </div>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm text-muted"><Clock3 size={15} />{t('Hạn kết thúc: {endDate}', { endDate: formatDateTime(data.window?.end_date) })}</p>
        {showEdit && <div className="flex flex-wrap gap-2">
          {canEdit && <Link className={ui.btnSecondary} href={formPath + '?edit=' + data.id}>
            <Pencil size={14} />{t('Chỉnh sửa {noun}', { noun })}
          </Link>}
          {(external || hospitalChange) && canResubmit && <Link className={ui.btnSecondary} href={formPath + '?edit=' + data.id + '&resubmit=1'}>
            {t('Gửi lại sau từ chối')}
          </Link>}
        </div>}
      </div>

      <dl className="grid gap-x-8 sm:grid-cols-2">
        {Object.entries(labels).filter(([key]) => key in data.prefill).map(([key,label]) => <div key={key} className={ui.dtRow}>
          <dt className={ui.dtLabel}>{t(label)}</dt><dd className={cn(ui.dtValue, 'break-words')}>{displayValue(key)}</dd>
        </div>)}
      </dl>

      {!!Object.keys(data.legacy_changes || {}).length && <details className="rounded-lg border border-line p-3 text-sm">
        <summary className="cursor-pointer font-medium text-ink">{t('So sánh với hồ sơ tại lần lưu gần nhất')}</summary>
        <div className="mt-2 space-y-1 text-ink-3">{Object.entries(data.legacy_changes || {}).map(([key,value]) => <p key={key}><span className="text-muted">{t(labels[key] || key)}:</span> {valueText(key, value.from, t)} → <span className="font-medium text-ink">{valueText(key, value.to, t)}</span></p>)}</div>
      </details>}
      {!!data.images?.length && <div>
        <h4 className="mb-3 text-sm font-semibold text-ink">{t('Ảnh đã nộp')}</h4>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{data.images.map(i => <PrivateImage key={i.field} url={i.url} label={t(labels[i.field] || i.field)}/>)}</div>
        <p className="mt-2 text-xs text-muted">{hospitalChange
          ? t('Ảnh chép từ đơn đăng ký BHYT tại trường, không thay đổi được.')
          : t('Các ảnh này được giữ nguyên. Chỉ chọn ảnh mới trong biểu mẫu khi muốn thay thế.')}</p>
      </div>}
    </div>
  </section>;
}
