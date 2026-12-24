"use client";

import React, { useEffect, useState, useRef, useMemo, useCallback, useId } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useForm, Controller, type Resolver, type UseFormRegisterReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
  ChevronRight,
  Home,
  Loader2,
  User,
  ShieldPlus,
  FileText,
  Pencil,
  Plus,
  CreditCard,
  CheckSquare,
  CheckCircle2,
  Copy,
  Check,
  AlertTriangle,
  CalendarClock,
  History,
  Info,
  Lock,
  Upload,
  Send,
  RefreshCw,
  type LucideIcon,
} from "lucide-react";
import { PrivateImage, formatDateTime } from "@/components/submitted-insurance-info";
import { InsuranceStatus } from "@/components/insurance-status";
import { RejectionNotice } from "@/components/rejection-notice";
import { FreshmanWarningModal } from "@/components/freshman-warning-modal";
import { useT } from '@/lib/i18n';
import { api, ApiError, newRequestKey } from "@/lib/api";
import { badge, ui } from "@/lib/ui";
import { cn } from "@/lib/utils";
import type { Province, InsuranceFormMode, InsurancePeriodConfig, InsuranceRegistrationPrefill, SubmittedInsurance } from "@/lib/types";
import AddressFields from "@/app/(dashboard)/dashboard/khai-bao-ngoai-tru/AddressFields";
import SearchableSelect from "@/components/searchable-select";
import QRCode from "react-qr-code";
import { buildVietQrPayload, findBank, toAscii } from "@/lib/vietqr";
import { readCccdQr, looksLikeCccdQr } from "@/lib/cccd-qr";

const MAX_FILE_SIZE = 5 * 1024 * 1024;

/**
 * Mã đợt → cách gọi đợt trong NỘI DUNG CHUYỂN KHOẢN.
 *
 * ⚠️ Không trùng với mã đợt: ba đợt phụ được Phòng CTSV đánh số 1/2/3 theo quý,
 * riêng đợt tháng 9 gọi là "đợt chính quý 1 năm sau". Ghi sai số đợt thì nhân viên đối soát
 * nhầm kỳ thu, nên sửa ở đây phải hỏi lại Phòng CTSV.
 */
const PERIOD_IN_NOTE: Record<string, string> = {
  Q2: "dot 2",
  Q3: "dot 3",
  Q4: "dot 4",
  MAIN: "dot 1",
};
const ACCEPTED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
];

/**
 * Mô tả đợt do Phòng CTSV soạn bằng CKEditor bên Dashboard (HTML). Preflight của
 * Tailwind xóa kiểu danh sách/liên kết nên phải khai lại ở đây.
 */
const DESCRIPTION_CLS =
  "text-sm leading-6 [&_a]:font-medium [&_a]:text-primary-text [&_a]:underline [&_h2]:font-semibold [&_h3]:font-semibold " +
  "[&_h4]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5";

const fileSchema = z
  .any()
  .refine((files) => files?.length > 0, "Vui lòng chọn file.")
  .refine(
    (files) => files?.[0]?.size <= MAX_FILE_SIZE,
    "Kích thước file tối đa là 5MB.",
  )
  .refine(
    (files) => ACCEPTED_IMAGE_TYPES.includes(files?.[0]?.type),
    "Chỉ chấp nhận file ảnh (JPEG, PNG, WEBP, HEIC).",
  );

const schema = z.object({
  full_name: z.string().min(1, "Vui lòng nhập họ tên"),
  student_code: z.string().min(1, "Vui lòng nhập MSSV"),
  gender: z.enum(["Nam", "Nữ"]),
  dob: z.string().min(1, "Vui lòng nhập ngày sinh"),
  ethnicity: z.string().min(1, "Vui lòng chọn dân tộc"),
  phone_number: z
    .string()
    .regex(/^(0|\+84)\d{9,10}$/, "Số điện thoại không hợp lệ"),
  social_insurance_number: z
    .string()
    .regex(/^(?:\d{10}|\d{12})$/, "Mã BHXH gồm 10 hoặc 12 chữ số (mã thẻ BHYT bỏ 5 ký tự đầu)"),
  citizen_id: z.string().regex(/^\d{12}$/, "Số CCCD là 12 số"),
  permanent: z.object({
    provinceCode: z.string().min(1, "Vui lòng chọn tỉnh/thành"),
    wardCode: z.string().min(1, "Vui lòng chọn phường/xã"),
    street: z.string().min(1, "Vui lòng nhập số nhà, đường"),
  }),
  hospital_code: z.string().min(1, "Vui lòng chọn nơi ĐK KCB ban đầu"),
  note: z.string().max(1000, "Ghi chú tối đa 1000 ký tự").optional(),
  cccd_image: fileSchema,
  cccd_image_back: fileSchema,
  bhyt_image: fileSchema,
  payment_receipt_image: fileSchema,
  medical_insurance_code: z.string().optional(),
  valid_from: z.string().optional(),
  valid_until: z.string().optional(),
  confirm_declaration: z.boolean().refine((val) => val === true, {
    message: "Bạn phải đồng ý với các điều khoản.",
  }),
});

const externalBase = schema.extend({
  payment_receipt_image: z.any().optional(),
  // Thẻ 15 ký tự kết thúc bằng mã BHXH (10 số); thẻ 17 ký tự thay mã BHXH bằng số CCCD (12 số).
  medical_insurance_code: z.string().regex(/^(?:[A-Z]{2}(?:[0-9]{13}|[0-9]{15})|[0-9]{10})$/, "Mã thẻ gồm 10 số, hoặc 2 chữ cái và 13 hay 15 số"),
  valid_from: z.string().min(1, "Vui lòng nhập ngày bắt đầu"),
  valid_until: z.string().min(1, "Vui lòng nhập ngày hết hạn"),
});
type ExternalValues = Pick<z.infer<typeof externalBase>, "valid_from" | "valid_until" | "medical_insurance_code" | "social_insurance_number">;
/**
 * Kiểm tra chéo giống `ExternalInsuranceSerializer.validate` bên backend, báo ngay
 * trên đúng ô. `when` cho chạy cả khi ô khác đang lỗi để sinh viên thấy mọi lỗi một lượt.
 */
const withExternalRules = <T extends z.ZodType<ExternalValues>>(base: T) => base
  .refine((v) => !v.valid_from || !v.valid_until || v.valid_until >= v.valid_from, {
    message: "Ngày hết hạn phải từ ngày bắt đầu trở đi", path: ["valid_until"], when: () => true,
  })
  .refine((v) => !/^(?:\d{10}|\d{12})$/.test(v.social_insurance_number ?? "") || !v.medical_insurance_code
    || socialInsuranceFromCard(v.medical_insurance_code) === v.social_insurance_number, {
    message: "Mã thẻ BHYT phải khớp mã số BHXH (bỏ 5 ký tự đầu)", path: ["medical_insurance_code"], when: () => true,
  });
const externalSchema = withExternalRules(externalBase);
// Sửa hồ sơ đã nộp: ảnh cũ được giữ, chỉ gửi ảnh khi sinh viên chọn ảnh thay thế.
const keptImages = {
  cccd_image: z.any().optional(), cccd_image_back: z.any().optional(),
  bhyt_image: z.any().optional(), payment_receipt_image: z.any().optional(),
};
const editSchema = schema.extend(keptImages);
const externalEditSchema = withExternalRules(externalBase.extend(keptImages));
// Đổi nơi KCB: mọi thông tin khác chép nguyên từ nguồn (đơn tại trường/thẻ) và bị khóa, nên chỉ
// kiểm tra bệnh viện mới — ô đang khóa không được phép chặn việc gửi.
const hospitalChangeSchema = z.object({
  hospital_code: schema.shape.hospital_code,
  confirm_declaration: schema.shape.confirm_declaration,
});
type FormData = z.infer<typeof schema> | z.infer<typeof externalSchema>;

type ImageName = "cccd_image" | "cccd_image_back" | "bhyt_image" | "payment_receipt_image";
type ExtraPrefill = Partial<Record<"medical_insurance_code" | "valid_from" | "valid_until" | "hospital_code" | "hospital_province" | "note", string>>;
const IMAGE_NAMES: ImageName[] = ["cccd_image", "cccd_image_back", "bhyt_image", "payment_receipt_image"];
/** Tên trường backend khác tên trong form. */
const BACKEND_FIELD: Record<string, string> = {
  permanent_province: "permanent.provinceCode",
  permanent_ward: "permanent.wardCode",
  permanent_street: "permanent.street",
};
const FORM_FIELDS = new Set(Object.keys(schema.shape).filter((k) => k !== "permanent"));

/** Nút chép nhanh cho số tài khoản và nội dung chuyển khoản. */
function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          // Trình duyệt chặn clipboard (http, quyền bị tắt) — người dùng bôi đen chép tay.
        }
      }}
      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
    >
      {done ? (
        <>
          <Check size={12} /> {t('Đã chép')}
        </>
      ) : (
        <>
          <Copy size={12} /> {t('Chép')}
        </>
      )}
    </button>
  );
}

/**
 * Link chữ nhỏ "Chỉnh sửa / Hủy sửa" ở góc phải tiêu đề thẻ.
 *
 * Cố ý KHÔNG dùng <button>: các thẻ nằm trong <fieldset disabled> của form, mà
 * fieldset khóa mọi <button>/<input> con — hồ sơ đã nộp mở ở chế độ chỉ xem
 * (fieldset đang khóa) thì nút mở khóa sẽ chết. Thẻ span role="button" không
 * bị fieldset ảnh hưởng; `disabled` chỉ dùng khi đang gửi.
 */
function EditLink({ active, label = "Chỉnh sửa", onClick, disabled = false }: { active: boolean; label?: string; onClick: () => void; disabled?: boolean }) {
  const t = useT();
  const run = () => { if (!disabled) onClick(); };
  return (
    <span
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      onClick={run}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); run(); }
      }}
      className={cn(
        "touch-target inline-flex shrink-0 cursor-pointer select-none items-center gap-1 text-xs font-medium text-primary hover:underline",
        disabled && "pointer-events-none opacity-50",
      )}
    >
      <Pencil size={12} /> {active ? t('Hủy sửa') : t(label)}
    </span>
  );
}

/**
 * Dán mã thẻ BHYT (15 hoặc 17 ký tự, có thể kèm khoảng trắng) → bỏ 5 ký tự đầu, còn mã BHXH
 * 10 số hoặc 12 số (số CCCD). Gõ tay thì chỉ giữ chữ số, tối đa 12.
 */
function socialInsuranceFromCard(raw: string): string {
  const compact = raw.replace(/\s/g, "");
  const body = /^[A-Za-z]{2}/.test(compact) ? compact.slice(5) : compact;
  return body.replace(/\D/g, "").slice(0, 12);
}

function FieldError({ message, id }: { message?: unknown; id?: string }) {
  const t = useT();
  if (!message) return null;
  return <p id={id} data-field-error className="mt-1 text-xs text-danger-text">{t(String(message))}</p>;
}

/** id + trạng thái lỗi cho một ô của form — label trỏ vào `id`, lỗi gắn vào ô qua
 *  aria-describedby để trình đọc màn hình đọc được ô nào sai, sai vì sao. Mỗi trang
 *  chỉ có một form BHYT nên id tĩnh là đủ. */
function fieldA11y(name: string, invalid: boolean) {
  const id = `bhyt-${name}`;
  return {
    id,
    "aria-invalid": invalid,
    "aria-describedby": invalid ? `${id}-error` : undefined,
  };
}
const errorId = (name: string) => `bhyt-${name}-error`;

/**
 * Một ô ảnh hồ sơ. Đã có ảnh nộp trước → hiện chính ảnh đó; ô chọn file chỉ còn
 * là nút "Thay ảnh khác". Chưa có ảnh → ô kéo thả.
 */
function ImageField({
  label, hint, emptyText, Icon, tone, existingUrl, disabled, file, error, input,
}: {
  label: string;
  hint?: string;
  emptyText: string;
  Icon: LucideIcon;
  tone: string;
  existingUrl?: string;
  disabled: boolean;
  file?: File;
  error?: unknown;
  input?: UseFormRegisterReturn;
}) {
  const t = useT();
  const inputId = useId();
  const errId = `${inputId}-error`;
  const invalid = !!error;
  return (
    <div className="flex min-w-0 flex-col">
      <label htmlFor={existingUrl ? undefined : inputId} className={cn(ui.fieldLabel, "mb-1.5 flex min-h-[1.25rem] flex-wrap items-baseline gap-1")}>
        <span>{t(label)}</span>
        {!existingUrl && <span className="text-danger-text">*</span>}
        {hint && <span className="text-xs font-normal text-muted">{t(hint)}</span>}
      </label>
      {existingUrl ? (
        <>
          <PrivateImage url={existingUrl} label={t(label)} caption={false} />
          {!disabled && input ? (
            <label className={cn(ui.btnOutline, "relative mt-2 h-9 w-full cursor-pointer overflow-hidden px-3 text-xs focus-within:ring-2 focus-within:ring-primary/40",
              error ? "border-danger bg-danger-soft text-danger-text" : file && "border-success-line bg-success-soft text-success-text")}>
              <input type="file" accept="image/*" {...input} aria-invalid={invalid} aria-describedby={invalid ? errId : undefined}
                     className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
              {file ? <CheckSquare size={14} className="shrink-0" /> : <Upload size={14} className="shrink-0" />}
              <span className="truncate">{file ? file.name : t('Thay ảnh khác')}</span>
            </label>
          ) : null}
        </>
      ) : (
        <div
          className={cn(
            // input file trong suốt phủ cả ô → viền focus của nó vô hình; vẽ focus lên khung.
            "group relative flex min-h-[8rem] items-center justify-center rounded-lg border-2 border-dashed p-4 text-center transition-colors focus-within:ring-2 focus-within:ring-primary/40",
            error ? "border-danger bg-danger-soft" : "border-line-strong",
            disabled ? "bg-surface-subtle opacity-70" : "cursor-pointer hover:bg-surface-subtle",
          )}
        >
          {input && (
            <input
              id={inputId}
              aria-invalid={invalid}
              aria-describedby={invalid ? errId : undefined}
              type="file"
              accept="image/*"
              {...input}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            />
          )}
          <div className="flex min-w-0 flex-col items-center gap-2">
            <div className={cn("flex h-10 w-10 items-center justify-center rounded-full transition-transform group-hover:scale-110", tone)}>
              {file ? <CheckSquare size={20} className="text-success-text" /> : <Icon size={20} />}
            </div>
            <span className="max-w-full break-all text-sm font-medium text-ink-2">
              {file ? file.name : t(emptyText)}
            </span>
            <span className="text-xs text-muted">{t('Tối đa 5MB')}</span>
          </div>
        </div>
      )}
      <FieldError id={errId} message={(error as { message?: string } | undefined)?.message} />
    </div>
  );
}

export default function InsuranceRegistrationPage({ mode = "registration" }: { mode?: InsuranceFormMode }) {
  return (
    <React.Suspense
      fallback={
        <div className="p-10 flex justify-center text-muted">
          <Loader2 className="animate-spin" />
        </div>
      }
    >
      <InsuranceRegistrationForm mode={mode} />
    </React.Suspense>
  );
}

/** API của từng loại biểu mẫu; đăng ký tại trường có đường nộp/bổ sung riêng. */
function apiFor(mode: InsuranceFormMode) {
  if (mode === "hospital-change") return api.hospitalChange;
  if (mode === "external") return api.externalInsurance;
  return null;
}

function InsuranceRegistrationForm({ mode }: { mode: InsuranceFormMode }) {
  const t = useT();
  const external = mode === "external";
  const hospitalChange = mode === "hospital-change";
  const client = apiFor(mode);
  const router = useRouter();
  const searchParams = useSearchParams();
  const periodId = searchParams.get("period") || "";
  const editId = Number(searchParams.get("edit")) || 0;
  const resubmitParam = !!client && searchParams.get('resubmit') === '1';
  const [submitted, setSubmitted] = useState<SubmittedInsurance | null>(null);
  const editingRecord = !!submitted?.id;
  // Yêu cầu đổi nơi KCB bị từ chối thì luôn là gửi lại, kể cả khi mở thẳng từ trang BHYT.
  const resubmitting = resubmitParam || (hospitalChange && submitted?.status === "rejected");

  // Hồ sơ đã nộp mở ra ở chế độ CHỈ XEM; sinh viên bấm "Chỉnh sửa" mới mở khóa.
  const [unlocked, setUnlocked] = useState(false);
  // Đơn mới: trường nào hồ sơ gốc đã có thì khóa, nút "Chỉnh sửa" của thẻ mở lại.
  const [infoEditable, setInfoEditable] = useState(false);
  const requestKey = useRef<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  // Tăng mỗi lần gửi thất bại; effect chạy sau khi lỗi đã render mới cuộn tới.
  const [scrollTick, setScrollTick] = useState(0);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [freshmanAck, setFreshmanAck] = useState(false);
  const [success, setSuccess] = useState(false);

  const [prefill, setPrefill] = useState<InsuranceRegistrationPrefill | null>(
    null,
  );

  // Chuỗi QR đọc từ ảnh CCCD. Chỉ để gửi kèm và lưu lại — KHÔNG điền ngược vào
  // form, và KHÔNG hiện thông báo nào ra màn hình sinh viên.
  const [cccdQrRaw, setCccdQrRaw] = useState<string | null>(null);

  const [provinces, setProvinces] = useState<Province[]>([]);
  const [ethnicities, setEthnicities] = useState<
    { code: string; name: string }[]
  >([]);
  const [hospitals, setHospitals] = useState<{ code: string; name: string }[]>(
    [],
  );
  const [hospitalsLoading, setHospitalsLoading] = useState(false);
  const [hospitalProvince, setHospitalProvince] = useState("");

  const [config, setConfig] = useState<InsurancePeriodConfig | null>(null);
  // Đổi nơi KCB chưa gửi: nguồn là đơn tại trường hoặc thẻ ĐHQT (ảnh + nơi KCB hiện tại).
  const [source, setSource] = useState<Pick<SubmittedInsurance, "source" | "images"> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  // Schema đổi theo việc đang tạo mới hay sửa hồ sơ; đọc qua ref để resolver
  // luôn dùng đúng schema của lần render gần nhất.
  const activeSchema = useRef<object>(schema);
  activeSchema.current = hospitalChange
    ? hospitalChangeSchema
    : editingRecord
      ? (external ? externalEditSchema : editSchema)
      : (external ? externalSchema : schema);

  const {
    watch,
    register,
    handleSubmit,
    control,
    setValue,
    clearErrors,
    setError: setFieldError,
    formState: { errors },
  } = useForm<FormData>({
    resolver: ((values, context, options) =>
      zodResolver(activeSchema.current as typeof schema)(values as never, context, options as never)) as Resolver<FormData>,
  });
  const sinField = register("social_insurance_number");

  useEffect(() => {
    const subscription = watch(() => { requestKey.current = null; });
    return () => subscription.unsubscribe();
  }, [watch]);

  /** Đổ dữ liệu (hồ sơ gốc hoặc đơn đã nộp) vào form; cũng dùng để hủy chỉnh sửa. */
  const applyValues = useCallback((p: InsuranceRegistrationPrefill & ExtraPrefill) => {
    setValue("full_name", p.full_name ?? "");
    setValue("student_code", p.student_code ?? "");
    setValue("gender", p.gender as "Nam" | "Nữ");
    setValue("dob", p.dob ?? "");
    setValue("ethnicity", p.ethnicity ?? "");
    setValue("phone_number", p.phone_number ?? "");
    setValue("citizen_id", p.citizen_id ?? "");
    setValue("social_insurance_number", p.social_insurance_number ?? "");
    setValue("permanent", {
      provinceCode: p.permanent_province ?? "",
      wardCode: p.permanent_ward ?? "",
      street: p.permanent_street ?? "",
    });
    setValue("hospital_code", p.hospital_code || "");
    setValue("note", p.note || "");
    for (const field of ["medical_insurance_code", "valid_from", "valid_until"] as const) {
      setValue(field, p[field] || "");
    }
    setHospitalProvince(p.hospital_province || "");
  }, [setValue]);

  useEffect(() => {
    let alive = true;
    if (!client && !periodId && !editId) {
      router.push("/dashboard/bao-hiem-y-te");
      return;
    }
    Promise.all([
      editId ? (client ? client.detail(editId) : api.insuranceRegistration.detail(editId)) : client ? client.prefill() : api.insuranceRegistration.prefill(periodId),
      api.locations.provinces(),
      api.locations.ethnicities(),
    ])
      .then(([pref, provs, eths]) => {
        if (!alive) return;
        const existing = pref as SubmittedInsurance;
        if (existing.id) {
          setSubmitted(existing);
          setUnlocked(resubmitParam);
        } else if (hospitalChange) {
          setSource({ source: existing.source, images: existing.images });
        }
        setPrefill(pref.prefill);
        applyValues(pref.prefill);
        setProvinces(provs);
        setEthnicities(eths);
        if (pref.config) setConfig(pref.config);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof ApiError ? err.message : t('Lỗi tải dữ liệu'));
        setLoadFailed(true);
        setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [client, hospitalChange, editId, periodId, resubmitParam, router, applyValues]);

  // Danh mục dân tộc nạp bất đồng bộ. Phải gán value SAU khi <option> đã render,
  // nếu không thẻ <select> lặng lẽ bỏ qua vì chưa có option nào khớp.
  useEffect(() => {
    if (ethnicities.length > 0 && prefill?.ethnicity) {
      setValue("ethnicity", prefill.ethnicity);
    }
  }, [ethnicities, prefill, setValue]);

  // Nạp toàn bộ cơ sở KCB của tỉnh đã chọn. Không cắt bớt: thiếu ô tìm kiếm
  // riêng thì danh sách phải đủ, nếu không sẽ có cơ sở không cách nào chọn.
  useEffect(() => {
    if (!hospitalProvince) {
      setHospitals([]);
      return;
    }
    let alive = true;
    setHospitalsLoading(true);
    api.hospitals
      .byProvince(hospitalProvince)
      .then((rows) => {
        if (alive) setHospitals(rows);
      })
      .catch(console.error)
      .finally(() => {
        if (alive) setHospitalsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [hospitalProvince]);

  // ── Mã QR chuyển khoản ────────────────────────────────────────────────
  // Nội dung bám theo MSSV + họ tên đang hiển thị trên form, nên sinh viên sửa
  // họ tên thì nội dung chuyển khoản đổi theo.
  const studentCode = watch("student_code");
  const fullName = watch("full_name");

  // BIN lấy từ cấu hình trước. Chỉ khi cột bỏ trống mới dò theo tên ngân hàng —
  // dò theo tên là phương án chữa cháy, không phải đường chính.
  const bankBin = useMemo(() => {
    const explicit = String(config?.bank_bin ?? "").trim();
    if (/^\d{6}$/.test(explicit)) return explicit;
    return findBank(config?.bank_name)?.bin ?? null;
  }, [config]);
  // Mẫu Phòng CTSV quy định: "BHYT sinh vien dot <đợt> <năm>_<MSSV>_<họ tên>".
  // Bỏ dấu phần họ tên để nội dung QR tương thích với ứng dụng ngân hàng.
  const transferNote = useMemo(() => {
    const dot =
      PERIOD_IN_NOTE[(config?.registration_period ?? "").toUpperCase()] ?? "dot chinh";
    const name = toAscii(fullName ?? "").trim();
    return `BHYT sinh vien ${dot} ${config?.registration_year ?? ""}_${studentCode ?? ""}_${name}`;
  }, [fullName, studentCode, config]);
  const qrPayload = useMemo(() => {
    if (!bankBin || !config?.bank_account_number) return null;
    return buildVietQrPayload({
      bin: bankBin,
      accountNumber: config.bank_account_number,
      amount: config.insurance_fee,
      addInfo: transferNote,
    });
  }, [bankBin, config, transferNote]);

  /** Hồ sơ gốc đã có giá trị cho trường này chưa. */
  const recorded = (v?: string | null) => !!(v && String(v).trim());
  const fieldCls = (locked: boolean, hasError?: boolean) =>
    cn(
      ui.input,
      locked && "bg-surface-subtle text-muted",
      hasError &&
        "border-danger focus:border-danger focus:ring-danger bg-danger-soft/30",
    );

  const canSubmit = submitted?.id
    ? !!(resubmitting ? submitted.can_resubmit : (submitted.can_edit ?? submitted.window?.can_edit))
    : config?.status === 'open';
  // Đổi nơi KCB: kể cả yêu cầu mới cũng mở ở chế độ chỉ xem, bấm nút đổi mới mở khóa.
  const editLocked = (editingRecord || hospitalChange) && !unlocked;
  const formEnabled = canSubmit && !editLocked;
  /** Trường thông tin cá nhân có bị khóa không. Đổi nơi KCB: luôn khóa. */
  const personalLocked = (value?: string | null) =>
    hospitalChange || (editingRecord ? !unlocked : recorded(value) && !infoEditable);
  const hasAddress =
    recorded(prefill?.permanent_province) &&
    recorded(prefill?.permanent_ward) &&
    recorded(prefill?.permanent_street);
  const addressLocked = hospitalChange || (editingRecord ? !unlocked : hasAddress && !infoEditable);
  const noteValue = watch("note");
  // Chỉ nhận http(s) để không đưa link lạ (javascript:…) vào href.
  const hospitalLookupUrl = /^https?:\/\//i.test((config?.hospital_lookup_url ?? "").trim())
    ? (config?.hospital_lookup_url ?? "").trim() : "";
  // Ghi chú không lấy từ hồ sơ nên đơn mới luôn nhập được; đơn đã nộp theo nút Chỉnh sửa.
  const noteLocked = hospitalChange || (editingRecord && !unlocked);
  const submittedImages = useMemo(
    () => Object.fromEntries((submitted?.images ?? source?.images ?? []).map((i) => [i.field, i.url])) as Partial<Record<ImageName, string>>,
    [submitted, source],
  );

  // Tải ảnh CCCD lên là đọc QR ngay tại máy người dùng, IM LẶNG — không hiện
  // thông báo nào cho sinh viên. Đọc được hay không đều không ảnh hưởng tới
  // việc nộp đơn.
  //
  // Thử CẢ HAI mặt: CCCD gắn chip in QR ở mặt trước, còn thẻ Căn cước mẫu mới
  // (từ 01/07/2024) dời QR sang mặt sau. Không đoán theo mẫu thẻ — ảnh nào ra
  // chuỗi đúng khuôn thì lấy ảnh đó.
  const cccdFrontFile = watch("cccd_image");
  const cccdBackFile = watch("cccd_image_back");
  useEffect(() => {
    const files = [cccdFrontFile?.[0], cccdBackFile?.[0]].filter(
      Boolean,
    ) as File[];
    if (files.length === 0) {
      setCccdQrRaw(null);
      return;
    }

    let alive = true;
    (async () => {
      for (const file of files) {
        let raw: string | null = null;
        try {
          raw = await readCccdQr(file);
        } catch {
          raw = null;
        }
        if (!alive) return;
        if (looksLikeCccdQr(raw)) {
          setCccdQrRaw(raw);
          return;
        }
      }
      if (alive) setCccdQrRaw(null);
    })();

    return () => {
      alive = false;
    };
  }, [cccdFrontFile, cccdBackFile]);

  // Cuộn tới lỗi đầu tiên trong form; không có lỗi theo ô thì tới thông báo lỗi chung.
  useEffect(() => {
    if (!scrollTick) return;
    const target = formRef.current?.querySelector<HTMLElement>("[data-field-error]") ?? alertRef.current;
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [scrollTick]);

  /** Bỏ mọi thay đổi chưa lưu, trả form về đúng đơn đã nộp và khóa lại. */
  const cancelEdit = () => {
    const base = submitted?.prefill ?? prefill;
    if (!base) return;
    applyValues(base);
    // Ô file chỉ nhận chuỗi rỗng khi xóa lựa chọn.
    for (const name of IMAGE_NAMES) setValue(name, "");
    setValue("confirm_declaration", false);
    clearErrors();
    setError("");
    setUnlocked(false);
  };

  const onSubmit = async (data: FormData) => {
    setSaving(true);
    setError("");
    setNotice("");

    try {
      const fd = new FormData();
      if (hospitalChange) {
        // Server tự chép mọi thông tin khác từ đơn tại trường; chỉ gửi bệnh viện mới.
        fd.append("hospital_code", data.hospital_code);
      } else {
      if (external) {
        for (const field of ['medical_insurance_code', 'valid_from', 'valid_until'] as const) {
          fd.append(field, data[field] || "");
        }
      } else {
        if (!config && !submitted) throw new Error(t('Không tìm thấy cấu hình đợt đăng ký.'));
        fd.append("registration_year", String(submitted?.registration_year ?? config?.registration_year));
        fd.append("registration_period", submitted?.registration_period ?? config?.registration_period ?? "");
      }
      fd.append("full_name", data.full_name);
      fd.append("student_code", data.student_code);
      fd.append("gender", data.gender);
      fd.append("dob", data.dob);
      fd.append("ethnicity", data.ethnicity);
      fd.append("phone_number", data.phone_number);
      fd.append("social_insurance_number", data.social_insurance_number || "");
      fd.append("citizen_id", data.citizen_id);

      fd.append("permanent_province", data.permanent.provinceCode);
      fd.append("permanent_ward", data.permanent.wardCode);
      fd.append("permanent_street", data.permanent.street);

      fd.append("hospital_code", data.hospital_code);
      fd.append("note", data.note || "");

      if (data.cccd_image?.[0]) fd.append("cccd_image", data.cccd_image[0]);
      if (data.cccd_image_back?.[0]) fd.append("cccd_image_back", data.cccd_image_back[0]);
      if (cccdQrRaw) fd.append("cccd_qr_raw", cccdQrRaw);
      if (data.bhyt_image?.[0]) fd.append("bhyt_image", data.bhyt_image[0]);
      if (!external && data.payment_receipt_image?.[0]) fd.append("payment_receipt_image", data.payment_receipt_image[0]);
      }

      requestKey.current ??= newRequestKey();
      fd.set('request_key', requestKey.current);
      if (submitted?.id) {
        fd.set('action', resubmitting ? 'resubmit' : 'edit');
        fd.set('row_version', String(submitted.row_version));
        if (client) await client.update(submitted.id, fd);
        else await api.insuranceRegistration.supplement(submitted.id, fd);
        // Ở lại trang, hiện bản mới nhất ở chế độ chỉ xem.
        const fresh = await (client ? client.detail(submitted.id) : api.insuranceRegistration.detail(submitted.id));
        requestKey.current = null;
        setSubmitted(fresh);
        setPrefill(fresh.prefill);
        if (fresh.config) setConfig(fresh.config);
        applyValues(fresh.prefill);
        for (const name of IMAGE_NAMES) setValue(name, "");
        setValue("confirm_declaration", false);
        setUnlocked(false);
        setNotice(resubmitting
          ? t('Đã gửi lại {x}. Cán bộ sẽ kiểm tra lại thông tin.', { x: hospitalChange ? t('yêu cầu') : t('bản khai') })
          : t('Đã lưu thay đổi. Thông tin mới nhất được hiển thị bên dưới.'));
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        if (client) await client.submit(fd);
        else await api.insuranceRegistration.submit(fd);
        setSuccess(true);
      }
    } catch (err) {
      console.error("Nộp đơn BHYT thất bại", err);
      // Lỗi JS phía trình duyệt (vd. thiếu cấu hình đợt) vẫn mang thông điệp riêng — đừng nuốt mất.
      let message = err instanceof Error && err.message ? err.message : t('Đã có lỗi xảy ra');
      if (err instanceof ApiError && err.status === 400) {
        // Lỗi theo từng trường của DRF: gắn vào đúng ô để sinh viên thấy ngay chỗ sai.
        // Khai nơi khác bọc lỗi trong `errors`, đăng ký tại trường trả thẳng ở gốc.
        const fieldErrors = (err.data.errors && typeof err.data.errors === "object" ? err.data.errors : err.data) as Record<string, unknown>;
        let mapped = 0;
        const unmapped: string[] = [];
        for (const [key, value] of Object.entries(fieldErrors)) {
          const field = BACKEND_FIELD[key] ?? (FORM_FIELDS.has(key) ? key : null);
          const text = Array.isArray(value) ? value[0] : value;
          if (typeof text !== "string") continue;
          if (!field) {
            if (key !== "detail" && key !== "non_field_errors") unmapped.push(text);
            continue;
          }
          setFieldError(field as never, { type: "server", message: text });
          mapped++;
        }
        // Trường backend không có ô tương ứng trên form thì vẫn phải nói ra, không để "HTTP 400".
        if (unmapped.length && message.startsWith("HTTP ")) message = unmapped.join(" ");
        else if (mapped) message = t('Thông tin chưa hợp lệ, vui lòng kiểm tra các ô được đánh dấu đỏ.');
      }
      setError(message);
      setScrollTick((n) => n + 1);
    } finally {
      setSaving(false);
    }
  };

  const onInvalid = () => setScrollTick((n) => n + 1);

  if (loading)
    return (
      <div className="flex justify-center h-64 text-muted">
        <Loader2 size={26} className="animate-spin mt-10" />
      </div>
    );

  if (success) {
    return (
      <div className="max-w-xl mx-auto mt-6 sm:mt-10 p-6 sm:p-8 bg-white border border-line rounded-lg shadow-card text-center">
        <div className="w-16 h-16 bg-success-soft text-success-text rounded-full flex items-center justify-center mx-auto mb-4">
          <CheckSquare size={32} />
        </div>
        <h2 className="text-xl font-semibold text-ink mb-2">
          {hospitalChange ? t('Đã gửi yêu cầu') : external ? t('Khai báo thành công') : t('Đăng ký thành công')}
        </h2>
        <p className="text-slate-600 mb-6">
          {hospitalChange ? t('Yêu cầu đổi nơi khám chữa bệnh ban đầu đã được ghi nhận và đang chờ cán bộ xác nhận.') : external ? t('Thông tin tham gia BHYT tại nơi khác đã được ghi nhận và đang chờ cán bộ xác nhận.') : <>{t('Yêu cầu đăng ký BHYT của sinh viên đã được ghi nhận. Phòng CTSV sẽ tiến hành gửi hồ sơ lên BHXH để gia hạn/đăng ký mới. BHYT sẽ có hiệu lực từ ngày đầu quý tiếp theo.')}</>}
        </p>
        <Link href="/dashboard/bao-hiem-y-te" className={cn(ui.btnPrimary, "w-full sm:w-auto")}>
          {t('Quay lại trang BHYT')}
        </Link>
      </div>
    );
  }

  if (hospitalChange && loadFailed) {
    return (
      <div className="max-w-xl mx-auto mt-6 sm:mt-10 space-y-4 rounded-lg border border-line bg-white p-6 text-center shadow-card sm:p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-warning-soft text-warning-text">
          <AlertTriangle size={26} />
        </div>
        <h2 className="text-lg font-semibold text-ink">{t('Chưa thể đổi nơi khám chữa bệnh ban đầu')}</h2>
        <p className="text-sm text-slate-600">{t(error)}</p>
        <Link href="/dashboard/bao-hiem-y-te" className={cn(ui.btnPrimary, "w-full sm:w-auto")}>
          {t('Quay lại trang BHYT')}
        </Link>
      </div>
    );
  }

  const year = submitted?.registration_year ?? config?.registration_year;
  const title = hospitalChange
    ? t('{x} đổi nơi khám chữa bệnh ban đầu{x2}', { x: editingRecord ? t('Yêu cầu') : t('Gửi yêu cầu'), x2: config?.name ? ` - ${config.name}` : "" })
    : external
    ? (editingRecord ? t('Bản khai BHYT tại nơi khác') : t('Khai thông tin tham gia BHYT tại nơi khác'))
    : editingRecord
      ? t('Đơn đăng ký BHYT năm {year}{x}', { year: year ?? "", x: config?.name ? ` - ${config.name}` : "" })
      : t('Khai thông tin - Mua BHYT năm {year}{x}', { year: year ?? "", x: config?.name ? ` - ${config.name}` : "" });
  const windowInfo = submitted?.window ?? (config ? { start_date: config.start_date, end_date: config.end_date, can_edit: config.status === 'open' } : null);
  const imageSlots = ([
    { name: "cccd_image", label: "Ảnh VNeID/CCCD mặt trước", emptyText: "Tải lên mặt trước", Icon: Plus, tone: "bg-slate-100 text-slate-500" },
    { name: "cccd_image_back", label: "Ảnh VNeID/CCCD mặt sau", emptyText: "Tải lên mặt sau", Icon: Plus, tone: "bg-slate-100 text-slate-500" },
    { name: "payment_receipt_image", label: "Bill chuyển khoản", emptyText: "Tải lên biên lai", Icon: CreditCard, tone: "bg-slate-100 text-slate-500" },
    { name: "bhyt_image", label: "Ảnh thẻ BHYT", hint: "(VssID/VNeID)", emptyText: "Tải lên ảnh thẻ BHYT", Icon: FileText, tone: "bg-slate-100 text-slate-500" },
  ] as const).filter((slot) => hospitalChange
    // Ảnh chép từ đơn tại trường: chỉ hiện ảnh đơn đó thực sự có.
    ? !!submittedImages[slot.name]
    : !external || slot.name !== "payment_receipt_image");
  // Nơi KCB đang đăng ký trước khi đổi.
  const currentHospital = submitted?.old_hospital?.name || submitted?.old_hospital?.code
    || source?.source?.hospital_name || source?.source?.hospital_code || "";

  return (
    <div className="max-w-4xl mx-auto space-y-5 sm:space-y-6">
      <nav className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted" aria-label="Breadcrumb">
        <Link
          href="/dashboard"
          className="hover:text-primary flex items-center gap-1.5"
        >
          <Home size={14} /> {t('Trang chủ')}
        </Link>
        <ChevronRight size={14} />
        <Link href="/dashboard/bao-hiem-y-te" className="hover:text-primary">
          {t('Bảo hiểm Y tế')}
        </Link>
        <ChevronRight size={14} />
        <span className="font-medium text-ink">
          {hospitalChange ? t('Đổi nơi KCB ban đầu') : editingRecord ? (external ? t('Bản khai tại nơi khác') : t('Đơn đăng ký BHYT')) : external ? t('Khai BHYT tại nơi khác') : t('Đăng ký BHYT')}
        </span>
      </nav>

      {/* Tiêu đề + mô tả của đợt. Đơn đã nộp dùng mô tả HIỆN HÀNH của chính đợt đó. */}
      <div className={cn(ui.card, "p-4 text-ink sm:p-5")}>
        <h1 className="flex items-start gap-2 text-base font-bold sm:text-lg">
          <ShieldPlus size={20} className="mt-0.5 shrink-0 text-slate-500" /> <span>{title}</span>
        </h1>
        {hospitalChange && !config?.description ? (
          <p className="mt-2 text-sm">
            {t.rich('Thông tin được lấy nguyên từ thẻ BHYT mua tại trường của bạn (đơn đăng ký đã phát hành, hoặc hồ sơ sinh viên khi không có đơn) và không chỉnh sửa được. Bấm <b>Đổi nơi khám chữa bệnh ban đầu</b> để chọn bệnh viện mới rồi gửi yêu cầu.', { b: (c) => <strong>{c}</strong> })}
          </p>
        ) : external && !config?.description ? (
          <p className="mt-2 text-sm">{t('Dành cho tất cả sinh viên đã tham gia BHYT tại nơi khác. Vui lòng khai đầy đủ thông tin và đính kèm 3 ảnh để nhà trường ghi nhận.')}</p>
        ) : config?.description ? (
          <div
            className={cn(DESCRIPTION_CLS, "mt-3")}
            dangerouslySetInnerHTML={{
              __html: config.description.replace(/\n/g, "<br />"),
            }}
          />
        ) : (
          <ul className="text-sm space-y-1 mt-3">
            <li>
              {t.rich('<b>Đối tượng:</b> Sinh viên bắt buộc tham gia BHYT theo quy định.', { b: (c) => <strong>{c}</strong> })}
            </li>
            <li>
              <strong>{t('Thời hạn:')}</strong> {config?.coverage_start || t('Chưa có thông tin')} — {config?.coverage_end || t('Chưa có thông tin')}
            </li>
            <li>
              {t.rich('<b>Lệ phí:</b> {insuranceFee} đồng/sinh viên.', { b: (c) => <strong>{c}</strong>, insuranceFee: config?.insurance_fee != null ? t.number(config.insurance_fee) : t('Chưa có thông tin') })}
            </li>
          </ul>
        )}
      </div>

      {mode === "registration" && !editingRecord && config?.freshman_warning && !freshmanAck && (
        <FreshmanWarningModal message={config.freshman_warning} onConfirm={() => setFreshmanAck(true)} />
      )}

      {notice && (
        <div role="status" className="flex items-start gap-2.5 rounded-lg border border-success-line bg-success-soft px-4 py-3 text-sm text-success-text">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> {t(notice)}
        </div>
      )}

      {error && (
        <div ref={alertRef} role="alert" className="flex items-start gap-2.5 rounded-lg border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger-text">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {t(error)}
        </div>
      )}

      {/* Trạng thái hồ sơ đã nộp; nút mở khóa chỉnh sửa nằm ở thẻ Thông tin cá nhân */}
      {editingRecord && submitted ? (
        <section className={ui.card}>
          <div className={cn(ui.cardHeader, "px-4 sm:px-5")}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className={ui.sectionTitle}>
                <History size={16} className="text-slate-500" />
                {hospitalChange ? t('Yêu cầu đã gửi') : external ? t('Bản khai đã gửi') : t('Đơn đã gửi')}
              </h2>
              {submitted.status && <InsuranceStatus status={submitted.status} />}
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-3.5 text-sm sm:grid-cols-3 sm:px-5">
            <div className="min-w-0">
              <dt className="flex items-center gap-1.5 text-xs text-muted"><Send size={12} /> {t('Đã gửi')}</dt>
              <dd className="mt-0.5 font-medium text-ink">{formatDateTime(submitted.created_at)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="flex items-center gap-1.5 text-xs text-muted"><RefreshCw size={12} /> {t('Cập nhật')}</dt>
              <dd className="mt-0.5 font-medium text-ink">{formatDateTime(submitted.updated_at)}</dd>
            </div>
            <div className="col-span-2 min-w-0 sm:col-span-1">
              <dt className="flex items-center gap-1.5 text-xs text-muted"><CalendarClock size={12} /> {t('Hạn chỉnh sửa')}</dt>
              <dd className="mt-0.5 flex flex-wrap items-center gap-x-2 font-medium text-ink">
                {formatDateTime(submitted.window?.end_date)}
                <span className={cn("inline-flex items-center gap-1 text-xs font-medium", submitted.window?.can_edit ? "text-success-text" : "text-muted")}>
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  {submitted.window?.can_edit ? t('Đang mở') : t('Đã đóng')}
                </span>
              </dd>
            </div>
          </dl>

          {submitted.review_note && (
            <div className="border-t border-line2 p-4 sm:p-5">
              <RejectionNotice rejected={submitted.status === "rejected"} eyebrow={hospitalChange ? t('Yêu cầu bị từ chối') : external ? t('Bản khai bị từ chối') : t('Đơn bị từ chối')} note={submitted.review_note} />
            </div>
          )}
          {(() => {
            const hint = unlocked
              ? { Icon: Info, cls: "text-primary-text", text: resubmitting ? t('Sửa theo phản hồi của cán bộ rồi bấm Gửi lại.') : t('Chỉ được chỉnh sửa một lần trong thời gian đợt mở.') }
              : submitted.edited_at
                ? { Icon: CheckCircle2, cls: "text-muted", text: t('Đã chỉnh sửa lúc {editedAt} · không thể sửa thêm.', { editedAt: formatDateTime(submitted.edited_at) }) }
                : !canSubmit
                  ? { Icon: Lock, cls: "text-muted", text: t('Hết thời gian chỉnh sửa · chỉ để xem.') }
                  : null;
            return hint && (
              <p className={cn("flex items-center gap-2 border-t border-line2 px-4 py-2.5 text-xs sm:px-5", hint.cls)}>
                <hint.Icon size={14} className="shrink-0" /> {t(hint.text)}
              </p>
            );
          })()}
        </section>
      ) : windowInfo ? (
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-white px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2 text-ink-3">
            <CalendarClock size={16} className="mt-0.5 shrink-0 text-primary" />
            <span>
              {t('Bắt đầu:')} <strong className="font-medium text-ink">{formatDateTime(windowInfo.start_date)}</strong>
              <span className="hidden sm:inline"> · </span><br className="sm:hidden" />
              {t('Hạn kết thúc:')} <strong className="font-medium text-ink">{formatDateTime(windowInfo.end_date)}</strong>
            </span>
          </p>
          <span className={cn(badge.base, "self-start sm:self-auto", windowInfo.can_edit ? badge.success : badge.neutral)}>
            {windowInfo.can_edit ? t('Đang mở') : t('Đã đóng / chưa mở')}
          </span>
        </div>
      ) : external ? (
        <p className="rounded-lg border border-line bg-white px-4 py-3 text-sm text-muted">{t('Hiện chưa mở thời gian tiếp nhận khai báo. Các bản khai đã gửi vẫn xem được tại trang BHYT.')}</p>
      ) : hospitalChange ? (
        <p className="rounded-lg border border-line bg-white px-4 py-3 text-sm text-muted">{t('Hiện chưa mở đợt nhận yêu cầu đổi nơi khám chữa bệnh ban đầu.')}</p>
      ) : null}

      <form ref={formRef} onChange={() => { requestKey.current = null; }} onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-5 sm:space-y-6">
        {/* Hồ sơ đang khóa → mọi ô nhập bị vô hiệu; ảnh đã nộp vẫn xem được. */}
        <fieldset disabled={saving || !formEnabled} className={cn("min-w-0 space-y-5 sm:space-y-6", saving && "opacity-60")}>
          {external && (
            <section className={ui.card}>
              <div className={ui.cardHeader}><h2 className={ui.sectionTitle}><FileText size={16} className="text-slate-500" /> {t('Thông tin thẻ tham gia ngoài nhà trường')}</h2></div>
              <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
                {([
                  ['medical_insurance_code', t('Mã thẻ BHYT'), 'text'],
                  ['valid_from', t('Giá trị sử dụng từ ngày'), 'date'],
                  ['valid_until', t('Giá trị sử dụng đến ngày'), 'date'],
                ] as const).map(([field, label, type]) => (
                  <div key={field} className="min-w-0">
                    <label htmlFor={`bhyt-${field}`} className={ui.fieldLabel}>{t(label)} *</label>
                    <input {...fieldA11y(field, !!errors[field])} type={type} {...register(field)} className={fieldCls(editLocked, !!errors[field])} />
                    <FieldError id={errorId(field)} message={errors[field]?.message} />
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className={ui.card}>
            <div className={ui.cardHeader}>
              <h2 className={ui.sectionTitle}>
                <User size={16} className="text-slate-500" /> {t('Thông tin cá nhân')}
              </h2>
              {prefill && !editingRecord && !hospitalChange && (
                <EditLink
                  disabled={saving}
                  active={infoEditable}
                  onClick={() => {
                    // Đang mở mà bấm Hủy → khôi phục dữ liệu gốc từ hồ sơ.
                    if (infoEditable) applyValues(prefill);
                    setInfoEditable(!infoEditable);
                  }}
                />
              )}
              {/* Mở khóa / hủy chỉnh sửa hồ sơ đã nộp: góc phải, cùng hàng tiêu đề */}
              {editingRecord && submitted && canSubmit && !hospitalChange && (
                <EditLink
                  disabled={saving}
                  active={unlocked}
                  label={resubmitting ? t('Gửi lại bản khai') : t('Chỉnh sửa')}
                  onClick={() => {
                    setNotice("");
                    if (unlocked) cancelEdit();
                    else setUnlocked(true);
                  }}
                />
              )}
            </div>

            <div className="space-y-6 p-4 sm:p-5">
              <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
                <div className="min-w-0">
                  <label htmlFor="bhyt-full_name" className={ui.fieldLabel}>{t('Họ và tên')}</label>
                  <input
                    {...fieldA11y("full_name", !!errors.full_name)}
                    {...register("full_name")}
                    disabled={personalLocked(prefill?.full_name)}
                    className={fieldCls(personalLocked(prefill?.full_name), !!errors.full_name)}
                  />
                  <FieldError id={errorId("full_name")} message={errors.full_name?.message} />
                </div>
                <div className="min-w-0">
                  <label htmlFor="bhyt-student_code" className={ui.fieldLabel}>{t('Mã số sinh viên')}</label>
                  <input
                    {...fieldA11y("student_code", !!errors.student_code)}
                    {...register("student_code")}
                    readOnly={editingRecord || hospitalChange || (recorded(prefill?.student_code) && !infoEditable)}
                    className={fieldCls(editingRecord || personalLocked(prefill?.student_code), !!errors.student_code)}
                  />
                  <FieldError id={errorId("student_code")} message={errors.student_code?.message} />
                </div>
                <div className="min-w-0">
                  <label htmlFor="bhyt-gender" className={ui.fieldLabel}>{t('Giới tính')}</label>
                  <select
                    {...fieldA11y("gender", !!errors.gender)}
                    {...register("gender")}
                    disabled={personalLocked(prefill?.gender)}
                    className={fieldCls(personalLocked(prefill?.gender), !!errors.gender)}
                  >
                    <option value="Nam">{t('Nam')}</option>
                    <option value="Nữ">{t('Nữ')}</option>
                  </select>
                  <FieldError id={errorId("gender")} message={errors.gender?.message} />
                </div>
                <div className="min-w-0">
                  <label htmlFor="bhyt-dob" className={ui.fieldLabel}>{t('Ngày sinh')}</label>
                  <input
                    {...fieldA11y("dob", !!errors.dob)}
                    type="date"
                    {...register("dob")}
                    disabled={personalLocked(prefill?.dob)}
                    className={fieldCls(personalLocked(prefill?.dob), !!errors.dob)}
                  />
                  <FieldError id={errorId("dob")} message={errors.dob?.message} />
                </div>
                <div className="min-w-0">
                  <label htmlFor="bhyt-ethnicity" className={ui.fieldLabel}>{t('Dân tộc')}</label>
                  <select
                    {...fieldA11y("ethnicity", !!errors.ethnicity)}
                    {...register("ethnicity")}
                    disabled={personalLocked(prefill?.ethnicity)}
                    className={fieldCls(personalLocked(prefill?.ethnicity), !!errors.ethnicity)}
                  >
                    <option value="">{t('-- Chọn dân tộc --')}</option>
                    {ethnicities.map((e) => (
                      <option key={e.code} value={e.name}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                  <FieldError id={errorId("ethnicity")} message={errors.ethnicity?.message} />
                </div>
                <div className="min-w-0">
                  <label htmlFor="bhyt-phone_number" className={ui.fieldLabel}>{t('Số điện thoại')}</label>
                  <input
                    {...fieldA11y("phone_number", !!errors.phone_number)}
                    {...register("phone_number")}
                    inputMode="tel"
                    disabled={personalLocked(prefill?.phone_number)}
                    className={fieldCls(personalLocked(prefill?.phone_number), !!errors.phone_number)}
                  />
                  <FieldError id={errorId("phone_number")} message={errors.phone_number?.message} />
                </div>
                <div className="min-w-0">
                  <label htmlFor="bhyt-citizen_id" className={ui.fieldLabel}>{t('Số CCCD')}</label>
                  <input
                    {...fieldA11y("citizen_id", !!errors.citizen_id)}
                    {...register("citizen_id")}
                    inputMode="numeric"
                    disabled={personalLocked(prefill?.citizen_id)}
                    className={fieldCls(personalLocked(prefill?.citizen_id), !!errors.citizen_id)}
                  />
                  <FieldError id={errorId("citizen_id")} message={errors.citizen_id?.message} />
                </div>
                <div className="min-w-0">
                  <label htmlFor="bhyt-social_insurance_number" className={ui.fieldLabel}>
                    {t('Số sổ BHXH (mã BHYT bỏ 5 ký tự đầu)')}
                  </label>
                  <input
                    {...fieldA11y("social_insurance_number", !!errors.social_insurance_number)}
                    {...sinField}
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder={t('Dán mã thẻ BHYT, hệ thống tự bỏ 5 ký tự đầu')}
                    onChange={(e) => {
                      e.target.value = socialInsuranceFromCard(e.target.value);
                      void sinField.onChange(e);
                    }}
                    disabled={personalLocked(prefill?.social_insurance_number)}
                    className={fieldCls(personalLocked(prefill?.social_insurance_number), !!errors.social_insurance_number)}
                  />
                  <FieldError message={errors.social_insurance_number?.message} />
                  {!editLocked && !hospitalChange && (
                    <div className="mt-2 rounded-lg border border-line2 bg-[#f8fafc] px-3 py-2.5 text-xs leading-5 text-ink">
                      <p className="flex items-center gap-1.5 font-semibold">
                        <Info size={14} className="shrink-0 text-slate-500" /> {t('Cách lấy số sổ BHXH')}
                      </p>
                      <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-ink-2">
                        <li>
                          {t.rich('Mở <link>cổng tra cứu BHYT</link> và nhập <b>số CCCD</b> để tra cứu.', { link: (c) => <a
                            href="https://baohiemxahoi.gov.vn/tracuu/Pages/tra-cuu-thoi-han-su-dung-the-bhyt.aspx"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-primary hover:underline"
                          >{c}</a>, b: (c) => <strong>{c}</strong> })}
                        </li>
                        <li>
                          {t.rich('Sao chép <b>mã thẻ BHYT (15 hoặc 17 ký tự)</b> rồi dán vào ô trên, hệ thống tự <b2>bỏ 5 ký tự đầu</b2> (còn 10 hoặc 12 số).', { b: (c) => <strong>{c}</strong>, b2: (c) => <strong>{c}</strong> })}
                        </li>
                        <li>
                          {t('Chụp màn hình kết quả tra cứu và tải lên ở mục ảnh BHYT (dùng được thay cho ảnh thẻ cũ).')}
                        </li>
                      </ol>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-line2">
                <h3 className={cn("mb-3 text-sm font-semibold", errors.permanent && "text-danger-text")}>
                  {t('Thường trú')}
                </h3>

                <Controller
                  control={control}
                  name="permanent"
                  render={({ field }) => (
                    <div
                      data-field-error={errors.permanent ? "" : undefined}
                      className={cn(
                        "transition-opacity",
                        addressLocked && "opacity-70 pointer-events-none",
                        errors.permanent && "p-3 -mx-3 rounded-lg border border-danger bg-danger-soft/40"
                      )}
                    >
                      <AddressFields
                        idPrefix="perm"
                        value={
                          field.value || {
                            provinceCode: "",
                            wardCode: "",
                            street: "",
                          }
                        }
                        onChange={field.onChange}
                        provinces={provinces}
                        errors={{
                          province: errors.permanent?.provinceCode?.message,
                          ward: errors.permanent?.wardCode?.message,
                          street: errors.permanent?.street?.message,
                        }}
                      />
                    </div>
                  )}
                />
              </div>

              {/* Chỉ đơn đăng ký tại trường; đổi nơi KCB chỉ hiện lại ghi chú của đơn gốc. */}
              {!external && (!hospitalChange || !!noteValue) && (
                <div className="pt-4 border-t border-line2">
                  <div className="mb-3 flex items-baseline justify-between gap-3">
                    <h3 className="flex flex-wrap items-baseline gap-x-1.5 text-sm font-semibold">
                      {t.rich('Ghi chú thông tin BHYT bị sai<span>(không bắt buộc)</span>', { span: (c) => <span className="text-xs font-normal text-muted">{c}</span> })}
                    </h3>
                    {!noteLocked && (
                      <span className="shrink-0 text-xs text-muted">{(noteValue ?? "").length}/1000</span>
                    )}
                  </div>
                  <textarea
                    id="insurance-note"
                    aria-label={t('Ghi chú thông tin BHYT bị sai')}
                    rows={3}
                    maxLength={1000}
                    {...register("note")}
                    disabled={noteLocked}
                    placeholder={t('VD: Thẻ BHYT đang ghi CCCD cũ 0123…, đã đổi sang 0798…')}
                    className={cn(
                      ui.textarea,
                      noteLocked && "bg-slate-50 text-slate-500",
                      errors.note && "border-red-500 focus:border-red-500 focus:ring-red-500 bg-red-50/30",
                    )}
                  />
                  <FieldError message={errors.note?.message} />
                  {!noteLocked && (
                    <div className="mt-2 rounded-lg border border-line2 bg-[#f8fafc] px-3 py-2.5 text-xs leading-5 text-ink">
                      <p className="flex items-center gap-1.5 font-semibold">
                        <Info size={14} className="shrink-0 text-slate-500" /> {t('Khi nào cần ghi chú')}
                      </p>
                      <p className="mt-1 text-slate-700">
                        {t.rich('Chỉ điền khi thông tin trên thẻ BHYT/BHXH đang khác hồ sơ: đã đổi CCCD, đổi giấy khai sinh, sai ngày sinh, sai họ tên… Ghi rõ <b>thông tin cũ</b> và <b2>thông tin đúng</b2>.', { b: (c) => <strong>{c}</strong>, b2: (c) => <strong>{c}</strong> })}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>


          <section className={ui.card}>
            <div className={ui.cardHeader}>
              <h2 className={ui.sectionTitle}>
                <ShieldPlus size={16} className="text-slate-500" /> {t('Nơi đăng ký khám chữa bệnh ban đầu')}
              </h2>
              {/* Nút duy nhất mở khóa form đổi nơi KCB (span, không bị fieldset khóa). */}
              {hospitalChange && canSubmit && (
                <EditLink
                  disabled={saving}
                  active={unlocked}
                  label={!editingRecord ? t('Đổi nơi khám chữa bệnh ban đầu') : resubmitting ? t('Gửi lại yêu cầu') : t('Chỉnh sửa')}
                  onClick={() => {
                    setNotice("");
                    if (unlocked) cancelEdit();
                    else setUnlocked(true);
                  }}
                />
              )}
            </div>
            <div className="grid gap-4 p-4 sm:p-5 md:grid-cols-2">
              {hospitalChange && currentHospital && (
                <p className="rounded-lg border border-line bg-slate-50 px-3 py-2.5 text-sm text-slate-600 md:col-span-2">
                  {t('Nơi KCB ban đầu {x}:', { x: submitted?.status === "issued" ? t('trước khi đổi') : t('hiện tại') })}{" "}
                  <strong className="font-medium text-ink">{currentHospital}</strong>
                </p>
              )}
              <div className="min-w-0">
                <label className={cn(ui.fieldLabel, (!hospitalProvince && errors.hospital_code) && "text-danger-text")} htmlFor="kcb-province">
                  {t('Tỉnh thành bệnh viện')}
                </label>
                <div className={cn((!hospitalProvince && errors.hospital_code) && "rounded-lg ring-1 ring-danger shadow-sm")}>
                  <SearchableSelect
                    id="kcb-province"
                    value={hospitalProvince}
                    disabled={!formEnabled}
                    onChange={(v) => {
                      setHospitalProvince(v);
                      setValue("hospital_code", "");
                    }}
                    options={provinces
                      .filter(
                        (p) =>
                          external || p.code === "79" ||
                          p.code === "75" ||
                          p.name.includes("Hồ Chí Minh") ||   // i18n-ignore
                          p.name.includes("Đồng Nai"),   // i18n-ignore
                      )
                      .map((p) => ({
                        value: p.code,
                        label: p.name,
                      }))}
                    placeholder={t('-- Chọn tỉnh thành --')}
                    searchPlaceholder={t('Gõ tên tỉnh thành...')}
                    emptyText={t('Không có tỉnh thành nào khớp')}
                  />
                </div>
              </div>
              <div className="min-w-0">
                <label className={cn(ui.fieldLabel, errors.hospital_code && "text-danger-text")} htmlFor="kcb-hospital">
                  {t('Bệnh viện')}
                </label>
                <div className={cn(errors.hospital_code && "rounded-lg ring-1 ring-danger shadow-sm")}>
                  <Controller
                    control={control}
                    name="hospital_code"
                    render={({ field }) => (
                      <SearchableSelect
                        id="kcb-hospital"
                        value={field.value ?? ""}
                        onChange={field.onChange}
                        options={hospitals.map((h) => ({
                          value: h.code,
                          label: h.name,
                          hint: h.code,
                        }))}
                        disabled={!formEnabled || !hospitalProvince || hospitalsLoading}
                        placeholder={
                          !hospitalProvince
                            ? t('-- Chọn tỉnh thành trước --')
                            : hospitalsLoading
                              ? t('Đang tải danh sách...')
                              : t('-- Chọn bệnh viện KCB --')
                        }
                        searchPlaceholder={t('Gõ tên hoặc mã cơ sở...')}
                        emptyText={t('Không có cơ sở nào khớp')}
                      />
                    )}
                  />
                </div>
                <FieldError message={errors.hospital_code?.message} />
                {formEnabled && hospitalProvince && !hospitalsLoading && (
                  <p className="mt-1.5 text-xs text-primary font-medium">
                    {t('Đã tìm thấy {count} cơ sở. Gõ tên hoặc mã để tìm, không dấu cũng được.', { count: hospitals.length })}
                  </p>
                )}
              </div>
              {!external && formEnabled && (
                <ul className="space-y-0.5 text-[0.75rem] text-muted md:col-span-2">
                  {hospitalChange && (
                    <li>{t.rich('• Nơi KCB mới phải <b>khác</b> nơi KCB ban đầu hiện tại.', { b: (c) => <b>{c}</b> })}</li>
                  )}
                  {/* Link do staff cập nhật theo đợt trên Dashboard (Quản lý đợt); trống thì "tại đây" không bấm được. */}
                  <li>
                    • <b>{t('Link tra cứu bệnh viện:')}</b>{" "}
                    {hospitalLookupUrl ? (
                      <a
                        href={hospitalLookupUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:underline"
                      >
                        {t('tại đây')}
                      </a>
                    ) : (
                      <span aria-disabled="true" title={t('Chưa có link tra cứu, vui lòng liên hệ Phòng CTSV')} className="cursor-not-allowed text-slate-400">
                        {t('tại đây')}
                      </span>
                    )}
                  </li>
                  <li>
                    {t.rich('• Sinh viên chỉ chọn các Bệnh viện tại <b>TP.HCM</b> hoặc <b2>Đồng Nai</b2>.', { b: (c) => <b>{c}</b>, b2: (c) => <b>{c}</b> })}
                  </li>
                  <li>
                    {t.rich('• <b>Lưu ý:</b> Sinh viên <b2>không</b2> chọn bệnh viện <b3>không được đăng ký mới</b3> và <b4>đổi nơi Khám chữa bệnh (KCBBD)</b4>.', { b: (c) => <b>{c}</b>, b2: (c) => <b className="text-danger-text">{c}</b>, b3: (c) => <b className="text-danger-text">{c}</b>, b4: (c) => <b className="text-danger-text">{c}</b> })}
                  </li>
                </ul>
              )}
            </div>
          </section>

          <section className={ui.card}>
            <div className={ui.cardHeader}>
              <h2 className={ui.sectionTitle}>
                <CreditCard size={16} className="text-slate-500" /> {external || hospitalChange ? t('Hồ sơ đính kèm') : t('Thanh toán & Hồ sơ')}
              </h2>
            </div>
            <div className="space-y-5 p-4 sm:space-y-6 sm:p-5">
              {/* Đơn đã nộp: đã chuyển khoản rồi nên ẩn QR + thông tin chuyển khoản. */}
              {mode === "registration" && !editingRecord && <div className="flex flex-col items-center gap-5 rounded-lg border border-line bg-slate-50 p-4 md:flex-row md:items-start md:gap-6">
                <div className="shrink-0 text-center">
                  {qrPayload ? (
                    <>
                      <div className="rounded-lg border border-line bg-white p-3">
                        <QRCode
                          value={qrPayload}
                          size={148}
                          level="M"
                          style={{ height: 148, width: 148 }}
                        />
                      </div>
                      <p className="mt-2 text-xs text-muted">
                        {t('Quét bằng app ngân hàng bất kỳ')}
                      </p>
                    </>
                  ) : (
                    <div className="flex h-[176px] w-[176px] items-center justify-center rounded-lg border border-dashed border-line bg-white px-4 text-center text-xs text-muted">
                      {t('Chưa tạo được mã QR. Vui lòng chuyển khoản thủ công theo thông tin bên cạnh.')}
                    </div>
                  )}
                </div>

                <div className="w-full min-w-0 flex-1">
                  <h3 className="mb-2 font-semibold text-ink">
                    {t('Thông tin chuyển khoản')}
                  </h3>
                  <ul className="space-y-1.5 text-sm text-ink-3">
                    <li>
                      {t('Ngân hàng:')}{" "}
                      <strong className="text-ink">
                        {config?.bank_name || "—"}
                      </strong>
                      {bankBin && (
                        <span className="ml-1.5 text-xs text-muted">
                          (BIN {bankBin})
                        </span>
                      )}
                    </li>
                    <li className="flex flex-wrap items-center gap-x-2">
                      <span>
                        {t('Số tài khoản:')}{" "}
                        <strong className="font-mono text-ink">
                          {config?.bank_account_number || "—"}
                        </strong>
                      </span>
                      {config?.bank_account_number && (
                        <CopyButton text={config.bank_account_number} />
                      )}
                    </li>
                    <li>
                      {t('Chủ tài khoản:')}{" "}
                      <strong className="text-ink">
                        {config?.bank_account_name || "—"}
                      </strong>
                    </li>
                    <li>
                      {t.rich('Số tiền: <b>{amount} VNĐ</b>', { amount: config?.insurance_fee ? t.number(config.insurance_fee) : "—", b: (c) => <strong className="text-base text-primary">{c}</strong> })}
                    </li>
                    <li className="flex flex-wrap items-center gap-x-2">
                      <span>
                        {t('Nội dung:')}{" "}
                        <strong className="break-all text-ink">
                          {transferNote}
                        </strong>
                      </span>
                      <CopyButton text={transferNote} />
                    </li>
                  </ul>
                  <p className="mt-3 text-xs text-muted">
                    {t('Mã QR đã gồm sẵn số tài khoản, số tiền và nội dung. Giữ nguyên nội dung chuyển khoản để Phòng KHTC đối chiếu được hóa đơn.')}
                  </p>
                </div>
              </div>}

              {hospitalChange ? (
                <p className="text-xs text-muted">
                  {imageSlots.length
                    ? t('Ảnh lấy từ đơn đăng ký BHYT tại trường, không thay đổi được. Bấm vào ảnh để xem cỡ lớn.')
                    : t('Không có ảnh đính kèm: thông tin lấy từ thẻ BHYT tại trường và hồ sơ sinh viên.')}
                </p>
              ) : editingRecord && (
                <p className="text-xs text-muted">
                  {editLocked
                    ? t('Ảnh đã nộp. Bấm vào ảnh để xem cỡ lớn.')
                    : t('Ảnh đã nộp được giữ nguyên. Chỉ chọn ảnh mới khi muốn thay thế.')}
                </p>
              )}

              <div className={cn("grid items-start gap-4 sm:grid-cols-2 sm:gap-5", external ? "lg:grid-cols-3" : "lg:grid-cols-4")}>
                {imageSlots.map((slot) => {
                  const value = watch(slot.name) as FileList | string | undefined;
                  return (
                    <ImageField
                      key={slot.name}
                      label={slot.label}
                      hint={"hint" in slot ? slot.hint : undefined}
                      emptyText={slot.emptyText}
                      Icon={slot.Icon}
                      tone={slot.tone}
                      existingUrl={submittedImages[slot.name]}
                      disabled={hospitalChange || !formEnabled || saving}
                      file={typeof value === "string" ? undefined : value?.[0]}
                      error={errors[slot.name]}
                      input={hospitalChange ? undefined : register(slot.name)}
                    />
                  );
                })}
              </div>
            </div>
          </section>

          {formEnabled && (
            <div className={cn(ui.card, "p-4 sm:p-5 transition-colors", errors.confirm_declaration && "border-danger bg-danger-soft")}>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  {...fieldA11y("confirm_declaration", !!errors.confirm_declaration)}
                  {...register("confirm_declaration")}
                  className={cn("mt-0.5 h-5 w-5 shrink-0 rounded border-line-strong text-primary focus:ring-primary", errors.confirm_declaration && "border-danger outline-none ring-2 ring-danger/20")}
                />
                <div>
                  <span className={cn("text-sm font-medium", errors.confirm_declaration ? "text-red-700" : "text-ink")}>
                    {hospitalChange
                      ? t('Xác nhận yêu cầu đổi nơi khám chữa bệnh ban đầu và đồng ý cung cấp thông tin cho nhà trường.')
                      : editingRecord
                      ? t('Xác nhận thông tin chỉnh sửa là chính xác và đồng ý cung cấp thông tin cho nhà trường.')
                      : external
                        ? t('Xác nhận đã khai đúng thông tin và đồng ý cung cấp thông tin cho nhà trường.')
                        : t('Xác nhận đã khai đúng thông tin, đã chuyển khoản và đồng ý cung cấp thông tin cho nhà trường.')}
                  </span>
                  <FieldError id={errorId("confirm_declaration")} message={errors.confirm_declaration?.message} />
                </div>
              </label>
            </div>
          )}
        </fieldset>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          {editingRecord ? (
            unlocked ? (
              <>
                <button type="button" className={cn(ui.btnGhost, "w-full sm:w-auto")} disabled={saving} onClick={cancelEdit}>
                  {t('Hủy chỉnh sửa')}
                </button>
                <button type="submit" disabled={saving || !canSubmit} className={cn(ui.btnPrimary, "w-full sm:w-auto")}>
                  {saving && <Loader2 size={16} className="animate-spin" />} {resubmitting ? t('Gửi lại') : t('Lưu thay đổi')}
                </button>
              </>
            ) : (
              <Link href="/dashboard/bao-hiem-y-te" className={cn(ui.btnOutline, "w-full sm:w-auto")}>
                {t('Quay lại trang BHYT')}
              </Link>
            )
          ) : (
            <>
              <Link href="/dashboard/bao-hiem-y-te" className={cn(ui.btnGhost, "w-full sm:w-auto")}>
                {t('Hủy')}
              </Link>
              <button type="submit" disabled={saving || !formEnabled} className={cn(ui.btnPrimary, "w-full sm:w-auto")}>
                {saving && <Loader2 size={16} className="animate-spin" />} {hospitalChange ? t('Gửi yêu cầu') : external ? t('Gửi khai báo') : t('Gửi đăng ký')}
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
