'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { BASE, LoadingBlock } from '../../shared';

/**
 * Chi tiết đơn nay là pop-up trên trang tổng quan (như "Chi tiết" đơn BHYT).
 * Giữ route này để link cũ (email, lịch sử trình duyệt) vẫn mở đúng đơn.
 */
export default function TuitionWaiverDetailRedirect() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = Number(params?.id);

  useEffect(() => {
    router.replace(id ? `${BASE}?don=${id}` : BASE);
  }, [id, router]);

  return <LoadingBlock className="h-48" />;
}
