'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle, Check, ChevronRight, Home, Loader2, PencilLine, ShieldCheck,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import type { OffCampusForm, Province } from '@/lib/types';
import { DeclarationFields, DeclarationSummary, useDeclarationDraft } from './DeclarationForm';
import { FormBusy } from '@/components/form-busy';

/* Trang "Khai báo ngoại trú" (/khai-bao-ngoai-tru, tạm đóng sau cờ FEATURE_OFFCAMPUS).
   Thân form (3 khối cá nhân / thường trú / tạm trú) và trạng thái đang nhập nằm ở
   DeclarationForm.tsx — dùng chung với phần 1 của trang Khám sức khỏe. */

export default function DeclarationPage() {
  const t = useT();
  const [form, setForm] = useState<OffCampusForm | null>(null);
  const [provinces, setProvinces] = useState<Province[]>([]);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const draft = useDeclarationDraft(form, 'offcampus');

  useEffect(() => {
    api.offcampus
      .form()
      .then(setForm)
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : t('Không tải được dữ liệu.')));
    api.locations.provinces().then(setProvinces).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loadError) {
    return (
      <div className="max-w-[820px]">
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-danger-soft border border-danger-line text-danger-text text-sm">
          <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />{t(loadError)}
        </div>
      </div>
    );
  }
  if (!form) {
    return (
      <div className="flex items-center justify-center py-20 text-muted">
        <Loader2 size={22} className="animate-spin mr-2" /> {t('Đang tải…')}
      </div>
    );
  }

  if (success) {
    return (
      <div className="max-w-[820px]">
        <div className={cn(ui.card, 'p-8 text-center')}>
          <div className="w-11 h-11 rounded-full bg-success-soft border border-success-line flex items-center justify-center mx-auto mb-4">
            <Check size={22} className="text-success-text" />
          </div>
          <h2 className="text-lg font-semibold text-ink">{t('Đã ghi nhận khai báo')}</h2>
          <p className="text-sm text-muted mt-2">
            {t('Thông tin đã được cập nhật vào hồ sơ. Cần thay đổi thì gửi tại trang Thông tin cá nhân.')}
          </p>
          <div className="mt-6 flex items-center justify-center gap-2">
            <Link href="/dashboard" className={ui.btnPrimary}>{t('Về Bảng thông tin')}</Link>
            <button type="button" className={ui.btnOutline}
                    onClick={() => { setSuccess(false); window.location.reload(); }}>
              {t('Xem lại khai báo')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Đã khai và chưa được mở lại → chỉ xem, không hiện form.
  if (form.locked) {
    return (
      <div className="max-w-[820px] space-y-4">
        <nav className="flex items-center gap-1.5 text-[0.82rem] text-muted">
          <Link href="/dashboard" className="hover:text-ink">{t('Bảng thông tin')}</Link>
          <ChevronRight size={14} className="text-slate-400" />
          <span className="text-ink font-medium">{t('Khai báo ngoại trú')}</span>
        </nav>

        <div className={ui.card}>
          <div className="px-6 py-5 border-b border-line">
            <h1 className="flex items-center gap-2 text-[1.05rem] font-semibold text-ink">
              <ShieldCheck size={17} className="text-success-text" />
              {t('Bạn đã hoàn tất khai báo')}
            </h1>
            <p className="text-sm text-muted mt-1">
              {form.declared_on
                ? t('Bạn đã gửi khai báo ngày {x}. ', { x: new Date(form.declared_on).toLocaleDateString('vi-VN') })
                : ''}
              {t('Thông tin bên dưới đang được dùng làm hồ sơ chính thức. Cần thay đổi thì gửi tại trang Thông tin cá nhân.')}
            </p>
          </div>

          <div className="px-6 py-5 space-y-6">
            <DeclarationSummary form={form} />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Link href="/dashboard/thong-tin-ca-nhan" className={ui.btnOutline}>
                <PencilLine size={15} /> {t('Đến trang Thông tin cá nhân')}
              </Link>
              <Link href="/dashboard" className={ui.btnPrimary}>{t('Về Bảng thông tin')}</Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setError('');
    draft.setFieldErrors({});

    // Chặn sớm ở client cho các ô bắt buộc — lỗi còn lại để server quyết.
    const local = draft.validate();
    if (Object.keys(local).length) {
      draft.setFieldErrors(local);
      setError(t('Vui lòng kiểm tra lại các ô được đánh dấu.'));
      return;
    }

    setSaving(true);
    try {
      await api.offcampus.submit(draft.payload());
      setSuccess(true);
    } catch (e) {
      if (e instanceof ApiError && e.data?.errors) {
        draft.setFieldErrors(e.data.errors as Record<string, string>);
        setError(t('Vui lòng kiểm tra lại các ô được đánh dấu.'));
      } else {
        setError(e instanceof ApiError ? e.message : t('Không gửi được khai báo.'));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-[820px] space-y-4">
      <nav className="flex items-center gap-1.5 text-[0.82rem] text-muted">
        <Link href="/dashboard" className="hover:text-ink">{t('Bảng thông tin')}</Link>
        <ChevronRight size={14} className="text-slate-400" />
        <span className="text-ink font-medium">{t('Khai báo ngoại trú')}</span>
      </nav>

      <div className={ui.card}>
        <div className="px-6 py-5 border-b border-line">
          <h1 className="flex items-center gap-2 text-[1.05rem] font-semibold text-ink">
            <Home size={17} className="text-slate-500" />
            {t('Khai báo thông tin ngoại trú')}
          </h1>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5">
          <FormBusy busy={saving} label={t('Đang gửi khai báo…')} className="space-y-7">
          {error && (
            <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-lg bg-danger-soft border border-danger-line text-danger-text text-sm">
              <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />{t(error)}
            </div>
          )}

          <DeclarationFields form={form} draft={draft} provinces={provinces} />

          <div className="flex items-center justify-end gap-2 pt-1 border-t border-line2">
            <Link href="/dashboard" className={ui.btnGhost}>{t('Hủy')}</Link>
            <button type="submit" disabled={saving} className={ui.btnPrimary}>
              {saving ? <><Loader2 size={15} className="animate-spin" /> {t('Đang gửi…')}</> : t('Gửi khai báo')}
            </button>
          </div>
          </FormBusy>
        </form>
      </div>
    </div>
  );
}
