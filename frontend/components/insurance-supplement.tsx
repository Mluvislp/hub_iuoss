'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { RejectionNotice } from '@/components/rejection-notice';
import { AlertTriangle, ArrowRight, Building2, Check, CheckSquare, Copy, CreditCard, FileClock, ImageIcon, Info, Loader2, Plus } from 'lucide-react';
import QRCode from 'react-qr-code';
import SearchableSelect from '@/components/searchable-select';
import { InsuranceStatus } from '@/components/insurance-status';
import { useT, type TFunction } from '@/lib/i18n';
import { ui, notice, noticeIcon, subtle } from '@/lib/ui';
import { SubmittedInsuranceInfo } from '@/components/submitted-insurance-info';
import { InsuranceTimeline } from '@/components/insurance-timeline';
import { InsuranceModal } from '@/components/insurance-modal';
import { api, newRequestKey } from '@/lib/api';
import { buildVietQrPayload, findBank } from '@/lib/vietqr';
import type { InsuranceDetail, InsuranceEvidence, Province } from '@/lib/types';

const money = (value: number, t: TFunction) => t('{amount} VNĐ', { amount: t.number(value) });

function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return <button type="button" className="touch-target inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
    onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      } catch { /* Người dùng vẫn có thể chọn và sao chép thủ công. */ }
    }}>
    {copied ? <><Check className="h-3 w-3" />{t('Đã chép')}</> : <><Copy className="h-3 w-3" />{t('Chép')}</>}
  </button>;
}

function EvidenceImage({ evidence }: { evidence: InsuranceEvidence }) {
  const t = useT();
  const [url, setUrl] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let objectUrl = '';
    api.insuranceRegistration.evidence(evidence.url).then(blob => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob); setUrl(objectUrl);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [evidence.url]);
  if (error) return <span className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger-text">{t('Không tải được minh chứng.')}</span>;
  if (!url) return <span className="animate-pulse rounded-lg bg-surface-muted px-3 py-2 text-xs text-muted">{t('Đang tải ảnh…')}</span>;
  return <a href={url} target="_blank" rel="noreferrer" className="group block w-36 overflow-hidden rounded-lg border border-line bg-white transition-colors hover:border-primary-line">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={url} alt={t('Minh chứng thanh toán bổ sung')} className="h-24 w-full bg-surface-subtle object-contain" />
    <span className="flex items-center gap-1.5 truncate border-t border-line2 px-2.5 py-2 text-xs text-ink-3"><ImageIcon className="h-3.5 w-3.5 shrink-0" />{evidence.filename}</span>
  </a>;
}

export function InsuranceSupplement({ id, onUpdated }: { id: number; onUpdated: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<InsuranceDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [provinces, setProvinces] = useState<Province[]>([]);
  const [province, setProvince] = useState('');
  const [hospital, setHospital] = useState('');
  const [hospitals, setHospitals] = useState<{code:string; name:string}[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [hospitalsLoading, setHospitalsLoading] = useState(false);
  const pending = useRef<FormData | null>(null);
  useEffect(() => {
    if (!open) return;
    let active = true;
    api.insuranceRegistration.detail(id).then(d => { if (active) setData(d); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [open, id]);
  useEffect(() => {
    if (editing && data?.reason_code === 'HOSPITAL_NOT_ACCEPTED')
      api.locations.provinces().then(items => setProvinces(items.filter(p => ['79', '75'].includes(p.code)))).catch(e => setError(e.message));
  }, [editing, data?.reason_code]);
  useEffect(() => {
    setHospital(''); setHospitals([]);
    if (!province) { setHospitalsLoading(false); return; }
    setHospitalsLoading(true);
    let active = true;
    api.hospitals.byProvince(province).then(h => { if (active) setHospitals(h); })
      .catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setHospitalsLoading(false); });
    return () => { active = false; };
  }, [province]);

  async function submit() {
    if (!data) return;
    setBusy(true); setError('');
    if (!pending.current) {
      const body = new FormData();
      body.set('request_key', newRequestKey()); body.set('row_version', String(data.row_version));
      if (data.reason_code === 'HOSPITAL_NOT_ACCEPTED') {
        body.set('hospital_code', hospital); body.set('province_code', province);
      } else files.forEach(file => body.append('evidences', file));
      pending.current = body;
    }
    try {
      await api.insuranceRegistration.supplement(id, pending.current);
      pending.current = null; setEditing(false); setFiles([]);
      setData(await api.insuranceRegistration.detail(id)); onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Không gửi được bổ sung.'));
      // Preserve the exact body on transport failure; validation conflicts require refreshing.
    } finally { setBusy(false); }
  }

  const rejected = data?.status === 'rejected';
  const paymentReason = data?.reason_code === 'UNPAID' || data?.reason_code === 'UNDERPAID';
  const paymentQr = useMemo(() => {
    const payment = data?.payment;
    const bankBin = findBank(payment?.bank_name)?.bin;
    if (!payment || !bankBin || payment.missing_amount_vnd <= 0) return null;
    return buildVietQrPayload({
      bin: bankBin,
      accountNumber: payment.bank_account_number,
      amount: payment.missing_amount_vnd,
      addInfo: payment.reference,
    });
  }, [data?.payment]);
  const paymentBankBin = findBank(data?.payment?.bank_name)?.bin;
  return <>
    <button className={ui.btnSecondary}
      onClick={() => { setOpen(true); setError(''); }}><FileClock className="h-4 w-4" />{t('Chi tiết')}</button>
    {open && <InsuranceModal eyebrow={t('Hồ sơ bảo hiểm y tế')} title={t('Đơn BHYT #') + id} closeDisabled={busy} onClose={() => { setOpen(false); setEditing(false); }}>
        {error && <div role="alert" className="mb-4 flex flex-wrap items-start gap-2 rounded-lg border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger-text">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span className="min-w-0 flex-1">{t(error)}</span>
          <button type="button" className="font-medium underline" onClick={async () => {
            pending.current = null; setData(await api.insuranceRegistration.detail(id)); setError('');
          }}>{t('Tải lại đơn')}</button></div>}
        {!data ? !error && <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />{t('Đang tải…')}</p> : <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-muted">{t('Trạng thái hiện tại')}</span><InsuranceStatus status={data.status} /></div>
          {rejected && <RejectionNotice eyebrow={t('Đơn bị từ chối')} title={t(data.reason_label || t('Đơn bị từ chối'))} note={data.reason_text}>
              {data.reason_code === 'HOSPITAL_NOT_ACCEPTED' || paymentReason ?
                !editing && <div className="flex flex-col gap-2 rounded-lg border border-line bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-ink">{paymentReason ? t('Bổ sung minh chứng chuyển khoản để cán bộ xem xét lại đơn.') : t('Chọn lại bệnh viện khám chữa bệnh để gửi lại đơn.')}</p>
                  <button type="button" className={ui.btnPrimary + " w-full shrink-0 sm:w-auto"} onClick={() => setEditing(true)}>
                    {paymentReason ? t('Đóng tiền / gửi minh chứng') : t('Điều chỉnh bệnh viện')}</button>
                </div>
              : <p className="flex items-start gap-2 rounded-lg bg-surface-subtle p-3 text-sm text-ink-2"><Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{t('Liên hệ Phòng Công tác Sinh viên theo nội dung trên. Cán bộ sẽ tiếp nhận lại đơn sau khi vấn đề được xử lý.')}</p>}
          </RejectionNotice>}
          {rejected && editing && <section className="space-y-4 rounded-lg border border-line bg-white p-4 sm:p-5">
            {data.reason_code === 'HOSPITAL_NOT_ACCEPTED' ? <>
              <div className="space-y-2">
                <label className={ui.fieldLabel} htmlFor={'supplement-province-' + id}>{t('Tỉnh/Thành phố')}</label>
                <SearchableSelect id={'supplement-province-' + id} value={province}
                  onChange={value => { setProvince(value); setHospital(''); setHospitals([]); pending.current = null; }}
                  options={provinces.map(p => ({value: p.code, label: p.code === '79' ? t('Thành phố Hồ Chí Minh') : t('Đồng Nai')}))}
                  placeholder={t('-- Chọn tỉnh thành --')} searchPlaceholder={t('Gõ tên tỉnh thành...')} />
              </div>
              <div className="space-y-2">
                <label className={ui.fieldLabel} htmlFor={'supplement-hospital-' + id}>{t('Bệnh viện')}</label>
                <SearchableSelect id={'supplement-hospital-' + id} value={hospital}
                  onChange={value => { setHospital(value); pending.current = null; }}
                  options={hospitals.filter(h => h.code !== data.hospital_code).map(h => ({value: h.code, label: h.name, hint: h.code}))}
                  disabled={!province || hospitalsLoading}
                  placeholder={!province ? t('-- Chọn tỉnh thành trước --') : hospitalsLoading ? t('Đang tải danh sách...') : t('-- Chọn bệnh viện KCB --')}
                  searchPlaceholder={t('Gõ tên hoặc mã cơ sở...')} emptyText={t('Không có cơ sở nào khớp')} />
              </div>
            </> : <>
              {data.payment ? <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className={subtle + ' p-3.5'}>
                    <span className="text-xs font-medium text-muted">{t('Số tiền phải đóng')}</span>
                    <p className="mt-1 text-lg font-bold text-ink">{money(data.payment.required_amount_vnd, t)}</p>
                  </div>
                  <div className={subtle + ' p-3.5'}>
                    <span className="text-xs font-medium text-muted">{t('Số tiền đã xác nhận')}</span>
                    <p className="mt-1 text-lg font-bold text-ink">{money(data.payment.confirmed_paid_total_vnd, t)}</p>
                  </div>
                  <div className={subtle + ' p-3.5'}>
                    <span className="text-xs font-medium text-muted">{t('Số tiền còn thiếu')}</span>
                    <p className={'mt-1 text-lg font-bold ' + (data.payment.missing_amount_vnd > 0 ? 'text-danger-text' : 'text-ink')}>{money(data.payment.missing_amount_vnd, t)}</p>
                  </div>
                </div>

                {data.payment.missing_amount_vnd === 0 ? <p className={notice.base + ' ' + notice.success}><CheckSquare className={noticeIcon.success} />{t('Bạn không cần chuyển thêm tiền.')}</p> :
                  data.payment.bank_account_number ? <div className="flex flex-col items-start gap-6 rounded-lg border border-line bg-slate-50 p-4 md:flex-row">
                    <div className="mx-auto shrink-0 text-center md:mx-0">
                      {paymentQr ? <>
                        <div className="rounded-lg border border-line bg-white p-3">
                          <QRCode value={paymentQr} size={148} level="M" style={{ height: 148, width: 148 }} />
                        </div>
                        <p className="mt-2 text-xs text-muted">{t('Quét bằng app ngân hàng bất kỳ')}</p>
                      </> : <div className="flex h-[174px] w-[174px] items-center justify-center rounded-lg border border-dashed border-line bg-white px-4 text-center text-xs text-muted">{t('Chưa tạo được mã QR. Vui lòng chuyển khoản thủ công.')}</div>}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="mb-2 font-semibold text-ink">{t('Thông tin chuyển khoản')}</h3>
                      <ul className="space-y-1.5 text-sm text-ink-3">
                        <li>{t('Ngân hàng:')} <strong className="text-ink">{data.payment.bank_name || '—'}</strong>{paymentBankBin && <span className="ml-1.5 text-xs text-muted">(BIN {paymentBankBin})</span>}</li>
                        <li className="flex flex-wrap items-center gap-x-2"><span>{t('Số tài khoản:')} <strong className="font-mono text-ink">{data.payment.bank_account_number}</strong></span><CopyButton text={data.payment.bank_account_number} /></li>
                        <li>{t('Chủ tài khoản:')} <strong className="text-ink">{data.payment.bank_account_name || '—'}</strong></li>
                        <li>{t('Số tiền:')} <strong className="text-base text-primary">{money(data.payment.missing_amount_vnd, t)}</strong></li>
                        <li className="flex flex-wrap items-center gap-x-2"><span>{t('Nội dung:')} <strong className="break-all text-ink">{data.payment.reference}</strong></span><CopyButton text={data.payment.reference} /></li>
                      </ul>
                      <p className="mt-3 text-xs text-muted">{t('Mã QR đã gồm sẵn số tài khoản, số tiền còn thiếu và nội dung. Giữ nguyên nội dung chuyển khoản để Phòng KHTC đối chiếu được hóa đơn.')}</p>
                    </div>
                  </div> : <p className={notice.base + ' ' + notice.warning}><AlertTriangle className={noticeIcon.warning} />{t('Thiếu thông tin tài khoản tại thời điểm đăng ký. Liên hệ Phòng CTSV để xác minh trước khi chuyển tiền.')}</p>}
              </> : <p className={notice.base + ' ' + notice.warning}><AlertTriangle className={noticeIcon.warning} />{t('Chưa có đối soát tiền. Liên hệ Phòng CTSV để xác minh số tiền cần đóng.')}</p>}

              <div>
                <label htmlFor={'supplement-file-' + id} className={ui.fieldLabel}>{t.rich('Ảnh minh chứng bổ sung <span>(tối đa 1 ảnh, 5 MB)</span>', { span: (c) => <span className="font-normal text-muted">{c}</span> })}</label>
                <div className="group relative flex min-h-[9rem] cursor-pointer items-center justify-center rounded-lg border-2 border-dashed border-line-strong p-4 text-center transition-colors hover:bg-surface-subtle focus-within:ring-2 focus-within:ring-primary/40">
                  <input id={'supplement-file-' + id} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {
                    setFiles(e.target.files?.[0] ? [e.target.files[0]] : []); pending.current = null;
                  }} />
                  <div className="flex min-w-0 flex-col items-center gap-2">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-white text-slate-500">
                      {files.length ? <CheckSquare size={20} /> : <Plus size={20} />}
                    </div>
                    <span className="max-w-full break-all text-sm font-medium text-ink-2">{files.length ? t('Đã chọn 1 ảnh') : t('Tải lên minh chứng chuyển khoản')}</span>
                    <span className="text-xs text-muted">{t('JPEG, PNG hoặc WEBP · Tối đa 5MB')}</span>
                  </div>
                </div>
                {!!files.length && <div className="mt-2 flex flex-wrap gap-1.5">{files.map(file => <span key={file.name + file.lastModified} className="max-w-full truncate rounded-md border border-line bg-white px-2 py-1 text-xs text-muted">{file.name}</span>)}</div>}
              </div>
              <p className="flex items-start gap-2 rounded-lg bg-surface-subtle p-3 text-sm text-ink-3"><CreditCard className="mt-0.5 h-4 w-4 shrink-0" />{t('Ảnh gửi lên chưa đồng nghĩa tiền đã được xác nhận. Các ảnh cũ được giữ nguyên.')}</p>
            </>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className={ui.btnGhost} disabled={busy} onClick={() => { setEditing(false); pending.current = null; }}>{t('Hủy')}</button>
              <button type="button" disabled={busy || hospitalsLoading || (data.reason_code === 'HOSPITAL_NOT_ACCEPTED' ? !hospital : !files.length)}
                className={ui.btnPrimary + " h-auto min-h-10 whitespace-normal py-2"} onClick={submit}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {busy ? t('Đang gửi…') : data.reason_code === 'HOSPITAL_NOT_ACCEPTED' ? t('Lưu và gửi lại') : t('Gửi minh chứng bổ sung và gửi lại')}</button>
            </div>
          </section>}
          <SubmittedInsuranceInfo data={data} />
          <InsuranceTimeline items={data.timeline.map(e => ({ ...e, key: e.id }))} empty={t('Đơn cũ chưa có lịch sử chi tiết.')}
            renderExtra={e => <>
              {e.assessment && <dl className="mt-3 grid divide-y divide-line2 rounded-lg border border-line2 text-sm sm:grid-cols-3 sm:divide-x sm:divide-y-0"><div className="px-3 py-2.5"><dt className="text-xs text-muted">{t('Phí phải đóng')}</dt><dd className="mt-0.5 font-semibold text-ink">{money(e.assessment.required_amount_vnd, t)}</dd></div><div className="px-3 py-2.5"><dt className="text-xs text-muted">{t('Đã xác nhận')}</dt><dd className="mt-0.5 font-semibold text-ink">{money(e.assessment.confirmed_paid_total_vnd, t)}</dd></div><div className="px-3 py-2.5"><dt className="text-xs text-muted">{t('Còn thiếu')}</dt><dd className={'mt-0.5 font-semibold ' + (e.assessment.missing_amount_vnd > 0 ? 'text-danger-text' : 'text-ink')}>{money(e.assessment.missing_amount_vnd, t)}</dd></div></dl>}
              {e.payload.before && e.payload.after && <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm"><div className="mb-2 flex items-center gap-2 font-semibold text-slate-700"><Building2 className="h-4 w-4" />{t('Thay đổi nơi khám chữa bệnh')}</div><div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr]"><div><span className="text-xs text-slate-500">{t('Từ')}</span><p>{e.payload.before.hospital_name || '—'}</p><p className="text-xs text-slate-500">{e.payload.before.province_name}</p></div><ArrowRight className="hidden h-4 w-4 self-center text-slate-400 sm:block" /><div><span className="text-xs text-slate-500">{t('Sang')}</span><p className="font-medium text-primary-text">{e.payload.after.hospital_name || '—'}</p><p className="text-xs text-slate-500">{e.payload.after.province_name}</p></div></div></div>}
              {!!e.evidences.length && <div className="mt-3"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{t('Minh chứng thanh toán bổ sung')}</p><div className="flex flex-wrap gap-2">{e.evidences.map(p => <EvidenceImage key={p.id} evidence={p} />)}</div></div>}
            </>} />
        </div>}
    </InsuranceModal>}
  </>;
}
