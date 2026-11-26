'use client';

import { useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import { accentIcon, badge, subtle, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { TuitionExemptionAward } from '@/lib/types';

/**
 * Kết quả miễn giảm học phí theo kỳ — số liệu Phòng CTSV nạp từ danh sách kèm quyết định
 * (Dashboard → Kết quả miễn giảm). Cùng dáng thẻ "Thẻ bảo hiểm y tế": ô nổi bật + bảng định nghĩa.
 */

export const fmtVnd = (n: number | null | undefined) =>
  n == null ? '—' : `${n.toLocaleString('vi-VN')} đ`;

const fmtPercent = (p: number | null) => (p == null ? '—' : `${Number.isInteger(p) ? p : p.toFixed(2)}%`);

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className={ui.dtRow}>
      <dt className={ui.dtLabel}>{label}</dt>
      <dd className={ui.dtValue}>{value}</dd>
    </div>
  );
}

/** Số tiền được giảm kèm mức % bên phải — dùng ở thẻ kết quả, thẻ đơn và bảng lịch sử. */
export function AmountWithPercent({ award, className }: { award: TuitionExemptionAward; className?: string }) {
  return (
    <span className={cn('inline-flex flex-wrap items-baseline gap-x-2', className)}>
      <span>{fmtVnd(award.received_vnd)}</span>
      {award.percent != null && (
        <span className={cn(badge.base, badge.success, 'text-xs')}>{fmtPercent(award.percent)}</span>
      )}
    </span>
  );
}

/** Một con số trong khối tóm tắt: điện thoại = nhãn trái / số phải trên một hàng; từ sm = nhãn trên số. */
function Figure({ label, children, note }: { label: string; children: React.ReactNode; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 sm:block">
      <div className={ui.label}>{label}</div>
      <div className="text-right sm:mt-1 sm:text-left">
        {children}
        {note && <div className="text-xs font-normal text-muted">{note}</div>}
      </div>
    </div>
  );
}

/**
 * Kết quả của MỘT kỳ: diện, ba con số (học phí kỳ này · được giảm kèm % · còn phải đóng), căn cứ.
 * Mỗi số chỉ hiện một lần: % nằm cạnh số được giảm; học phí xét MG chính là "học phí kỳ này"
 * (học lại / cải thiện ghi chú ngay dưới). Phần chia NĐ 238 + QĐ 181 chỉ hiện khi có cả hai.
 */
export function AwardDetails({ award }: { award: TuitionExemptionAward }) {
  const fee = award.base_fee_vnd ?? award.first_fee_vnd;
  const retake = award.retake_fee_vnd ?? 0;
  const split = (award.decree_amount_vnd ?? 0) > 0 && (award.school_support_vnd ?? 0) > 0;
  const num = 'text-lg font-semibold tabular-nums';
  return (
    <>
      <div className={cn(subtle, 'space-y-3 px-5 py-4')}>
        <div>
          <div className={ui.label}>Diện miễn giảm</div>
          <div className="mt-1 text-section font-semibold text-ink">{award.category || '—'}</div>
        </div>
        <div className="grid gap-2 border-t border-line2 pt-3 sm:grid-cols-3 sm:gap-3">
          <Figure label="Học phí kỳ này"
                  note={retake > 0 ? `Chưa tính ${fmtVnd(retake)} học lại, cải thiện` : undefined}>
            <span className={cn(num, 'text-ink')}>{fmtVnd(fee)}</span>
          </Figure>
          <Figure label="Được giảm">
            <AmountWithPercent award={award} className={cn(num, 'justify-end text-success-text sm:justify-start')} />
          </Figure>
          <Figure label="Còn phải đóng">
            <span className={cn(num, 'text-ink')}>{fmtVnd(award.payable_vnd)}</span>
          </Figure>
        </div>
        {split && (
          <p className="text-meta text-ink-3">
            Gồm {fmtVnd(award.decree_amount_vnd)} miễn giảm theo NĐ 238 và {fmtVnd(award.school_support_vnd)} Trường
            hỗ trợ theo QĐ 181.
          </p>
        )}
        {award.capped_by_ceiling && (
          <p className="text-meta text-ink-2">
            Nhà nước hỗ trợ tối đa {fmtVnd(award.ceiling_vnd)} (= 5 tháng × mức trần học phí × {fmtPercent(award.percent)});
            phần học phí còn lại thuộc mức {fmtPercent(award.percent)} do Trường hỗ trợ tiếp.
          </p>
        )}
        <p className="text-meta text-muted">
          {award.term_label}{award.basis && <> · Căn cứ {award.basis}</>}
        </p>
      </div>
      {(award.payment_label || award.bank_account || award.note) && (
        <dl className="mt-4">
          {award.payment_label && (
            <Row label="Tình trạng học phí"
                 value={<span className={cn(badge.base, award.payment_status === 'paid' ? badge.success : badge.warning)}>{award.payment_label}</span>} />
          )}
          {award.bank_account && (
            <Row label="Tài khoản nhận" value={[award.bank_account, award.bank_name].filter(Boolean).join(' · ')} />
          )}
          {award.note && <Row label="Ghi chú" value={award.note} />}
        </dl>
      )}
    </>
  );
}

/** Thẻ "Kết quả miễn giảm học phí" — nhiều kỳ thì chọn kỳ bằng nút phía trên; chưa có kỳ nào thì báo trống. */
export function AwardCard({ awards }: { awards: TuitionExemptionAward[] }) {
  const [termCode, setTermCode] = useState(awards[0]?.term_code);
  const award = awards.find((a) => a.term_code === termCode) ?? awards[0];
  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <div>
          <h2 className={ui.sectionTitle}>
            <BadgeCheck size={16} className={accentIcon.success} />
            Kết quả miễn giảm học phí
          </h2>
          <p className="mt-1 text-xs font-normal text-muted">
            Theo danh sách kèm quyết định miễn giảm, hỗ trợ học phí của Trường
          </p>
        </div>
      </div>
      {!award ? (
        <div className="px-5 py-10 text-center">
          <p className="text-sm text-muted">Bạn chưa có kết quả miễn giảm học phí.</p>
          <p className="mt-1.5 text-meta text-muted">
            Kết quả hiện ở đây khi Trường ban hành danh sách miễn giảm của học kỳ.
          </p>
        </div>
      ) : (
      <div className="px-5 py-5">
        {awards.length > 1 && (
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Chọn học kỳ">
            {awards.map((a) => (
              <button key={a.term_code} type="button" aria-pressed={a.term_code === award.term_code}
                      onClick={() => setTermCode(a.term_code)}
                      className={cn(badge.base, 'px-2.5 py-1 transition-colors',
                                    a.term_code === award.term_code ? badge.info : cn(badge.neutral, 'hover:bg-surface-muted'))}>
                {a.term_label}
              </button>
            ))}
          </div>
        )}
        <AwardDetails award={award} />
        <p className="mt-4 text-meta text-muted">
          Thắc mắc về số tiền, vui lòng liên hệ Phòng Công tác Sinh viên (đối tượng, mức miễn giảm) hoặc Phòng Kế
          hoạch – Tài chính (chi trả).
        </p>
      </div>
      )}
    </section>
  );
}
