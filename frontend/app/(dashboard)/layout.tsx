'use client';

import { useState, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import Sidebar from '@/components/layout/sidebar';
import Topbar from '@/components/layout/topbar';
import ComingSoon from '@/components/coming-soon';
import ProfileReminder from '@/components/profile-reminder';
import { BHYT_HOME, getSession, isBhytOnly } from '@/lib/auth';
import { useFeatures, featureForRoute, FEATURE_META } from '@/lib/features';
import type { StudentSession } from '@/lib/types';

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Bảng thông tin',
  '/dashboard/bao-hiem-y-te': 'Bảo hiểm y tế',
  '/dashboard/bao-hiem-y-te/doi-noi-kcb': 'Bảo hiểm y tế',
  '/dashboard/sinh-hoat-cong-dan': 'Sinh hoạt công dân',
  '/dashboard/khai-bao-ngoai-tru': 'Khai báo ngoại trú',
  '/dashboard/kham-suc-khoe': 'Khám sức khỏe',
  '/dashboard/mien-giam-hoc-phi': 'Miễn giảm học phí',
  '/dashboard/mien-giam-hoc-phi/nop-ho-so': 'Miễn giảm học phí',
  '/dashboard/bang-tot-nghiep': 'Nộp bằng tốt nghiệp THPT',
  '/dashboard/requests/new': 'Yêu cầu giấy tờ',
  '/dashboard/requests/other': 'Yêu cầu giấy tờ',
  '/dashboard/requests/deferment': 'Yêu cầu giấy tờ',
  '/dashboard/requests/thuong-binh': 'Yêu cầu giấy tờ',
  '/dashboard/requests/bank-loan': 'Yêu cầu giấy tờ',
  '/dashboard/requests/english': 'Yêu cầu giấy tờ',
  '/dashboard/hoi-dap': 'Hỏi đáp',
  '/dashboard/hoi-dap/new': 'Hỏi đáp',
  '/dashboard/su-kien': 'Sự kiện phòng CTSV',
};

/** Trang con có id động (/hoi-dap/123, /mien-giam-hoc-phi/ho-so/12) không nằm trong bảng trên → tên tính năng. */
function titleFor(pathname: string): string {
  if (PAGE_TITLES[pathname]) return PAGE_TITLES[pathname];
  const feature = featureForRoute(pathname);
  return feature ? FEATURE_META[feature].label : 'IUOSS Hub';
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [session, setSession] = useState<StudentSession | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const { features, ready } = useFeatures();

  useEffect(() => {
    setSession(getSession() as StudentSession | null);
    setSessionReady(true);
  }, []);

  // Học viên cao học chỉ dùng phần Bảo hiểm y tế: mọi trang khác (kể cả
  // /dashboard) chuyển về đó. Backend cũng chặn API ngoài BHYT, đây chỉ để không
  // ai thấy trang trống báo lỗi.
  const bhytOnly = isBhytOnly(session as Record<string, unknown> | null);
  const outsideBhyt = bhytOnly
    && pathname !== BHYT_HOME && !pathname.startsWith(BHYT_HOME + '/');

  useEffect(() => {
    if (outsideBhyt) router.replace(BHYT_HOME);
  }, [outsideBhyt, router]);

  // Chặn ở MỘT chỗ cho mọi tính năng chưa mở: route thuộc tính năng đang tắt thì
  // thay nội dung bằng trang chờ, không cần từng page tự kiểm tra.
  const routeFeature = featureForRoute(pathname);
  const pending = routeFeature !== null && !features[routeFeature];

  const title = pending && routeFeature
    ? FEATURE_META[routeFeature].label
    : titleFor(pathname);

  return (
    <div className="min-h-screen bg-canvas">
      <Sidebar
        session={session}
        features={features}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="lg:pl-[260px] flex flex-col min-h-screen">
        <Topbar title={title} session={session} onMenuClick={() => setSidebarOpen(true)} />
        <main className="flex-1">
          {/* pb-24 trên điện thoại: nút hỗ trợ nổi (48px, góc dưới phải) không che nội dung cuối trang. */}
          <div className="max-w-content px-4 sm:px-8 pt-5 pb-24 sm:py-8">
            {/* Chưa biết cờ → chờ, tránh chớp nội dung rồi đổi sang trang chờ. */}
            {!sessionReady || outsideBhyt || (!ready && routeFeature) ? (
              <div className="flex items-center justify-center h-64 text-muted">
                <Loader2 size={26} className="animate-spin" />
              </div>
            ) : pending && routeFeature ? (
              <ComingSoon feature={routeFeature} />
            ) : (
              children
            )}
          </div>
        </main>
      </div>
      {sessionReady && ready && !bhytOnly && features.personal_info && <ProfileReminder />}
    </div>
  );
}
