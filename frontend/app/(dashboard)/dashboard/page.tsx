'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Plus, AlertCircle, Loader2, UserRound, ShieldCheck, FileText, ChevronRight,
  History, MessageSquare, Flag,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { getSession } from '@/lib/auth';
import { useFeatures } from '@/lib/features';
import { formatDate, formatDateTime, cn } from '@/lib/utils';
import { ui, badge, accentIcon, notice, noticeIcon } from '@/lib/ui';
import { HealthValidityBadge } from '@/components/health-insurance';
import { ProgressGrid, RESULT_BADGE } from '@/components/civic';
import type { CivicProgress } from '@/lib/types';
import type { DashboardData, StudentSession } from '@/lib/types';
import {
  REQUEST_TYPE_LABELS as TYPE_LABELS,
  REQUEST_STATUS_LABELS as STATUS_LABELS,
  REQUEST_STATUS_STYLES as STATUS_STYLES,
} from '@/lib/types';

type Accent = keyof typeof accentIcon;

// ── Panel (border + icon accent theo section) ────────────────────────────────
function Panel({
  title, icon: Icon, accent = 'primary', action, children, bodyClassName,
}: {
  title: string;
  icon?: React.ElementType;
  accent?: Accent;
  action?: React.ReactNode;
  children: React.ReactNode;
  bodyClassName?: string;
}) {
  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={cn(ui.sectionTitle, 'min-w-0')}>
          {Icon && <Icon size={16} className={cn('shrink-0', accentIcon[accent])} />}
          {title}
        </h2>
        {action}
      </div>
      <div className={bodyClassName ?? 'px-5 py-4'}>{children}</div>
    </section>
  );
}

// ── Sinh hoạt công dân: tiến độ gọn + số đợt đang mở cho SV ─────────────────
function CivicPanel() {
  const t = useT();
  const [data, setData] = useState<{ progress: CivicProgress; open: number } | null>(null);
  useEffect(() => {
    api.civic.overview()
      .then((d) => setData({
        progress: d.progress,
        open: d.sessions.filter((s) => !s.ended && s.registration_state === 'open' && s.eligible && !s.my).length,
      }))
      .catch(() => setData(null));
  }, []);
  if (!data || data.progress.result === 'not_applicable') return null;
  const p = data.progress;
  return (
    <Panel title={t('Sinh hoạt công dân')} icon={Flag}
      action={<span className={cn(badge.base, RESULT_BADGE[p.result])}>{t(p.result_label)}</span>}>
      <ProgressGrid p={p} compact />
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        {data.open > 0 && <span className="text-[0.82rem] text-[#b45309]">{t('{open} đợt đang nhận đăng ký', { open: data.open })}</span>}
        <Link href="/dashboard/sinh-hoat-cong-dan" className="inline-flex items-center gap-1 text-[0.82rem] font-medium text-primary-text hover:underline">
          {t('Xem chi tiết')}<ChevronRight size={14} />
        </Link>
      </div>
    </Panel>
  );
}

// ── Definition row (empty = italic muted) ────────────────────────────────────
function DefRow({ label, value }: { label: string; value: React.ReactNode }) {
  const t = useT();
  return (
    <div className={ui.dtRow}>
      <span className={ui.dtLabel}>{t(label)}</span>
      <span className={ui.dtValue}>
        {value ?? <span className="italic font-normal text-muted">{t('Chưa cập nhật')}</span>}
      </span>
    </div>
  );
}

function ProfileItem({ label, children }: { label: string; children: React.ReactNode }) {
  const t = useT();
  return (
    <div className="min-w-0 sm:px-5 sm:first:pl-0">
      <dt className={ui.label}>{t(label)}</dt>
      <dd className="mt-1 text-sm font-medium text-ink">{children}</dd>
    </div>
  );
}

export default function DashboardPage() {
  const t = useT();
  const [session, setSession] = useState<StudentSession | null>(null);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const { features } = useFeatures();

  useEffect(() => {
    setSession(getSession() as StudentSession | null);
    api.dashboard.get()
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : t('Không thể tải dữ liệu.')))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64 text-muted">
        <Loader2 size={26} className="animate-spin" />
      </div>
    );
  }

  const { student, health_insurance, confirmation_requests } = data ?? {};
  const isActive = student?.current_status?.status_group === 'ACTIVE';

  return (
    <div className="space-y-6">

      {/* ── Hero / greeting ───────────────────────────────── */}
      <section>
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-headline font-semibold text-ink">
              {t('Xin chào, {fullName}', { fullName: session?.full_name ?? '—' })}
            </h1>
            <p className="text-sm text-muted mt-1">
              {t('Cổng dịch vụ sinh viên — Trường Đại học Quốc tế, ĐHQG-HCM')}
            </p>
          </div>
          {features.document_requests && (
            <Link prefetch href="/dashboard/requests/new" className={ui.btnPrimary}>
              <Plus size={16} />
              {t('Tạo yêu cầu giấy tờ')}
            </Link>
          )}
        </div>
      </section>

      {error && (
        <div className={cn(notice.base, notice.warning)}>
          <AlertCircle className={noticeIcon.warning} />
          {t(error)}
        </div>
      )}

      {!student && !error && (
        <div className={cn(notice.base, notice.warning)}>
          <AlertCircle className={noticeIcon.warning} />
          <span>
            {t.rich('Tài khoản <b>{ldapUid}</b> chưa được liên kết với hồ sơ sinh viên. Vui lòng liên hệ Phòng CTSV để được hỗ trợ.', { ldapUid: session?.ldap_uid, b: (c) => <strong>{c}</strong> })}
          </span>
        </div>
      )}

      {/* ── Hồ sơ sinh viên ───────────────────────────────── */}
      {student && (
        <Panel title={t('Hồ sơ sinh viên')} icon={UserRound} accent="primary">
          <dl className="grid grid-cols-2 gap-y-4 sm:grid-cols-4 sm:divide-x sm:divide-line2">
            <ProfileItem label={t('Mã số sinh viên')}>
              <span className="font-mono font-semibold">{student.current_student_code}</span>
            </ProfileItem>
            <ProfileItem label={t('Khoa')}>
              {t(student.current_department?.name_vi ?? student.current_department?.code) ?? '—'}
            </ProfileItem>
            <ProfileItem label={t('Bậc đào tạo')}>{t(student.current_degree_level?.name ?? '—')}</ProfileItem>
            <ProfileItem label={t('Trạng thái')}>
              <span className={cn(badge.base, isActive ? badge.success : badge.neutral)}>
                {t(student.current_status?.name_vi ?? '—')}
              </span>
            </ProfileItem>
          </dl>
        </Panel>
      )}

      {/* ── Bảo hiểm y tế ─────────────────────────────────── */}
      <Panel
        title={t('Bảo hiểm y tế')}
        icon={ShieldCheck}
        accent="success"
        action={
          health_insurance && <HealthValidityBadge validUntil={health_insurance.valid_until} />
        }
      >
        {health_insurance ? (
          <>
            <dl>
              <DefRow
                label={t('Mã thẻ BHYT')}
                value={<span className="font-mono text-meta">{health_insurance.medical_insurance_code}</span>}
              />
              {/* Ưu tiên tên cơ sở; mã lạ (không có trong danh mục) thì hiện mã. */}
              <DefRow
                label={t('Nơi đăng ký KCB')}
                value={health_insurance.hospital_name || health_insurance.hospital_code || null}
              />
              <DefRow label={t('Giá trị đến')} value={formatDate(health_insurance.valid_until)} />
            </dl>
            <Link
              href="/dashboard/bao-hiem-y-te"
              className="mt-3 inline-flex items-center gap-1 text-meta font-medium text-primary-text hover:underline"
            >
              {t('Xem chi tiết')}
              <ChevronRight size={14} />
            </Link>
          </>
        ) : (
          <p className="py-6 text-center text-sm text-muted">{t('Chưa có thông tin bảo hiểm y tế.')}</p>
        )}
      </Panel>

      {features.civic_activities && <CivicPanel />}

      {/* ── Yêu cầu giấy tờ gần đây ────────────────────────── */}
      {features.document_requests && (
      <Panel
        title={t('Yêu cầu giấy tờ gần đây')}
        icon={FileText}
        accent="primary"
        bodyClassName={confirmation_requests?.length ? 'p-0' : 'px-5 py-4'}
        action={
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/dashboard/requests"
              className={cn(ui.btnSecondary, 'whitespace-nowrap')}
              aria-label={t('Lịch sử')}
              title={t('Lịch sử')}
            >
              <History size={15} />
              <span className="hidden sm:inline">{t('Lịch sử')}</span>
            </Link>
            <Link
              href="/dashboard/requests/new"
              className={cn(ui.btnSecondary, 'whitespace-nowrap')}
              aria-label={t('Tạo yêu cầu')}
              title={t('Tạo yêu cầu')}
            >
              <Plus size={15} />
              <span className="hidden sm:inline">{t('Tạo yêu cầu')}</span>
            </Link>
          </div>
        }
      >
        {confirmation_requests?.length ? (
          <>
          {/* Điện thoại: danh sách dòng (bảng 6 cột bị cắt cột "Xem" ở khổ 375px). */}
          <ul className="divide-y divide-line2 sm:hidden">
            {confirmation_requests.map((req) => (
              <li key={req.id}>
                <Link href={`/dashboard/requests/${req.id}`} className="flex items-start gap-3 px-4 py-3.5 active:bg-[#f9fafb]">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink text-sm">{t(TYPE_LABELS[req.request_type])}</span>
                      <span className={cn(badge.base, STATUS_STYLES[req.status])}>{t(STATUS_LABELS[req.status])}</span>
                    </div>
                    <p className="mt-1 line-clamp-1 text-[0.82rem] text-slate-600">{t(req.purpose)}</p>
                    <p className="mt-0.5 text-[0.75rem] text-muted">{formatDateTime(req.created_at)}</p>
                  </div>
                  <ChevronRight size={16} className="mt-1 shrink-0 text-slate-400" />
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-surface-subtle text-xs text-muted border-b border-line">
                  <th className="text-left font-medium px-5 py-2.5">{t('Loại giấy')}</th>
                  <th className="text-left font-medium px-5 py-2.5 hidden sm:table-cell">{t('Mục đích')}</th>
                  <th className="text-left font-medium px-5 py-2.5 hidden md:table-cell">{t('Ngày tạo')}</th>
                  <th className="text-left font-medium px-5 py-2.5">{t('Trạng thái')}</th>
                  <th className="text-left font-medium px-5 py-2.5 hidden lg:table-cell">{t('Trao đổi')}</th>
                  <th className="px-5 py-2.5"><span className="sr-only">{t('Xem chi tiết')}</span></th>
                </tr>
              </thead>
              <tbody>
                {confirmation_requests.map((req) => (
                  <tr
                    key={req.id}
                    className="border-b border-line2 last:border-0 hover:bg-surface-subtle transition-colors"
                  >
                    <td className="px-5 py-3.5 font-medium text-ink whitespace-nowrap align-top">
                      {t(TYPE_LABELS[req.request_type])}
                    </td>
                    <td className="px-5 py-3.5 text-ink-3 hidden sm:table-cell max-w-[260px] align-top">
                      <span className="line-clamp-2" title={t(req.purpose)}>{t(req.purpose)}</span>
                    </td>
                    <td className="px-5 py-3.5 text-muted text-meta hidden md:table-cell whitespace-nowrap align-top">
                      {formatDateTime(req.created_at)}
                    </td>
                    <td className="px-5 py-3.5 align-top">
                      <span className={cn(badge.base, STATUS_STYLES[req.status])}>
                        {t(STATUS_LABELS[req.status])}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-ink-3 hidden lg:table-cell align-top">
                      {req.comment_count > 0 ? (
                        <span className={cn(badge.base, badge.neutral)}>
                          <MessageSquare size={12} />
                          {req.comment_count}
                        </span>
                      ) : (
                        <span className="italic text-muted">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 align-top whitespace-nowrap">
                      <Link
                        href={`/dashboard/requests/${req.id}`}
                        className="text-meta font-medium text-primary-text hover:underline"
                      >
                        {t('Xem')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        ) : (
          <div className="py-10 text-center">
            <p className="text-sm text-muted">{t('Chưa có yêu cầu nào.')}</p>
            <Link href="/dashboard/requests/new" className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary-text hover:underline">
              <Plus size={15} />
              {t('Tạo yêu cầu đầu tiên')}
            </Link>
          </div>
        )}
      </Panel>
      )}
    </div>
  );
}
