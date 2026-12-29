'use client';

/**
 * Chi tiết một đợt sinh hoạt công dân: chọn buổi / ca, đăng ký, đổi buổi, hủy (trong thời gian đăng ký).
 * Bố cục 2/3 + 1/3 (Polaris): trái = mô tả + đăng ký; phải = tóm tắt.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, CalendarDays, CheckCircle2, Clock, Flag, Info, Loader2, MapPin, Users } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { badge, notice, noticeIcon, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { hmdmy, timeLeft } from '@/components/volunteer';
import { SessionBadge, civicRange } from '@/components/civic';
import { CompletionCard } from '@/components/civic-completion';
import { RichText } from '@/components/rich-text';
import type { CivicSessionDetail } from '@/lib/types';

export default function CivicSessionPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const sessionId = Number(id);
  const [data, setData] = useState<CivicSessionDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [slot, setSlot] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const apply = (d: CivicSessionDetail) => {
    setData(d);
    const mine = d.my && d.my.status !== 'cancelled' ? d.my.slot_id : null;
    setSlot(mine ?? (d.slots.length === 1 ? d.slots[0].id : ''));
  };

  useEffect(() => {
    api.civic.detail(sessionId)
      .then(apply)
      .catch((err) => setLoadError(err instanceof ApiError && err.status === 404
        ? t('Không tìm thấy đợt hoặc sinh viên không thuộc đối tượng của đợt này.')
        : t('Không tải được thông tin đợt.')));
  }, [sessionId]);

  const back = (
    <Link href="/dashboard/sinh-hoat-cong-dan" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
      <ArrowLeft size={14} />{t('Sinh hoạt công dân')}
    </Link>
  );
  if (loadError) {
    return <div className="space-y-4">{back}<div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{t(loadError)}</p></div></div>;
  }
  if (!data) {
    return <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted"><Loader2 size={16} className="animate-spin" />{t('Đang tải…')}</div>;
  }

  const my = data.my;
  const registered = my?.status === 'registered';
  const decided = my?.status === 'completed' || my?.status === 'absent' || my?.status === 'failed';
  const hasMethods = !!data.completion?.methods.length;
  const open = data.registration_state === 'open' && !data.ended;
  const groupFull = !!data.group?.full && !registered;
  const canAct = open && !decided && (data.eligible || registered) && !groupFull;
  const changed = registered && slot !== my?.slot_id;

  async function run(action: 'register' | 'cancel') {
    if (action === 'register' && !slot) { setError(t('Chọn buổi / ca tham dự.')); return; }
    setBusy(true); setError(null); setFlash(null);
    try {
      const d = action === 'register' ? await api.civic.register(sessionId, slot) : await api.civic.cancel(sessionId);
      apply(d);
      setFlash(action === 'cancel' ? t('Đã hủy đăng ký.') : registered ? t('Đã đổi buổi / ca.') : t('Đăng ký thành công. Có mặt đúng giờ để được ghi nhận hoàn thành.'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Không gửi được, vui lòng thử lại.'));
      if (err instanceof ApiError && err.status === 409) api.civic.detail(sessionId).then(apply).catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {back}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold leading-snug text-ink">{data.title}</h1>
        <span className="mt-1"><SessionBadge s={data} /></span>
      </div>
      {flash && <div className={cn(notice.base, notice.success)}><CheckCircle2 className={noticeIcon.success} /><p>{t(flash)}</p></div>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <aside className="space-y-4 lg:order-2">
          <section className={ui.card}>
            <div className="space-y-3.5 px-5 py-4 text-sm">
              <div className="flex gap-3"><Flag size={16} className="mt-0.5 shrink-0 text-slate-400" />
                <div><p className="text-[0.75rem] text-muted">{t('Loại SHCD')}</p><p className="font-medium text-ink">{t(data.component_label)}</p></div></div>
              <div className="flex gap-3"><CalendarDays size={16} className="mt-0.5 shrink-0 text-slate-400" />
                <div><p className="text-[0.75rem] text-muted">{t('Thời gian')}</p><p className="font-medium text-ink">{civicRange(data.starts_at, data.ends_at)}</p>
                  {data.slots.length > 1 && <p className="text-[0.78rem] text-muted">{t('{count} buổi / ca', { count: data.slots.length })}</p>}</div></div>
              {data.location && <div className="flex gap-3"><MapPin size={16} className="mt-0.5 shrink-0 text-slate-400" />
                <div><p className="text-[0.75rem] text-muted">{t('Địa điểm')}</p><p className="font-medium text-ink">{data.location}</p></div></div>}
              {data.group && <div className="flex gap-3"><Users size={16} className="mt-0.5 shrink-0 text-slate-400" />
                <div><p className="text-[0.75rem] text-muted">{t('Nhóm đăng ký')}</p><p className="font-medium text-ink">{t(data.group.label)}</p>
                  {data.group.capacity != null && <p className="text-[0.78rem] text-muted">
                    {data.group.full ? t('Đã đủ số lượng') : t('Còn {capacity} / {capacity2} suất', { capacity: data.group.capacity - data.group.taken, capacity2: data.group.capacity })}</p>}</div></div>}
              <div className="flex gap-3"><Clock size={16} className="mt-0.5 shrink-0 text-slate-400" />
                <div><p className="text-[0.75rem] text-muted">{data.group ? t('Đăng ký / hủy (theo nhóm)') : t('Nhận đăng ký')}</p>
                  <p className="font-medium text-ink">{hmdmy(data.registration_opens_at)} – {hmdmy(data.registration_closes_at)}</p>
                  {open && <p className="text-[0.78rem] text-[#b45309]">{timeLeft(data.registration_closes_at, t)}</p>}</div></div>
            </div>
          </section>
        </aside>

        <div className="min-w-0 space-y-4 lg:order-1">
          {data.description && (
            <section className={ui.card}><div className="px-5 py-4"><RichText html={data.description} /></div></section>
          )}

          {decided && !hasMethods && (
            <div className={cn(notice.base, my?.status === 'completed' ? notice.success : notice.warning)}>
              {my?.status === 'completed' ? <CheckCircle2 className={noticeIcon.success} /> : <Info className={noticeIcon.warning} />}
              <p>{my?.status === 'completed'
                ? t('Phòng CTSV đã ghi nhận sinh viên hoàn thành SHCD {componentLabel}.', { componentLabel: t(data.component_label) })
                : my?.status === 'failed' ? t('Phòng CTSV ghi nhận sinh viên chưa đạt đợt này. Đăng ký đợt khác khi được mở.')
                  : my?.excused ? t('Phòng CTSV ghi nhận sinh viên vắng có phép ở đợt này. Đăng ký đợt khác khi được mở.')
                  : my?.partial ? t('Phòng CTSV ghi nhận sinh viên điểm danh không đủ số lần trong buổi. Liên hệ Phòng CTSV nếu có sai sót, hoặc đăng ký đợt khác khi được mở.')
                  : t('Phòng CTSV ghi nhận sinh viên vắng mặt ở đợt này. Đăng ký đợt khác khi được mở.')}
                {my?.note && <span className="block text-muted">{t('Ghi chú: {note}', { note: my.note })}</span>}</p>
            </div>
          )}

          <section className={ui.card}>
            <div className={ui.cardHeader}><h2 className={ui.sectionTitle}>{data.slots.length > 1 ? t('Chọn buổi / ca') : t('Buổi sinh hoạt')}</h2>
              {registered && <span className={cn(badge.base, badge.info)}>{t('Đã đăng ký')}</span>}</div>
            <div className="space-y-2 px-5 py-4">
              {data.slots.map((s) => {
                const chosen = slot === s.id;
                const blocked = s.full && my?.slot_id !== s.id;
                return (
                  <label key={s.id} className={cn('flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-3 transition-colors',
                    chosen ? 'border-primary bg-primary-soft ring-1 ring-primary-line' : 'border-line hover:bg-slate-50',
                    (blocked || !canAct) && !chosen && 'cursor-not-allowed opacity-60')}>
                    <input type="radio" name="slot" className="mt-1 accent-[#2563eb]" checked={chosen}
                      disabled={blocked || !canAct} onChange={() => { setSlot(s.id); setError(null); }} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink">{t(s.label || 'Buổi sinh hoạt')}</span>
                      <span className="block text-[0.8rem] text-muted">{civicRange(s.starts_at, s.ends_at)}{s.location && ` · ${s.location}`}</span>
                    </span>
                    {s.capacity != null && (
                      <span className={cn(badge.base, s.full ? badge.danger : badge.neutral)}>{s.full ? t('Đã đủ chỗ') : t('Còn {capacity} chỗ', { capacity: s.capacity - s.taken })}</span>
                    )}
                  </label>
                );
              })}

              {!data.eligible && !registered && !decided && (
                <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} /><p>{t(data.reason)}</p></div>
              )}
              {open && groupFull && !decided && (
                <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} />
                  <p>{t('{label} đã đủ số lượng đăng ký.', { label: t(data.group?.label) })}</p></div>
              )}
              {!open && !decided && (
                <div className={cn(notice.base, notice.neutral)}><Clock className={noticeIcon.neutral} />
                  <p>{data.ended ? t('Đợt đã kết thúc.') : data.locked_note ? t(data.locked_note) : data.registration_state === 'upcoming'
                    ? t('Mở nhận đăng ký lúc {registrationOpensAt}.', { registrationOpensAt: hmdmy(data.registration_opens_at) }) : t('Đợt đã hết thời gian nhận đăng ký.')}</p></div>
              )}
              {error && <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{t(error)}</p></div>}

              {canAct && (
                <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                  {registered && (
                    <button type="button" className={cn(ui.btnGhost, 'w-full sm:w-auto')} disabled={busy} onClick={() => run('cancel')}>{t('Hủy đăng ký')}</button>
                  )}
                  {(!registered || changed) && (
                    <button type="button" className={cn(ui.btnPrimary, 'w-full sm:w-auto')} disabled={busy || !slot} onClick={() => run('register')}>
                      {busy && <Loader2 size={15} className="animate-spin" />}{registered ? t('Đổi sang buổi này') : t('Đăng ký tham dự')}
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>

          <CompletionCard data={data} onChange={(d) => { apply(d); setFlash(t('Đã nộp minh chứng. Phòng CTSV sẽ duyệt và cập nhật tại đây.')); }} />
        </div>
      </div>
    </div>
  );
}
