'use client';

import { useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import { useT, type TFunction } from '@/lib/i18n';
import { accentIcon, badge, subtle, ui } from '@/lib/ui';
import { cn, formatDate } from '@/lib/utils';
import type { TuitionAwardDecision, TuitionExemptionAward } from '@/lib/types';

/**
 * Kết quả miễn giảm học phí theo kỳ — số liệu Phòng CTSV nạp từ danh sách kèm quyết định
 * (Dashboard → Kết quả miễn giảm). Cùng dáng thẻ "Thẻ bảo hiểm y tế": ô nổi bật + bảng định nghĩa.
 */

export const fmtVnd = (n: number | null | undefined, t: TFunction) =>
  n == null ? '—' : t('{amount} đ', { amount: t.number(n) });

const fmtPercent = (p: number | null) => (p == null ? '—' : `${Number.isInteger(p) ? p : p.toFixed(2)}%`);

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  const t = useT();
  return (
    <div className={ui.dtRow}>
      <dt className={ui.dtLabel}>{t(label)}</dt>
      <dd className={ui.dtValue}>{value}</dd>
    </div>
  );
}

/** Số tiền được giảm kèm mức % bên phải — dùng ở thẻ kết quả, thẻ đơn và bảng lịch sử. */
export function AmountWithPercent({ award, className }: { award: TuitionExemptionAward; className?: string }) {
  const t = useT();
  return (
    <span className={cn('inline-flex flex-wrap items-baseline gap-x-2', className)}>
      <span>{fmtVnd(award.received_vnd, t)}</span>
      {award.percent != null && (
        <span className={cn(badge.base, badge.success, 'text-xs')}>{fmtPercent(award.percent)}</span>
      )}
    </span>
  );
}

/** Một con số trong khối tóm tắt: nhãn · số · ghi chú xếp dọc (nhãn dài không chen ngang con số). */
function Figure({ label, children, note }: { label: string; children: React.ReactNode; note?: React.ReactNode }) {
  const t = useT();
  return (
    <div>
      <div className={ui.label}>{t(label)}</div>
      <div className="mt-0.5 whitespace-nowrap">{children}</div>
      {note && <div className="text-xs text-muted">{note}</div>}
    </div>
  );
}

/** Quyết định và căn cứ dưới một phần tiền; chưa có số quyết định thì chỉ hiện căn cứ, không để chữ thừa. */
function DecisionNote({ decision }: { decision: TuitionAwardDecision }) {
  const t = useT();
  return (
    <>
      {decision.number && (
        <div>
          {decision.signed_on
            ? t.rich('Quyết định số {number} ngày <span>{signedOn}</span>', {
              number: decision.number,
              signedOn: formatDate(decision.signed_on),
              span: (c) => <span className="whitespace-nowrap">{c}</span>,
            })
            : t('Quyết định số {number}', { number: decision.number })}
        </div>
      )}
      {decision.basis && <div>{t('Theo {basis}', { basis: t(decision.basis) })}</div>}
    </>
  );
}

/**
 * Kết quả của MỘT kỳ: diện, ba con số (học phí môn học lần đầu · được giảm kèm % · còn phải đóng), căn cứ.
 * Mỗi số chỉ hiện một lần: % nằm cạnh số được giảm; học phí xét MG chính là "học phí môn học lần đầu"
 * (học lại / cải thiện ghi chú ngay dưới). Luôn tách phần Nhà nước / Trường chi trả,
 * kèm số quyết định của từng phần.
 */
export function AwardDetails({ award }: { award: TuitionExemptionAward }) {
  const t = useT();
  const num = 'text-lg font-semibold tabular-nums';
  const part = 'text-base font-semibold tabular-nums';
  return (
    <>
      <div className={cn(subtle, 'space-y-3 px-5 py-4')}>
        <div>
          <div className={ui.label}>{t('Diện miễn giảm')}</div>
          <div className="mt-1 text-section font-semibold text-ink">{t(award.category || '—')}</div>
        </div>
        <div className="grid gap-3 border-t border-line2 pt-3 sm:grid-cols-3">
          <Figure label={t('Học phí môn học lần đầu')}
                  note={award.retake_fee_vnd
                    ? t('Không gồm {retakeFeeVnd} học lại, cải thiện', { retakeFeeVnd: fmtVnd(award.retake_fee_vnd, t) })
                    : t('Không gồm học lại, cải thiện')}>
            <span className={cn(num, 'text-ink')}>{fmtVnd(award.fee_vnd, t)}</span>
          </Figure>
          <Figure label={t('Được giảm')}>
            <AmountWithPercent award={award} className={cn(num, 'text-success-text')} />
          </Figure>
          <Figure label={t('Còn phải đóng')}>
            <span className={cn(num, 'text-ink')}>{fmtVnd(award.payable_vnd, t)}</span>
          </Figure>
        </div>
        {/* Ai chi trả phần được giảm — luôn hiện cả hai (0 đ nếu không có) để SV biết rõ Nhà nước
            trả bao nhiêu, Trường ĐHQT hỗ trợ bao nhiêu. Thẳng cột với hai số đầu ở trên. */}
        <div className="border-t border-line2 pt-3">
          <div className="mb-2 text-xs font-medium text-muted">{t('Phần được giảm gồm')}</div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Figure label={t('Nhà nước chi trả')} note={<DecisionNote decision={award.decree_decision} />}>
              <span className={cn(part, 'text-ink')}>{fmtVnd(award.decree_amount_vnd, t)}</span>
            </Figure>
            <Figure label={t('Trường ĐHQT hỗ trợ')} note={<DecisionNote decision={award.school_decision} />}>
              <span className={cn(part, 'text-ink')}>{fmtVnd(award.school_support_vnd, t)}</span>
            </Figure>
          </div>
        </div>
        {award.capped_by_ceiling && (
          <p className="text-meta text-ink-2">
            {t('Nhà nước hỗ trợ tối đa {ceilingVnd} (= 5 tháng × mức trần học phí × {percent}); phần học phí còn lại thuộc mức {percent} do Trường hỗ trợ tiếp.', { ceilingVnd: fmtVnd(award.ceiling_vnd, t), percent: fmtPercent(award.percent) })}
          </p>
        )}
        <p className="text-meta text-muted">
          {t(award.term_label)}{award.basis && <> {t('· Căn cứ {basis}', { basis: t(award.basis) })}</>}
        </p>
      </div>
      {(award.payment_label || award.bank_account || award.note) && (
        <dl className="mt-4">
          {award.payment_label && (
            <Row label={t('Tình trạng học phí')}
                 value={<span className={cn(badge.base, award.payment_status === 'paid' ? badge.success : badge.warning)}>{t(award.payment_label)}</span>} />
          )}
          {award.bank_account && (
            <Row label={t('Tài khoản nhận')} value={[award.bank_account, award.bank_name].filter(Boolean).join(' · ')} />
          )}
          {award.note && <Row label={t('Ghi chú')} value={award.note} />}
        </dl>
      )}
    </>
  );
}

/** Thẻ "Kết quả miễn giảm học phí" — nhiều kỳ thì chọn kỳ bằng nút phía trên; chưa có kỳ nào thì báo trống. */
export function AwardCard({ awards }: { awards: TuitionExemptionAward[] }) {
  const t = useT();
  const [termCode, setTermCode] = useState(awards[0]?.term_code);
  const award = awards.find((a) => a.term_code === termCode) ?? awards[0];
  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <div>
          <h2 className={ui.sectionTitle}>
            <BadgeCheck size={16} className={accentIcon.success} />
            {t('Kết quả miễn giảm học phí')}
          </h2>
          <p className="mt-1 text-xs font-normal text-muted">
            {t('Theo danh sách kèm quyết định miễn giảm, hỗ trợ học phí của Trường')}
          </p>
        </div>
      </div>
      {!award ? (
        <div className="px-5 py-10 text-center">
          <p className="text-sm text-muted">{t('Bạn chưa có kết quả miễn giảm học phí.')}</p>
          <p className="mt-1.5 text-meta text-muted">
            {t('Kết quả hiện ở đây khi Trường ban hành danh sách miễn giảm của học kỳ.')}
          </p>
        </div>
      ) : (
      <div className="px-5 py-5">
        {awards.length > 1 && (
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={t('Chọn học kỳ')}>
            {awards.map((a) => (
              <button key={a.term_code} type="button" aria-pressed={a.term_code === award.term_code}
                      onClick={() => setTermCode(a.term_code)}
                      className={cn(badge.base, 'px-2.5 py-1 transition-colors coarse:min-h-11',
                                    a.term_code === award.term_code ? badge.info : cn(badge.neutral, 'hover:bg-surface-muted'))}>
                {t(a.term_label)}
              </button>
            ))}
          </div>
        )}
        <AwardDetails award={award} />
        <p className="mt-4 text-meta text-muted">
          {t('Thắc mắc về số tiền, vui lòng liên hệ Phòng Công tác Sinh viên (đối tượng, mức miễn giảm) hoặc Phòng Kế hoạch – Tài chính (chi trả).')}
        </p>
      </div>
      )}
    </section>
  );
}
