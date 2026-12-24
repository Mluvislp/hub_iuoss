'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, ArrowRight, CheckCircle2, CheckSquare, CircleAlert, ExternalLink, History,
  Info, Loader2, Lock, Send, Trash2, X,
} from 'lucide-react';
import { useT, type TFunction } from '@/lib/i18n';
import { api, ApiError, newRequestKey } from '@/lib/api';
import { badge, notice, noticeIcon, ui } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { FormBusy } from '@/components/form-busy';
import type { TuitionExemptionCategory, TuitionExemptionPlan, TuitionExemptionState } from '@/lib/types';
import {
  BASE, Breadcrumb, DocumentSlot, ErrorBox, fileProblem, fmtDate, fmtDateTime, LoadingBlock, MODE_BADGE, todayLocal,
} from '../shared';

/**
 * Form MGHP — ba bước trong cùng một route (brief shape 17/11/2026):
 *   1. Chọn đối tượng — SV TỰ CHỌN ĐÚNG MỘT (radio, không chọn sẵn). Diện đang hưởng lên đầu;
 *      các diện khác gom theo họ (`FAMILIES`). Diện không đủ điều kiện theo hồ sơ bị tắt, nêu lý do
 *      ngay trên thẻ thay cho pop-up.
 *   2. Thông tin — đọc từ hồ sơ SV, hiện dạng tóm tắt, bấm "Sửa" mới mở ô; thêm ô riêng của đối tượng.
 *      Đơn không lưu lại các ô này: ô SV sửa thành yêu cầu cập nhật hồ sơ chờ Phòng CTSV duyệt.
 *   3. Giấy tờ và cam đoan — mỗi giấy một ô chụp/chọn file, có xem trước và kiểm tra loại/dung lượng.
 *
 * Việc phải làm phụ thuộc `mode` do backend tính:
 *   new        — chưa từng hưởng đối tượng này: nộp đủ giấy tờ
 *   confirm    — đang hưởng, chỉ cần xác nhận gia hạn: không nộp giấy
 *   supplement — đang hưởng, phải nộp lại giấy của kỳ này (chỉ giấy "nộp lại khi gia hạn")
 *
 * Bước nằm trong state (không đổi URL) để File đã chọn không mất khi qua lại giữa các bước. Mỗi
 * lần tiến một bước đẩy thêm một mục lịch sử cùng URL, nên nút Back của trình duyệt lùi một bước.
 * Bản nháp (bước, đối tượng, các ô chữ) lưu sessionStorage; File không lưu được nên phải chọn lại.
 *
 * Gửi multipart: trường text theo TuitionExemptionSubmitSerializer, `category_codes`
 * (một mã), `detail_*`, file `doc_<MÃ>__<doc_type>`. Server kiểm lại mọi điều kiện.
 */

type Errors = Record<string, string[]>;
type Details = Record<string, string | boolean>;
type Files = Record<string, File[]>;
type Step = 1 | 2 | 3;

const STEPS = ['Chọn đối tượng', 'Thông tin của bạn', 'Giấy tờ và cam đoan'] as const;

type FieldItem = {
  name: string; label: string; type?: string; required?: boolean; wide?: boolean; hint?: string;
  /** Chỉ xem: SV không sửa ở form này. */
  readOnly?: boolean;
  /** Chỉ hiện khi ô này có giá trị. */
  when?: string;
};
const FIELD_GROUPS: { key: string; section: string; items: FieldItem[] }[] = [
  {
    key: 'contact',
    section: 'Giấy tờ tùy thân và liên hệ',
    items: [
      { name: 'citizen_id', label: 'Số CCCD', required: true },
      { name: 'citizen_id_issued_on', label: 'Ngày cấp CCCD', type: 'date', required: true },
      { name: 'phone_number', label: 'Số điện thoại', type: 'tel', required: true, hint: 'Số bạn đang dùng.' },
      { name: 'permanent_address', label: 'Địa chỉ thường trú', wide: true, readOnly: true },
    ],
  },
  {
    key: 'bank',
    section: 'Tài khoản nhận tiền miễn giảm',
    items: [
      { name: 'bank_account_number', label: 'Số tài khoản', required: true, hint: 'Kiểm tra kỹ: tiền miễn giảm được chuyển vào tài khoản đứng tên bạn. Phòng CTSV không chịu trách nhiệm nếu số tài khoản bị ghi sai.' },
      { name: 'bank_account_holder', label: 'Tên chủ tài khoản', readOnly: true, hint: 'Tài khoản phải đứng tên bạn.' },
      { name: 'bank_name', label: 'Tên ngân hàng', required: true, wide: true },
    ],
  },
  {
    key: 'family',
    section: 'Cha mẹ / người giám hộ',
    items: [
      { name: 'father_full_name', label: 'Họ tên cha', readOnly: true },
      { name: 'father_phone', label: 'Số điện thoại cha', readOnly: true },
      { name: 'mother_full_name', label: 'Họ tên mẹ', readOnly: true },
      { name: 'mother_phone', label: 'Số điện thoại mẹ', readOnly: true },
      { name: 'guardian_full_name', label: 'Họ tên người giám hộ', readOnly: true },
      { name: 'guardian_phone', label: 'Số điện thoại người giám hộ', readOnly: true },
      { name: 'guardian_relationship', label: 'Người giám hộ là gì của bạn', when: 'guardian_full_name' },
    ],
  },
];
const INFO_FIELDS = new Set(FIELD_GROUPS.flatMap((g) => g.items.map((i) => i.name)));
/** Ô SV sửa được — chỉ các ô này được lưu nháp và gửi lên. */
const EDITABLE_FIELDS = FIELD_GROUPS.flatMap((g) => g.items.filter((i) => !i.readOnly).map((i) => i.name));

/**
 * Họ đối tượng — chỉ là nhãn điều hướng để danh sách 11 diện không phải đọc một lèo.
 * Tên họ chờ Phòng CTSV xác nhận. Mã không có ở đây (diện mới thêm trên Dashboard) rơi vào họ cuối.
 */
const FAMILIES: { label: string; codes: string[] }[] = [
  { label: 'Chính sách ưu đãi', codes: ['NCC', 'SVKT'] },
  { label: 'Hoàn cảnh gia đình', codes: ['MC2', 'MC1', 'TNLD'] },
  { label: 'Dân tộc thiểu số', codes: ['TSHN', 'TSIN', 'TSKK'] },
  { label: 'Đối tượng khác', codes: ['ACE', 'CVC', 'KHAC'] },
];

const ACTION_LABEL = { new: 'Nộp hồ sơ', confirm: 'Xác nhận gia hạn', supplement: 'Bổ sung hồ sơ' } as const;
const TEMPLATES_URL = 'https://iuoss.com/bieumau';

function fileKey(code: string, docType: string) {
  return `doc_${code}__${docType}`;
}

const errId = (name: string) => `mghp-err-${name}`;

/** Gắn ô với dòng lỗi của nó (aria-describedby) để trình đọc màn hình đọc được lý do. */
function errA11y(errors: Errors, name: string) {
  const invalid = !!errors[name]?.[0];
  return { name, 'aria-invalid': invalid, 'aria-describedby': invalid ? errId(name) : undefined };
}

function FieldError({ errors, name }: { errors: Errors; name: string }) {
  const t = useT();
  const msg = errors[name]?.[0];
  return msg ? <p id={errId(name)} className="mt-1 text-xs text-danger-text">{t(msg)}</p> : null;
}

/** Bước chứa ô `name` — để lỗi server đưa SV về đúng bước và focus đúng ô. */
function stepOf(name: string): Step | null {
  if (name === 'category_codes') return 1;
  if (INFO_FIELDS.has(name) || name.startsWith('detail_')) return 2;
  if (name.startsWith('doc_') || name.startsWith('category_') || name === 'confirm_true') return 3;
  return null; // ô SV không sửa được (họ tên, lớp…) — chỉ hiện ở thông báo lỗi chung
}

/** Ô lỗi nên focus: ô ở bước sớm nhất (server không trả lỗi theo thứ tự trên màn hình). */
function firstErrorField(errs: Errors) {
  return Object.keys(errs)
    .filter((k) => stepOf(k) !== null)
    .sort((a, b) => (stepOf(a) as number) - (stepOf(b) as number))[0];
}

/** Số năm tròn từ `iso` (yyyy-mm-dd) đến hôm nay theo ngày kỷ niệm — cùng luật contract.cvc_percent. */
function cvcPercent(iso: string): number | null | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return undefined;
  const now = new Date();
  let years = now.getFullYear() - Number(m[1]);
  if ((now.getMonth() + 1) * 100 + now.getDate() < Number(m[2]) * 100 + Number(m[3])) years -= 1;
  if (years < 0) return undefined;
  return years >= 3 ? 30 : years >= 1 ? 20 : null;
}

/** Lý do không đủ điều kiện đọc được từ hồ sơ (chưa cần SV khai gì) — CÙNG luật với
 *  contract.clean_category_details. Server vẫn kiểm lại, đây chỉ để báo sớm. */
function profileReasons(c: TuitionExemptionCategory, plan: TuitionExemptionPlan, t: TFunction) {
  const reasons: string[] = [];
  if (c.requires_ethnic_minority) {
    if (plan.is_ethnic_minority === null) reasons.push(t('hồ sơ chưa có thông tin dân tộc (liên hệ Phòng CTSV để cập nhật)'));
    else if (!plan.is_ethnic_minority) reasons.push(t('không thuộc dân tộc thiểu số (hồ sơ ghi: {ethnicity})', { ethnicity: plan.ethnicity || 'Kinh' }));
  }
  if (c.requires_rare_ethnic) {
    if (plan.is_ethnic_minority === null) reasons.push(t('hồ sơ chưa có thông tin dân tộc (liên hệ Phòng CTSV để cập nhật)'));
    else if (!plan.is_rare_ethnic) {
      reasons.push(t('dân tộc {ethnicity} không nằm trong danh sách dân tộc thiểu số rất ít người của Nhà trường', { ethnicity: plan.ethnicity || 'Kinh' }));
    }
  }
  if (c.requires_special_area) {
    const { in_list, ward } = plan.special_area;
    if (in_list === null) reasons.push(t('hồ sơ chưa có xã/phường thường trú theo địa giới hành chính mới (liên hệ Phòng CTSV để cập nhật)'));
    else if (!in_list) {
      reasons.push(t('bạn không thường trú tại xã, thôn đặc biệt khó khăn hoặc xã biên giới')
        + (ward ? t(' (thường trú theo hồ sơ: {ward})', { ward }) : ''));
    }
  }
  return [...new Set(reasons)];
}

/** Lý do chỉ biết sau khi SV khai thông tin riêng của đối tượng (bước 2). */
function detailReasons(c: TuitionExemptionCategory, details: Details, t: TFunction) {
  const reasons: string[] = [];
  if (c.code === 'CVC' && cvcPercent(String(details.cvc_start_date ?? '')) === null) {
    reasons.push(t('thời gian công tác của cha/mẹ tại trường chưa đủ 1 năm'));
  }
  if (c.code === 'TSKK' && !details.father_special_area && !details.mother_special_area) {
    reasons.push(t('cả cha và mẹ đều không thường trú tại xã, thôn đặc biệt khó khăn hoặc xã biên giới'));
  }
  return reasons;
}

/** Mức miễn giảm hiện bên tên đối tượng: mức cố định, hoặc CVC theo ngày công tác SV vừa nhập. */
function percentLabel(c: TuitionExemptionCategory, details: Details, t: TFunction) {
  if (c.code === 'CVC') {
    const p = cvcPercent(String(details.cvc_start_date ?? ''));
    if (p === undefined) return t('Hỗ trợ 20% – 30% theo thời gian công tác');
    return p === null ? t('Chưa đủ thời gian công tác (dưới 1 năm)') : t('Hỗ trợ {percent}%', { percent: p });
  }
  if (c.percent === null || c.percent === undefined) return t('Mức do cán bộ xét');
  return t('Mức {percent}%', { percent: Number(c.percent) });
}

function docsLabel(c: TuitionExemptionCategory, t: TFunction) {
  if (c.mode === 'confirm') return t('Không cần nộp lại giấy tờ');
  const n = c.documents.filter((d) => d.required).length;
  return n ? t('Cần {n} giấy tờ', { n }) : t('Không có giấy bắt buộc');
}

// ── Bản nháp (sessionStorage) — chỉ là tiện ích, đọc/ghi hỏng thì bỏ qua ──────────────────
type Draft = { step: Step; selected: string | null; fields: Record<string, string>; details: Details; at: string };
const draftKey = (s: TuitionExemptionState) => `mghp-draft:${s.round?.id}:${s.prefill.student_code}`;

/** Ô thông tin đọc từ hồ sơ; chủ tài khoản luôn là chính SV. */
const profileFields = (s: TuitionExemptionState): Record<string, string> => (
  { ...s.prefill.fields, bank_account_holder: s.prefill.full_name });
const pickEditable = (values: Record<string, string>) => (
  Object.fromEntries(Object.entries(values ?? {}).filter(([k]) => EDITABLE_FIELDS.includes(k))));

function readDraft(key: string): Draft | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}
function writeDraft(key: string, d: Draft) {
  try { window.sessionStorage.setItem(key, JSON.stringify(d)); } catch { /* bộ nhớ bị chặn — bỏ qua */ }
}
function clearDraft(key: string) {
  try { window.sessionStorage.removeItem(key); } catch { /* bỏ qua */ }
}

// ── Thành phần ─────────────────────────────────────────────────────────────────────────

function Stepper({ step }: { step: Step }) {
  const t = useT();
  return (
    <ol className="grid grid-cols-3 gap-2" aria-label={t('Các bước nộp hồ sơ')}>
      {STEPS.map((label, i) => {
        const n = i + 1;
        const state = n < step ? 'done' : n === step ? 'current' : 'todo';
        return (
          <li key={label} aria-current={state === 'current' ? 'step' : undefined} className="min-w-0">
            <div className={cn('h-1 rounded-full', state === 'todo' ? 'bg-line' : 'bg-primary')} />
            <p className={cn('mt-1.5 text-xs truncate', state === 'current' ? 'font-semibold text-ink' : 'text-muted',
                             state !== 'current' && 'hidden sm:block')}>
              <span className="sr-only">{state === 'done' ? t('Đã xong: ') : state === 'todo' ? t('Chưa tới: ') : ''}</span>
              {t(label)}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/** Một đối tượng dạng ô chọn (tile). `blocked` = lý do không đủ điều kiện theo hồ sơ → tắt. */
function CategoryTile({
  c, checked, blocked, details, onSelect,
}: {
  c: TuitionExemptionCategory;
  checked: boolean;
  blocked: string[];
  details: Details;
  onSelect: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const descId = `mghp-cat-${c.code}-desc`;
  const longDesc = (c.description || '').length > 110 || (c.description || '').includes('\n');
  return (
    <div className={cn('rounded-lg border bg-white transition-colors',
                       checked ? 'border-primary bg-primary-soft ring-1 ring-primary-line' : 'border-line',
                       blocked.length > 0 && 'bg-surface-subtle')}>
      <label className={cn('flex items-start gap-3 px-4 pt-3.5', blocked.length ? 'cursor-not-allowed' : 'cursor-pointer',
                           !(c.description && longDesc) && 'pb-3.5')}>
        <input type="radio" name="category_codes" value={c.code} className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
               checked={checked} disabled={blocked.length > 0} onChange={onSelect} aria-describedby={descId} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn('text-sm font-medium', blocked.length ? 'text-ink-3' : 'text-ink')}>{t(c.name)}</span>
            {c.mode !== 'new' && <span className={cn(badge.base, MODE_BADGE[c.mode])}>{t('Đang hưởng · {modeLabel}', { modeLabel: t(c.mode_label) })}</span>}
          </span>
          <span id={descId} className="mt-0.5 block text-meta text-muted">
            <span className="font-medium text-ink-3">{percentLabel(c, details, t)}</span> · {docsLabel(c, t)}
            {c.last_verified && <> {t('· Xác nhận gần nhất: {lastVerified}', { lastVerified: c.last_verified })}</>}
          </span>
          {blocked.length > 0 && (
            <span className="mt-1.5 flex items-start gap-1.5 text-meta text-ink-3">
              <Lock size={13} className="mt-[3px] shrink-0 text-muted" aria-hidden />
              <span>{t('Theo hồ sơ, bạn chưa đủ điều kiện: {blocked}.', { blocked: blocked.join('; ') })}</span>
            </span>
          )}
          {c.description && (
            // `line-clamp-2` cần display:-webkit-box — không ghép với `block` (block đứng sau trong CSS, sẽ thắng).
            <span className={cn('mt-1.5 text-meta text-ink-3 whitespace-pre-line', open ? 'block' : 'line-clamp-2')}>
              {c.description}
            </span>
          )}
        </span>
      </label>
      {c.description && longDesc && (
        <div className="pl-12 pr-4 pb-2">
          <button type="button" className="touch-target text-meta font-medium text-primary-text hover:underline"
                  aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? t('Thu gọn') : t('Xem đầy đủ điều kiện')}
          </button>
        </div>
      )}
    </div>
  );
}

/** Một nhóm ô thông tin: đủ dữ liệu thì hiện tóm tắt + "Sửa"; thiếu hoặc lỗi thì mở sẵn ô nhập. */
function InfoGroup({
  group, fields, setField, errors, editing, setEditing,
}: {
  group: (typeof FIELD_GROUPS)[number];
  fields: Record<string, string>;
  setField: (name: string, value: string) => void;
  errors: Errors;
  editing: boolean;
  setEditing: (v: boolean) => void;
}) {
  const t = useT();
  const items = group.items.filter((i) => !i.when || (fields[i.when] ?? '').trim());
  const editable = items.some((i) => !i.readOnly);
  const complete = items.every((i) => !i.required || (fields[i.name] ?? '').trim());
  const hasError = items.some((i) => errors[i.name]?.[0]);
  const filled = items.filter((i) => (fields[i.name] ?? '').trim());
  const showInputs = editable && (editing || !complete || hasError);
  const headingId = `mghp-group-${group.key}`;

  return (
    <section className={ui.card} aria-labelledby={headingId}>
      <div className={ui.cardHeader}>
        <h3 id={headingId} className={ui.sectionTitle}>
          {t(group.section)}
        </h3>
        {editable && !showInputs && (
          <button type="button" className={ui.btnSecondary} onClick={() => setEditing(true)}>{t('Sửa')}</button>
        )}
      </div>
      {showInputs ? (
        <div className="px-5 py-4 grid gap-4 sm:grid-cols-2">
          {items.map((f) => (f.readOnly ? (
            <div key={f.name} className={cn('min-w-0', f.wide && 'sm:col-span-2')}>
              <span className={ui.fieldLabel}>{t(f.label)}</span>
              <p className="text-sm text-ink break-words">{fields[f.name] || '—'}</p>
              {f.hint && <span className="mt-1 block text-xs text-muted">{t(f.hint)}</span>}
            </div>
          ) : (
            <label key={f.name} className={cn('min-w-0', f.wide && 'sm:col-span-2')}>
              <span className={ui.fieldLabel}>
                {t(f.label)}{f.required && <span className="text-danger-text" aria-hidden> *</span>}
              </span>
              <input {...errA11y(errors, f.name)} required={f.required}
                     className={cn(ui.input, errors[f.name] && ui.inputError)} type={f.type ?? 'text'}
                     autoComplete={f.type === 'tel' ? 'tel' : undefined}
                     inputMode={f.name === 'citizen_id' || f.name === 'bank_account_number' ? 'numeric' : undefined}
                     value={fields[f.name] ?? ''} onChange={(e) => setField(f.name, e.target.value)} />
              {f.hint && <span className="mt-1 block text-xs text-muted">{t(f.hint)}</span>}
              <FieldError errors={errors} name={f.name} />
            </label>
          )))}
        </div>
      ) : filled.length === 0 ? (
        <p className="px-5 py-3 text-sm text-muted">{t('Hồ sơ chưa có thông tin này. Liên hệ Phòng CTSV để cập nhật.')}</p>
      ) : (
        <div className="px-5 py-1">
          {items.filter((i) => i.required || (fields[i.name] ?? '').trim()).map((f) => (
            <div key={f.name} className={ui.dtRow}>
              <span className={ui.dtLabel}>{t(f.label)}</span>
              <span className={ui.dtValue}>
                {f.type === 'date' && fields[f.name] ? fmtDate(fields[f.name]) : fields[f.name] || '—'}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Ô thông tin riêng của đối tượng (contract.CATEGORY_FIELDS), gửi dạng `detail_<tên>`. */
function CategoryFields({
  c, details, setDetail, errors,
}: {
  c: TuitionExemptionCategory;
  details: Details;
  setDetail: (name: string, value: string | boolean) => void;
  errors: Errors;
}) {
  const t = useT();
  return (
    <section className={ui.card} aria-labelledby="mghp-cat-fields">
      <div className={ui.cardHeader}>
        <h3 id="mghp-cat-fields" className={ui.sectionTitle}>{t('Thông tin cho đối tượng đã chọn')}</h3>
      </div>
      <div className="px-5 py-4 space-y-4">
        <p className="text-meta text-muted">{t(c.name)}</p>
        {c.fields.map((f) => {
          const name = `detail_${f.name}`;
          if (f.type === 'checkbox') {
            return (
              <label key={f.name} className="flex items-start gap-3 text-sm text-ink cursor-pointer">
                <input type="checkbox" name={name} className="mt-0.5 h-5 w-5 shrink-0 accent-primary" checked={!!details[f.name]}
                       onChange={(e) => setDetail(f.name, e.target.checked)} />
                {t(f.label)}
              </label>
            );
          }
          const cls = cn(ui.input, errors[name] && ui.inputError);
          const value = String(details[f.name] ?? '');
          return (
            <label key={f.name} className="block">
              <span className={ui.fieldLabel}>{t(f.label)}{f.required && <span className="text-danger-text" aria-hidden> *</span>}</span>
              {f.help && <span className="block text-xs text-muted mb-1">{t(f.help)}</span>}
              {f.type === 'select' ? (
                <select {...errA11y(errors, name)} required={f.required} className={cls} value={value}
                        onChange={(e) => setDetail(f.name, e.target.value)}>
                  <option value="">{t('— Chọn —')}</option>
                  {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
                </select>
              ) : f.type === 'date' ? (
                <input type="date" {...errA11y(errors, name)} required={f.required} max={todayLocal()}
                       className={cls} value={value} onChange={(e) => setDetail(f.name, e.target.value)} />
              ) : f.type === 'textarea' ? (
                <textarea {...errA11y(errors, name)} required={f.required} rows={4} maxLength={f.max}
                          className={cn(ui.textarea, errors[name] && ui.inputError)}
                          value={value} onChange={(e) => setDetail(f.name, e.target.value)} />
              ) : (
                <input {...errA11y(errors, name)} required={f.required} maxLength={f.max} className={cls}
                       value={value} onChange={(e) => setDetail(f.name, e.target.value)} />
              )}
              <FieldError errors={errors} name={name} />
            </label>
          );
        })}
      </div>
    </section>
  );
}

// ── Trang ──────────────────────────────────────────────────────────────────────────────

export default function TuitionWaiverSubmitPage() {
  const t = useT();
  const [state, setState] = useState<TuitionExemptionState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [step, setStep] = useState<Step>(1);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [details, setDetails] = useState<Details>({});
  const [files, setFiles] = useState<Files>({});
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  /** Không đủ điều kiện (biết sau khi khai bước 2, hoặc server báo) — hiện ngay trong trang, kèm lối đổi đối tượng. */
  const [ineligible, setIneligible] = useState('');
  const [confirmTrue, setConfirmTrue] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoredAt, setRestoredAt] = useState('');
  /** Ô cần focus sau khi đổi bước (lỗi) — xử lý trong effect vì ô chỉ có sau khi bước mới render. */
  const [focusName, setFocusName] = useState('');
  /** Mã đơn vừa nộp — hiện màn hình "Nộp hồ sơ thành công" như form BHYT. */
  const [submittedId, setSubmittedId] = useState<number | null>(null);
  // Một key cho cả lần nộp: bấm lại sau lỗi mạng không tạo đơn thứ hai.
  const requestKey = useRef(newRequestKey());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);
  /**
   * Bước của từng mục lịch sử trang này đã đẩy, theo thứ tự; phần tử cuối = mục hiện tại. Mỗi mục
   * mang `mghpDepth` (chỉ số trong mảng) nên Back/Forward của trình duyệt và nút trong trang luôn khớp.
   */
  const stack = useRef<Step[]>([1]);
  /** Chỉ lưu nháp sau khi SV thật sự khai/chọn — mở trang rồi thoát không để lại "bản nháp". */
  const dirty = useRef(false);
  /** Đổi bước để chỉ ô lỗi: không kéo focus về tiêu đề bước. */
  const skipHeading = useRef(false);
  const touch = () => { dirty.current = true; };

  useEffect(() => {
    setLoadError('');
    api.tuitionExemption.state()
      .then((s) => {
        setState(s);
        let nextFields = profileFields(s);
        const d = s.round && s.plan && !s.application ? readDraft(draftKey(s)) : null;
        const all = s.plan ? [...s.plan.renewals, ...s.plan.others] : [];
        const draftCat = d?.selected ? all.find((c) => c.code === d.selected) : undefined;
        let startStep: Step = 1;
        if (d) {
          nextFields = { ...nextFields, ...pickEditable(d.fields) };
          if (draftCat && s.plan && !profileReasons(draftCat, s.plan, t).length) {
            setSelected(draftCat.code);
            setDetails(d.details ?? {});
            startStep = d.step;
          }
          setRestoredAt(d.at);
        }
        setFields(nextFields);
        // Mục lịch sử hiện tại có thể còn mang bước/độ sâu của lần mở trước (reload giữa chừng):
        // ghi đè để nó là gốc của ngăn xếp bước lần này.
        setStep(startStep);
        stack.current = [startStep];
        window.history.replaceState({ ...window.history.state, mghpStep: startStep, mghpDepth: 0 }, '');
      })
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : t('Không tải được dữ liệu.')));
  }, [reloadKey]);

  // Lưu nháp sau mỗi thay đổi do SV làm (chỉ chữ — File không lưu được).
  useEffect(() => {
    if (!state || !dirty.current || submittedId !== null) return;
    writeDraft(draftKey(state), { step, selected, fields: pickEditable(fields), details, at: new Date().toISOString() });
  }, [state, step, selected, fields, details, submittedId]);

  // Back/Forward của trình duyệt đổi bước (các mục lịch sử cùng URL do goTo đẩy vào).
  useEffect(() => {
    function onPop(e: PopStateEvent) {
      const st = e.state as { mghpStep?: Step; mghpDepth?: number } | null;
      const depth = st?.mghpDepth ?? 0;
      const s = st?.mghpStep ?? stack.current[0];
      stack.current = [...stack.current.slice(0, depth), s];
      setStep(s);
    }
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Sau khi đổi bước: lên đầu trang và đưa focus về tiêu đề bước — trừ khi đổi bước để chỉ ô lỗi.
  useEffect(() => {
    if (!state) return;
    if (skipHeading.current) { skipHeading.current = false; return; }
    window.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ chạy khi đổi bước
  }, [step]);

  // Nộp xong: form biến mất, đưa focus về tiêu đề "Nộp hồ sơ thành công" để trình đọc màn hình đọc kết quả.
  useEffect(() => {
    if (submittedId !== null) successRef.current?.focus();
  }, [submittedId]);

  // Focus ô đang lỗi. Đổi bước bằng history.go là bất đồng bộ: chưa thấy ô thì chờ lần render sau.
  // `:not(:disabled)` — radio đầu tiên có thể là đối tượng bị khóa theo hồ sơ.
  useEffect(() => {
    if (!focusName) return;
    const el = document.querySelector<HTMLElement>(`[name="${CSS.escape(focusName)}"]:not(:disabled)`);
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center' });
    setFocusName('');
  }, [focusName, step]);

  const plan = state?.plan ?? null;
  const all = plan ? [...plan.renewals, ...plan.others] : [];
  const chosen = all.find((c) => c.code === selected) ?? null;

  // Bước 2–3 cần một đối tượng đã chọn. Back/Forward vào mục lịch sử cũ (VD sau khi bỏ nháp) mà
  // chưa chọn gì → về bước 1 thay vì để trang trống với nút "Tiếp tục" không làm gì.
  useEffect(() => {
    if (state && step > 1 && !chosen) setStep(1);
  }, [state, step, chosen]);

  /** Bỏ lỗi của một ô ngay khi SV sửa — viền đỏ còn nguyên sau khi sửa trông như sửa chưa được. */
  function dropError(name: string) {
    setErrors((cur) => {
      if (!cur[name]) return cur;
      const { [name]: _drop, ...rest } = cur;
      return rest;
    });
  }

  /** Lùi về bước đã có trong lịch sử thì dùng history.go (Back của trình duyệt khớp); còn lại đẩy mục mới. */
  function goTo(next: Step) {
    touch();
    setError('');
    const cur = stack.current.length - 1;
    const i = stack.current.lastIndexOf(next);
    if (next < step && i >= 0 && i < cur) {
      window.history.go(i - cur);
      return;
    }
    // Không truyền URL: Next.js (≥14.1 tự chép state nội bộ khi pushState) giữ nguyên cây route,
    // trang không bị dựng lại nên File đã chọn còn nguyên.
    window.history.pushState({ mghpStep: next, mghpDepth: cur + 1 }, '');
    stack.current = [...stack.current, next];
    setStep(next);
  }

  /** "Quay lại" = Back của trình duyệt: về đúng bước SV vừa ở trước đó (đường tắt gia hạn 1 → 3 thì về 1). */
  function goBack() {
    if (stack.current.length > 1) {
      setError('');
      window.history.back();
    } else {
      goTo((step - 1) as Step);
    }
  }

  /** Bỏ bản nháp: về trạng thái như lần đầu mở trang (dữ liệu điền sẵn, chưa chọn đối tượng). */
  function discardDraft() {
    if (!state) return;
    clearDraft(draftKey(state));
    dirty.current = false;
    setFields(profileFields(state));
    setSelected(null);
    setDetails({});
    setFiles({});
    setErrors({});
    setError('');
    setIneligible('');
    setRestoredAt('');
    setStep(1);
    stack.current = [1];
    window.history.replaceState({ ...window.history.state, mghpStep: 1, mghpDepth: 0 }, '');
  }

  /** Ô bắt buộc (chung + riêng của đối tượng) còn trống. */
  function missingInfo(c: TuitionExemptionCategory): Errors {
    const errs: Errors = {};
    const need = (label: string, verb = t('Nhập')) => [`${verb} ${label.charAt(0).toLowerCase()}${label.slice(1)}.`];
    FIELD_GROUPS.forEach((g) => g.items.forEach((i) => {
      if (i.required && !(fields[i.name] ?? '').trim()) errs[i.name] = need(t(i.label));
    }));
    c.fields.forEach((f) => {
      if (f.required && f.type !== 'checkbox' && !String(details[f.name] ?? '').trim()) {
        errs[`detail_${f.name}`] = need(t(f.label), f.type === 'select' || f.type === 'date' ? t('Chọn') : t('Nhập'));
      }
    });
    return errs;
  }

  function select(c: TuitionExemptionCategory) {
    if (!plan || profileReasons(c, plan, t).length) return;
    touch();
    setSelected(c.code);
    setIneligible('');
    setErrors((cur) => {
      const { category_codes: _drop, ...rest } = cur;
      return rest;
    });
    const prev = state?.prefill.category_details;
    setDetails(prev && prev.code === c.code ? prev.values : {});
  }

  function fail(errs: Errors, msg: string) {
    setErrors(errs);
    setError(msg);
    const first = firstErrorField(errs);
    if (first) setFocusName(first);
  }

  function validateStep2(): boolean {
    if (!chosen) return false;
    const errs = missingInfo(chosen);
    if (Object.keys(errs).length) {
      fail(errs, t('Còn {count} ô bắt buộc chưa điền.', { count: Object.keys(errs).length }));
      return false;
    }
    const reasons = detailReasons(chosen, details, t);
    if (reasons.length) {
      setIneligible(t('Bạn chưa đủ điều kiện hưởng đối tượng "{name}": {reasons}.', { name: t(chosen.name), reasons: reasons.join('; ') }));
      return false;
    }
    setErrors({});
    setIneligible('');
    return true;
  }

  /** Giấy bắt buộc còn thiếu + file sai loại/quá dung lượng ở bước 3. */
  function docIssues() {
    if (!chosen || chosen.mode === 'confirm' || !state) return { missing: [] as string[], bad: 0, count: 0 };
    const missing: string[] = [];
    let bad = 0;
    let count = 0;
    chosen.documents.forEach((d) => {
      const list = files[fileKey(chosen.code, d.doc_type)] ?? [];
      count += list.length;
      bad += list.filter((f) => fileProblem(f, state.limits, t)).length;
      if (d.required && !list.length) missing.push(d.label);
    });
    return { missing, bad, count };
  }

  /** Ô chọn file của giấy đầu tiên còn thiếu hoặc có file hỏng — để nút "Xem" nhảy tới. */
  function firstBlockedDoc() {
    if (!chosen || !state) return '';
    const d = chosen.documents.find((doc) => {
      const list = files[fileKey(chosen.code, doc.doc_type)] ?? [];
      return (doc.required && !list.length) || list.some((f) => fileProblem(f, state.limits, t));
    });
    return d ? fileKey(chosen.code, d.doc_type) : '';
  }

  function next() {
    if (step === 1) {
      if (!chosen) { fail({ category_codes: [t('Chọn một đối tượng để tiếp tục.')] }, ''); return; }
      setErrors({});
      // Gia hạn chỉ cần xác nhận và thông tin đã đủ: bỏ qua bước 2, sang thẳng xác nhận.
      const quick = chosen.mode === 'confirm' && !Object.keys(missingInfo(chosen)).length && !detailReasons(chosen, details, t).length;
      goTo(quick ? 3 : 2);
    } else if (step === 2 && validateStep2()) {
      goTo(3);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (step < 3) { next(); return; }
    if (!state?.plan || !chosen) return;
    setError('');
    setErrors({});
    const { missing, bad, count } = docIssues();
    if (missing.length || bad) {
      const errs: Errors = {};
      chosen.documents.forEach((d) => {
        const key = fileKey(chosen.code, d.doc_type);
        const list = files[key] ?? [];
        if (d.required && !list.length) errs[key] = [t('Chưa có file cho giấy này.')];
        else if (list.some((f) => fileProblem(f, state.limits, t))) errs[key] = [t('Bỏ file bị đánh dấu đỏ rồi chọn lại.')];
      });
      fail(errs, missing.length ? t('Còn thiếu {count} giấy tờ bắt buộc.', { count: missing.length }) : t('Có {bad} file không hợp lệ.', { bad }));
      return;
    }
    if (count > state.limits.max_files) { setError(t('Tối đa {maxFiles} file mỗi đơn. Bạn đang chọn {count} file.', { maxFiles: state.limits.max_files, count })); return; }
    if (!confirmTrue) { fail({ confirm_true: [t('Đánh dấu cam đoan để gửi hồ sơ.')] }, ''); return; }

    const body = new FormData();
    body.set('request_key', requestKey.current);
    Object.entries(pickEditable(fields)).forEach(([k, v]) => { if (v) body.set(k, v.trim()); });
    body.append('category_codes', chosen.code);
    chosen.fields.forEach((f) => {
      const v = details[f.name];
      if (f.type === 'checkbox') { if (v) body.set(`detail_${f.name}`, '1'); } else if (v) body.set(`detail_${f.name}`, String(v));
    });
    if (chosen.mode !== 'confirm') {
      chosen.documents.forEach((d) => {
        (files[fileKey(chosen.code, d.doc_type)] ?? []).forEach((f) => body.append(fileKey(chosen.code, d.doc_type), f));
      });
    }

    setSaving(true);
    try {
      const res = await api.tuitionExemption.submit(body);
      clearDraft(draftKey(state));
      setSubmittedId(res.submitted_id ?? 0);
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.data.code === 'ineligible') { setIneligible(err.message); return; }
        const errs = (err.data.errors ?? {}) as Errors;
        const first = firstErrorField(errs);
        const target = first ? stepOf(first) : null;
        if (target && target < 3) {
          // Lỗi nằm ở bước trước: đưa về đúng bước, mở nhóm chứa ô đó rồi focus vào ô (effect focus chờ bước render).
          skipHeading.current = true;
          setEditing((cur) => ({ ...cur, ...Object.fromEntries(FIELD_GROUPS.map((g) => [g.key, true])) }));
          goTo(target);
        }
        fail(errs, err.message);
      } else {
        setError(t('Không gửi được hồ sơ. Kiểm tra kết nối rồi bấm gửi lại — hồ sơ sẽ không bị nộp hai lần.'));
      }
    } finally {
      setSaving(false);
    }
  }

  const crumb = <Breadcrumb current={t('Nộp hồ sơ')} />;

  if (loadError) {
    return (
      <div className="max-w-3xl mx-auto space-y-5">
        {crumb}
        <ErrorBox text={loadError} />
        <button type="button" className={ui.btnOutline} onClick={() => setReloadKey((k) => k + 1)}>{t('Thử lại')}</button>
      </div>
    );
  }
  if (!state) {
    return <LoadingBlock />;
  }

  if (submittedId !== null) {
    return (
      <div className="max-w-xl mx-auto mt-6 sm:mt-10 p-6 sm:p-8 bg-white border border-line rounded-lg shadow-card text-center">
        <div className="w-16 h-16 bg-success-soft text-success-text rounded-full flex items-center justify-center mx-auto mb-4">
          <CheckSquare size={32} />
        </div>
        <h2 ref={successRef} tabIndex={-1} className="text-title font-semibold text-ink mb-2 outline-none">{t('Nộp hồ sơ thành công')}</h2>
        <p className="text-ink-3">
          {t('Phòng Công tác Sinh viên sẽ xét đơn và báo kết quả qua email. Trạng thái đơn luôn cập nhật ở trang Miễn giảm học phí.')}
        </p>
        {state.round && (
          <p className="mt-3 text-sm text-ink-3">
            {t.rich('Nếu đơn bị trả về vì thiếu hoặc sai giấy tờ, bạn bổ sung được đến <b>{closesAt}</b>.', { closesAt: fmtDateTime(state.round.closes_at), b: (c) => <strong className="font-medium text-ink">{c}</strong> })}
          </p>
        )}
        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-center">
          {submittedId > 0 && (
            <Link href={`${BASE}?don=${submittedId}`} className={cn(ui.btnOutline, 'w-full sm:w-auto')}>{t('Xem đơn vừa nộp')}</Link>
          )}
          <Link href={BASE} className={cn(ui.btnPrimary, 'w-full sm:w-auto')}>{t('Về trang Miễn giảm học phí')}</Link>
        </div>
      </div>
    );
  }

  if (!state.round || !plan || state.application) {
    return (
      <div className="max-w-3xl mx-auto space-y-5 sm:space-y-6">
        {crumb}
        <div className="flex flex-col gap-3 rounded-lg border border-line bg-white px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2 text-ink-3">
            <Lock size={16} className="mt-0.5 shrink-0 text-muted" />
            {state.application ? t('Bạn đã gửi đơn cho đợt này.') : t('Hiện không có đợt nhận hồ sơ nào đang mở.')}
          </p>
          <Link href={BASE} className={cn(ui.btnOutline, 'w-full sm:w-auto')}>{t('Về trang Miễn giảm học phí')}</Link>
        </div>
      </div>
    );
  }

  const round = state.round;
  const p = state.prefill;
  const { missing, bad } = step === 3 ? docIssues() : { missing: [], bad: 0 };
  const othersByFamily = (() => {
    const known = new Set(FAMILIES.flatMap((f) => f.codes));
    const groups = FAMILIES.map((f) => ({
      label: f.label,
      items: f.codes.map((code) => plan.others.find((c) => c.code === code)).filter(Boolean) as TuitionExemptionCategory[],
    }));
    const extra = plan.others.filter((c) => !known.has(c.code));
    if (extra.length) groups[groups.length - 1].items.push(...extra);
    // Trong mỗi họ: diện chọn được trước, diện bị chặn theo hồ sơ xuống cuối.
    return groups
      .map((g) => ({ ...g, items: [...g.items].sort((a, b) => Number(profileReasons(a, plan, t).length > 0) - Number(profileReasons(b, plan, t).length > 0)) }))
      .filter((g) => g.items.length);
  })();
  const tile = (c: TuitionExemptionCategory) => (
    <CategoryTile key={c.code} c={c} checked={selected === c.code} blocked={profileReasons(c, plan, t)}
                  details={details} onSelect={() => select(c)} />
  );
  const primaryLabel = step < 3 ? t('Tiếp tục') : chosen ? ACTION_LABEL[chosen.mode] : t('Gửi hồ sơ');
  const blockReason = step === 3 && missing.length
    ? t('Còn thiếu {count} giấy tờ bắt buộc', { count: missing.length })
    : step === 3 && bad ? t('Có {bad} file không hợp lệ', { bad }) : '';

  return (
    <form onSubmit={handleSubmit} noValidate className="max-w-3xl mx-auto">
      <FormBusy busy={saving} className="space-y-5 sm:space-y-6">
        {crumb}

        {/* Đầu trang đặt thẳng trên nền canvas (DESIGN.md), không khung tô màu. */}
        <header className="space-y-3">
          <div>
            <h1 className="text-title font-bold text-ink">{round.title}</h1>
            <p className="mt-1 text-sm text-ink-3">
              {t('{termLabel} · Hạn nộp', { termLabel: t(round.term_label) })} <strong className="font-medium text-ink">{fmtDateTime(round.closes_at)}</strong>
            </p>
          </div>
          {round.description && (
            <details className="group rounded-lg border border-line bg-white">
              <summary className="flex cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-ink coarse:min-h-11">
                {t.rich('Thông báo của đợt<span>Xem</span><span2>Thu gọn</span2>', { span: (c) => <span className="text-meta font-normal text-primary-text group-open:hidden">{c}</span>, span2: (c) => <span className="hidden text-meta font-normal text-primary-text group-open:inline">{c}</span> })}
              </summary>
              <p className="border-t border-line2 px-4 py-3 text-sm leading-relaxed text-ink-3 whitespace-pre-line">{round.description}</p>
            </details>
          )}
          <Stepper step={step} />
        </header>

        {restoredAt && (
          <div className={cn(notice.base, notice.info)} role="status">
            <History className={noticeIcon.info} aria-hidden />
            <div className="flex-1 space-y-2">
              <p>
                {t('Đã khôi phục phần bạn khai dở lúc {restoredAt}. Ảnh và file giấy tờ không lưu được, nếu đã chọn thì cần chọn lại.', { restoredAt: fmtDateTime(restoredAt) })}
              </p>
              <button type="button" className="touch-target inline-flex items-center gap-1.5 text-meta font-medium text-primary-text hover:underline"
                      onClick={discardDraft}>
                <Trash2 size={14} aria-hidden /> {t('Bỏ bản nháp, khai lại từ đầu')}
              </button>
            </div>
            <button type="button" aria-label={t('Đóng thông báo')} className="touch-target -m-1 p-1 text-muted hover:text-ink"
                    onClick={() => setRestoredAt('')}>
              <X size={16} />
            </button>
          </div>
        )}

        <h2 ref={headingRef} tabIndex={-1} className="text-section font-semibold text-ink outline-none">
          <span className="text-muted font-normal">{t('Bước {step}/3 ·', { step })} </span>{t(STEPS[step - 1])}
        </h2>

        {step === 1 && (
          <fieldset className="min-w-0 space-y-5" aria-describedby={errors.category_codes ? errId('category_codes') : undefined}>
            <legend className="sr-only">{t('Chọn một đối tượng miễn giảm')}</legend>
            <p className="text-sm text-ink-3">
              {t.rich('Chọn <b>một</b> đối tượng đúng với bạn. Giấy tờ cần nộp phụ thuộc đối tượng này, chọn sai thì đơn sẽ bị trả về.', { b: (c) => <strong className="font-medium text-ink">{c}</strong> })}
            </p>

            {plan.inactive_notice && (
              <div className={cn(notice.base, notice.warning)} role="status">
                <CircleAlert className={noticeIcon.warning} aria-hidden />
                <p>{t(plan.inactive_notice)}</p>
              </div>
            )}

            {plan.renewals.length > 0 && (
              <div className="space-y-2" role="group" aria-labelledby="mghp-fam-renew">
                <h3 id="mghp-fam-renew" className="text-meta font-semibold text-ink">{t('Đối tượng bạn đang hưởng')}</h3>
                <p className="text-meta text-muted">{t('Chọn lại để gia hạn. Đổi sang đối tượng khác thì phải nộp đủ hồ sơ của đối tượng mới.')}</p>
                {plan.renewals.map(tile)}
              </div>
            )}

            {othersByFamily.map((g, i) => (
              <div key={g.label} className="space-y-2" role="group" aria-labelledby={`mghp-fam-${i}`}>
                <h3 id={`mghp-fam-${i}`} className="text-meta font-semibold text-ink">
                  {plan.renewals.length > 0 && i === 0 ? t('Đối tượng khác · {label}', { label: t(g.label) }) : t(g.label)}
                </h3>
                {g.items.map(tile)}
              </div>
            ))}

            {all.length === 0 && <p className="text-sm text-muted">{t('Chưa có đối tượng nào được mở.')}</p>}
            <FieldError errors={errors} name="category_codes" />

            <p className="flex items-start gap-2 text-meta text-muted">
              <Info size={14} className="mt-[3px] shrink-0" aria-hidden />
              {t('Không chắc mình thuộc đối tượng nào? Đọc điều kiện đầy đủ của từng đối tượng, hoặc hỏi Phòng Công tác Sinh viên trước khi nộp.')}
            </p>
          </fieldset>
        )}

        {step === 2 && chosen && (
          <div className="space-y-5">
            {/* Thông tin nhà trường giữ (SV không sửa ở đây): một dòng, mở ra khi cần — ô phải điền lên trước. */}
            <details className="group rounded-lg border border-line bg-white">
              <summary className="flex cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center justify-between gap-3 px-4 py-3 coarse:min-h-11">
                <span className="min-w-0 text-sm text-ink">
                  <span className="font-medium">{p.full_name}</span>
                  <span className="text-muted"> · {p.student_code}{p.class_code && ` · ${p.class_code}`}</span>
                </span>
                <span className="shrink-0 text-meta text-primary-text group-open:hidden">{t('Xem thêm')}</span>
                <span className="hidden shrink-0 text-meta text-primary-text group-open:inline">{t('Thu gọn')}</span>
              </summary>
              <div className="border-t border-line2 px-4 py-1">
                {([
                  [t('Ngày sinh'), fmtDate(p.date_of_birth)], [t('Khoa'), t(p.department_name)], [t('Ngành'), p.major_name],
                  [t('Dân tộc'), plan.ethnicity],
                ] as const).map(([k, v]) => (
                  <div key={k} className={ui.dtRow}>
                    <span className={ui.dtLabel}>{k}</span><span className={ui.dtValue}>{v || '—'}</span>
                  </div>
                ))}
              </div>
            </details>

            {chosen.fields.length > 0 && (
              <CategoryFields c={chosen} details={details} errors={errors}
                              setDetail={(n, v) => { touch(); dropError(`detail_${n}`); setDetails((cur) => ({ ...cur, [n]: v })); setIneligible(''); }} />
            )}

            <p className="text-meta text-muted">
              {t('Thông tin dưới đây lấy từ hồ sơ của bạn. Bạn sửa ở đây thì Phòng CTSV duyệt xong mới cập nhật vào hồ sơ.')}
              {p.pending.length > 0 && t(' Có thông tin bạn gửi trước đó đang chờ duyệt, đang hiện theo giá trị bạn đã gửi.')}
            </p>

            {FIELD_GROUPS.map((g) => (
              <InfoGroup key={g.key} group={g} fields={fields} errors={errors}
                         setField={(n, v) => { touch(); dropError(n); setFields((cur) => ({ ...cur, [n]: v })); }}
                         editing={!!editing[g.key]} setEditing={(v) => setEditing((cur) => ({ ...cur, [g.key]: v }))} />
            ))}
          </div>
        )}

        {step === 3 && chosen && (
          <div className="space-y-5">
            <p className="text-sm text-ink-3">
              {t('Đối tượng:')} <strong className="font-medium text-ink">{t(chosen.name)}</strong>{' '}
              <button type="button" className="touch-target font-medium text-primary-text hover:underline" onClick={() => goTo(1)}>{t('Đổi')}</button>
            </p>

            {chosen.mode === 'confirm' ? (
              <>
                <div className={cn(notice.base, notice.success)}>
                  <CheckCircle2 className={noticeIcon.success} aria-hidden />
                  <p>{t('Không cần nộp lại giấy tờ. Cán bộ sẽ xác nhận gia hạn cho bạn.')}</p>
                </div>
                {/* Cam đoan bao gồm cả tài khoản nhận tiền: dù bỏ qua bước 2, SV vẫn phải thấy mình đang xác nhận gì. */}
                <section className={ui.card} aria-labelledby="mghp-confirm-info">
                  <div className={ui.cardHeader}>
                    <h3 id="mghp-confirm-info" className={ui.sectionTitle}>{t('Thông tin gửi kèm')}</h3>
                    <button type="button" className={ui.btnSecondary} onClick={() => goTo(2)}>{t('Sửa')}</button>
                  </div>
                  <div className="px-5 py-1">
                    {([
                      [t('Số điện thoại'), fields.phone_number],
                      [t('Tài khoản nhận tiền'), fields.bank_account_number && `•••• ${fields.bank_account_number.trim().slice(-4)}`],
                      [t('Chủ tài khoản'), fields.bank_account_holder],
                      [t('Ngân hàng'), fields.bank_name],
                    ] as const).map(([k, v]) => (
                      <div key={k} className={ui.dtRow}>
                        <span className={ui.dtLabel}>{k}</span><span className={ui.dtValue}>{v || '—'}</span>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            ) : (
              <section className="space-y-3" aria-labelledby="mghp-docs">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 id="mghp-docs" className="text-meta font-semibold text-ink">
                    {chosen.mode === 'supplement' ? t('Giấy tờ cần nộp lại cho học kỳ này') : t('Giấy tờ')}
                  </h3>
                  <span className="text-meta text-muted" aria-live="polite">
                    {missing.length ? t('Còn thiếu {count} giấy bắt buộc', { count: missing.length }) : t('Đã đủ giấy bắt buộc')}
                  </span>
                </div>
                <p className="text-meta text-muted">
                  {t('Chụp thẳng, rõ cả 4 góc, không lóa. PDF tối đa {maxPdfMb} MB, ảnh JPG/PNG/HEIC tối đa {maxImageMb} MB mỗi ảnh, cả đơn không quá {maxFiles} file. Mẫu đơn M01–M04 tải ở', { maxPdfMb: state.limits.max_pdf_mb, maxImageMb: state.limits.max_image_mb, maxFiles: state.limits.max_files })}{' '}
                  <a href={TEMPLATES_URL} target="_blank" rel="noopener noreferrer"
                     className="inline-flex items-center gap-0.5 font-medium text-primary-text underline underline-offset-2">
                    {t('trang biểu mẫu')}<ExternalLink size={12} aria-hidden />
                  </a>.
                </p>
                {chosen.documents.map((d) => {
                  const key = fileKey(chosen.code, d.doc_type);
                  return (
                    <DocumentSlot key={key} name={key} label={t(d.label)} required={d.required} list={files[key] ?? []}
                                  limits={state.limits} error={errors[key]?.[0]}
                                  onFiles={(l) => {
                                    setFiles((cur) => ({ ...cur, [key]: l }));
                                    dropError(key);
                                  }} />
                  );
                })}
                <FieldError errors={errors} name={`category_${chosen.code}`} />
              </section>
            )}

            <div className={cn(ui.card, 'p-4 sm:p-5', errors.confirm_true && 'border-danger-line')}>
              <label className="flex items-start gap-3 cursor-pointer">
                <input type="checkbox" {...errA11y(errors, 'confirm_true')}
                       className="mt-0.5 h-5 w-5 shrink-0 rounded border-line-strong accent-primary" checked={confirmTrue}
                       onChange={(e) => {
                         setConfirmTrue(e.target.checked);
                         if (e.target.checked) setErrors((cur) => { const { confirm_true: _drop, ...rest } = cur; return rest; });
                       }} />
                <span className="text-sm font-medium text-ink">
                  {t('Tôi cam đoan các thông tin đã khai và giấy tờ đã nộp là đúng sự thật, và chịu trách nhiệm nếu có sai lệch.')}
                </span>
              </label>
              <FieldError errors={errors} name="confirm_true" />
            </div>
          </div>
        )}

        {ineligible && (
          <div className={cn(notice.base, notice.warning)} role="alert">
            <CircleAlert className={noticeIcon.warning} aria-hidden />
            <div className="flex-1 space-y-2">
              <p>{t(ineligible)}</p>
              <p className="text-ink-3">{t('Bạn có thể chọn đối tượng khác, hoặc liên hệ Phòng CTSV nếu hồ sơ của bạn chưa đúng.')}</p>
              <button type="button" className={ui.btnSecondary} onClick={() => { setIneligible(''); goTo(1); }}>
                {t('Chọn đối tượng khác')}
              </button>
            </div>
          </div>
        )}

        {error && <ErrorBox text={error} />}

        {/* Thanh hành động dính đáy: điện thoại chừa pr-16 cho nút hỗ trợ nổi (48px, góc dưới phải). */}
        <div className="sticky bottom-0 z-20 -mx-4 border-t border-line bg-white px-4 py-3 pr-16 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
          {/* Không tắt nút nộp khi thiếu giấy: nút tắt không focus được nên lý do không được đọc lên, và SV
              phải tự dò giấy nào thiếu. Lý do là một nút nhảy tới giấy đó; bấm Gửi cũng đánh dấu + focus. */}
          {blockReason && (
            <button type="button" id="mghp-block-reason"
                    className="touch-target mb-2 block text-left text-meta font-medium text-warning-text underline underline-offset-2 sm:ml-auto sm:text-right"
                    onClick={() => setFocusName(firstBlockedDoc())}>
              {t('{blockReason} · Xem', { blockReason: t(blockReason) })}
            </button>
          )}
          <div className="flex gap-2 sm:justify-end">
            {step === 1 ? (
              <Link href={BASE} className={ui.btnGhost}>{t('Để sau')}</Link>
            ) : (
              <button type="button" className={ui.btnOutline} onClick={goBack}>
                <ArrowLeft size={16} aria-hidden /> {t('Quay lại')}
              </button>
            )}
            <button type="submit" className={cn(ui.btnPrimary, 'flex-1 sm:flex-none')} disabled={saving}
                    aria-describedby={blockReason ? 'mghp-block-reason' : undefined}>
              {saving ? <Loader2 size={16} className="animate-spin" /> : step < 3 ? null : <Send size={16} aria-hidden />}
              {t(primaryLabel)}
              {step < 3 && !saving && <ArrowRight size={16} aria-hidden />}
            </button>
          </div>
        </div>
      </FormBusy>
    </form>
  );
}
