'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  AlertCircle, Check, CheckCircle2, ChevronRight, Clock, Contact, Loader2, Lock, MapPin, PencilLine, Phone, RotateCcw,
  UserRound, type LucideIcon,
} from 'lucide-react';
import { useT, type TFunction } from '@/lib/i18n';
import { api, ApiError } from '@/lib/api';
import { ui, badge, notice as noticeBox, noticeIcon } from '@/lib/ui';
import { cn, toDateInput, fromDateInput, todayInput, DATE_INPUT_MIN } from '@/lib/utils';
import SearchableSelect, { type SelectOption } from '@/components/searchable-select';
import type {
  BankAccountValue, CitizenIdValue, HighSchoolValue, ParentStatus, ParentValue, PersonalAddressValue,
  PersonalInfoData, PersonalInfoGroup, PersonalInfoKey, PersonalInfoValue, Province,
} from '@/lib/types';
import AddressEdit, {
  addressGaps, addressSignature, blankAddressDraft, EMPTY_ADDRESS, isAddressKey, type AddressErrors,
} from './AddressEdit';

/* Mọi cụm sửa được đều gửi Phòng Công tác Sinh viên duyệt (kể cả khai lần đầu).
   Cụm đang chờ duyệt bị khóa; cụm bị từ chối mở sẵn với giá trị đã gửi để sửa lại.
   Trang chia hai tầng: ba cụm quan trọng (CORE_SECTIONS) mở đầy đủ, kèm thanh tình trạng; các mục khác
   (OTHER_KEYS) thu một dòng, bấm mới mở.
   Chỉ gửi những cụm khác hồ sơ. Dân tộc, quốc tịch, nơi sinh, hai địa chỉ là bắt buộc: còn thiếu
   hoặc ngoài danh mục hiện hành thì backend không nhận lần gửi nào. */

type Drafts = Partial<Record<PersonalInfoKey, PersonalInfoValue>>;

type CoreId = 'background' | 'contact' | 'address';

const CORE_SECTIONS: { id: CoreId; title: string; icon: LucideIcon; keys: PersonalInfoKey[] }[] = [
  { id: 'background', title: 'Lý lịch', icon: Contact, keys: ['ethnicity', 'nationality', 'place_of_birth'] },
  { id: 'contact', title: 'Liên hệ và giấy tờ', icon: Phone, keys: ['personal_email', 'mobile_phone', 'citizen_id'] },
  { id: 'address', title: 'Địa chỉ', icon: MapPin, keys: ['permanent_address', 'temporary_address'] },
];

const OTHER_KEYS: PersonalInfoKey[] = ['bank_account', 'father', 'mother', 'high_school'];

const ORDER: PersonalInfoKey[] = [...CORE_SECTIONS.flatMap((s) => s.keys), ...OTHER_KEYS];

/** Mục chỉ có một ô: tên mục là nhãn của ô, không lặp lại nhãn lần nữa. */
const SINGLE_FIELD: PersonalInfoKey[] = ['ethnicity', 'nationality', 'place_of_birth', 'personal_email', 'mobile_phone'];

const EMPTY: Record<PersonalInfoKey, PersonalInfoValue> = {
  ethnicity: '',
  nationality: '',
  place_of_birth: '',
  personal_email: '',
  mobile_phone: '',
  citizen_id: { number: '', issue_place: '', issue_date: '' },
  bank_account: { bank_name: '', account_number: '', branch_address: '' },
  father: { status: '', full_name: '', phone: '', email: '', occupation: '' },
  mother: { status: '', full_name: '', phone: '', email: '', occupation: '' },
  high_school: { province: '', school_name: '' },
  permanent_address: EMPTY_ADDRESS,
  temporary_address: EMPTY_ADDRESS,
};

function same(k: PersonalInfoKey, a: PersonalInfoValue | undefined, b: PersonalInfoValue | undefined): boolean {
  if (isAddressKey(k) && a && b) {
    return addressSignature(a as PersonalAddressValue) === addressSignature(b as PersonalAddressValue);
  }
  const norm = (v: PersonalInfoValue | undefined) =>
    typeof v === 'string' || v === undefined
      ? (v ?? '').trim()
      : JSON.stringify(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'string' ? x.trim() : x])));
  return norm(a) === norm(b);
}

/** Giá trị đặt vào ô nhập khi mở một mục. */
function openValue(g: PersonalInfoGroup): PersonalInfoValue {
  if (g.is_blank && isAddressKey(g.key)) return blankAddressDraft(g);
  if (!g.is_blank || typeof g.value === 'string') return g.value;
  return { ...EMPTY[g.key] as object, ...g.value as object } as PersonalInfoValue;
}

/** Mục quan trọng còn trống mở sẵn; mục khác còn trống vẫn thu một dòng, sinh viên tự bấm mở. */
function initialDrafts(groups: PersonalInfoGroup[]): Drafts {
  const d: Drafts = {};
  for (const g of groups) {
    if (g.pending) continue;
    if (g.rejection) d[g.key] = g.rejection.value;
    else if (g.is_blank && !OTHER_KEYS.includes(g.key)) d[g.key] = openValue(g);
  }
  return d;
}

/* Không chọn ô nào = còn sống; bấm lại ô đang chọn để bỏ chọn. */
const PARENT_STATUS_OPTIONS: { value: ParentStatus; label: string }[] = [
  { value: 'DECEASED', label: 'Đã mất' },
  { value: 'NONE', label: 'Không có' },
];
const PARENT_STATUS_LABEL: Record<ParentStatus, string> = { '': 'Còn sống', DECEASED: 'Đã mất', NONE: 'Không có' };

function fmtDateTime(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '';
}

// ── Ba mục chọn từ danh mục ──────────────────────────────────────────────────

type ChoiceKey = 'ethnicity' | 'nationality' | 'place_of_birth';

const CHOICE_TEXT: Record<ChoiceKey, { placeholder: string; search: string; hint?: string }> = {
  ethnicity: { placeholder: 'Chọn dân tộc', search: 'Tìm dân tộc…' },
  nationality: { placeholder: 'Chọn quốc tịch', search: 'Tìm quốc gia…' },
  place_of_birth: {
    placeholder: 'Chọn tỉnh/thành', search: 'Tìm tỉnh/thành…',
    hint: 'Tỉnh/thành đã sáp nhập: chọn theo tên hiện hành.',
  },
};

const CHOICE_MISSING: Record<ChoiceKey, string> = {
  ethnicity: 'Chưa chọn dân tộc.',
  nationality: 'Chưa chọn quốc tịch.',
  place_of_birth: 'Chưa chọn nơi sinh.',
};

/** Lỗi theo từng ô của một mục bắt buộc; `value` = ô chọn duy nhất của ba mục lý lịch. */
type Gaps = AddressErrors & { value?: string };

/** Mục bắt buộc nhập còn thiếu ô nào; null = đã đủ. */
function requiredGaps(k: PersonalInfoKey, v: PersonalInfoValue): Gaps | null {
  if (isAddressKey(k)) return addressGaps(v as PersonalAddressValue);
  if (k in CHOICE_MISSING) return v ? null : { value: CHOICE_MISSING[k as ChoiceKey] };
  return null;
}

const NOT_PROPER_NAMES = ['Người nước ngoài', 'Nước ngoài'];

/** `value` là tên trong danh mục (gửi lên, lưu vào hồ sơ); `label` là chữ hiện ra theo ngôn ngữ đang chọn. */
function choiceOptions(options: PersonalInfoData['options'], t: TFunction): Record<ChoiceKey, SelectOption[]> {
  // Tên dân tộc, tỉnh/thành là tên riêng: giữ tiếng Việt ở cả hai ngôn ngữ.
  const plain = (names: string[]) => names.map((n) => ({ value: n, label: NOT_PROPER_NAMES.includes(n) ? t(n) : n }));
  // Danh mục quốc tịch chỉ có tên tiếng Anh in hoa; mã lạ hoặc trình duyệt cũ thì hiện tên đó.
  let regions: Intl.DisplayNames | null = null;
  try {
    regions = new Intl.DisplayNames([t.locale], { type: 'region', fallback: 'none' });
  } catch { /* trình duyệt không hỗ trợ */ }
  const nationality = options.nationality
    .map((n) => ({ value: n.name, label: regions?.of(n.code) ?? n.name, hint: n.code }))
    .sort((a, b) => Number(b.hint === 'VN') - Number(a.hint === 'VN') || a.label.localeCompare(b.label, t.locale));
  return { ethnicity: plain(options.ethnicity), nationality, place_of_birth: plain(options.place_of_birth) };
}

const inputId = (k: PersonalInfoKey) => `pi-${k}-input`;

// ── Ô nhập dùng chung ────────────────────────────────────────────────────────

function Field({ label, required, children, className }: {
  label: string; required?: boolean; children: ReactNode; className?: string;
}) {
  const t = useT();
  return (
    <div className={className}>
      <label className={ui.fieldLabel}>
        {t(label)}{required && <span className="text-danger-text"> *</span>}
      </label>
      {children}
    </div>
  );
}

function TextInput({ id, value, onChange, maxLength = 255, placeholder, inputMode, list }: {
  id?: string; value: string; onChange: (v: string) => void; maxLength?: number; placeholder?: string;
  inputMode?: 'numeric' | 'text' | 'email' | 'tel'; list?: string;
}) {
  const t = useT();
  return (
    <input id={id} type="text" value={value} maxLength={maxLength} placeholder={t(placeholder)}
           inputMode={inputMode} list={list} onChange={(e) => onChange(e.target.value)}
           className={ui.input} />
  );
}

function DateInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <input type="date" value={toDateInput(value)} min={DATE_INPUT_MIN} max={todayInput()}
           onChange={(e) => onChange(fromDateInput(e.target.value))} className={ui.input} />
  );
}

/** Một dòng giá trị đang khóa. */
function LockedRow({ label, value }: { label?: string; value: string }) {
  const t = useT();
  return (
    // min-w-0: ô lưới không bị chữ dài (vd. "Nơi cấp" CCCD) kéo giãn → tràn ngang trên điện thoại.
    <div className="min-w-0">
      {label && <div className={ui.label}>{t(label)}</div>}
      <div className={cn(label && 'mt-1', 'flex min-w-0 items-center gap-2 h-10 px-3 rounded-lg border border-line bg-slate-50 text-sm text-ink')}>
        <Lock size={13} className="text-slate-400 flex-shrink-0" />
        <span className={cn('truncate', !value && 'text-slate-400 italic')} title={value || undefined}>{value || t('Chưa có thông tin')}</span>
      </div>
    </div>
  );
}

// ── Hiển thị khi khóa ────────────────────────────────────────────────────────

function LockedView({ k, value, choices }: {
  k: PersonalInfoKey; value: PersonalInfoValue; choices: Record<ChoiceKey, SelectOption[]>;
}) {
  const t = useT();
  switch (k) {
    case 'ethnicity':
    case 'nationality':
    case 'place_of_birth':
      return <LockedRow value={choices[k].find((o) => o.value === value)?.label ?? value as string} />;
    case 'personal_email':
    case 'mobile_phone':
      return <LockedRow value={value as string} />;
    case 'citizen_id': {
      const v = value as CitizenIdValue;
      return (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <LockedRow label={t('Số CCCD')} value={v.number} />
          <LockedRow label={t('Ngày cấp')} value={v.issue_date} />
          <LockedRow label={t('Nơi cấp')} value={t(v.issue_place)} />
        </div>
      );
    }
    case 'bank_account': {
      const v = value as BankAccountValue;
      return (
        <div className="grid sm:grid-cols-2 gap-3">
          <LockedRow label={t('Ngân hàng')} value={v.bank_name} />
          <LockedRow label={t('Số tài khoản')} value={v.account_number} />
          <div className="sm:col-span-2"><LockedRow label={t('Chi nhánh')} value={v.branch_address} /></div>
        </div>
      );
    }
    case 'father':
    case 'mother': {
      const v = value as ParentValue;
      const status = (v.status ?? '') as ParentStatus;
      return (
        <div className="grid sm:grid-cols-2 gap-3">
          {status && (
            <div className="sm:col-span-2">
              <span className={cn(badge.base, badge.neutral)}>{t(PARENT_STATUS_LABEL[status])}</span>
            </div>
          )}
          {status !== 'NONE' && <LockedRow label={t('Họ tên')} value={v.full_name} />}
          {!status && <LockedRow label={t('Số điện thoại')} value={v.phone} />}
          {!status && <LockedRow label={t('Nghề nghiệp')} value={v.occupation} />}
          {!status && <LockedRow label={t('Email')} value={v.email} />}
        </div>
      );
    }
    case 'high_school': {
      const v = value as HighSchoolValue;
      return (
        <div className="grid sm:grid-cols-2 gap-3">
          <LockedRow label={t('Tỉnh/thành')} value={v.province} />
          <LockedRow label={t('Tên trường')} value={v.school_name} />
        </div>
      );
    }
    case 'permanent_address':
    case 'temporary_address': {
      const v = value as PersonalAddressValue;
      if (v.kind === 'none') return <LockedRow label={t('Nơi tạm trú')} value={t('Không có tạm trú')} />;
      if (v.kind === '') return <LockedRow label={t('Địa chỉ cũ')} value={v.legacy} />;
      return (
        <div className="grid sm:grid-cols-2 gap-3">
          {v.kind === 'abroad' ? (
            <LockedRow label={t('Quốc gia')}
                       value={choices.nationality.find((o) => o.value === v.country)?.label ?? v.country} />
          ) : (
            <>
              <LockedRow label={t('Tỉnh / Thành phố')} value={v.province} />
              <LockedRow label={t('Phường / Xã')} value={v.ward} />
            </>
          )}
          <div className="sm:col-span-2 min-w-0"><LockedRow label={t('Địa chỉ chi tiết')} value={v.street} /></div>
        </div>
      );
    }
  }
}

// ── Ô nhập khi mở ────────────────────────────────────────────────────────────

function EditView({ k, value, current, onChange, choices, provinces, bankSuggestions, hcmcCode, gaps }: {
  k: PersonalInfoKey;
  value: PersonalInfoValue;
  /** Giá trị đang có trong hồ sơ. */
  current: PersonalInfoValue;
  onChange: (v: PersonalInfoValue) => void;
  choices: Record<ChoiceKey, SelectOption[]>;
  provinces: Province[];
  bankSuggestions: string[];
  hcmcCode: string;
  gaps?: Gaps;
}) {
  const t = useT();
  switch (k) {
    case 'permanent_address':
    case 'temporary_address':
      return (
        <AddressEdit k={k} value={value as PersonalAddressValue} onChange={onChange} provinces={provinces} errors={gaps}
                     legacy={(current as PersonalAddressValue).legacy} hcmcCode={hcmcCode}
                     countries={choices.nationality.filter((o) => o.hint !== 'VN')} />
      );
    case 'ethnicity':
    case 'nationality':
    case 'place_of_birth': {
      const text = CHOICE_TEXT[k];
      return (
        <>
          <SearchableSelect id={inputId(k)} value={value as string} onChange={onChange} options={choices[k]} invalid={!!gaps?.value}
                            placeholder={t(text.placeholder)} searchPlaceholder={t(text.search)} />
          {gaps?.value && <p className="mt-1.5 text-xs text-danger-text">{t(gaps.value)}</p>}
          {text.hint && <p className="mt-1.5 text-[0.75rem] text-muted">{t(text.hint)}</p>}
        </>
      );
    }
    case 'personal_email':
      return (
        <TextInput id={inputId(k)} value={value as string} onChange={onChange} inputMode="email" placeholder="ten@gmail.com" />
      );
    case 'mobile_phone':
      return (
        <TextInput id={inputId(k)} value={value as string} onChange={onChange} inputMode="tel" maxLength={15} placeholder="09xxxxxxxx" />
      );
    case 'citizen_id': {
      const v = value as CitizenIdValue;
      const set = (p: Partial<CitizenIdValue>) => onChange({ ...v, ...p });
      return (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label={t('Số CCCD')} required>
            <TextInput value={v.number} onChange={(x) => set({ number: x })} inputMode="numeric" maxLength={12} placeholder={t('12 chữ số')} />
          </Field>
          <Field label={t('Ngày cấp')} required>
            <DateInput value={v.issue_date} onChange={(x) => set({ issue_date: x })} />
          </Field>
          <Field label={t('Nơi cấp')} required>
            <TextInput value={v.issue_place} onChange={(x) => set({ issue_place: x })}
                       placeholder={t('Cục Cảnh sát QLHC về TTXH')} />
          </Field>
        </div>
      );
    }
    case 'bank_account': {
      const v = value as BankAccountValue;
      const set = (p: Partial<BankAccountValue>) => onChange({ ...v, ...p });
      return (
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t('Ngân hàng')} required>
            <TextInput value={v.bank_name} onChange={(x) => set({ bank_name: x })} list="pi-banks"
                       placeholder={t('Chọn hoặc nhập tên ngân hàng')} />
            <datalist id="pi-banks">{bankSuggestions.map((b) => <option key={b} value={b} />)}</datalist>
          </Field>
          <Field label={t('Số tài khoản')} required>
            <TextInput value={v.account_number} onChange={(x) => set({ account_number: x })} inputMode="numeric" maxLength={24} />
          </Field>
          <Field label={t('Chi nhánh')} className="sm:col-span-2">
            <TextInput value={v.branch_address} onChange={(x) => set({ branch_address: x })} maxLength={500}
                       placeholder={t('Ví dụ: Chi nhánh Thủ Đức')} />
          </Field>
        </div>
      );
    }
    case 'father':
    case 'mother': {
      const v = value as ParentValue;
      const set = (p: Partial<ParentValue>) => onChange({ ...v, ...p });
      const who = k === 'father' ? t('cha') : t('mẹ');
      const status = (v.status ?? '') as ParentStatus;
      return (
        <div className="space-y-3">
          <div>
            <div className={ui.fieldLabel}>{t('Tình trạng')}</div>
            <div className="flex flex-wrap gap-2">
              {PARENT_STATUS_OPTIONS.map((o) => (
                <button key={o.value} type="button" aria-pressed={status === o.value}
                        onClick={() => set({ status: status === o.value ? '' : o.value })}
                        className={cn(
                          'inline-flex items-center h-9 px-3 rounded-lg border text-sm select-none transition-colors',
                          status === o.value ? 'border-primary bg-primary-soft text-primary-text' : 'border-line text-ink hover:bg-slate-50',
                        )}>
                  {t(o.label)}
                </button>
              ))}
            </div>
          </div>
          {status !== 'NONE' && <div className="grid sm:grid-cols-2 gap-3">
            <Field label={t('Họ tên {who}', { who })} required={!status}>
              <TextInput value={v.full_name} onChange={(x) => set({ full_name: x })} />
            </Field>
            {!status && (
              <>
                <Field label={t('Số điện thoại')} required>
                  <TextInput value={v.phone} onChange={(x) => set({ phone: x })} inputMode="tel" maxLength={15} />
                </Field>
                <Field label={t('Nghề nghiệp')} required>
                  <TextInput value={v.occupation} onChange={(x) => set({ occupation: x })} />
                </Field>
                <Field label={t('Email')}>
                  <TextInput value={v.email} onChange={(x) => set({ email: x })} inputMode="email" />
                </Field>
              </>
            )}
          </div>}
        </div>
      );
    }
    case 'high_school': {
      const v = value as HighSchoolValue;
      const set = (p: Partial<HighSchoolValue>) => onChange({ ...v, ...p });
      const options = provinces.map((p) => ({ value: p.name, label: p.name }));
      if (v.province && !options.some((o) => o.value === v.province)) {
        options.unshift({ value: v.province, label: v.province });
      }
      return (
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t('Tỉnh/thành')} required>
            <SearchableSelect value={v.province} onChange={(x) => set({ province: x })} options={options}
                              placeholder={t('Chọn tỉnh/thành')} searchPlaceholder={t('Tìm tỉnh/thành…')} />
          </Field>
          <Field label={t('Tên trường')} required>
            <TextInput value={v.school_name} onChange={(x) => set({ school_name: x })} placeholder={t('THPT …')} />
          </Field>
        </div>
      );
    }
  }
}

// ── Một cụm ──────────────────────────────────────────────────────────────────

function GroupBlock({
  group, draft, error, gaps, incomplete, onOpen, onCancel, onChange, choices, provinces, bankSuggestions, hcmcCode,
}: {
  group: PersonalInfoGroup;
  draft: PersonalInfoValue | undefined;
  /** Lỗi server trả cho cả mục. */
  error?: string;
  /** Ô còn thiếu của mục bắt buộc, chỉ có sau khi bấm gửi. */
  gaps?: Gaps;
  /** Mục bắt buộc mới nhập dở: chưa ghi "Sẽ gửi duyệt". */
  incomplete: boolean;
  onOpen: () => void;
  onCancel: () => void;
  onChange: (v: PersonalInfoValue) => void;
  choices: Record<ChoiceKey, SelectOption[]>;
  provinces: Province[];
  bankSuggestions: string[];
  hcmcCode: string;
}) {
  const t = useT();
  const open = draft !== undefined;
  const changed = open && !same(group.key, draft, group.value);
  // Mục quan trọng còn trống ⇒ không có giá trị gốc để quay về, luôn mở.
  const canCancel = open && (!group.is_blank || OTHER_KEYS.includes(group.key));

  return (
    <div id={`pi-${group.key}`} className="py-4 first:pt-0 last:pb-0 border-b border-line2 last:border-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <GroupTitle group={group} open={open && !group.pending} />
          {group.pending && <span className={cn(badge.base, badge.warning)}><Clock size={11} /> {t('Chờ duyệt')}</span>}
          {gaps && <span className={cn(badge.base, badge.danger)}>{t('Còn thiếu')}</span>}
          {changed && !incomplete && <span className={cn(badge.base, badge.info)}><PencilLine size={11} /> {t('Sẽ gửi duyệt')}</span>}
          {group.required && group.is_blank && !group.pending && !gaps && (!changed || incomplete) && (
            <span className={cn(badge.base, badge.neutral)}>{t('Bắt buộc')}</span>
          )}
        </div>
        {!group.pending && (open
          ? canCancel && (
            <button type="button" onClick={onCancel}
                    className="inline-flex items-center gap-1 text-[0.78rem] font-medium text-muted hover:text-ink">
              <RotateCcw size={12} /> {t('Hủy chỉnh sửa')}
            </button>
          )
          : (
            <button type="button" onClick={onOpen}
                    className="inline-flex items-center gap-1 text-[0.78rem] font-medium text-primary-text hover:underline">
              <PencilLine size={12} /> {t('Yêu cầu chỉnh sửa')}
            </button>
          ))}
      </div>

      {group.pending ? (
        <>
          <LockedView k={group.key} value={group.pending.value} choices={choices} />
          <p className="mt-2 text-[0.75rem] text-muted">
            {t('Đã gửi {submittedAt}, đang chờ Phòng Công tác Sinh viên duyệt.', { submittedAt: fmtDateTime(group.pending.submitted_at) })}
          </p>
        </>
      ) : open ? (
        <>
          {group.legacy && (
            <p className="mb-3 rounded-lg border border-line bg-surface-subtle px-4 py-2.5 text-meta text-ink">
              {t.rich('Giá trị cũ trong hồ sơ: <b>{legacy}</b>. Cần chọn lại theo danh mục hiện hành.', {
                legacy: group.legacy, b: (c) => <b className="font-semibold">{c}</b>,
              })}
            </p>
          )}
          <EditView k={group.key} value={draft} current={group.value} onChange={onChange} choices={choices}
                    provinces={provinces} bankSuggestions={bankSuggestions} hcmcCode={hcmcCode} gaps={gaps} />
        </>
      ) : (
        <LockedView k={group.key} value={group.value} choices={choices} />
      )}

      {error && (
        <p className="mt-2 flex items-center gap-1.5 text-[0.78rem] text-danger-text">
          <AlertCircle size={13} />{t(error)}
        </p>
      )}
    </div>
  );
}

/** Tên mục. Mục một ô đang mở thì tên mục là nhãn của ô nhập. */
function GroupTitle({ group, open }: { group: PersonalInfoGroup; open: boolean }) {
  const t = useT();
  const cls = 'text-[0.9rem] font-semibold text-ink';
  if (!open || !SINGLE_FIELD.includes(group.key)) return <span className={cls}>{t(group.label)}</span>;
  return <label htmlFor={inputId(group.key)} className={cls}>{t(group.label)}</label>;
}

/** Tình trạng một cụm quan trọng: `bad` = số mục báo lỗi sau khi bấm gửi, `missing` = tên các mục hồ sơ
    chưa có mà chưa nhập xong. */
interface CoreState { bad: number; missing: string[]; changed: boolean; pending: boolean }

function CoreBadge({ state }: { state: CoreState }) {
  const t = useT();
  if (state.bad > 0) {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-danger-text">
        <AlertCircle size={14} />{t('{count} mục cần bổ sung', { count: state.bad })}
      </span>
    );
  }
  if (state.missing.length > 0) {
    return (
      <span className={cn(badge.base, badge.warning)}>
        <AlertCircle size={12} /> {t('Còn thiếu {count} mục', { count: state.missing.length })}
      </span>
    );
  }
  if (state.changed) return <span className={cn(badge.base, badge.info)}><PencilLine size={11} /> {t('Sẽ gửi duyệt')}</span>;
  if (state.pending) return <span className={cn(badge.base, badge.warning)}><Clock size={11} /> {t('Chờ duyệt')}</span>;
  return <span className={cn(badge.base, badge.success)}><CheckCircle2 size={12} /> {t('Đã đủ')}</span>;
}

/** Một ô trên thanh tình trạng, bấm thì tới cụm (tới đúng mục còn thiếu nếu có). */
function CoreStatus({ title, state, onClick }: { title: string; state: CoreState; onClick: () => void }) {
  const t = useT();
  const icon = 'mt-0.5 h-[18px] w-[18px] shrink-0';
  let mark = <CheckCircle2 className={cn(icon, 'text-success-accent')} />;
  let text = t('Đã đủ');
  let tone = 'text-success-text';
  if (state.bad > 0 || state.missing.length > 0) {
    mark = <AlertCircle className={cn(icon, state.bad ? 'text-danger-text' : 'text-warning-accent')} />;
    text = state.missing.length
      ? t('Còn thiếu: {items}', { items: state.missing.join(', ') }) : t('{count} mục cần bổ sung', { count: state.bad });
    tone = cn('font-medium', state.bad ? 'text-danger-text' : 'text-warning-text');
  } else if (state.changed) {
    mark = <PencilLine className={cn(icon, 'text-primary')} />;
    text = t('Sẽ gửi duyệt');
    tone = 'text-primary-text';
  } else if (state.pending) {
    mark = <Clock className={cn(icon, 'text-warning-accent')} />;
    text = t('Chờ duyệt');
    tone = 'text-warning-text';
  }
  return (
    <button type="button" onClick={onClick}
            className="flex min-w-0 items-start gap-2.5 px-5 py-3.5 text-left transition-colors hover:bg-surface-subtle">
      {mark}
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-ink">{t(title)}</span>
        <span className={cn('block text-meta', tone)}>{text}</span>
      </span>
    </button>
  );
}

/** scroll-mt: chừa thanh đầu trang dính trên. Khung một cụm quan trọng: viền đậm hơn, tiêu đề lớn hơn mục khác; có mục báo lỗi thì cả khung viền đỏ. */
function CoreSection({ id, title, icon: Icon, state, children }: {
  id: CoreId; title: string; icon: LucideIcon; state: CoreState; children: ReactNode;
}) {
  const t = useT();
  return (
    <section id={`pi-section-${id}`} className={cn(ui.card, 'scroll-mt-20', state.bad > 0 ? 'border-danger' : 'border-line-strong')}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line px-5 py-4">
        <h3 className="flex items-center gap-2.5 text-title font-semibold text-ink">
          <Icon size={18} className="shrink-0 text-muted" />{t(title)}
        </h3>
        <CoreBadge state={state} />
      </div>
      <div className="px-5 py-5">{children}</div>
    </section>
  );
}

function TierHeading({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="pt-3">
      <h2 className="text-title font-bold text-ink">{title}</h2>
      <p className="mt-0.5 text-sm text-muted">{desc}</p>
    </div>
  );
}

// ── Mục khác: một dòng, bấm mới mở ───────────────────────────────────────────

/** Giá trị rút gọn trên một dòng; rỗng = hồ sơ chưa có. */
function summaryOf(k: PersonalInfoKey, value: PersonalInfoValue, t: TFunction): string {
  const join = (...parts: string[]) => parts.filter(Boolean).join(', ');
  switch (k) {
    case 'bank_account': {
      const v = value as BankAccountValue;
      return join(v.bank_name, v.account_number);
    }
    case 'father':
    case 'mother': {
      const v = value as ParentValue;
      if (v.status === 'NONE') return t('Không có');
      return v.status === 'DECEASED' ? join(v.full_name, t('Đã mất')) : join(v.full_name, v.phone);
    }
    case 'high_school': {
      const v = value as HighSchoolValue;
      return join(v.school_name, v.province);
    }
    default:
      return '';
  }
}

function OtherRow({ group, onOpen, children }: {
  group: PersonalInfoGroup;
  onOpen: () => void;
  /** Có = mục đang mở hoặc đang chờ duyệt, hiện đầy đủ thay cho một dòng. */
  children?: ReactNode;
}) {
  const t = useT();
  if (children) return <div className="px-5 py-4">{children}</div>;
  const summary = group.is_blank ? '' : summaryOf(group.key, group.value, t);
  return (
    <div id={`pi-${group.key}`} className="flex items-center justify-between gap-4 px-5 py-3.5">
      <div className="min-w-0 flex-1 sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-4">
        <div className="text-sm text-muted">{t(group.label)}</div>
        <div className={cn('break-words text-sm sm:truncate', summary ? 'font-medium text-ink' : 'italic text-muted')} title={summary || undefined}>
          {summary || t('Chưa có thông tin')}
        </div>
      </div>
      <button type="button" onClick={onOpen}
              className="-my-2 inline-flex shrink-0 items-center justify-end gap-1 py-2 text-[0.78rem] font-medium text-primary-text hover:underline sm:w-36">
        <PencilLine size={12} /> {group.is_blank ? t('Bổ sung') : t('Yêu cầu chỉnh sửa')}
      </button>
    </div>
  );
}

// ── Trang ────────────────────────────────────────────────────────────────────

function jumpTo(k: PersonalInfoKey) {
  const el = document.getElementById(`pi-${k}`);
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus({ preventScroll: true });
}

export default function PersonalInfoPage() {
  const t = useT();
  const [data, setData] = useState<PersonalInfoData | null>(null);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [errors, setErrors] = useState<Partial<Record<PersonalInfoKey, string>>>({});
  const [provinces, setProvinces] = useState<Province[]>([]);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  // Đã bấm gửi khi còn thiếu ⇒ tô đỏ mục thiếu, giữ tới khi nhập đủ.
  const [attempted, setAttempted] = useState(false);

  const load = (next: PersonalInfoData) => {
    setData(next);
    setDrafts(initialDrafts(next.groups));
    setErrors({});
    setFormError('');
    setAttempted(false);
  };

  useEffect(() => {
    api.personalInfo.get().then(load)
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : t('Không tải được dữ liệu.')));
    api.locations.provinces().then(setProvinces).catch(() => {});
  }, []);

  const byKey = useMemo(
    () => Object.fromEntries((data?.groups ?? []).map((g) => [g.key, g])) as Record<PersonalInfoKey, PersonalInfoGroup>,
    [data],
  );

  const choices = useMemo(() => (data ? choiceOptions(data.options, t) : null), [data, t]);

  const changes = useMemo(() => {
    const out: Drafts = {};
    for (const [k, v] of Object.entries(drafts) as [PersonalInfoKey, PersonalInfoValue][]) {
      const g = byKey[k];
      if (g && !g.pending && !same(k, v, g.value)) out[k] = v;
    }
    return out;
  }, [drafts, byKey]);
  const changeCount = Object.keys(changes).length;

  const gaps = useMemo(() => {
    const out: Partial<Record<PersonalInfoKey, Gaps>> = {};
    for (const [k, v] of Object.entries(drafts) as [PersonalInfoKey, PersonalInfoValue][]) {
      const g = byKey[k];
      if (!g?.required || g.pending || !(g.is_blank || k in changes)) continue;
      const missing = requiredGaps(k, v);
      if (missing) out[k] = missing;
    }
    return out;
  }, [drafts, byKey, changes]);

  if (loadError) {
    return (
      <div className="max-w-[860px]">
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-danger-soft border border-danger-line text-danger-text text-sm">
          <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />{t(loadError)}
        </div>
      </div>
    );
  }
  if (!data || !choices) {
    return (
      <div className="flex items-center justify-center py-20 text-muted">
        <Loader2 size={22} className="animate-spin mr-2" /> {t('Đang tải…')}
      </div>
    );
  }

  const setDraft = (k: PersonalInfoKey, v: PersonalInfoValue | undefined) => {
    setDrafts((d) => {
      const n = { ...d };
      if (v === undefined) delete n[k]; else n[k] = v;
      return n;
    });
    setErrors((e) => ({ ...e, [k]: undefined }));
    setFormError('');
    setNotice('');
  };

  const isBad = (k: PersonalInfoKey) => !!errors[k] || (attempted && !!gaps[k]);
  const badKeys = ORDER.filter(isBad);

  const submit = async () => {
    const firstGap = ORDER.find((k) => gaps[k]);
    setAttempted(true);
    if (firstGap) {
      requestAnimationFrame(() => jumpTo(firstGap));
      return;
    }
    setSaving(true);
    setFormError('');
    setNotice('');
    try {
      const next = await api.personalInfo.submit(changes);
      load(next);
      setNotice(t('Đã gửi {sent} mục chờ Phòng Công tác Sinh viên duyệt.', { sent: next.sent ?? changeCount }));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      if (e instanceof ApiError) {
        const found = (e.data['errors'] as Partial<Record<PersonalInfoKey, string>>) ?? {};
        setErrors(found);
        setFormError(e.message);
        const first = ORDER.find((k) => found[k]);
        if (first) requestAnimationFrame(() => jumpTo(first));
      } else {
        setFormError(t('Không gửi được yêu cầu. Vui lòng thử lại.'));
      }
    } finally {
      setSaving(false);
    }
  };

  const r = data.readonly;

  /** Hồ sơ chưa có và lần sửa này cũng chưa nhập xong. */
  const isMissing = (k: PersonalInfoKey) => {
    const g = byKey[k];
    return !!g && g.is_blank && !g.pending && (!(k in changes) || !!gaps[k]);
  };
  const coreState = (keys: PersonalInfoKey[]): CoreState => ({
    bad: keys.filter(isBad).length,
    missing: keys.filter(isMissing).map((k) => t(byKey[k].label)),
    changed: keys.some((k) => k in changes),
    pending: keys.some((k) => !!byKey[k]?.pending),
  });
  const core = CORE_SECTIONS.map((s) => ({ ...s, state: coreState(s.keys) }));

  const goToSection = (s: { id: CoreId; keys: PersonalInfoKey[] }) => {
    const target = s.keys.find(isBad) ?? s.keys.find(isMissing);
    if (target) jumpTo(target);
    else document.getElementById(`pi-section-${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const block = (k: PersonalInfoKey) => (
    <GroupBlock
      key={k}
      group={byKey[k]}
      draft={drafts[k]}
      error={errors[k]}
      gaps={attempted ? gaps[k] : undefined}
      incomplete={!!gaps[k]}
      onOpen={() => setDraft(k, openValue(byKey[k]))}
      onCancel={() => setDraft(k, undefined)}
      onChange={(v) => setDraft(k, v)}
      choices={choices}
      provinces={provinces}
      bankSuggestions={data.bank_suggestions}
      hcmcCode={data.hcmc_province_code}
    />
  );

  return (
    <div className="max-w-[860px] space-y-4 pb-24">
      <nav className="flex items-center gap-1.5 text-[0.82rem] text-muted">
        <Link href="/dashboard" className="hover:text-ink">{t('Bảng thông tin')}</Link>
        <ChevronRight size={14} className="text-slate-400" />
        <span className="text-ink font-medium">{t('Thông tin cá nhân')}</span>
      </nav>

      {notice && (
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-success-soft border border-success-line text-success-text text-sm">
          <Check size={16} className="flex-shrink-0 mt-0.5" />{t(notice)}
        </div>
      )}

      <section className={ui.card}>
        <div className={ui.cardHeader}>
          <h1 className={ui.sectionTitle}><UserRound size={17} className="text-slate-500" /> {t('Thông tin cá nhân')}</h1>
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted"><Lock size={12} /> {t('Chỉ xem')}</span>
        </div>
        {/* Chỉ để xem: chữ thường, không khung ô. Điện thoại hai cột, khoa và email chiếm cả hàng. */}
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 px-5 py-4 md:grid-cols-[1fr_1fr_1.4fr]">
          {[
            { label: t('Họ tên'), value: r.full_name },
            { label: t('Mã số sinh viên'), value: r.student_code },
            { label: t('Giới tính'), value: t(r.sex) },
            { label: t('Ngày sinh'), value: r.date_of_birth },
            { label: t('Khoa/Bộ môn'), value: t(r.department), wide: true },
            { label: t('Email trường'), value: r.university_email, wide: true },
          ].map((f) => (
            <div key={f.label} className={cn('min-w-0', f.wide && 'col-span-2 md:col-span-1')}>
              <dt className="text-xs text-muted">{f.label}</dt>
              <dd className={cn(ui.dtValue, 'mt-0.5')}>{f.value || '—'}</dd>
            </div>
          ))}
        </dl>
      </section>

      <TierHeading title={t('Thông tin quan trọng')}
                   desc={t('Phòng Công tác Sinh viên dùng để liên hệ và làm giấy tờ. Lý lịch và Địa chỉ bắt buộc khai đủ theo danh mục hiện hành.')} />

      <div className={cn(ui.card, 'grid divide-y divide-line2 overflow-hidden sm:grid-cols-3 sm:divide-x sm:divide-y-0')}>
        {core.map((s) => <CoreStatus key={s.id} title={s.title} state={s.state} onClick={() => goToSection(s)} />)}
      </div>

      {core.map((s) => (
        <CoreSection key={s.id} id={s.id} title={s.title} icon={s.icon} state={s.state}>
          {s.keys.map((k) => byKey[k] && block(k))}
        </CoreSection>
      ))}

      <TierHeading title={t('Thông tin khác')} desc={t('Cập nhật khi có thay đổi.')} />

      <section className={cn(ui.card, 'divide-y divide-line2', OTHER_KEYS.some(isBad) && 'border-danger')}>
        {OTHER_KEYS.map((k) => byKey[k] && (
          <OtherRow key={k} group={byKey[k]} onOpen={() => setDraft(k, openValue(byKey[k]))}>
            {(byKey[k].pending || drafts[k] !== undefined) && block(k)}
          </OtherRow>
        ))}
      </section>

      {/* Thanh gửi dính đáy. Điện thoại: chừa 4rem bên phải cho nút hỗ trợ nổi để không che nút Gửi. */}
      <div className="sticky bottom-0 z-20 -mx-1 px-1 pt-2 pb-3 pr-16 sm:pr-1 bg-canvas">
        <div className={cn(
          ui.card, 'px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3',
          (badKeys.length > 0 || formError) && 'border-l-[3px] border-l-danger-text',
        )}>
          {badKeys.length > 0 ? (
            <div role="alert" className="flex min-w-0 flex-1 basis-full items-start gap-2.5 sm:basis-0">
              <AlertCircle className={noticeIcon.error} />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">
                  {t('Chưa gửi được, {count} mục cần bổ sung', { count: badKeys.length })}
                </p>
                {/* Bấm tên mục để tới đúng ô; điện thoại cuộn ngang để thanh không cao quá. */}
                <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap">
                  {badKeys.map((k) => (
                    <button key={k} type="button" onClick={() => jumpTo(k)}
                            className="inline-flex h-7 shrink-0 items-center rounded-md border border-danger-line bg-white px-2.5 text-xs font-medium text-danger-text transition-colors hover:bg-danger-soft">
                      {t(byKey[k].label)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : formError ? (
            <p role="alert" className="flex min-w-0 flex-1 items-start gap-2.5 text-sm font-medium text-ink">
              <AlertCircle className={noticeIcon.error} />{t(formError)}
            </p>
          ) : (
            <p className="text-sm text-muted">
              {changeCount ? t('{changeCount} mục sẽ gửi duyệt', { changeCount }) : t('Chưa có thay đổi.')}
            </p>
          )}
          <button type="button" className={ui.btnPrimary} disabled={!changeCount || saving} onClick={submit}>
            {saving && <Loader2 size={15} className="animate-spin" />}
            {t('Gửi yêu cầu cập nhật')}
          </button>
        </div>
      </div>
    </div>
  );
}
