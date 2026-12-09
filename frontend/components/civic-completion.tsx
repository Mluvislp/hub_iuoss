'use client';

/**
 * Khối "Hoàn thành đợt" ở trang chi tiết đợt SHCD: các cách Phòng CTSV chọn (điểm danh · bài quiz · minh chứng)
 * và tiến độ của chính sinh viên; làm quiz (trang riêng) và nộp / nộp lại minh chứng ngay tại đây.
 * Sinh viên hoàn thành khi đạt TẤT CẢ các cách — hệ thống tự ghi nhận.
 */

import { useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, ClipboardCheck, FileText, Loader2, Lock, Upload } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { badge, notice, noticeIcon, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { hmdmy } from '@/components/volunteer';
import { METHOD_STATE_BADGE } from '@/components/civic';
import type { CivicCompletionItem, CivicSessionDetail } from '@/lib/types';

const ACCEPT = { any: 'image/*,application/pdf', image: 'image/*', pdf: 'application/pdf' };

function windowText(it: CivicCompletionItem) {
  if (it.window === 'upcoming') return `Mở lúc ${hmdmy(it.opens_at ?? null)}`;
  if (it.window === 'open') return `Hạn ${hmdmy(it.closes_at ?? null)}`;
  if (it.window === 'closed') return 'Đã hết hạn';
  return '';
}

function Evidence({ sessionId, it, canAct, onDone }: {
  sessionId: number; it: CivicCompletionItem; canAct: boolean; onDone: (d: CivicSessionDetail) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = canAct && it.window === 'open' && it.state !== 'approved';

  async function send() {
    if (!files.length) { setError('Chọn file minh chứng.'); return; }
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    setBusy(true); setError(null);
    try { onDone(await api.civic.evidence(sessionId, fd)); setFiles([]); if (input.current) input.current.value = ''; }
    catch (err) { setError(err instanceof ApiError ? err.message : 'Không gửi được, vui lòng thử lại.'); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-2">
      {it.instructions && <p className="whitespace-pre-line border-l-[3px] border-primary-line pl-3 text-[0.82rem] text-muted">{it.instructions}</p>}
      {it.note && (
        <div className={cn(notice.base, notice.warning)}><AlertCircle className={noticeIcon.warning} />
          <p>Phòng CTSV trả lại: {it.note}. Nộp lại minh chứng trước hạn.</p></div>
      )}
      {!!it.files?.length && (
        <ul className="space-y-1 text-[0.82rem] text-ink">
          {it.files.map((f, i) => <li key={i} className="flex items-center gap-1.5"><FileText size={14} className="text-slate-400" />{f.name}</li>)}
        </ul>
      )}
      {open && (
        <div className="space-y-2">
          <input ref={input} type="file" multiple={(it.max_files ?? 1) > 1} accept={ACCEPT[it.accept ?? 'any']}
            className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border file:border-line file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-primary-text hover:file:bg-slate-50"
            onChange={(e) => { setFiles(Array.from(e.target.files ?? []).slice(0, it.max_files ?? 1)); setError(null); }} />
          <p className="text-[0.75rem] text-muted">{it.accept_label} · tối đa {it.max_files} file · ảnh ≤ 5 MB, PDF ≤ 10 MB{it.files?.length ? ' · nộp lại sẽ thay file cũ' : ''}</p>
          {error && <p className="flex items-center gap-1 text-[0.8rem] text-danger-text"><AlertCircle size={13} />{error}</p>}
          <button type="button" className={cn(ui.btnSecondary)} disabled={busy || !files.length} onClick={send}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}{it.files?.length ? 'Nộp lại minh chứng' : 'Nộp minh chứng'}
          </button>
        </div>
      )}
    </div>
  );
}

export function CompletionCard({ data, onChange }: { data: CivicSessionDetail; onChange: (d: CivicSessionDetail) => void }) {
  const c = data.completion;
  if (!c?.methods.length) return null;
  const st = data.my?.status;
  const canAct = st === 'registered' || st === 'completed' || st === 'failed';
  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}><ClipboardCheck size={16} className="text-slate-500" />Hoàn thành đợt</h2>
        {st === 'completed' && <span className={cn(badge.base, badge.success)}><CheckCircle2 size={12} />Đã hoàn thành</span>}
      </div>
      <div className="space-y-1 px-5 pt-3 text-[0.82rem] text-muted">
        Hoàn thành khi đạt đủ: <span className="font-medium text-ink">{c.items.map((i) => i.label).join(' + ')}</span>.
        {!canAct && ' Đăng ký đợt để làm bài / nộp minh chứng.'}
      </div>
      <div className="divide-y divide-line2 px-5 pb-2">
        {c.items.map((it) => (
          <div key={it.method} className="space-y-2 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-ink">{it.label}</p>
              <span className={cn(badge.base, METHOD_STATE_BADGE[it.state] ?? badge.neutral)}>
                {it.state_label}{it.score ? ` · ${it.score}/${it.max_score}` : ''}
              </span>
              {it.method !== 'attendance' && windowText(it) && <span className="text-[0.78rem] text-muted">{windowText(it)}</span>}
            </div>
            {it.method === 'attendance' && <p className="text-[0.82rem] text-muted">Có mặt đúng buổi đã chọn — Phòng CTSV điểm danh tại chỗ.
              {c.items.length > 1 && ' Bắt buộc: có mặt rồi mới làm được các phần còn lại.'}</p>}
            {it.locked && canAct && (
              <div className={cn(notice.base, notice.neutral)}><Lock className={noticeIcon.neutral} />
                <p>Mở sau khi Phòng CTSV điểm danh sinh viên <b>có mặt</b>.</p></div>
            )}
            {it.method === 'quiz' && (
              <div className="space-y-2">
                {(it.total ?? 0) > 1 && <p className="text-[0.82rem] text-muted">Phải đạt cả {it.total} bài · đã đạt {it.passed}/{it.total}.</p>}
                {it.quizzes?.map((z) => (
                  <div key={z.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-line2 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">{z.title}
                        <span className={cn(badge.base, METHOD_STATE_BADGE[z.state] ?? badge.neutral)}>{z.state_label}{z.score ? ` · ${z.score}/${z.max_score}` : ''}</span></p>
                      <p className="text-[0.78rem] text-muted">
                        {z.ready ? `${z.questions} câu · thang ${z.max_score} · đạt từ ${z.pass_score}${z.time_limit ? ` · làm trong ${z.time_limit} phút` : ''} · ${z.window === 'upcoming' ? `mở ${hmdmy(z.opens_at)}` : z.window === 'open' ? `hạn ${hmdmy(z.closes_at)}` : 'đã hết hạn'}`
                          : 'Phòng CTSV đang soạn bài này.'}
                        {z.expired && z.state === 'todo' && <span className="block text-danger-text">Đã hết giờ làm bài — bài không được nộp.</span>}
                      </p>
                    </div>
                    {canAct && !it.locked && z.ready && !(z.expired && z.state === 'todo') && (z.window === 'open' || z.state !== 'todo' || z.started) && (
                      <Link href={`/dashboard/sinh-hoat-cong-dan/${data.id}/quiz/${z.id}`}
                        className={cn(z.state === 'todo' ? ui.btnPrimary : ui.btnSecondary, 'h-9')}>
                        {z.state !== 'todo' ? 'Xem bài đã nộp' : z.started ? 'Tiếp tục làm bài' : 'Làm bài'}
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            )}
            {it.method === 'evidence' && (it.published === false
              ? <p className="text-[0.82rem] text-muted">Phòng CTSV chưa công khai cách nộp minh chứng.</p>
              : <Evidence sessionId={data.id} it={it} canAct={canAct && !it.locked} onDone={onChange} />)}
          </div>
        ))}
      </div>
    </section>
  );
}
