'use client';

/**
 * Bài kiểm tra của một đợt SHCD — 6 loại câu của form Sự kiện CTSV (không có tải file, Có / Không, thả xuống). Nộp MỘT lần; câu có đáp án chấm
 * ngay, câu còn lại Phòng CTSV chấm sau. Đã nộp ⇒ xem lại bài (chỉ đọc) + điểm khi chấm xong.
 * Câu trả lời đang làm được giữ tạm trong trình duyệt (localStorage) để lỡ tải lại trang không mất.
 *
 * Bài có giới hạn thời gian (`time_limit`): đề chỉ hiện sau khi bấm "Bắt đầu" (máy chủ ghi giờ bắt đầu một lần).
 * Đồng hồ đếm theo GIỜ MÁY CHỦ (`server_now` → độ lệch so với máy SV) nên đổi giờ máy không kéo dài được; tải lại /
 * đổi thiết bị vẫn đúng hạn cũ. Hết giờ ⇒ tự nộp phần đã làm (`auto`), máy chủ chỉ nhận tới hạn + 60 giây.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, CheckCircle2, Clock, Info, Loader2, Timer } from 'lucide-react';
import { useT } from '@/lib/i18n';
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
const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(sec).padStart(2, '0');
};

export default function CivicQuizPage() {
  const t = useT();
  const { id, zid } = useParams<{ id: string; zid: string }>();
  const sessionId = Number(id);
  const draftKey = `civic-quiz-${sessionId}-${zid}`;
  const [quiz, setQuiz] = useState<CivicQuiz | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Giờ máy chủ = Date.now() + skew (tính lại mỗi lần nhận dữ liệu) — đồng hồ không phụ thuộc giờ máy SV.
  const skew = useRef(0);
  const [tick, setTick] = useState(0);
  const autoSent = useRef(false);
  const answersRef = useRef<Answers>({});
  answersRef.current = answers;

  function receive(q: CivicQuiz) {
    skew.current = Date.parse(q.server_now) - Date.now();
    setQuiz(q);
  }

  useEffect(() => {
    api.civic.quiz(sessionId, zid)
      .then((q) => {
        receive(q);
        if (q.submitted_at) { setAnswers(q.answers); return; }
        try { setAnswers(JSON.parse(localStorage.getItem(draftKey) || '{}')); } catch { /* bỏ qua bản nháp hỏng */ }
      })
      .catch((err) => setLoadError(err instanceof ApiError && err.status === 404 ? t('Không tìm thấy bài kiểm tra.')
        : err instanceof ApiError ? err.message : t('Không tải được bài kiểm tra.')));
  }, [sessionId, zid, draftKey]);

  const running = !!quiz && !!quiz.time_limit && quiz.started && !quiz.expired && !quiz.submitted_at;
  const left = running && quiz?.deadline ? Date.parse(quiz.deadline) - (Date.now() + skew.current) : null;

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  // Hết giờ ⇒ tự nộp một lần (thử lại vài lần nếu mạng lỗi, trong 60 giây ân hạn của máy chủ).
  useEffect(() => {
    if (left === null || left > 0 || autoSent.current) return;
    autoSent.current = true;
    (async () => {
      setBusy(true); setError(null);
      for (let i = 0; i < 6; i++) {
        try {
          const q = await api.civic.submitQuiz(sessionId, zid, answersRef.current, true);
          receive(q); setAnswers(q.answers); setErrors({});
          try { localStorage.removeItem(draftKey); } catch { /* bỏ qua */ }
          setBusy(false); window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        } catch (err) {
          if (err instanceof ApiError && err.status !== 0 && err.status < 500) {
            setError(err.message); break;
          }
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
      setBusy(false);
      api.civic.quiz(sessionId, zid).then(receive).catch(() => {});
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left !== null && left <= 0, tick]);

  const back = (
    <Link href={`/dashboard/sinh-hoat-cong-dan/${sessionId}`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
      <ArrowLeft size={14} />{t('Quay lại đợt')}
    </Link>
  );
  if (loadError) return <div className="space-y-4">{back}<div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{t(loadError)}</p></div></div>;
  if (!quiz) return <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted"><Loader2 size={16} className="animate-spin" />{t('Đang tải…')}</div>;

  const done = !!quiz.submitted_at;
  const timed = !!quiz.time_limit;
  const editable = !done && quiz.ready && quiz.registered && !quiz.need_attendance
    && (timed ? running && (left ?? 0) > 0 : quiz.window === 'open');
  const canStart = timed && !done && !quiz.started && quiz.ready && quiz.registered && !quiz.need_attendance && quiz.window === 'open';
  // Còn ít thời gian trước giờ đóng bài hơn số phút làm ⇒ báo trước khi bấm Bắt đầu.
  const untilClose = quiz.closes_at ? Date.parse(quiz.closes_at) - (Date.now() + skew.current) : null;
  const short = canStart && untilClose !== null && untilClose < (quiz.time_limit ?? 0) * 60000;

  async function start() {
    if (!window.confirm(t('Bắt đầu làm bài ({x})? Đồng hồ không dừng lại.', { x: short ? clock(untilClose!) : quiz!.time_limit + t(' phút') }))) return;
    setBusy(true); setError(null);
    try { receive(await api.civic.startQuiz(sessionId, zid)); }
    catch (err) { setError(err instanceof ApiError ? err.message : t('Không bắt đầu được, vui lòng thử lại.')); }
    finally { setBusy(false); }
  }
  const set = (qid: string, v: string | string[]) => {
    const next = { ...answers, [qid]: v };
    setAnswers(next); setErrors((e) => ({ ...e, [qid]: '' }));
    try { localStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* bộ nhớ trình duyệt bị chặn */ }
  };

  function validate(): Record<string, string> {
    const e: Record<string, string> = {};
    for (const q of quiz!.questions) {
      const v = answers[q.id];
      if (empty(v)) { if (q.required) e[q.id] = t('Câu này bắt buộc trả lời.'); continue; }
      if (q.type === 'multi' && Array.isArray(v)) {
        if (q.min && v.length < Number(q.min)) e[q.id] = t('Chọn ít nhất {min} lựa chọn.', { min: q.min });
        else if (q.max && v.length > Number(q.max)) e[q.id] = t('Chọn tối đa {max} lựa chọn.', { max: q.max });
      }
      if (q.type === 'number') {
        const n = Number(String(v).replace(',', '.'));
        if (Number.isNaN(n)) e[q.id] = t('Nhập một số.');
        else if (q.integer && !Number.isInteger(n)) e[q.id] = t('Nhập số nguyên.');
        else if (q.min != null && n < Number(q.min)) e[q.id] = t('Giá trị nhỏ nhất là {min}.', { min: q.min });
        else if (q.max != null && n > Number(q.max)) e[q.id] = t('Giá trị lớn nhất là {max}.', { max: q.max });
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
    if (Object.values(e).some(Boolean)) { setErrors(e); setError(t('Bài làm chưa hợp lệ, kiểm tra các câu được đánh dấu đỏ.')); jump(e); return; }
    const blank = quiz!.questions.filter((q) => empty(answers[q.id])).length;
    if (!window.confirm(blank ? t('Còn {blank} câu không bắt buộc chưa trả lời (tính 0 điểm). Nộp bài? Mỗi sinh viên chỉ nộp một lần.', { blank })
      : t('Nộp bài? Mỗi sinh viên chỉ nộp một lần.'))) return;
    setBusy(true); setError(null);
    try {
      const q = await api.civic.submitQuiz(sessionId, zid, answers);
      receive(q); setAnswers(q.answers); setErrors({});
      try { localStorage.removeItem(draftKey); } catch { /* bỏ qua */ }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err instanceof ApiError) {
        const fe = (err.data.errors ?? {}) as Record<string, string>;
        setErrors(fe); setError(err.message); jump(fe);
      } else setError(t('Không nộp được, vui lòng thử lại.'));
    } finally { setBusy(false); }
  }

  function input(q: CivicQuizQuestion) {
    const v = answers[q.id];
    if (q.type === 'short_text') return <input className={ui.input} maxLength={500} disabled={!editable} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)} placeholder={t('Câu trả lời')} />;
    if (q.type === 'long_text') return <textarea className={ui.textarea} rows={4} maxLength={5000} disabled={!editable} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)} placeholder={t('Câu trả lời')} />;
    if (q.type === 'date') return <input type="date" className={cn(ui.input, 'max-w-[13rem]')} disabled={!editable} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)} />;
    if (q.type === 'number') return <input type="number" inputMode="decimal" className={cn(ui.input, 'max-w-[13rem]')} disabled={!editable} value={String(v ?? '')} onChange={(e) => set(q.id, e.target.value)} />;
    const opts = q.options ?? [];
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
              <span className="text-ink">{t(o.label)}</span>
            </label>
          );
        })}
        {multi && editable && (
          <p className="text-[0.75rem] text-muted">
            {q.min || q.max ? t('Chọn {x}{x2}{x3} lựa chọn. ', { x: q.min ? t('ít nhất {min}', { min: q.min }) : '', x2: q.min && q.max ? ', ' : '', x3: q.max ? t('tối đa {max}', { max: q.max }) : '' }) : ''}
            {t('Chọn đủ mọi đáp án đúng mới được điểm.')}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {back}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold leading-snug text-ink">{quiz.title}</h1>
        <span className={cn(badge.base, METHOD_STATE_BADGE[quiz.state] ?? badge.neutral, 'mt-1')}>
          {t(quiz.state_label)}{quiz.score ? ` · ${quiz.score}/${quiz.max_score}` : ''}
        </span>
      </div>
      <p className="-mt-2 text-sm text-muted">{quiz.session_title}</p>
      {quiz.ready && (
        <p className="text-sm text-muted">{t('{questionCount} câu · thang {maxScore} điểm · đạt từ {passScore} điểm{timed} · hạn {closesAt}', { questionCount: quiz.question_count, maxScore: quiz.max_score, passScore: quiz.pass_score, timed: timed && t(' · làm trong {timeLimit} phút', { timeLimit: quiz.time_limit }), closesAt: hmdmy(quiz.closes_at) })}
          {quiz.window === 'open' && !done && !running && <span className="text-[#b45309]"> · {timeLeft(quiz.closes_at, t)}</span>}</p>
      )}

      {running && left !== null && (
        <div className={cn('sticky top-2 z-20 flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium shadow-card',
          left <= 60000 ? 'border-danger-line bg-[#fef2f2] text-danger-text' : left <= 300000 ? 'border-[#fcd34d] bg-[#fffbeb] text-[#b45309]'
            : 'border-line bg-white text-ink')}>
          <Timer size={16} />
          {left > 0 ? <>{t.rich('Còn <span>{left}</span> · hạn nộp {deadline}', { left: clock(left), span: (c) => <span className="tabular-nums">{c}</span>, deadline: hmdmy(quiz.deadline) })}</> : <>{t('Hết giờ — đang nộp bài…')}</>}
        </div>
      )}

      {canStart && (
        <section className={ui.card}>
          <div className="space-y-3 px-5 py-5">
            <p className="flex items-center gap-2 text-sm font-semibold text-ink"><Timer size={16} className="text-slate-500" />
              {t('Bài làm trong {timeLimit} phút', { timeLimit: quiz.time_limit })}</p>
            <p className="text-[0.85rem] text-muted">{t('Đồng hồ không dừng khi thoát trang. Hết giờ bài tự nộp.')}</p>
            {short && <p className="text-[0.85rem] text-[#b45309]">{t('Bài đóng lúc {closesAt} — chỉ còn {untilClose}.', { closesAt: hmdmy(quiz.closes_at), untilClose: clock(untilClose!) })}</p>}
            {error && <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{t(error)}</p></div>}
            <button type="button" className={cn(ui.btnPrimary, 'w-full sm:w-auto')} disabled={busy} onClick={start}>
              {busy && <Loader2 size={15} className="animate-spin" />}{t('Bắt đầu làm bài')}
            </button>
          </div>
        </section>
      )}
      {timed && quiz.expired && !done && (
        <div className={cn(notice.base, notice.warning)}><Info className={noticeIcon.warning} />
          <p>{t('Đã hết giờ làm bài.')}</p></div>
      )}

      {done && (
        <div className={cn(notice.base, quiz.state === 'failed' ? notice.warning : notice.success)}>
          {quiz.state === 'failed' ? <Info className={noticeIcon.warning} /> : <CheckCircle2 className={noticeIcon.success} />}
          <p>{quiz.state === 'grading' ? t('Đã nộp lúc {submittedAt}, đang chờ chấm.', { submittedAt: hmdmy(quiz.submitted_at) })
            : quiz.state === 'passed' ? t('Đạt {score}/{maxScore} điểm.', { score: quiz.score, maxScore: quiz.max_score }) : t('Chưa đạt: {score}/{maxScore} điểm (cần {passScore}).', { score: quiz.score, maxScore: quiz.max_score, passScore: quiz.pass_score })}</p>
        </div>
      )}
      {!done && !quiz.ready && <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} /><p>{t('Phòng CTSV đang soạn bài kiểm tra.')}</p></div>}
      {!done && quiz.ready && !quiz.registered && <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} /><p>{t('Đăng ký đợt trước khi làm bài.')}</p></div>}
      {!done && quiz.registered && quiz.need_attendance && (
        <div className={cn(notice.base, notice.neutral)}><Info className={noticeIcon.neutral} />
          <p>{t('Mở sau khi được điểm danh có mặt.')}</p></div>
      )}
      {!done && quiz.ready && quiz.window !== 'open' && !running && !(timed && quiz.expired) && (
        <div className={cn(notice.base, notice.neutral)}><Clock className={noticeIcon.neutral} />
          <p>{quiz.window === 'upcoming' ? t('Mở làm bài lúc {opensAt}.', { opensAt: hmdmy(quiz.opens_at) }) : t('Đã hết thời gian làm bài.')}</p></div>
      )}

      {(editable || done) && quiz.questions.map((q, i) => (
        <section key={q.id} id={`q-${q.id}`} className={cn(ui.card, errors[q.id] && 'border-danger-line')}>
          <div className="space-y-2.5 px-5 py-4">
            <div className="flex gap-3">
              <p className="flex-1 text-[0.92rem] font-semibold text-ink">{i + 1}. {q.title}{q.required && <span className="ml-0.5 text-danger-text">*</span>}</p>
              <span className="shrink-0 text-[0.78rem] text-muted">{t('{points} điểm', { points: q.points })}</span>
            </div>
            {q.note && <p className="whitespace-pre-line border-l-[3px] border-primary-line pl-3 text-[0.8rem] text-muted">{q.note}</p>}
            {q.note_image_url && <NoteImage path={q.note_image_url} />}
            {input(q)}
            {errors[q.id] && <p className="flex items-center gap-1 text-[0.78rem] text-danger-text"><AlertCircle size={13} />{t(errors[q.id])}</p>}
          </div>
        </section>
      ))}

      {editable && (
        <div className="space-y-2">
          {error && <div className={cn(notice.base, notice.error)}><AlertCircle className={noticeIcon.error} /><p>{t(error)}</p></div>}
          <div className="flex justify-end">
            <button type="button" className={cn(ui.btnPrimary, 'w-full sm:w-auto')} disabled={busy} onClick={submit}>
              {busy && <Loader2 size={15} className="animate-spin" />}{t('Nộp bài')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
