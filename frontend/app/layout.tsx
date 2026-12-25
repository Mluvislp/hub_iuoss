import { Suspense } from 'react';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { Inter } from 'next/font/google';
import SupportWidget from '@/components/support-widget';
import GoogleAnalytics from '@/components/google-analytics';
import { I18nProvider } from '@/lib/i18n';
import { LOCALE_COOKIE, parseLocale } from '@/lib/i18n/config';
import './globals.css';

const inter = Inter({
  subsets: ['latin', 'vietnamese'],
  variable: '--font-inter',
  display: 'swap',
});

const currentLocale = () => parseLocale(cookies().get(LOCALE_COOKIE)?.value);

// Hai câu này viết thẳng cả hai thứ tiếng: từ điển (lib/i18n/en) chỉ nạp trong component client.
// i18n-ignore
export function generateMetadata(): Metadata {
  return currentLocale() === 'en'
    ? { title: 'IUOSS Hub — Student Portal', description: 'Student portal of International University, VNU-HCM (HCMIU)' }
    : { title: 'IUOSS Hub — Cổng thông tin sinh viên', description: 'Cổng thông tin sinh viên Trường Đại học Quốc tế HCMIU' };
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = currentLocale();
  return (
    <html lang={locale} className={inter.variable}>
      <body className="font-sans antialiased">
        {/* Suspense: bản tiếng Anh chờ nạp từ điển (chunk riêng) trước khi hydrate — xem lib/i18n/index.tsx. */}
        <Suspense fallback={null}>
          <I18nProvider initialLocale={locale}>
            {children}
            {/* Đặt ở root layout → có mặt trên MỌI trang, gồm cả màn hình đăng nhập. */}
            <SupportWidget />
          </I18nProvider>
        </Suspense>
        <GoogleAnalytics />
      </body>
    </html>
  );
}
