#!/usr/bin/env node
// CLASS-CHANGE-AFTER-RESULT-001 (#993): 対局に関わった参加者のクラス変更を止める。
//
//   なぜ要るか（実測 2026-12-13・本番 v162）:
//     1回戦以上の結果がある参加者を、「名簿から受付」のシートや参加者カードの「⋯ 編集」から別クラスへ
//     変更できてしまっていた。変更すると元クラスの state.pairings / state.results に「そのクラスに居ない id」が
//     残り、対局管理の描画（renderTournament）と勝敗入力が例外で止まる。再読込すると normalizeState が
//     その行を落とすので、相手の勝ちが 1 つ黙って消える。参加者の削除（removePlayer）には同じ状況を止める
//     ガードがあるが、クラス変更には無かった。
//
//   何を固定するか:
//     B. classChangeBlockReason（純関数）の真理値表
//     C. changePlayerClass が、止めるべきときに **何も変更せず** 理由を返す
//     S. 押したシートの中のスロットに理由を出して止める（STYLE-GUIDE §3 N5＝発生元の面・role=alert・danger 面色）
//     H. handlePastParticipantClassAdd（最後の網）も、確認を出す前に止める（確認もダイアログも出ない・保存も走らない）
//     K. 止めない場合（開始前・部分開始の待機者）は従来どおり変更できる
//     M. 文言（止めた理由＋次の行動を 1 つ）と、案内している UI の語が実在すること
//     D. 保険: 結果に居ない id が残っていても renderTournament が例外を出さない
//
//   実ブラウザでの通し（シートを開く→押す→モーダルが出る）は test/e2e/class_change_after_result_993.e2e.js。
//   fixture は完全架空・ネットワークアクセスなし。
// 使い方: node test/test_class_change_after_result_993.js <html>

const path = require('path');
const { loadApp, readHtml } = require(path.join(__dirname, 'lib', 'app_harness.js'));

const TARGET = process.argv[2] || 'shogi_v4.html';
const EXPECTED_CHECKS = 76;   // 実行本数の下限（assertion が走らないまま緑になるのを防ぐ）
const RAW = readHtml(TARGET);

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass++; if (process.env.VERBOSE) console.log('  ✓ ' + msg); }
  else { fail++; console.error('  ✗ ' + msg); }
}

function P(id, n, cls, mid) { return { id: id, name: n, cls: cls, member: 'member', grade: 'ippan', entry_no: Number(id.slice(1)), yomi: '', member_id: mid }; }
function master() {
  const ms = [];
  for (let i = 1; i <= 6; i++) ms.push({ id: 'm' + i, name: '架空' + i + '郎', yomi: '', member: 'member', grade: 'ippan', city: '', last_class: 'A', deleted: false, tournament_ids: [] });
  return { schema_version: 1, members: ms };
}
// A=6名。a1-a2・a3-a4 は 1回戦を確定済み。a5-a6 は 2回戦の「現在の組み合わせ」に入っている想定を作り分ける。
function fxState(kind) {
  const s = {
    players: { A: [P('a1', '架空1郎', 'A', 'm1'), P('a2', '架空2郎', 'A', 'm2'), P('a3', '架空3郎', 'A', 'm3'), P('a4', '架空4郎', 'A', 'm4'), P('a5', '架空5郎', 'A', 'm5'), P('a6', '架空6郎', 'A', 'm6')], B: [] },
    rounds: 4, pairings: { A: [], B: [] }, results: { A: [], B: [] }, started: false,
    classes: [{ id: 'A', name: 'Aクラス', started: false }, { id: 'B', name: 'Bクラス', started: false }], report: {},
  };
  if (kind === 'unstarted') return s;
  s.started = true; s.classes[0].started = true;
  if (kind === 'partial') {            // 部分開始: a1-a2 の 1 卓だけ。a3..a6 は待機
    s.pairings.A = [{ p1: 'a1', p2: 'a2', winner: null, lastModifiedBy: 'auto' }];
    return s;
  }
  // 'round2': 1回戦確定（a1○a2 / a3○a4 / a5○a6）、2回戦の組み合わせは a1-a3 のみ（a5 は結果だけ・組み合わせには居ない）
  s.results.A = [[{ p1: 'a1', p2: 'a2', winner: 'a1' }, { p1: 'a3', p2: 'a4', winner: 'a3' }, { p1: 'a5', p2: 'a6', winner: 'a5' }]];
  s.pairings.A = [{ p1: 'a1', p2: 'a3', winner: null, lastModifiedBy: 'auto' }];
  return s;
}

// ======================================================================== B: 純関数の真理値表
{
  const app = loadApp(TARGET);
  const f0 = app.fn('classChangeBlockReason');
  // 止めないときは null が返る。変異で null になっても「どの命題が落ちたか」が出るよう、番兵に置き換えて読む。
  const NONE = { kind: null, count: -1 };
  const f = function (id, cls, st) { const r = f0(id, cls, st); return r === null ? NONE : r; };
  const s = fxState('round2');
  const r1 = f('a1', 'A', s);
  assert(r1.kind === 'in_pairing', 'B1 現在の組み合わせに入っている（a1）→ in_pairing');
  const r5 = f('a5', 'A', s);
  assert(r5.kind === 'has_results' && r5.count === 1, 'B2 組み合わせには居ないが 1回戦の結果がある（a5）→ has_results・count=1');
  const s2 = fxState('round2'); s2.results.A.push([{ p1: 'a5', p2: 'a2', winner: 'a2' }]);
  assert(f('a5', 'A', s2).count === 2, 'B3 結果が 2 試合なら count=2');
  assert(f('a2', 'A', s).kind === 'has_results', 'B4 負けた側（a2）も has_results');
  assert(f('a1', 'A', s).kind === 'in_pairing', 'B5 組み合わせと結果の両方に居るときは in_pairing を先に返す（削除のガードと同じ順）');
  assert(f('a3', 'A', fxState('partial')) === NONE, 'B6 部分開始の待機者（a3）→ null（止めない）');
  assert(f('a1', 'A', fxState('partial')).kind === 'in_pairing', 'B7 部分開始で卓に入っている（a1）→ in_pairing');
  assert(f('a1', 'A', fxState('unstarted')) === NONE, 'B8 開始前 → null');
  assert(f('a1', 'B', s) === NONE, 'B9 別クラス（B）の対局は見ない → null');
  assert(f('zz', 'A', s) === NONE, 'B10 どの対局にも居ない id → null');
  assert(f('', 'A', s) === NONE && f(null, 'A', s) === NONE, 'B11 id が空・null → null（例外を出さない）');
  assert(f('a1', 'A', null) === NONE && f('a1', 'A', {}) === NONE, 'B12 state が null・pairings/results 無し → null（例外を出さない）');
  const s3 = fxState('round2'); s3.results.A = [null, [null, { p1: 'a5', p2: 'a6', winner: null }]]; s3.pairings.A = [null];
  assert(f('a5', 'A', s3).count === 1, 'B13 穴あき（null の回戦・null の行）があっても数えられる');
  assert(f('a6', 'A', s3).kind === 'has_results', 'B14 勝敗未入力（winner=null）の確定行でも「対局がある」と数える');
}

// ======================================================================== C: changePlayerClass は何も変更せずに理由を返す
{
  const app = loadApp(TARGET);
  const chg = app.fn('changePlayerClass');
  function run(kind, mid) {
    const s = fxState(kind), m = master();
    const before = JSON.stringify({ s: s, m: m });
    const r = chg(mid, 'B', m, s);
    return { r: r, same: JSON.stringify({ s: s, m: m }) === before, s: s, m: m };
  }
  const c1 = run('round2', 'm1');
  assert(c1.r.success === false && c1.r.error === 'in_current_pairing', 'C1 組み合わせに居る（m1）→ success=false・error=in_current_pairing');
  assert(c1.same, 'C2 そのとき state も名簿も 1 文字も変わらない');
  assert(c1.r.oldCls === 'A', 'C3 戻り値に元クラス（oldCls=A）が入る');
  const c5 = run('round2', 'm5');
  assert(c5.r.success === false && c5.r.error === 'has_results' && c5.r.pastMatches === 1, 'C4 結果がある（m5）→ error=has_results・pastMatches=1');
  assert(c5.same, 'C5 そのとき state も名簿も変わらない');
  assert(c5.s.players.A.length === 6 && c5.s.players.B.length === 0, 'C6 A=6・B=0 のまま（移動していない）');
  assert(c5.m.members[4].last_class === 'A', 'C7 名簿の last_class も A のまま');
  const k3 = run('partial', 'm3');
  assert(k3.r.success === true && k3.r.oldCls === 'A' && k3.r.newCls === 'B', 'K1 部分開始の待機者（m3）は従来どおり変更できる');
  assert(k3.s.players.A.length === 5 && k3.s.players.B.length === 1 && k3.s.players.B[0].id === 'a3', 'K2 A=5・B=1 に移動する');
  assert(k3.m.members[2].last_class === 'B', 'K3 名簿の last_class も B に更新される（従来どおり）');
  const k0 = run('unstarted', 'm1');
  assert(k0.r.success === true && k0.s.players.B.length === 1, 'K4 開始前（m1）は従来どおり変更できる');
  // 既存の error 名は不変
  assert(chg('m1', 'A', master(), fxState('unstarted')).error === 'same_class', 'C8 同じクラスへの変更は従来どおり same_class（対局の有無より先に判定）');
  assert(chg('nope', 'B', master(), fxState('round2')).error === 'not_found', 'C9 未登録は従来どおり not_found');
  // 最小の state（pairings / results を持たない・既存テストが渡す形）でも従来どおり動く
  const mini = { players: { A: [P('a1', '架空1郎', 'A', 'm1')], B: [] } };
  assert(chg('m1', 'B', master(), mini).success === true, 'C10 pairings / results を持たない最小 state でも従来どおり成功する');
}

// ======================================================================== H: 画面の入口（handlePastParticipantClassAdd）
function boot(kind) {
  const app = loadApp(TARGET);
  app.localStorage.setItem(app.ctx.BRANCH_MASTER_KEY, JSON.stringify(master()));
  app.state = app.call('normalizeState', fxState(kind));
  const log = { alerts: [], confirms: [], msgs: [], toasts: [] };
  // appAlert / appConfirm は showAppModal を通る。テスト用 resolver で「出た種類と文言」を捕まえる。
  app.call('__setAppModalTestResolver', function (type, message) {
    if (type === 'alert') { log.alerts.push(String(message)); return true; }
    if (type === 'confirm') { log.confirms.push(String(message)); return true; }
    return '';
  });
  app.stub('showMsg', function (t, k) { log.msgs.push({ t: String(t), k: k }); });
  app.stub('showToast', function (t) { log.toasts.push(String(t)); });
  ['renderRegList', 'renderPastParticipantsPanel', 'renderTournament', 'renderResults', 'renderAllClassPanes'].forEach(function (n) { if (app.has(n)) app.stub(n, function () {}); });
  const saves = app.spy('save');
  return { app: app, log: log, saves: saves };
}
{
  // 画面の通常経路ではシート（S セクション）が先に止める。ここは別経路から呼ばれたときの最後の網。
  const { app, log, saves } = boot('round2');
  const before = JSON.stringify(app.state);
  const masterBefore = app.localStorage.getItem(app.ctx.BRANCH_MASTER_KEY);
  app.call('handlePastParticipantClassAdd', 'm5', 'B');
  assert(log.confirms.length === 0, 'H1 結果がある人（m5）には「変更しますか?」の確認を出さない（確認の前に止める）');
  assert(log.alerts.length === 0, 'H2 汎用ダイアログ（appAlert）も出さない（STYLE-GUIDE §3 N5）');
  assert(JSON.stringify(app.state) === before, 'H3 state は 1 文字も変わらない');
  assert(app.localStorage.getItem(app.ctx.BRANCH_MASTER_KEY) === masterBefore, 'H4 名簿も変わらない');
  assert(saves.length === 0, 'H5 保存（save）は走らない');
  const m0 = (log.msgs[0] || { t: '', k: '' });
  assert(log.msgs.length === 1 && m0.k === 'err', 'H6 理由を #reg-msg に err で残す（showMsg）');
  assert(m0.t.indexOf('架空5郎さん') >= 0 && m0.t.indexOf('Aクラス') >= 0 && m0.t.indexOf('1試合分の勝敗結果') >= 0, 'H7 文言に 氏名・元クラス・試合数 が入る');
  assert(m0.t.indexOf('クラスを変更できません') >= 0, 'H8 見出し語「クラスを変更できません」が入る');
}
{
  const { app, log, saves } = boot('round2');
  const before = JSON.stringify(app.state);
  app.call('handlePastParticipantClassAdd', 'm1', 'B');
  assert(log.alerts.length === 0 && log.confirms.length === 0, 'H9 組み合わせに居る人（m1）も、確認もダイアログも出さずに止める');
  assert(((log.msgs[0] || {}).t || '').indexOf('現在の組み合わせに入っている') >= 0, 'H10 理由は「現在の組み合わせに入っている」');
  assert(JSON.stringify(app.state) === before && saves.length === 0, 'H11 state 不変・保存なし');
}

// ======================================================================== S: シート内スロット（N5・発生元の面に出す）
{
  const { app } = boot('round2');
  const show = app.fn('showClassChangeBlockedInSheet');
  function fakeSheet() {
    const box = { style: {}, scrollTop: 99 };
    const body = { textContent: '' };
    const slot = { hidden: true, parentNode: box, body: body, querySelector: function (sel) { return sel === '.cls-chg-blocked-body' ? body : null; } };
    return { slot: slot, box: box, body: body, querySelector: function (sel) { return sel === '.cls-chg-blocked' ? slot : null; } };
  }
  let sh = fakeSheet();
  assert(show(sh, 'm5', 'A') === true, 'S1 結果がある人（m5）→ true（呼び出し側はシートを閉じない）');
  assert(sh.slot.hidden === false, 'S2 スロットを表示する');
  assert(sh.body.textContent.indexOf('架空5郎さんには Aクラス で1試合分の勝敗結果') === 0, 'S3 本文は理由から始まる');
  assert(sh.body.textContent.indexOf('「大会進行データをリセット」') > 0 && sh.body.textContent.indexOf('\n\n') < 0 && sh.body.textContent.split('\n').length === 2, 'S4 次の行動が入り、理由と次の行動の 2 行（空行なし）');
  assert(sh.box.style.maxHeight === '100%' && sh.box.style.overflowY === 'auto' && sh.box.scrollTop === 0, 'S5 止めたときだけ箱をスクロール可能にし、先頭（理由）を見せる');
  sh = fakeSheet();
  assert(show(sh, 'm1', 'A') === true && sh.body.textContent.indexOf('現在の組み合わせに入っている') > 0, 'S6 組み合わせに居る人（m1）→ true・理由は組み合わせ');
  // 氏名は textContent で入れる（HTML として解釈させない）
  app.state.players.A[4].name = '架空<b>5';
  sh = fakeSheet(); show(sh, 'm5', 'A');
  assert(sh.body.textContent.indexOf('架空<b>5さん') === 0, 'S7 氏名は textContent にそのまま入る（innerHTML に流さない）');
  const fnSrc = String(app.fn('showClassChangeBlockedInSheet'));
  assert(fnSrc.indexOf('innerHTML') < 0 && fnSrc.indexOf('insertAdjacentHTML') < 0, 'S7b 表示関数の中に innerHTML 系が無い');
  const p = boot('partial');
  sh = fakeSheet();
  assert(p.app.call('showClassChangeBlockedInSheet', sh, 'm3', 'A') === false && sh.slot.hidden === true && sh.body.textContent === '', 'S8 待機者（m3）→ false・スロットは触らない');
  assert(p.app.call('showClassChangeBlockedInSheet', sh, 'nope', 'A') === false, 'S9 そのクラスに居ない会員 → false');
  assert(p.app.call('showClassChangeBlockedInSheet', null, 'm1', 'A') === false, 'S10 シートが無い → false（例外を出さない）');
  // スロットの器
  const slotHtml = app.call('buildClassChangeBlockedSlotHtml');
  assert(/role="alert"/.test(slotHtml) && /aria-live="assertive"/.test(slotHtml) && / hidden>/.test(slotHtml), 'S11 スロットは role="alert"・aria-live・初期は hidden（押す前に danger を出さない）');
  assert(/class="cls-chg-blocked bulk-err"/.test(slotHtml), 'S12 色・フォント・枠は既存クラス .bulk-err（STYLE-GUIDE §2.2）');
  const inl = (slotHtml.match(/style="[^"]*"/g) || []).join(' ');
  assert(!/color|background|border|font/.test(inl), 'S12a インライン style に 色・背景・枠・フォント の指定が無い（レイアウトのみ・実際: ' + inl + '）');
  assert(/<strong class="cls-chg-blocked-head"[^>]*>⚠ クラスを変更できません<\/strong>/.test(slotHtml) && /<span class="cls-chg-blocked-body"[^>]*><\/span>/.test(slotHtml), 'S12b 見出し語「⚠ クラスを変更できません」を添える（色だけに意味を載せない）・本文は空で始まる');
  assert(slotHtml.indexOf('bulk-err-head') < 0 && slotHtml.indexOf('bulk-err-body') < 0, 'S12d .bulk-err-head / .bulk-err-body は使わない（#887 の pin を痩せさせない）');
  assert(/\.bulk-err\{[^}]*background:#fdecea;color:#a50e0e;border:1px solid #d93025\}/.test(RAW) && /\.bulk-err\[hidden\]\{display:none\}/.test(RAW), 'S12c 流用先の CSS（danger 面色・hidden）が実在する');
  // 2 つのシートとも「スロットを持ち、閉じる前に判定する」
  assert(RAW.split('html+=buildClassChangeBlockedSlotHtml();').length - 1 === 2, 'S13 スロットは 2 つのシート（名簿から受付／⋯ 編集）の両方にある');
  assert(RAW.indexOf('if(showClassChangeBlockedInSheet(modal,memberId,currentCls))return; closeSheet(); handlePastParticipantClassAdd(memberId,c);') > 0, 'S14 「名簿から受付」のシートは、閉じる前に判定して止める');
  assert(RAW.indexOf('if(showClassChangeBlockedInSheet(modal,mid,cls))return; closeSheet(); handlePastParticipantClassAdd(mid,c);') > 0, 'S15 「⋯ 編集」のシートも、閉じる前に判定して止める');
}
{
  const { app, log } = boot('partial');
  app.call('handlePastParticipantClassAdd', 'm3', 'B');
  assert(log.alerts.length === 0, 'K5 部分開始の待機者（m3）は止めない（理由のモーダルは出ない）');
  assert(log.confirms.length === 1 && log.confirms[0].indexOf('Bクラス に変更しますか?') >= 0, 'K6 従来どおり「変更しますか?」の確認が出る');
  assert(app.state.players.B.length === 1 && app.state.players.B[0].id === 'a3' && app.state.players.A.length === 5, 'K7 OK で B へ移動する（従来どおり）');
}
{
  const { app, log } = boot('unstarted');
  app.call('handlePastParticipantClassAdd', 'm1', 'B');
  assert(log.alerts.length === 0 && log.confirms.length === 1 && app.state.players.B.length === 1, 'K8 開始前は従来どおり確認→変更');
}
{
  // 同じクラスを押したときの「既に登録されています」は従来どおり（対局の有無より先）
  const { app, log } = boot('round2');
  app.call('handlePastParticipantClassAdd', 'm5', 'A');
  assert(log.alerts.length === 0 && log.confirms.length === 0, 'K9 同じクラスを押したときはモーダルを出さない（従来の情報通知のまま）');
  assert(log.msgs.length === 1 && log.msgs[0].t.indexOf('既に Aクラス に登録されています') >= 0, 'K10 「既に Aクラス に登録されています」が従来どおり出る');
}

// ======================================================================== M: 文言と、案内している UI の語の実在
{
  const app = loadApp(TARGET);
  const msg = app.fn('buildClassChangeBlockedMessage');
  const a = msg('架空太郎', 'A', { kind: 'in_pairing', count: 0 });
  const b = msg('架空太郎', 'C', { kind: 'has_results', count: 3 });
  assert(a.split('\n\n').length === 2 && b.split('\n\n').length === 2, 'M1 文言は「止めた理由」と「次の行動」の 2 段落');
  assert(a.indexOf('対局管理でその対局の「変更」を押してください') >= 0, 'M2 組み合わせに居るときの次の行動＝対局の「変更」');
  assert(b.indexOf('「大会進行データをリセット」') >= 0 && b.indexOf('参加者一覧は残ります') >= 0, 'M3 結果があるときの次の行動＝「大会進行データをリセット」（参加者一覧は残る）');
  assert(b.indexOf('Cクラス で3試合分') >= 0, 'M4 元クラス名と試合数が文言に反映される');
  // 案内している語が画面に実在する（語を変えたら文言も直す、を機械に見張らせる）
  assert(/id="resetProgressBtn">大会進行データをリセット<\/button>/.test(RAW), 'M5 「大会進行データをリセット」ボタンが実在する');
  assert(/id="chgbtn_'\+cls\+'_'\+i\+'">変更<\/button>/.test(RAW), 'M6 対局カードの「変更」ボタンが実在する');
}

// ======================================================================== R: 入口が 2 つとも同じ関数を通ること（到達可能性）
{
  assert(/\.pp-sheet-change'\);[\s\S]{0,300}handlePastParticipantClassAdd\(memberId,c\)/.test(RAW), 'R1 「名簿から受付」のシート（.pp-sheet-change）は handlePastParticipantClassAdd を呼ぶ');
  assert(/\.pes-change'\);[\s\S]{0,360}handlePastParticipantClassAdd\(mid,c\)/.test(RAW), 'R2 参加者カードの「⋯ 編集」シート（.pes-change）も handlePastParticipantClassAdd を呼ぶ');
  const calls = RAW.split('changePlayerClass(memberId,cls,master,state').length - 1;
  assert(calls === 1, 'R3 画面から changePlayerClass を呼ぶのは handlePastParticipantClassAdd の 1 箇所だけ（実測 ' + calls + '）');
}

// ======================================================================== D: 保険（壊れたデータでも描画が止まらない）
{
  const app = loadApp(TARGET);
  const s = fxState('round2');
  // 旧版のクラス変更が作っていた形: 1回戦を指した a5 が A の players から消えている
  s.players.B.push(s.players.A.splice(4, 1)[0]); s.players.B[0].cls = 'B';
  app.state = app.call('normalizeState', JSON.parse(JSON.stringify(s)));
  // normalizeState が行を落とす前の形（メモリ上で壊れた直後）を直接作って描画する
  app.state.results.A = [[{ p1: 'a1', p2: 'a2', winner: 'a1' }, { p1: 'a3', p2: 'a4', winner: 'a3' }, { p1: 'a5', p2: 'a6', winner: 'a5' }]];
  let threw = null;
  try { app.call('renderTournament', 'A'); } catch (e) { threw = String(e && e.message); }
  assert(threw === null, 'D1 結果に「このクラスに居ない id」（a5）が残っていても renderTournament は例外を出さない（実際: ' + threw + '）');
  app.state.results.A[0][2] = { p1: 'a6', p2: 'a5', winner: 'a6' };
  threw = null;
  try { app.call('renderTournament', 'A'); } catch (e) { threw = String(e && e.message); }
  assert(threw === null, 'D2 居ない id が p2 側でも例外を出さない（実際: ' + threw + '）');
}

console.log('');
console.log('  CLASS-CHANGE-AFTER-RESULT-001 (#993): PASS ' + pass + '件 / FAIL ' + fail + '件');
if (pass + fail < EXPECTED_CHECKS) { console.error('  ✗ 実行本数が下限 ' + EXPECTED_CHECKS + ' に届かない（' + (pass + fail) + '）'); process.exit(1); }
process.exit(fail === 0 ? 0 : 1);
