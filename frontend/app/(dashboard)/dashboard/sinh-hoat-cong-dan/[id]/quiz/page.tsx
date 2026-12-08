'use client';

/**
 * Bài quiz của một đợt SHCD — 8 loại câu như form Sự kiện CTV (không có tải file). Nộp MỘT lần; câu có đáp án chấm
 * ngay, câu còn lại Phòng CTSV chấm sau. Đã nộp ⇒ xem lại bài (chỉ đọc) + điểm khi chấm xong.
 * Câu trả lời đang làm được giữ tạm trong trình duyệt (localStorage) để lỡ tải lại trang không mất.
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
import type { CivicQuiz, CivicQuizQuestion } from '@/lib/types';

type Answers = Record<string, string | string[]>;

function NoteImage({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true, made: string | null = null;
    api.civic.media(path).then((b) => { made = URL.createObjectURL(b); if (alive) setUrl(made); }).catch(() => {});
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  if (!url) return <div className="h-24 w-40 animate-pulse rounded-md bg-slate-100" />;
  return <a href={url} target="_blank" rel="noreferrer" className="block w-fit"><img src={url} alt="" className="max-h-64 max-w-full rounded-md border border-line" /></a>;
}

const empty = (v: string | string[] | undefined) => (Array.isArray(v) ? !v.length : !String(v ?? '').trim());

export default function CivicQuizPage() {
  const { id } = useParams<{ id: string }>();
  const sessionId = Number(id);
  const draftKey = `civic-quiz-${sessionId}`;
  const [quiz, setQuiz] = useState<CivicQuiz | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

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
  const editable = !done && quiz.ready && quiz.registered && quiz.window === 'open';
  const set = (qid: string, v: string | string[]) => {
    const next = { ...answers, [qid]: v };
    setAnswers(next); setErrors((e) => ({ ...e, [qid]: '' }));
    try { localStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* bộ nhớ trình duyệt bị chặn */ }
  };

  function validate(): Record<string, string> {
    const e: Record<string, string> = {};
    for (const q of quiz!.questions) {
      const v = answers[q.id];
      if (empty(v)) { if (q.required) e[q.id] = 'Câu này bắt buộc trả lời.'; continue; }
      if (q.type === 'multi' && Array.isArray(v)) {
        if (q.min && v.length < Number(q.min)) e[q.id] = `Chọn ít nhất ${q.min} lựa chọn.`;
        else if (q.max && v.length > Number(q.max)) e[q.id] = `Chọn tối đa ${q.max} lựa chọn.`;
      }
      if (q.type === 'number') {
        const n = Number(String(v).replace(',', '.'));
        if (Number.isNaN(n)) e[q.id] = 'Nhập một số.';
        else if (q.integer && !Number.isInteger(n)) e[q.id] = 'Nhập số nguyên.';
        else if (q.min != null && n < Number(q.min)) e[q.id] = `Giá trị nhỏ nhất là ${q.min}.`;
        else if (q.max != null && n > Number(q.max)) e[q.id] = `Giá trị lớn nhất là ${q.max}.`;
      }
    }
    return e;
  }
  const jump = (e: Record<string, string>) => {
    const first = quiz!.questions.find((q) => e[q.id]);
    if (first) document.getElementById(`q-${first.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  async function submit() {
    const e = validate();
    if (Object.values(e).some(Boolean)) { setErrors(e); setError('Bài làm chưa hợp lệ, kiểm tra các câu được đánh dấu đỏ.'); jump(e); return; }
    const blank = quiz!.questions.filter((q) => empty(answers[q.id])).length;
    if (!window.confirm(blank ? `Còn ${blank} câu không bắt buộc chưa trả lời (tính 0 điểm). Nộp bài? Mỗi sinh viên chỉ nộp một lần.`
      : 'Nộp bài? Mỗi sinh viên chỉ nộp một lần.')) return;
    setBusy(true); setError(null);
    try {
      const q = await api.civic.submitQuiz(sessionId, answers);
      setQuiz(q); setAnswers(q.answers); setErrors({});
      try { localStorage.removeItem(draftKey); } catch { /* bỏ qua */ }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err instanceof ApiError) {
        const fe = (err.data.errors ?? {}) as Record<string, string>;
        setErrors(fe); setError(err.message); jump(fe);
      } else setError('Không nộp được, vui lòng thử lại.');
    } finally { setBusy(false); }
  }

  function input(q: CivicQuizQuestion) {
    const v = answers[q.id];
    if (q.type === 'short_text') return <input className={ui.input} maxLength={500} disabled={!editable} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)} placeholder="Câu trả lời" />;
    if (q.type === 'long_text') return <textarea className={ui.textarea} rows={4} maxLength={5000} disabled={!editable} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)} placeholder="Câu trả lời" />;
    if (q.type === 'date') return <input type="date" className={cn(ui.input, 'max-w-[13rem]')} disabled={!editable} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)} />;
    if (q.type === 'number') return <input type="number" inputMode="decimal" className={cn(ui.input, 'max-w-[13rem]')} disabled={!editable} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)} />;
    if (q.type === 'dropdown') {
      return (
        <select className={cn(ui.input, 'max-w-md')} disabled={!editable} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)}>
          <option value="">Chọn…</option>
          {q.options?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      );
    }
    const opts = q.type === 'yes_no' ? [{ id: 'yes', label: 'Có' }, { id: 'no', label: 'Không' }] : q.options ?? [];
    const multi = q.type === 'multi';
    return (
      <div className="space-y-1.5">
        {opts.map((o) => {
          const checked = multi ? Array.isArray(v) && v.includes(o.id) : v === o.id;
          return (
            <label key={o.id} className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm',
              checked ? 'border-primary bg-primary-soft' : 'border-line', editable ? 'cursor-pointer hover:bg-slate-50' : 'cursor-default')}>
              <input type={multi ? 'checkbox' : 'radio'} name={q.id} className="mt-0.5 accent-[#2563eb]" checked={checked} disabled={!editable}
                onChange={() => {
                  if (!multi) set(q.id, o.id);
                  else { const cur = Array.isArray(v) ? v : []; set(q.id, cur.includes(o.id) ? cur.filter((x) => x !== o.id) : [...cur, o.id]); }
                }} />
              <span className="text-ink">{o.label}</span>
            </label>
          );
        })}
        {multi && editable && (
          <p className="text-[0.75rem] text-muted">
            {q.min || q.max ? `Chọn ${q.min ? `ít nhất ${q.min}` : ''}${q.min && q.max ? ', ' : ''}${q.max ? `tối đa ${q.max}` : ''} lựa chọn. ` : ''}
            Chọn đủ mọi đáp án đúng mới được điểm.
          </p>
        )}
      </div>
    );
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
      {quiz.ready && (
        <p className="text-sm text-muted">{quiz.questions.length} câu · thang {quiz.max_score} điểm · đạt từ {quiz.pass_score} điểm · hạn {hmdmy(quiz.closes_at)}
          {quiz.window === 'open' && !done && <span className="text-[#b45309]"> · {timeLeft(quiz.closes_at)}</span>}</p>
      )}

      {done && (
        <div className={cn(notice.base, quiz.state === 'failed' ? notice.warning : notice.success)}>
          {quiz.state === 'failed' ? <Info className={noticeIcon.warning} /> : <CheckCircle2 className={noticeIcon.success} />}
          <p>{quiz.state === 'grading' ? `Đã nộp bài lúc ${hmdmy(quiz.submitted_at)}. Phòng CTSV đang chấm các câu còn lại — kết quả hiện tại đây.`
            : quiz.state === 'passed' ? `Đạt ${quiz.score}/${quiz.max_score} điểm.` : `Chưa đạt: ${quiz.score}/${quiz.max_score} điểm (cần ${quiz.pass_score}).`}</p>
        </div>
      )}
      {!done && !quiz.ready && <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} /><p>Phòng CTSV đang soạn bài quiz.</p></div>}
      {!done && quiz.ready && !quiz.registered && <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} /><p>Đăng ký đợt trước khi làm bài.</p></div>}
      {!done && quiz.ready && quiz.window !== 'open' && (
        <div className={cn(notice.base, notice.neutral)}><Clock className={noticeIcon.neutral} />
          <p>{quiz.window === 'upcoming' ? `Mở làm bài lúc ${hmdmy(quiz.opens_at)}.` : 'Đã hết thời gian làm bài.'}</p></div>
      )}

      {(editable || done) && quiz.questions.map((q, i) => (
        <section key={q.id} id={`q-${q.id}`} className={cn(ui.card, errors[q.id] && 'border-danger-line')}>
          <div className="space-y-2.5 px-5 py-4">
            <div className="flex gap-3">
              <p className="flex-1 text-[0.92rem] font-semibold text-ink">{i + 1}. {q.title}{q.required && <span className="ml-0.5 text-danger-text">*</span>}</p>
              <span className="shrink-0 text-[0.78rem] text-muted">{q.points} điểm</span>
            </div>
            {q.note && <p className="whitespace-pre-line border-l-[3px] border-primary-line pl-3 text-[0.8rem] text-muted">{q.note}</p>}
            {q.note_image_url && <NoteImage path={q.note_image_url} />}
            {input(q)}
            {errors[q.id] && <p className="flex items-center gap-1 text-[0.78rem] text-danger-text"><AlertCircle size={13} />{errors[q.id]}</p>}
          </div>
        </section>
      ))}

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
