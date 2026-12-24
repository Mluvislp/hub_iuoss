'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { ui, badge } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { FEATURE_META, type FeatureKey } from '@/lib/features';

/**
 * Trang chờ dùng chung cho MỌI tính năng chưa mở (xem lib/features.ts).
 * Giữ đúng ngôn ngữ thiết kế Hub: border-first, tint xanh có kiểm soát,
 * không gradient/đổ bóng nặng, không emoji.
 */
export default function ComingSoon({ feature }: { feature: FeatureKey }) {
  const t = useT();
  const { label, icon: Icon } = FEATURE_META[feature];

  return (
    <div className="max-w-[560px] mx-auto">
      <section className={cn(ui.card, 'px-6 sm:px-10 py-10 text-center')}>
        <div
          className="w-14 h-14 mx-auto rounded-lg bg-primary-soft border border-primary-line
                     flex items-center justify-center"
        >
          <Icon size={24} className="text-primary" strokeWidth={1.75} />
        </div>

        <h1 className="mt-5 text-title font-semibold text-ink">{t(label)}</h1>

        <div className="mt-2.5 flex justify-center">
          <span className={cn(badge.base, badge.info)}>{t('Đang phát triển')}</span>
        </div>

        <p className="mt-5 text-sm text-muted leading-relaxed">
          {t('Chức năng đang được phát triển và sẽ sớm hoàn thiện.')}
        </p>

        <div className="mt-7 pt-6 border-t border-line2">
          <p className="text-meta text-muted">
            {t('Trong thời gian chờ, vui lòng liên hệ Phòng Công tác Sinh viên nếu cần hỗ trợ.')}
          </p>
          <Link href="/dashboard" className={cn(ui.btnSecondary, 'mt-4')}>
            <ArrowLeft size={15} />
            {t('Về Bảng thông tin')}
          </Link>
        </div>
      </section>
    </div>
  );
}
