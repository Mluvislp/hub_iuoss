const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const compile = (file) => ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 },
}).outputText;
// Module song ngữ dùng bản thật; không có Provider thì useT() trả tiếng Việt.
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (m, file) => m._compile(compile(file), file);
const stub = (name) => {
  if (name === '@/lib/api') return { api: { insuranceRegistration: { evidence: async () => new Blob() } } };
  if (name === '@/lib/ui') return {
    ui: { card:'card', cardHeader:'card-header', sectionTitle:'section-title', btnSecondary:'btn-secondary', btnGhost:'btn-ghost', dtRow:'dt-row', dtLabel:'dt-label', dtValue:'dt-value' },
    badge: { base:'badge', success:'success', neutral:'neutral' },
    accentIcon: { primary:'primary' },
    notice: { base:'notice', warning:'warning' }, noticeIcon: { warning:'warning' },
  };
  if (name === '@/lib/i18n') return require('../lib/i18n/index.tsx');
  if (name === '@/lib/utils') return { cn: (...values) => values.filter(Boolean).join(' ') };
  if (name === 'next/link') return ({ children, ...props }) => React.createElement('a', props, children);
  if (name.startsWith('@/components/')) return load(name.slice('@/components/'.length));
  return require(name);
};
const loaded = {};
function load(name) {
  if (!loaded[name]) {
    const mod = loaded[name] = { exports: {} };
    new Function('require', 'module', 'exports', compile(path.resolve(__dirname, `../components/${name}.tsx`)))(stub, mod, mod.exports);
  }
  return loaded[name].exports;
}
const { SubmittedInsuranceInfo } = load('submitted-insurance-info');
const { InsuranceTimeline, historyTimeline } = load('insurance-timeline');
const current = {
  id: 123, row_version: 4, created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-20T00:00:00Z',
  prefill: { full_name: 'Tên đã chỉnh sửa', citizen_id: '012345678901', permanent_street: 'Địa chỉ đã nộp', hospital_code: '79001' },
  display: { hospital_code: 'Bệnh viện Đại học Y Dược' },
  window: { can_edit: true, end_date: '2026-10-01T00:00:00Z' },
};
const render = (data, props = {}) => renderToStaticMarkup(React.createElement(SubmittedInsuranceInfo, { data, ...props }));
let html = render(current);
assert.ok(html.includes('Tên đã chỉnh sửa') && html.includes('012345678901') && html.includes('Địa chỉ đã nộp'));
assert.ok(html.includes('Bệnh viện Đại học Y Dược') && !html.includes('79001'));
assert.ok(html.includes('/dang-ky?edit=123'));
html = render({ ...current, window: { ...current.window, can_edit: false } });
assert.ok(!html.includes('?edit=123'));
assert.ok(html.includes('Hạn kết thúc:'));
html = render({ ...current, window: undefined });
assert.ok(html.includes('Hạn kết thúc:') && html.includes('Tên đã chỉnh sửa'));
assert.ok(!html.includes('?edit=123'));
html = render({ ...current, can_edit: true, window: { can_edit: false } }, { external: true });
assert.ok(html.includes('/khai-noi-khac?edit=123'));
html = render(current, { showEdit: false });
assert.ok(!html.includes('?edit=123'));
html = render({ ...current, can_edit: false, edited_at: '2026-09-20T03:04:05Z' });
assert.ok(html.includes('không thể chỉnh sửa thêm') && !html.includes('?edit=123'));
// Lịch sử hiện ở popup dùng chung (InsuranceTimeline), không còn nằm trong SubmittedInsuranceInfo.
const renderHistory = (history) => renderToStaticMarkup(React.createElement(InsuranceTimeline, { items: historyTimeline(history, 'external'), empty: '' }));
html = renderHistory([{ event_type:'RESUBMITTED', created_at:current.updated_at,
  payload:{previous_rejection:'Ảnh chưa rõ', changes:{full_name:{before:'Cũ', after:'Mới'}}} }]);
assert.ok(html.includes('Ảnh chưa rõ') && html.includes('Cũ') && html.includes('Mới'));
html = renderHistory([{ event_type:'STUDENT_UPDATED', created_at:current.updated_at,
  payload:{changes:{hospital_code:{before:'Bệnh viện A', after:'Bệnh viện B'}}, images:['cccd_image', 'bhyt_image']} }]);
assert.ok(html.includes('Ảnh đã thay mới') && html.includes('CCCD mặt trước, Ảnh BHYT tại VssID/VNeID') && !html.includes('Ảnh đã tải lên'));
console.log('PASS: current values, legacy view, open/closed edit links, resubmission, edit-mode preview, audit history, replaced images (7 cases)');
