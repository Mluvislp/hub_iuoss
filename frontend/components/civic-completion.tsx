'use client';

/**
 * Khối "Hoàn thành đợt" ở trang chi tiết đợt SHCD — chỉ hiện SAU KHI sinh viên được điểm danh có mặt (máy chủ không trả
 * gì trước đó): kết quả điểm danh + bài kiểm tra / minh chứng Phòng CTSV đã công khai; làm bài kiểm tra (trang riêng) và nộp / nộp lại minh chứng ngay tại đây.
 * Sinh viên hoàn thành khi đạt TẤT CẢ các cách — hệ thống tự ghi nhận.
 */

import { useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, ClipboardCheck, FileText, Loader2, Lock, Paperclip, Upload } from 'lucide-react';
import { useT, type TFunction } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { badge, notice, noticeIcon, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { hmdmy } from '@/components/volunteer';
import { METHOD_STATE_BADGE } from '@/components/civic';
import type { CivicCompletionItem, CivicSessionDetail } from '@/lib/types';

const ACCEPT = { any: 'image/*,application/pdf', image: 'image/*', pdf: 'application/pdf' };

function windowText(it: CivicCompletionItem, t: TFunction) {
  if (it.window === 'upcoming') return t('Mở lúc {time}', { time: hmdmy(it.opens_at ?? null) });
  if (it.window === 'open') return t('Hạn {time}', { time: hmdmy(it.closes_at ?? null) });
  if (it.window === 'closed') return t('Đã hết hạn');
  return '';
}

function Evidence({ sessionId, it, canAct, onDone }: {
  sessionId: number; it: CivicCompletionItem; canAct: boolean; onDone: (d: CivicSessionDetail) => void;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = canAct && it.window === 'open' && it.state !== 'approved';

  async function send() {
    if (!files.length) { setError(t('Chọn file minh chứng.')); return; }
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    setBusy(true); setError(null);
    try { onDone(await api.civic.evidence(sessionId, fd)); setFiles([]); if (input.current) input.current.value = ''; }
    catch (err) { setError(err instanceof ApiError ? err.message : t('Không gửi được, vui lòng thử lại.')); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-2">
      {it.instructions && <p className="whitespace-pre-line border-l-[3px] border-primary-line pl-3 text-[0.82rem] text-muted">{it.instructions}</p>}
      {it.note && (
        <div className={cn(notice.base, notice.warning)}><AlertCircle className={noticeIcon.warning} />
          <p>{t('Phòng CTSV trả lại: {note}. Nộp lại minh chứng trước hạn.', { note: it.note })}</p></div>
      )}
      {!!it.files?.length && (
        <ul className="space-y-1 text-[0.82rem] text-ink">
          {it.files.map((f, i) => <li key={i} className="flex items-center gap-1.5"><FileText size={14} className="text-slate-400" />{f.name}</li>)}
        </ul>
      )}
      {open && (
        <div className="space-y-2">
          {/* Nút tự vẽ: chữ trên ô chọn file mặc định theo ngôn ngữ trình duyệt, không theo ngôn ngữ đang chọn. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted">
            <label className={cn(ui.btnOutline, 'relative h-9 cursor-pointer overflow-hidden px-3 focus-within:ring-2 focus-within:ring-primary/40')}>
              <Paperclip size={14} />{t('Chọn file')}
              <input ref={input} type="file" multiple={(it.max_files ?? 1) > 1} accept={ACCEPT[it.accept ?? 'any']}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                onChange={(e) => { setFiles(Array.from(e.target.files ?? []).slice(0, it.max_files ?? 1)); setError(null); }} />
            </label>
            <span className="min-w-0 break-all">{files.length ? files.map((f) => f.name).join(', ') : t('Chưa chọn file')}</span>
          </div>
          <p className="text-[0.75rem] text-muted">{t('{acceptLabel} · tối đa {maxFiles} file · ảnh ≤ 5 MB, PDF ≤ 10 MB', { acceptLabel: t(it.accept_label), maxFiles: it.max_files })}{it.files?.length ? t(' · nộp lại sẽ thay file cũ') : ''}</p>
          {error && <p className="flex items-center gap-1 text-[0.8rem] text-danger-text"><AlertCircle size={13} />{t(error)}</p>}
          <button type="button" className={cn(ui.btnSecondary)} disabled={busy || !files.length} onClick={send}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}{it.files?.length ? t('Nộp lại minh chứng') : t('Nộp minh chứng')}
          </button>
        </div>
      )}
    </div>
  );
}

export function CompletionCard({ data, onChange }: { data: CivicSessionDetail; onChange: (d: CivicSessionDetail) => void }) {
  const t = useT();
  const c = data.completion;
  if (!c?.methods.length) return null;
  const st = data.my?.status;
  const canAct = st === 'registered' || st === 'completed' || st === 'failed';
  return (
    <section className={ui.card}>
      <div className={ui.cardHeader}>
        <h2 className={ui.sectionTitle}><ClipboardCheck size={16} className="text-slate-500" />{t('Hoàn thành đợt')}</h2>
        {st === 'completed' && <span className={cn(badge.base, badge.success)}><CheckCircle2 size={12} />{t('Đã hoàn thành')}</span>}
      </div>
      <div className="divide-y divide-line2 px-5 pb-2">
        {c.items.map((it) => (
          <div key={it.method} className="space-y-2 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-ink">{t(it.label)}</p>
              <span className={cn(badge.base, METHOD_STATE_BADGE[it.state] ?? badge.neutral)}>
                {t(it.state_label)}{it.score ? ` · ${it.score}/${it.max_score}` : ''}
              </span>
              {it.method !== 'attendance' && windowText(it, t) && <span className="text-[0.78rem] text-muted">{windowText(it, t)}</span>}
            </div>
            {it.locked && canAct && (
              <div className={cn(notice.base, notice.neutral)}><Lock className={noticeIcon.neutral} />
                <p>{t('Mở sau khi được điểm danh có mặt.')}</p></div>
            )}
            {it.method === 'quiz' && (
              <div className="space-y-2">
                {(it.total ?? 0) > 1 && <p className="text-[0.82rem] text-muted">{t('Đã đạt {passed}/{total} bài.', { passed: it.passed, total: it.total })}</p>}
                {it.quizzes?.map((z) => (
                  <div key={z.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-line2 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">{z.title}
                        <span className={cn(badge.base, METHOD_STATE_BADGE[z.state] ?? badge.neutral)}>{t(z.state_label)}</span></p>
                      <p className="text-[0.78rem] text-muted">
                        {z.ready ? t('{questions} câu · thang {maxScore} · đạt từ {passScore}{x} · {x2}', { questions: z.questions, maxScore: z.max_score, passScore: z.pass_score, x: z.time_limit ? t(' · làm trong {timeLimit} phút', { timeLimit: z.time_limit }) : '', x2: z.window === 'upcoming' ? t('mở {opensAt}', { opensAt: hmdmy(z.opens_at) }) : z.window === 'open' ? t('hạn {closesAt}', { closesAt: hmdmy(z.closes_at) }) : t('đã hết hạn') })
                          : t('Phòng CTSV đang soạn bài này.')}
                        {z.expired && z.state === 'todo' && <span className="block text-danger-text">{t('Đã hết giờ làm bài — bài không được nộp.')}</span>}
                      </p>
                    </div>
                    {z.score && <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">{t('{score}/{maxScore} điểm', { score: z.score, maxScore: z.max_score })}</span>}
                    {canAct && !it.locked && z.ready && z.state === 'todo' && !z.expired && (z.window === 'open' || z.started) && (
                      <Link href={`/dashboard/sinh-hoat-cong-dan/${data.id}/quiz/${z.id}`}
                        className={cn(ui.btnPrimary, 'h-9')}>
                        {z.started ? t('Tiếp tục làm bài') : t('Làm bài')}
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            )}
            {it.method === 'evidence' && <Evidence sessionId={data.id} it={it} canAct={canAct && !it.locked} onDone={onChange} />}
          </div>
        ))}
      </div>
    </section>
  );
}
