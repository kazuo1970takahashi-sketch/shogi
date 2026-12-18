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
const NOT_PROSE_CLASS = /(^|\s)(step-title|step-num|section-header|badge|app-link|onboard-link|url|url-box|chap-no|flow|toc)(\s|$)/;

function segments(html) {
  let s = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/src="data:[^"]*"/g, 'src=""');
  const body = s.indexOf('<body'); if (body >= 0) s = s.slice(body);
  const out = []; const stack = [];
  const re = new RegExp('<(/?)(' + 'li|p|figcaption|td|th|div|h[1-6]|ul|ol|table|tbody|thead|tr|figure|summary|details|button|title|a' + ')((?:\\s[^>]*)?)>', 'g');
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
const tail = (t) => {   // 文末のかっこ書き（補足）と閉じかっこを外して、主文の述語を出す
  const whole = /^\s*（([^（）]*)）\s*$/.exec(t);   // 文をまるごとかっこで囲んだ注記は、中身を文として見る
  if (whole) t = whole[1];
  let p = null;
  const dropParen = (x) => {   // 末尾の（…）を、入れ子も数えて1組外す
    if (!/）$/.test(x)) return x;
    let d = 0;
    for (let i = x.length - 1; i >= 0; i--) { if (x[i] === '）') d++; else if (x[i] === '（') { d--; if (d === 0) return x.slice(0, i); } }
    return x.replace(/）+$/, '');   // 対応する開きかっこが無い
  };
  while (p !== t) { p = t; t = dropParen(t.replace(/\s+$/, '')).replace(/」+$/, ''); }
  return t;
};

function check(file, style, html) {
  const bad = [];
  segments(html).forEach((seg) => {
    const t = seg.text;
    BANNED.forEach((b) => { if (b[0].test(t)) bad.push('R1 ' + b[1] + ': ' + t.slice(0, 40)); });
    // R4 は文ごとに見る（別の文にある「初め」で見逃さない）。断りは「4回戦」と同じ文の中に要る。
    t.split(/[。！？!?]/).forEach((sen) => {
      if (/[4４四]回戦/.test(sen) && !/初め(は|の設定|の値)|初期(設定|値)|既定|3〜7|4回戦まで待/.test(sen)) bad.push('R4 「4回戦」の決め打ち: ' + sen.trim().slice(0, 40));
    });
    if (!isProse(seg)) return;
    // R2
    const endsSentence = /[。！？!?]$/.test(t) || /[。！？!?][）」]$/.test(t);
    const core = tail(noQuote(t));
    const looksSentence = POLITE_END.test(core) || ((style === 'plain' || inCheckList(seg)) && PLAIN_END.test(core));   // チェックリストの「〜した」も文（「。」は要る）
    if (!endsSentence && (looksSentence || (/。/.test(t) && !/[:：]$/.test(t)))) bad.push('R2 最後に「。」が無い: …' + t.slice(-30));
    // R3
    if (inCheckList(seg)) return;   // 自分で「〜した」とチェックする文（練習の合格チェックリスト）は別
    noQuote(t).split(/[。！？!?]/).forEach((sen) => {
      const c = tail(sen.replace(/（[^（）]*$/, '').trim()); if (!c) return;
      if (style === 'polite' && PLAIN_END.test(c) && !POLITE_END.test(c)) bad.push('R3 です・ます の文書に言い切り: …' + c.slice(-22));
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

// Codex 1巡目（PR #1019）で見つかった検査の穴
ok(check('x', 'polite', wrap('<div class="box"><p>名前を入力する</p></div>')).some((b) => /^R[23]/.test(b)), 'Z8 枠（box）やフッターの中の文も見る');
ok(check('x', 'polite', '<body><div class="footer">画面写真は版 165 のものです。登場する氏名はすべて架空です</div></body>').some((b) => /^R2/.test(b)), 'Z8b フッターの中の文の「。」抜けも見つける');
ok(check('x', 'polite', wrap('<p>ボタンを押します<br>（任意）。</p>')).length === 0, 'Z9 文の途中の改行（br）で文を切らない');
ok(check('x', 'polite', wrap('<p>初期設定は4回戦です。</p><p>既定は4回戦です。</p>')).length === 0, 'Z10 初めの値だと断った「4回戦」は挙げない');
ok(check('x', 'polite', wrap('<p>4回戦が終わったら表彰します。</p>')).some((b) => /^R4/.test(b)), 'Z10b 断りの無い「4回戦」は挙げる');
ok(check('x', 'polite', wrap('<p>バックアップを保存しました。</p><p>昨日は大会でした。</p>')).length === 0, 'Z11 「〜しました」「〜でした」を言い切りと取り違えない');
ok(check('x', 'plain', wrap('<p>バックアップを保存しました。</p>')).some((b) => /^R3/.test(b)), 'Z11b 言い切りの文書の「〜しました」は挙げる');
// Codex 2巡目: 文末にかっこ書きの補足がある文
ok(check('x', 'polite', '<body><p>ボタンを押します（任意）</p></body>').some((b) => /^R2/.test(b)), 'Z12 かっこ書きで終わる文の「。」抜けを見つける');
ok(check('x', 'polite', '<body><p>ボタンを押す（任意）。</p></body>').some((b) => /^R3/.test(b)), 'Z12b かっこ書きの前の言い切りを見つける');
ok(check('x', 'polite', '<body><p>ボタンを押します（任意）。</p><p>押すと「受付を取り消す（一覧から削除）」が出ます。</p></body>').length === 0, 'Z12c 正しい文と、「…」で引いたかっこ付きのボタン名は挙げない');

// ---- Codex 1巡目（PR #1019）で見つかった、事実と違う説明の再発止め
const FT = fs.readFileSync(path.join(root, 'docs/manual_first_time.html'), 'utf8');
const IDX0 = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
ok(Object.keys(DOCS).every((f) => fs.readFileSync(path.join(root, f), 'utf8').indexOf('対局に登録されていません') < 0), 'D1 いまのアプリに無い表示（「…対局に登録されていません」）を案内していない');
ok(/押してはいけないボタンは3つです/.test(FT) && (FT.match(/📡 ライブ配信を開始/g) || []).length >= 2 && !/の2つだけです|この2つ以外/.test(FT), 'D2 練習中に押さないボタンに「📡 ライブ配信を開始」も入っている（注意書きとおさらいの両方）');
ok(/最後の回戦も、勝敗を入力して「○回戦 確定して次へ」を押します。/.test(IDX0) && !/最後の勝敗をアプリに入力すると、「最終結果」タブに順位がすぐ表示/.test(IDX0), 'D3 運営サイト: 最後の回戦も確定してから順位を見る、と書いてある');
const PR = fs.readFileSync(path.join(root, 'docs/manual_print.html'), 'utf8'), SP = fs.readFileSync(path.join(root, 'docs/manual_sp.html'), 'utf8');
ok(!/ブラウザが落ちた・誤ってリセットした/.test(PR) && /ブラウザが落ちた・タブを閉じた<\/td>\s*<td>アプリを開き直します/.test(PR) && /ブラウザが落ちた・タブを閉じた<\/strong>：開き直すだけ/.test(SP), 'D5 ブラウザが落ちただけのときに、バックアップからの復元を案内していない（印刷版・スマホ版）');
ok([FT, PR, SP].every((d) => /ファイルに保存/.test(d)), 'D6 ホーム画面のアプリでは共有画面で「ファイルに保存」を選ぶ、と3本に書いてある');
ok(/部分開始のときは、続けて<span class="btn">未手合いをまとめて1局目作成<\/span>を押して対局を作る/.test(SP), 'D7 スマホ版: 部分開始のあとに対局を作る操作が書いてある');
ok(/全員が1回ずつもらうまで、同じ人が2回目の抜け番になることはありません。/.test(IDX0), 'D4 運営サイト: 抜け番の説明に「全員が1回ずつもらうまで」の断りがある');

// Codex 3巡目
ok(check('x', 'polite', '<body><ul class="check-list"><li>名前を直した</li></ul></body>').some((b) => /^R2/.test(b)), 'Z13 チェックリストの「〜した」の「。」抜けを見つける');
ok(check('x', 'polite', '<body><ul class="check-list"><li>名前を直した。</li></ul></body>').length === 0, 'Z13b チェックリストの「〜した。」は挙げない');
ok(/「このクラスを部分開始」を押し、続けて「未手合いをまとめて1局目作成」を押して対局を作ります/.test(IDX0), 'D8 運営サイト: 部分開始のあとに対局を作る操作が書いてある');
ok(/運営サイトの「大会運営アプリを開く」を押します。/.test(FT) && FT.indexOf('「大会運営アプリを開く」を押します') < FT.indexOf('5つのタブが並んでいます') && IDX0.indexOf('>大会運営アプリを開く</a>') >= 0, 'D9 はじめての運営マニュアル: アドレスを開く →「大会運営アプリを開く」→ タブ、の順（ボタン名は運営サイトの実物と同じ）');

// Codex 4巡目
ok(check('x', 'polite', '<body><p>（ボタンを押します）</p></body>').some((b) => /^R2/.test(b)), 'Z14 まるごとかっこで囲んだ注記の「。」抜けを見つける');
ok(check('x', 'polite', '<body><p>（ボタンを押す）。</p></body>').some((b) => /^R3/.test(b)), 'Z14b まるごとかっこで囲んだ注記の言い切りを見つける');
ok(check('x', 'polite', '<body><p>（ボタンを押します）。</p><p>名前を入れます（任意）。</p></body>').length === 0, 'Z14c 正しい注記は挙げない');
ok(!/どうしても勝数の違う人どうしが当たるときに出る「お知らせ」なので/.test(FT) && /帯に書いてある理由/.test(FT), 'D10 「要確認」を、理由を読まずに進めてよいと案内していない');
ok(/全員まとめて組むと、1人が待機/.test(IDX0) && /待機が2人以上いるときは、不戦勝は付きません/.test(IDX0), 'D11 運営サイト: 待機が1人になる・不戦勝が付く条件を限っている');
ok([PR, SP, IDX0].every((d) => /前回の大会のデータが残っているときは、(先に|受付の前に)片付け/.test(d)) && PR.indexOf('先に片付けます') < PR.indexOf('「大会の種類」を確認します') && SP.indexOf('先に片付ける') < SP.indexOf('「大会の種類」を確認する'), 'D12 当日用の2本と運営サイトに、前回の大会の片付け（保存→バックアップ→全リセット）が設定の確認より前にある');
ok(/開始し直すとQRが新しくなり、前のQRは使えなくなるので、掲示用の紙を印刷し直して取り替え/.test(PR), 'D13 印刷版: 配信を開始し直したらQRを取り替える、と書いてある');

// Codex 5巡目
ok(check('x', 'polite', '<body><p>ボタンを押します（確認（任意））</p></body>').some((b) => /^R2/.test(b)), 'Z15 入れ子のかっこ書きで終わる文の「。」抜けを見つける');
ok(check('x', 'polite', '<body><p>名前を直す（確認（任意））。</p></body>').some((b) => /^R3/.test(b)), 'Z15b 入れ子のかっこ書きの前の言い切りを見つける');
ok(check('x', 'polite', '<body><p>名前を直します（確認（任意））。</p></body>').length === 0, 'Z15c 正しい文は挙げない');
const IG = fs.readFileSync(path.join(root, 'docs/install_guide.html'), 'utf8');
ok(/そこで「バックアップを保存（ダウンロード）」を押すと、控えファイルが保存されます。/.test(FT) && [PR, SP, IDX0].every((d) => /バックアップ(<\/span>|」)を開いて(<span class="btn">|「)バックアップを保存（ダウンロード）/.test(d)), 'D14 バックアップは、画面を開いたあと「バックアップを保存（ダウンロード）」を押すところまで書いてある（4か所）');
ok(/運営サイトの「大会運営アプリを開く」を押します/.test(PR) && /運営サイトの「大会運営アプリを開く」を押す/.test(SP), 'D15 当日用の2本: 運営サイトからアプリを開く操作が書いてある');
ok(!/ブラウザがシークレットモード（プライベートモード）になっています。/.test(FT) && [FT, PR].every((d) => /別のブラウザか別の端末を使/.test(d)), 'D16 赤い帯の原因をシークレットモードだけと言い切っていない');
ok(/機内モード/.test(IG) && /機内モード/.test(IDX0), 'D17 ホーム画面追加の手順にも、通信を切って開けるかの確かめがある');
ok(!/氏名・ふりがな・会費区分は、参加者カードの「⋯ 編集」から直します/.test(IDX0) && /会費区分は、参加者一覧の各行にある選択欄/.test(IDX0), 'D18 運営サイト: 会費区分は一覧の選択欄で直す、と書いてある');
const TM = fs.readFileSync(path.join(root, 'docs/terms.html'), 'utf8');
ok([FT, PR, IDX0].every((d) => /お名前（「姓＋番号」「フルネーム」）を出すのは、参加する方（中学生以下の方は保護者の方）の了解を得たときだけにしてください。/.test(d)) && /名前（姓＋番号・フルネーム）を出すのは、参加する方（中学生以下は保護者）の了解を得たときだけにする。/.test(SP) && /お名前（姓＋番号／氏名）を出すときは、あらかじめ参加する方に伝えて、了解を得てください。/.test(TM) && /了解が得られない方がいるときは、お名前を出さないでください。/.test(TM), 'D19 名前を出すのは了解を得たときだけ、と4文書に書いてあり、利用規約と同じ（LIVE-NUMBER-ONLY-001 で「配信しない」から改めた）');
ok([FT, PR, SP, IDX0].every((d) => /既定(は|の)?「番号のみ」|既定で「番号のみ」/.test(d)) && ![FT, PR, SP, IDX0, TM].some((d) => /姓＋番号のみ/.test(d)) && [FT, PR, SP, IDX0].every((d) => /掲示用の紙/.test(d)), 'D20 4文書: 既定は「番号のみ」・掲示用の紙を貼る、と書いてあり、古い「姓＋番号のみ」が残っていない');

// Codex 6巡目
ok(check('x', 'polite', '<body><p>初めに受付をします。4回戦が終わったら表彰します。</p></body>').some((b) => /^R4/.test(b)), 'Z16 別の文にある「初め」では、「4回戦」の決め打ちを見逃さない');
ok(check('x', 'polite', '<body><p>回戦数は、初めは4回戦です。3〜7回戦から選べます。</p><p>最後の回戦まで繰り返します（初めの設定なら4回戦）。</p></body>').length === 0, 'Z16b 同じ文の中で断った「4回戦」は挙げない');
ok([FT, PR, SP].every((d) => /別の場所（別の端末・USBメモリ・クラウドストレージ/.test(d)) && /別の端末・USBメモリ・クラウドストレージ/.test(IDX0), 'D21 バックアップは別の場所にもコピーする、とマニュアル3本と運営サイトに書いてある');
ok(/「会員名簿」タブの会員と、「大会履歴」タブの過去の大会は、練習中に編集・削除しないでください。/.test(FT) && !/この3つ以外は、どのボタンを押しても大丈夫です。/.test(FT) && /会員名簿の会員と、過去の大会の履歴も、編集・削除しません。/.test(FT), 'D22 練習中は、本物の会員名簿と大会履歴を編集・削除しない、と注意書きとおさらいの両方にある');

// Codex 7巡目
ok([FT, PR, IDX0].every((d) => /参加者が1人だけのクラスは、対局を作れないので始められません。/.test(d)) && /参加者が1人だけのクラスは、対局を作れないので始められない/.test(SP), 'D23 1人だけのクラスは始められない、と4文書に書いてある');

// Codex 8巡目
ok([FT, PR, SP, IDX0].every((d) => /⏹ 配信を停止/.test(d)) && /アプリを閉じただけでは止まりません/.test(FT), 'D24 配信を終えるときは「⏹ 配信を停止」を押す、と4文書に書いてある（はじめての運営マニュアルにも）');

ok(FT.indexOf('ライブ配信を使った場合は、<span class="btn">⏹ 配信を停止</span> を押します。') >= 0 && FT.indexOf('ライブ配信を使った場合は、<span class="btn">⏹ 配信を停止</span> を押します。') < FT.indexOf('ここまでやれば今日の分は完了です。') && FT.indexOf('片付け（3つ押して終わり）') < FT.indexOf('ライブ配信を使った場合は、<span class="btn">⏹ 配信を停止</span> を押します。'), 'D25 はじめての運営マニュアル第6章の片付け: 「今日の分は完了」の前に、配信の停止が書いてある');

// Codex 9巡目
ok(/同じ端末の同じブラウザで開き直せば、画面の上に「📡 配信中」のバーが出て、配信が続いていることが分かります/.test(FT) && /開き直すと「📡 配信中」のバーが出ます。配信は続いているので、終わるときに「⏹ 配信を停止」を押してください（第9章）。/.test(FT) && /アプリを閉じて開き直したときも、バーは出ます/.test(PR) && ![FT, PR].some((d) => /そのままでは止められません|開き直しただけでは、止めるボタンが出ません/.test(d)), 'D26 配信中にアプリを閉じても、開き直せばバーから止められる、と書いてある（LIVE-RESUME-001 で、以前の「開始し直してから停止」から改めた）');

// Codex（PR #1021）
ok(/「成績の送信は止まっています」と出ているあいだは、配信は続いていますが、新しい成績は送られていません。ネットの接続とログインを確かめてから、バーの「QRを見せる」を押すと、送信が再開します/.test(PR) && /「成績の送信は止まっています」と出ているあいだは.*ネットの接続とログインを確かめてから、バーの「QRを見せる」を押すと、送信が再開します。/.test(FT), 'D27 送信が止まっているときの再開のしかた（どの止まり方でも通る「QRを見せる」）が書いてある（印刷版・はじめての運営マニュアル）');
// Codex（PR #1021 6・7巡目）: 送信が止まっているかどうかを「⚠ の有無」で説明しない（⚠ でも送信中のもの・止まっているものの両方がある）。
//   文書は、アプリが実際に出す文言で見分けさせる。文言と状態が食い違わないことは、アプリが 1 か所（liveUpdateBar）でそろえ、
//   総当たり検査（test/e2e/live_resume_matrix_001.e2e.js の P8・P9）が全部の場面で確かめる。
ok(!/「⚠」の付いたお知らせが出ているあいだは、成績の送信が止まっています/.test(PR + FT + SP) && !/それ以外の「⚠」のお知らせ/.test(PR + FT + SP), 'D28 送信が止まっているかどうかを「⚠ の有無」で説明していない');
(function () {
  const APP = fs.readFileSync(path.join(root, 'shogi_v4.html'), 'utf8');
  const get = (name) => { const m2 = APP.match(new RegExp("var " + name + "='([^']*)'")); return m2 ? m2[1] : ''; };
  const stopped = ['LIVE_RESUME_BAR_MSG', 'LIVE_RESUME_CHANGED_MSG', 'LIVE_RESUME_STALE_MSG'].map(get);
  ok(stopped.every((t) => /成績の送信は止まっています|成績は送っていません/.test(t)) && /成績の送信は止まっています/.test(stopped[0]) && APP.indexOf("m+='（成績の送信は止まっています）'") > 0, 'D29 アプリは、送信が止まっているあいだのお知らせに、マニュアルが示す文言（送信は止まっています／成績は送っていません）を必ず入れる');
  ok(!/送信は止まっています|送っていません/.test(get('LIVE_RESUME_UNSAVED_MSG')) && /どちらも出ていなければ、成績は入力のたびに送られます/.test(PR) && /どちらも出ていなければ、成績は入力のたびに送られます。/.test(FT) && APP.indexOf('⚠ 送信に失敗しました（次の保存時に再送します') > 0 && /送れなかったときは「送信に失敗しました」と出て、次の入力のときに送り直します/.test(PR), 'D30 どちらの文言も出ていないときの説明（入力のたびに送られる・送れなかったときの表示）が、アプリの文言と合っている');
})();

// ---- 運営サイトからマニュアルへの入口（作者裁定 2026-12-17: 「はじめに読む」は はじめての運営マニュアル）
const IDX = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const first = /<a [^>]*href="([^"]+)"[^>]*>[^<]*はじめに読む[^<]*<\/a>/.exec(IDX);
ok(first && first[1] === 'docs/manual_first_time.html', 'L1 運営サイトの「はじめに読む」は、はじめての運営マニュアルを開く' + (first ? '（いま: ' + first[1] + '）' : '（リンクが無い）'));
['docs/manual_first_time.html', 'docs/manual_sp.html', 'docs/manual_print.html', 'docs/install_guide.html'].forEach((f) => {
  ok(IDX.indexOf('href="' + f + '"') >= 0 && fs.existsSync(path.join(root, f)), 'L2 運営サイトから ' + f + ' へ行ける');
});

console.log('  DOC-WORDING-001: PASS ' + pass + '件 / FAIL ' + fail + '件');
process.exit(fail ? 1 : 0);
