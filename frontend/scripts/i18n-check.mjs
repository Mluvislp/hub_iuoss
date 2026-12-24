/**
 * Soát song ngữ: `npm run i18n:check`
 *   1. câu tiếng Việt viết thẳng trong JSX / template mà chưa qua t()        → lỗi
 *   2. câu tiếng Việt chưa có bản dịch trong lib/i18n/en/                    → lỗi
 *   3. tham số {…} hoặc thẻ <…> trong bản dịch lệch với câu gốc              → lỗi
 *   4. bản dịch không còn câu nào dùng (trừ en/server.ts — câu của backend)  → nhắc
 * Chuỗi là DỮ LIỆU gửi đi / so sánh, không phải chữ hiện ra: ghi `i18n-ignore` ở cùng dòng hoặc dòng ngay trên
 * (của chuỗi, hoặc của hằng số / hàm chứa nó).
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const VI = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
/** Từ tiếng Việt không dấu hay đứng đầu nhãn — VI ở trên không nhận ra. */
const PLAIN = /^\s*(VD|Xem|Khoa|Theo|Trang|Trong|Sang|Tin|Nam|Thu|Cho)(\s|:|$)/;
const vietnamese = (s) => VI.test(s) || PLAIN.test(s);
const VISIBLE = /^(aria-label|title|placeholder|alt)$/;
const T_CALL = /^(t|t\.rich|translateNow)$/;

function walk(dir, out = []) {
  for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) { if (rel !== 'lib/i18n') walk(rel, out); } else if (/\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}

/** Từ điển: mọi cặp 'câu gốc': 'bản dịch' trong lib/i18n/en/*.ts. */
function dictionary() {
  const entries = new Map();
  for (const name of readdirSync(path.join(root, 'lib/i18n/en'))) {
    const src = ts.createSourceFile(name, readFileSync(path.join(root, 'lib/i18n/en', name), 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (n) => {
      if (ts.isPropertyAssignment(n) && ts.isStringLiteralLike(n.initializer)) {
        const key = n.name.text;
        if (entries.has(key)) duplicates.push(`${name}: "${key}" đã có ở ${entries.get(key).file}`);
        entries.set(key, { value: n.initializer.text, file: name });
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
  }
  return entries;
}

const duplicates = [];
const used = new Map();   // câu gốc → nơi dùng đầu tiên
const literals = new Set();   // mọi hằng chuỗi: nhãn không dấu (CCCD…) hiện qua t(biến) vẫn là đang dùng
const raw = [];           // tiếng Việt chưa qua t()

for (const file of walk('app').concat(walk('components'), walk('lib'))) {
  const code = readFileSync(path.join(root, file), 'utf8');
  const lines = code.split(/\r?\n/);
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const at = (n) => sf.getLineAndCharacterOfPosition(n.getStart()).line;
  const marked = (n) => /i18n-ignore/.test(lines[at(n)] + (lines[at(n) - 1] ?? ''));
  /** Đánh dấu ở chính chuỗi, hoặc ở dòng đầu của hằng số / hàm chứa nó. */
  const ignored = (n) => {
    for (let x = n; x && !ts.isSourceFile(x); x = x.parent) {
      if ((x === n || ts.isVariableStatement(x) || ts.isFunctionDeclaration(x)) && marked(x)) return true;
    }
    return false;
  };
  const add = (key, n) => { const k = key.trim(); if (!used.has(k)) used.set(k, `${file}:${at(n) + 1}`); };
  const visit = (n) => {
    if (ts.isStringLiteralLike(n)) literals.add(n.text.trim());
    if (ts.isCallExpression(n) && T_CALL.test(n.expression.getText()) && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) {
      add(n.arguments[0].text, n);
      n.arguments.slice(1).forEach(visit);
      return;
    }
    if (ts.isJsxText(n) && vietnamese(n.text) && !ignored(n)) raw.push(`${file}:${at(n) + 1}  ${n.text.trim().slice(0, 90)}`);
    if (ts.isTemplateExpression(n) && [n.head, ...n.templateSpans.map((s) => s.literal)].some((x) => VI.test(x.text)) && !ignored(n)) {
      raw.push(`${file}:${at(n) + 1}  ${n.getText().slice(0, 90)}`);
    }
    // Hằng số / hàm phụ: chữ để nguyên tiếng Việt, chỗ HIỆN mới gọi t(biến) — vẫn cần có trong từ điển.
    if (ts.isStringLiteralLike(n) && vietnamese(n.text) && shown(n) && !ignored(n)) {
      raw.push(`${file}:${at(n) + 1}  ${n.text.slice(0, 90)}`);
    } else if (ts.isStringLiteralLike(n) && VI.test(n.text) && !ignored(n)) {
      if (ts.isJsxAttribute(n.parent) && n.parent.name.getText() !== 'value') raw.push(`${file}:${at(n) + 1}  ${n.parent.getText().slice(0, 90)}`);
      else add(n.text, n);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

/** Chuỗi hiện thẳng: {dk ? 'chữ' : …}, {x || 'chữ'} trong nội dung JSX hoặc thuộc tính người dùng đọc được. */
function shown(n) {
  let x = n;
  while (ts.isParenthesizedExpression(x.parent)
    || (ts.isConditionalExpression(x.parent) && x.parent.condition !== x)
    || (ts.isBinaryExpression(x.parent) && /^(\|\||&&|\?\?)$/.test(x.parent.operatorToken.getText()))) x = x.parent;
  if (!ts.isJsxExpression(x.parent)) return false;
  const box = x.parent.parent;
  return !ts.isJsxAttribute(box) || VISIBLE.test(box.name.getText());
}

const dict = dictionary();
const marks = (s) => [...s.matchAll(/\{(\w+)[^}]*\}|<(\w+)>/g)].map((m) => m[1] ? `{${m[1]}}` : `<${m[2]}>`);
const missing = [...used].filter(([k]) => !dict.has(k));
const broken = [...dict].filter(([k, { value }]) => {
  const a = new Set(marks(k));
  const b = new Set(marks(value));
  return [...a].some((x) => !b.has(x)) || [...b].some((x) => !a.has(x));
});
const unused = [...dict].filter(([k, { file }]) => file !== 'server.ts' && !used.has(k) && !literals.has(k));

if (process.argv.includes('--list')) {
  for (const [k, where] of missing) console.log(`${where}\t${JSON.stringify(k)}`);
  process.exit(0);
}
const report = (title, rows) => { if (rows.length) console.log(`\n${title} (${rows.length})\n${rows.map((r) => `  ${r}`).join('\n')}`); };
report('Tiếng Việt chưa qua t()', raw);
report('Chưa có bản dịch', missing.map(([k, where]) => `${where}  ${k.slice(0, 110)}`));
report('Tham số / thẻ lệch với câu gốc', broken.map(([k, { value, file }]) => `${file}: ${k.slice(0, 80)}  →  ${value.slice(0, 80)}`));
report('Trùng khóa giữa các file từ điển', duplicates);
report('Nhắc: không còn dùng', unused.map(([k, { file }]) => `${file}: ${k.slice(0, 110)}`));
const failed = raw.length + missing.length + broken.length + duplicates.length;
console.log(failed ? `\n✗ ${failed} chỗ cần sửa.` : `\n✓ ${used.size} câu, đủ bản dịch tiếng Anh.`);
process.exit(failed ? 1 : 0);
