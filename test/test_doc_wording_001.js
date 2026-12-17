// @suite: DOC-WORDING-001 — 利用者向けの文書の書き方（「。」・文末の形・使わない言葉・回戦数の決め打ち）
//   作者指摘（2026-12-17）: 運営サイトに「今できないこと（隠さずに書いています）」と書いてあった。句読点もあったりなかったり。
//   原因: 書き方の決まりが無いまま書き足してきた。レビュー（Codex）には「事実と合っているか」しか頼んでおらず、
//         しかも変わった行しか見ないので、文書全体の書き方のばらつきは誰も見ていなかった。
//   このテストは、公開している文書を毎回ぜんぶ読み、決まり（docs/STYLE-GUIDE.md「利用者向けの文書の書き方」）に外れた所を挙げる。
//     R1 使わない言葉（作り手の都合の言葉・ファイルの置き場所 など）
//     R2 文には必ず「。」（文で終わっているのに「。」が無い／途中に「。」があるのに最後に無い）
//     R3 文末の形を文書ごとにそろえる（です・ます の文書に「〜する。」が混ざる／その逆）
//     R4 「4回戦」を決め打ちで書かない（回戦数は 3〜7 から選べる）
//     R5 docs/ の HTML は、ぜんぶ「見る」か「見ない（理由つき）」のどちらかに入っている
//   保証しないこと: 言い回しの良し悪し（R1 の一覧に無い言葉は拾えない）。体言止め（名詞で終わる文）の混ざり。
//                   内容が事実と合っているか（test_manual_sync_001・test_manual_with_change_001 と人が見る）。アプリの画面の中の文言。
'use strict';
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(c, m) { if (c) pass++; else { fail++; console.log('  FAIL: ' + m); } }

// 文書と、その文末の形（polite＝です・ます ／ plain＝短い言い切り）
const DOCS = {
  'index.html': 'polite',
  'docs/manual_first_time.html': 'polite',
  'docs/manual_print.html': 'polite',
  'docs/manual_sp.html': 'plain',
  'docs/install_guide.html': 'polite',
  'docs/privacy.html': 'polite',
  'docs/terms.html': 'polite',
};
// 見ない文書（理由つき）。利用者向けの説明文ではないもの。
const SKIP = {};

const BANNED = [
  [/隠さず/, '「隠さずに書いています」のような、書き手の姿勢の説明'],
  [/撮り直して/, '写真の撮り方など、作る側の作業の説明'],
  [/既存の|既存資料/, '「既存の」（作る側から見た言い方）'],
  [/docs\/|\.html/, 'ファイルの置き場所・ファイル名'],
  [/この導線|従来どおり/, '「導線」「従来どおり」（作る側の言葉）'],
  [/設計です|を前提とした設計/, '「〜という設計です」（作る側の説明）'],
  [/一方通行の足し算/, '作る側のたとえ'],
  [/すればOK|でOK|一発で|一発開始/, 'くだけすぎた言い方'],
  [/[4４四]回戦終了|2・3回戦/, '4 回戦を前提にした見出し'],
];

const BLOCK = 'li|p|figcaption|td|th|div|h1|h2|h3|h4|h5|h6|ul|ol|table|tbody|thead|tr|figure|summary|details|button|title|a class="app-link"|a class="onboard-link"';
// 見出し・ボタン・部品の名前など、文として扱わないもの
const NOT_PROSE_TAG = /^(h[1-6]|th|summary|button|title|a)$/;
const NOT_PROSE_CLASS = /(^|\s)(step-title|step-num|section-header|badge|app-link|onboard-link|url|url-box|box|chap-no|flow|toc|footer|header)(\s|$)/;

function segments(html) {
  let s = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/src="data:[^"]*"/g, 'src=""');
  const body = s.indexOf('<body'); if (body >= 0) s = s.slice(body);
  const out = []; const stack = [];
  const re = new RegExp('<(/?)(' + 'li|p|figcaption|td|th|div|h[1-6]|ul|ol|table|tbody|thead|tr|figure|summary|details|button|title|a' + ')((?:\\s[^>]*)?)>|<br\\s*/?>', 'g');
  let last = 0, m;
  const flush = (end) => {
    let t = s.slice(last, end).replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
    if (!t) return;
    const ctx = stack.slice();
    out.push({ text: t, ctx: ctx });
  };
  while ((m = re.exec(s))) {
    const isA = m[2] === 'a';
    if (isA) {   // <a> は、ボタンのように単独で置かれたもの（app-link など）だけを区切りにする。文中のリンクは区切らない
      const cls = m[1] ? '' : ((m[3] || '').match(/class="([^"]*)"/) || [])[1] || '';
      if (!m[1] && !/app-link|onboard-link/.test(cls)) continue;
      if (m[1] && !(stack.length && stack[stack.length - 1].tag === 'a')) continue;
    }
    flush(m.index); last = re.lastIndex;
    if (!m[2]) continue;   // <br>
    if (m[1]) { for (let i = stack.length - 1; i >= 0; i--) { if (stack[i].tag === m[2]) { stack.length = i; break; } } }
    else { const e = { tag: m[2], cls: ((m[3] || '').match(/class="([^"]*)"/) || [])[1] || '' }; if (m[2] === 'tr') e.cells = 0; if (m[2] === 'td') { for (let i = stack.length - 1; i >= 0; i--) { if (stack[i].tag === 'tr') { e.col = stack[i].cells++; break; } } } stack.push(e); }
  }
  flush(s.length);
  return out;
}
function isProse(seg) {
  if (/^←/.test(seg.text)) return false;   // 「← 運営サイトへ戻る」（戻るリンク）
  for (let i = 0; i < seg.ctx.length; i++) { if (NOT_PROSE_TAG.test(seg.ctx[i].tag) || NOT_PROSE_CLASS.test(seg.ctx[i].cls)) return false; }
  const last = seg.ctx[seg.ctx.length - 1];
  if (last && last.tag === 'td' && last.col === 0) return false;   // 表のいちばん左のマスは、行の見出し（「間違えてリセットした」など）
  return true;
}
const inCheckList = (seg) => seg.ctx.some((c) => /check-list/.test(c.cls));
// 画面に出る文言の引用（「…」）は、アプリの言葉なので文末の形の検査から外す
const noQuote = (t) => t.replace(/「[^「」]*」/g, '「」');
const POLITE_END = /(ます|です|ません|ました|でした|ください|でしょう)$/;
const PLAIN_END = /(する|した|れる|ない|なる|出る|押す|選ぶ|使う|取る|ある|いる|できる|である|見る|探す|進む|入る|直す|消す|残る|付く|変わる|組む|始める|作る|送る|開く|決まる|決める|分かる|読める|戻る|止まる|渡す|載る|済む|行う|選べる|使える|試せる|変えられる|見られる)$/;
const tail = (t) => t.replace(/[）」\s]+$/, '');   // 文末の閉じかっこを外した形

function check(file, style, html) {
  const bad = [];
  segments(html).forEach((seg) => {
    const t = seg.text;
    BANNED.forEach((b) => { if (b[0].test(t)) bad.push('R1 ' + b[1] + ': ' + t.slice(0, 40)); });
    if (/[4４四]回戦/.test(t) && !/初め|3〜7|4回戦まで待/.test(t)) bad.push('R4 「4回戦」の決め打ち: ' + t.slice(0, 40));
    if (!isProse(seg)) return;
    // R2
    const endsSentence = /[。！？!?]$/.test(t) || /[。！？!?][）」]$/.test(t);
    const core = tail(noQuote(t));
    const looksSentence = POLITE_END.test(core) || (style === 'plain' && PLAIN_END.test(core));
    if (!endsSentence && (looksSentence || (/。/.test(t) && !/[:：]$/.test(t)))) bad.push('R2 最後に「。」が無い: …' + t.slice(-30));
    // R3
    if (inCheckList(seg)) return;   // 自分で「〜した」とチェックする文（練習の合格チェックリスト）は別
    noQuote(t).split(/[。！？!?]/).forEach((sen) => {
      const c = tail(sen.replace(/（[^（）]*$/, '').trim()); if (!c) return;
      if (style === 'polite' && PLAIN_END.test(c)) bad.push('R3 です・ます の文書に言い切り: …' + c.slice(-22));
      if (style === 'plain' && POLITE_END.test(c)) bad.push('R3 言い切りの文書に です・ます: …' + c.slice(-22));
    });
  });
  return bad;
}

// ---- R1〜R4
Object.keys(DOCS).forEach((f) => {
  const html = fs.readFileSync(path.join(root, f), 'utf8');
  const bad = check(f, DOCS[f], html);
  ok(bad.length === 0, f + ': 書き方の決まりに外れた所が無い（' + bad.length + ' 件）' + (bad.length ? '\n      ' + bad.slice(0, 40).join('\n      ') : ''));
});
// ---- R5
const all = fs.readdirSync(path.join(root, 'docs')).filter((n) => /\.html$/.test(n)).map((n) => 'docs/' + n);
const unknown = all.filter((f) => !(f in DOCS) && !(f in SKIP));
ok(unknown.length === 0, 'R5 docs/ の HTML は、ぜんぶ「見る」か「見ない（理由つき）」に入っている' + (unknown.length ? '（入っていない: ' + unknown.join(', ') + '）' : ''));
ok(Object.keys(SKIP).every((f) => fs.existsSync(path.join(root, f))), 'R5b 「見ない」に挙げた文書が実際にある');

// ---- 検査そのものの確かめ（破った文を渡して、見つけることを確かめる）
const wrap = (inner) => '<body><div class="card">' + inner + '</div></body>';
ok(check('x', 'polite', wrap('<h3>今できないこと（隠さずに書いています）</h3>')).some((b) => /^R1/.test(b)), 'Z1 「隠さずに書いています」を見つける（見出しの中でも）');
ok(check('x', 'polite', wrap('<ul><li>参加費の金額は変えられません。金額が異なるクラブでは参考値としてお使いください</li></ul>')).some((b) => /^R2/.test(b)), 'Z2 文の最後の「。」抜けを見つける');
ok(check('x', 'polite', wrap('<p>3〜7回戦から選べる。クラスごとの欄は変えられます。</p>')).some((b) => /^R3/.test(b)), 'Z3 です・ます の文書に混ざった言い切りを見つける');
ok(check('x', 'plain', wrap('<ul><li>名前をタップする。会費区分も引き継がれます。</li></ul>')).some((b) => /^R3/.test(b)), 'Z4 言い切りの文書に混ざった です・ます を見つける');
ok(check('x', 'polite', wrap('<div class="step-title">4回戦終了・表彰</div>')).some((b) => /^R[14]/.test(b)), 'Z5 4 回戦を前提にした見出しを見つける');
ok(check('x', 'polite', wrap('<div class="footer">運営ツール — docs/manual_print.html</div>')).some((b) => /^R1/.test(b)), 'Z6 ファイルの置き場所を見つける');
ok(check('x', 'polite', wrap('<ul><li>勝った人のボタンを押します。</li><li>「確定すると不戦勝（1勝）になります」の案内を見てください。</li></ul><h3>順位の決まりかた</h3><table><tr><th>種類</th><td>💾 自動保存</td></tr></table>')).length === 0, 'Z7 決まりどおりの文・見出し・表の見出しは挙げない');

// ---- 運営サイトからマニュアルへの入口（作者裁定 2026-12-17: 「はじめに読む」は はじめての運営マニュアル）
const IDX = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const first = /<a [^>]*href="([^"]+)"[^>]*>[^<]*はじめに読む[^<]*<\/a>/.exec(IDX);
ok(first && first[1] === 'docs/manual_first_time.html', 'L1 運営サイトの「はじめに読む」は、はじめての運営マニュアルを開く' + (first ? '（いま: ' + first[1] + '）' : '（リンクが無い）'));
['docs/manual_first_time.html', 'docs/manual_sp.html', 'docs/manual_print.html', 'docs/install_guide.html'].forEach((f) => {
  ok(IDX.indexOf('href="' + f + '"') >= 0 && fs.existsSync(path.join(root, f)), 'L2 運営サイトから ' + f + ' へ行ける');
});

console.log('  DOC-WORDING-001: PASS ' + pass + '件 / FAIL ' + fail + '件');
process.exit(fail ? 1 : 0);
