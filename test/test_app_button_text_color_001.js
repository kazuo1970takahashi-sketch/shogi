#!/usr/bin/env node
// APP-BUTTON-TEXT-COLOR-001 — クラウド管理（app/index.html）のボタンは、文字色を必ず明示する。
//   背景（作者報告 2026-12-14・iPhone）: 幹事管理の「招待する」ボタンが、文字の無い空の箱に見えた。
//     ボタンの共通ルールが背景だけ白にして文字色を指定しておらず、送信ボタン（type=submit）の
//     既定の文字色が白い環境で「白地に白文字」になる。名簿の「追加」も同じ形。
//   観点: 共通ルールに color がある／白文字にするのは背景も塗る class だけ／送信ボタンの一覧を固定。
//   実データ不使用。当日運営(shogi_v4.html)は触らない。

const fs = require('fs');
const path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
const AUTH = fs.readFileSync(path.join(__dirname, '..', 'app', 'auth.js'), 'utf8');

let pass = 0, fail = 0;
function assert(c, m) { if (c) { pass++; if (process.env.VERBOSE) console.log('  ✓ ' + m); } else { fail++; console.error('  ✗ ' + m); } }

const css = (HTML.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
const base = css.match(/(^|\n)\s*button \{([^}]*)\}/);
assert(!!base, 'T1 ボタンの共通ルール（button { … }）がある');
const decl = base ? base[2] : '';
assert(/background:#fff;/.test(decl), 'T2 共通ルールは背景を白にしている（前提）');
assert(/(^|;)\s*color:var\(--fg\);/.test(decl), 'T3 共通ルールが文字色を明示している（color:var(--fg)）');
assert(/--fg:#222;/.test(css), 'T4 --fg は濃い色（#222）');
// 文字を白にするルールは、同じルール内で背景も塗っていること（白地に白文字を作らない）
const rules = css.match(/[^{}]+\{[^}]*\}/g) || [];
const whiteOnNothing = rules.filter((r) => /button|\.nav-pill|\.cloud-tnt/.test(r.split('{')[0]) && /(^|[;{\s])color:#fff/.test(r) && !/background:/.test(r))
  .filter((r) => !/\.cloud-tnt\.active \.tnt-/.test(r));   // 子要素の文字色（親が背景を塗る）
assert(whiteOnNothing.length === 0, 'T5 ボタン類で「文字だけ白・背景の指定なし」のルールが無い' + (whiteOnNothing.length ? '（' + whiteOnNothing[0].trim().slice(0, 60) + '）' : ''));
// 送信ボタンの一覧（増えたらここで気づく）
const submits = (AUTH.match(/<button type="submit"[^>]*>[^<]*<\/button>/g) || []).map((s) => s.replace(/<[^>]+>/g, ''));
assert(JSON.stringify(Array.from(new Set(submits)).sort()) === JSON.stringify(['ログインリンクを送る', '招待する', '追加'].sort()), 'T6 送信ボタンは「ログインリンクを送る」「招待する」「追加」（実際: ' + Array.from(new Set(submits)).join('・') + '）');
assert(/<button type="submit" id="inviteBtn">招待する<\/button>/.test(AUTH), 'T7 「招待する」は文字入りのボタン（空ではない）');

console.log('');
console.log('  APP-BUTTON-TEXT-COLOR-001: PASS ' + pass + '件 / FAIL ' + fail + '件');
if (pass + fail < 7) process.exit(1);
process.exit(fail === 0 ? 0 : 1);
