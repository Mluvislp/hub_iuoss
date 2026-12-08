'use client';

/**
 * Bài quiz của một đợt SHCD. Nộp MỘT lần; câu chọn đáp án chấm ngay, câu tự luận Phòng CTSV chấm sau.
 * Đã nộp ⇒ xem lại bài (chỉ đọc) + điểm khi đã chấm xong. Câu trả lời đang làm được giữ tạm trong trình duyệt.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, CheckCircle2, Clock, Info, Loader2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { badge, notice, noticeIcon, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { hmdmy, timeLeft } from '@/components/volunteer';
import { METHOD_STATE_BADGE } from '@/components/civic';
import type { CivicQuiz } from '@/lib/types';

type Answers = Record<string, string | string[]>;

export default function CivicQuizPage() {
  const { id } = useParams<{ id: string }>();
  const sessionId = Number(id);
  const draftKey = `civic-quiz-${sessionId}`;
  const [quiz, setQuiz] = useState<CivicQuiz | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);

  useEffect(() => {
    api.civic.quiz(sessionId)
      .then((q) => {
        setQuiz(q);
        if (q.submitted_at) { setAnswers(q.answers); return; }
        try { setAnswers(JSON.parse(localStorage.getItem(draftKey) || '{}')); } catch { /* bỏ qua bản nháp hỏng */ }
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'Không tải được bài quiz.'));
  }, [sessionId, draftKey]);

  const back = (
    <Link href={`/dashboard/sinh-hoat-cong-dan/${sessionId}`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
      <ArrowLeft size={14} />Quay lại đợt
    </Link>
  );
  if (loadError) return <div className="space-y-4">{back}<div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{loadError}</p></div></div>;
  if (!quiz) return <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted"><Loader2 size={16} className="animate-spin" />Đang tải…</div>;

  const done = !!quiz.submitted_at;
  const editable = !done && quiz.registered && quiz.window === 'open';
  const set = (qid: string, v: string | string[]) => {
    const next = { ...answers, [qid]: v };
    setAnswers(next); setMissing((m) => m.filter((x) => x !== qid));
    try { localStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* bộ nhớ trình duyệt bị chặn */ }
  };
  const empty = (v: string | string[] | undefined) => (Array.isArray(v) ? !v.length : !String(v ?? '').trim());

  async function submit() {
    const blank = quiz!.questions.filter((q) => empty(answers[q.id])).map((q) => q.id);
    if (blank.length && !window.confirm(`Còn ${blank.length} câu chưa trả lời (tính 0 điểm). Vẫn nộp bài?`)) {
      setMissing(blank); document.getElementById(`q-${blank[0]}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!blank.length && !window.confirm('Nộp bài? Mỗi sinh viên chỉ nộp một lần.')) return;
    setBusy(true); setError(null);
    try {
      const q = await api.civic.submitQuiz(sessionId, answers);
      setQuiz(q); setAnswers(q.answers);
      try { localStorage.removeItem(draftKey); } catch { /* bỏ qua */ }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không nộp được, vui lòng thử lại.');
    } finally { setBusy(false); }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {back}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold leading-snug text-ink">Bài quiz — {quiz.title}</h1>
        <span className={cn(badge.base, METHOD_STATE_BADGE[quiz.state] ?? badge.neutral, 'mt-1')}>
          {quiz.state_label}{quiz.score ? ` · ${quiz.score}/${quiz.max_score}` : ''}
        </span>
      </div>
      <p className="text-sm text-muted">{quiz.questions.length} câu · thang {quiz.max_score} điểm · đạt từ {quiz.pass_score} điểm · hạn {hmdmy(quiz.closes_at)}
        {quiz.window === 'open' && !done && <span className="text-[#b45309]"> · {timeLeft(quiz.closes_at)}</span>}</p>

      {done && (
        <div className={cn(notice.base, quiz.state === 'failed' ? notice.warning : notice.success)}>
          {quiz.state === 'failed' ? <Info className={noticeIcon.warning} /> : <CheckCircle2 className={noticeIcon.success} />}
          <p>{quiz.state === 'grading' ? `Đã nộp bài lúc ${hmdmy(quiz.submitted_at)}. Phòng CTSV đang chấm câu tự luận — kết quả hiện tại đây.`
            : quiz.state === 'passed' ? `Đạt ${quiz.score}/${quiz.max_score} điểm.` : `Chưa đạt: ${quiz.score}/${quiz.max_score} điểm (cần ${quiz.pass_score}).`}</p>
        </div>
      )}
      {!done && !quiz.registered && <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} /><p>Đăng ký đợt trước khi làm bài.</p></div>}
      {!done && quiz.window !== 'open' && (
        <div className={cn(notice.base, notice.neutral)}><Clock className={noticeIcon.neutral} />
          <p>{quiz.window === 'upcoming' ? `Mở làm bài lúc ${hmdmy(quiz.opens_at)}.` : 'Đã hết thời gian làm bài.'}</p></div>
      )}

      {(editable || done) && quiz.questions.map((q, i) => {
        const v = answers[q.id];
        return (
          <section key={q.id} id={`q-${q.id}`} className={cn(ui.card, missing.includes(q.id) && 'border-warning-line')}>
            <div className="space-y-2.5 px-5 py-4">
              <div className="flex gap-3">
                <p className="flex-1 text-[0.92rem] font-semibold text-ink">{i + 1}. {q.title}</p>
                <span className="shrink-0 text-[0.78rem] text-muted">{q.points} điểm</span>
              </div>
              {q.note && <p className="whitespace-pre-line border-l-[3px] border-primary-line pl-3 text-[0.8rem] text-muted">{q.note}</p>}
              {q.type === 'text' ? (
                <textarea className={ui.textarea} rows={4} maxLength={5000} disabled={!editable} value={String(v ?? '')}
                  onChange={(e) => set(q.id, e.target.value)} placeholder="Câu trả lời" />
              ) : (
                <div className="space-y-1.5">
                  {q.options?.map((o) => {
                    const checked = q.type === 'single' ? v === o.id : Array.isArray(v) && v.includes(o.id);
                    return (
                      <label key={o.id} className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm',
                        checked ? 'border-primary bg-primary-soft' : 'border-line', editable ? 'cursor-pointer hover:bg-slate-50' : 'cursor-default')}>
                        <input type={q.type === 'single' ? 'radio' : 'checkbox'} name={q.id} className="mt-0.5 accent-[#2563eb]"
                          checked={checked} disabled={!editable}
                          onChange={() => {
                            if (q.type === 'single') set(q.id, o.id);
                            else { const cur = Array.isArray(v) ? v : []; set(q.id, cur.includes(o.id) ? cur.filter((x) => x !== o.id) : [...cur, o.id]); }
                          }} />
                        <span className="text-ink">{o.label}</span>
                      </label>
                    );
                  })}
                  {q.type === 'multi' && editable && <p className="text-[0.75rem] text-muted">Chọn tất cả đáp án đúng — thiếu hoặc thừa là 0 điểm.</p>}
                </div>
              )}
            </div>
          </section>
        );
      })}

      {editable && (
        <div className="space-y-2">
          {error && <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{error}</p></div>}
          <div className="flex justify-end">
            <button type="button" className={cn(ui.btnPrimary, 'w-full sm:w-auto')} disabled={busy} onClick={submit}>
              {busy && <Loader2 size={15} className="animate-spin" />}Nộp bài
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
