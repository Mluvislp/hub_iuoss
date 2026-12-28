'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ArrowRight, Info, FileText, Lock } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { ui } from '@/lib/ui';
import { REQUEST_TYPE_LABELS, type RequestType } from '@/lib/types';
import { PauseNotice, useRequestQuota } from '@/components/request-quota';

// Các loại giấy chưa hỗ trợ tạo online (ẩn khỏi danh sách chọn)
const HIDDEN_TYPES: RequestType[] = ['enrollment', 'graduation'];

// Mỗi loại giấy có một biểu mẫu chi tiết riêng (prefill từ hồ sơ).
const DEDICATED_FORMS: Record<string, string> = {
  deferment: '/dashboard/requests/deferment',
  thuong_binh: '/dashboard/requests/thuong-binh',
  bank_loan: '/dashboard/requests/bank-loan',
  english_form: '/dashboard/requests/english',
  conduct_score: '/dashboard/requests/conduct-score',
  other: '/dashboard/requests/other',
};

// Chỉ hiển thị loại đã có biểu mẫu (và không nằm trong danh sách ẩn).
const REQUEST_TYPES = (Object.entries(REQUEST_TYPE_LABELS) as [RequestType, string][])
  .filter(([value]) => !HIDDEN_TYPES.includes(value) && DEDICATED_FORMS[value]);

const TYPE_HINTS: Record<RequestType, string> = {
  enrollment: 'Xác nhận sinh viên đang theo học tại trường.',
  graduation: 'Xác nhận đã hoàn thành chương trình / tốt nghiệp.',
  deferment: 'Xác nhận để làm thủ tục tạm hoãn nghĩa vụ quân sự.',
  thuong_binh: 'Xác nhận để hưởng ưu đãi giáo dục (con thương binh, liệt sĩ…).',
  bank_loan: 'Xác nhận để vay vốn ngân hàng chính sách cho sinh viên.',
  english_form: 'Giấy xác nhận bằng tiếng Anh (du học, xin việc, visa…).',
  conduct_score: 'Bảng điểm rèn luyện theo năm học (chọn được nhiều năm), bản mềm hoặc bản cứng.',
  // Liệt kê theo OTHER_PURPOSE_CHOICES (backend/core/documents.py) — thêm/bớt mục đích thì xem lại câu này.
  other: 'Xác nhận cho vé Metro ưu đãi, xin visa, xin việc, thực tập, du học, thi Tiếng Anh đầu ra, giảm trừ gia cảnh, vay vốn theo nhu cầu, kết nạp Đảng…',
};

export default function NewRequestPage() {
  const t = useT();
  const [requestType, setRequestType] = useState<RequestType | ''>('');
  // Loại hết lượt trong học kỳ: KHÔNG ẩn — làm mờ, không chọn được, nêu lý do ngay trên ô.
  const quota = useRequestQuota();
  const pause = quota?.pause;
  const dedicatedHref = requestType && !pause ? DEDICATED_FORMS[requestType] : undefined;
  const selectedLabel = requestType ? REQUEST_TYPE_LABELS[requestType] : '';

  return (
    <div className="max-w-[720px] space-y-4">

      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-meta text-muted">
        <Link href="/dashboard" className="hover:text-ink">{t('Bảng thông tin')}</Link>
        <ChevronRight size={14} className="text-faint" />
        <span className="text-ink font-medium">{t('Yêu cầu giấy tờ')}</span>
      </nav>

      {pause && <PauseNotice pause={pause} />}

      <div className={ui.card}>
        {/* Header */}
        <div className="px-6 py-5 border-b border-line">
          <h1 className="flex items-center gap-2 text-[1.05rem] font-semibold text-ink">
            <FileText size={17} className="text-slate-500" />
            {t('Tạo yêu cầu giấy tờ')}
          </h1>
          <p className="text-sm text-muted mt-1">
            {t('Chọn loại giấy tờ cần cấp. Mỗi loại có biểu mẫu riêng để điền thông tin chính xác; Phòng CTSV sẽ xử lý và phản hồi trên hệ thống.')}
          </p>
        </div>

        <div className="px-6 py-5 space-y-6">
          {/* Loại giấy tờ — tiles */}
          <div>
            {/* Tiêu đề của một nhóm radio, không phải label của một ô → p + radiogroup. */}
            <p id="request-type-label" className={ui.fieldLabel}>
              {t('Loại giấy tờ')} <span className="text-danger-text">*</span>
            </p>
            <div role="radiogroup" aria-labelledby="request-type-label" className="grid sm:grid-cols-2 gap-2.5">
              {REQUEST_TYPES.map(([value, label]) => {
                const lock = quota?.types[value];
                const blocked = !!pause || !!lock?.blocked;
                const selected = !blocked && requestType === value;
                return (
                  <label
                    key={value}
                    aria-disabled={blocked}
                    className={cn(
                      'flex items-start gap-3 p-3.5 rounded-lg border transition-colors',
                      blocked
                        ? 'cursor-not-allowed border-line bg-surface-subtle'
                        : selected
                          ? 'cursor-pointer border-primary bg-white ring-1 ring-primary'
                          : 'cursor-pointer border-line hover:border-slate-300 hover:bg-slate-50',
                    )}
                  >
                    <input
                      type="radio"
                      name="request_type"
                      value={value}
                      checked={selected}
                      disabled={blocked}
                      onChange={() => setRequestType(value)}
                      className="mt-0.5 accent-primary"
                    />
                    <span>
                      <span className={cn('block text-sm font-medium', blocked ? 'text-slate-400' : selected ? 'text-primary' : 'text-ink')}>
                        {t(label)}
                      </span>
                      <span className={cn('block text-meta mt-0.5', blocked ? 'text-faint' : 'text-muted')}>
                        {t(TYPE_HINTS[value])}
                      </span>
                      {lock?.blocked && !pause && (
                        <span className="mt-2 flex items-start gap-1.5 border-t border-line pt-2 text-[0.78rem] leading-relaxed text-slate-600">
                          <Lock size={13} className="mt-[3px] shrink-0 text-slate-400" />
                          {t(lock.reason)}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* CTA mở biểu mẫu chi tiết của loại đã chọn */}
          {dedicatedHref ? (
            <div className="px-4 py-4 rounded-lg border border-line bg-[#f8fafc]">
              <div className="flex items-start gap-3">
                <Info size={16} className="text-slate-500 flex-shrink-0 mt-0.5" />
                <p className="text-sm text-ink flex-1">
                  {t.rich('Giấy <b>“{selectedLabel}”</b> cần thêm một số thông tin từ hồ sơ (ngày sinh, CCCD, địa chỉ…) để lập giấy chính xác. Nhấn nút bên dưới để mở biểu mẫu và điền thông tin.', { selectedLabel: t(selectedLabel), b: (c) => <strong className="font-semibold">{c}</strong> })}
                </p>
              </div>
              <Link prefetch href={dedicatedHref} className={cn(ui.btnPrimary, 'mt-3.5 w-full justify-center')}>
                {t('Mở biểu mẫu “{selectedLabel}”', { selectedLabel: t(selectedLabel) })}
                <ArrowRight size={15} />
              </Link>
            </div>
          ) : !pause && (
            <p className="text-sm text-muted px-1">
              {t('Chọn một loại giấy tờ ở trên để tiếp tục.')}
            </p>
          )}
        </div>
      </div>

      {/* Alert note */}
      <div className="flex items-start gap-3 px-4 py-3 rounded-lg border border-line bg-surface-subtle">
        <Info size={16} className="text-primary flex-shrink-0 mt-0.5" />
        <p className="text-sm text-ink-3 leading-relaxed">
          {t.rich('Sau khi gửi biểu mẫu, theo dõi trạng thái xử lý tại <link>Bảng thông tin</link>. Thời gian xử lý: <b>2–3 ngày làm việc</b>.', { link: (c) => <Link href="/dashboard" className="font-medium text-primary hover:underline">{c}</Link>, b: (c) => <strong className="text-ink font-medium">{c}</strong> })}
        </p>
      </div>
    </div>
  );
}
