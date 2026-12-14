#!/usr/bin/env node
// TOURNAMENT-DATE-GUARD-001: 開催日の取り違えを防ぐ（利用者の報告 2026-12-14）。
//
//   なぜ要るか:
//     開催日が空のとき、アプリは「最初に開いた日」を入れて以後は書き換えない。前日までに準備で開くと、
//     当日もその日付のまま報告書ができる（実際に 11 日に開いて 13 日の大会の報告書が 11 日になった）。
//     開催日が見えるのは最終結果タブの「大会報告書」だけで、受付・対局管理の画面からは気づけなかった。
//
//   何を固定するか:
//     P. 純関数（tournamentDateMismatch / hasAnyClassStartedIn / buildTournamentDateMismatchMessage）
//     G. その大会で最初のクラスを開始するときだけ知らせる。「直す」でも「直さない」でも開始は続行する（止めない）
//     N. 知らせない場合（開催日が今日・未入力・すでにどれかのクラスが開始済み・検証で開始できない）
//     S. 「⚙ 大会の設定」の開催日欄と、最終結果タブの開催日欄は、保存先が 1 つ（state.report.date）で、互いに追随する
//     H. 画面の器（設定の中に欄がある・見出しに「開催日」が入る・ボタンの文言）
//
//   実ブラウザでの通しは test/e2e/tournament_date_guard_001.e2e.js。fixture は完全架空・ネットワークアクセスなし。
// 使い方: node test/test_tournament_date_guard_001.js <html>

const path = require('path');
const { loadApp, readHtml } = require(path.join(__dirname, 'lib', 'app_harness.js'));

const TARGET = process.argv[2] || 'shogi_v4.html';
const EXPECTED_CHECKS = 60;   // 実行本数の下限（assertion が走らないまま緑になるのを防ぐ）
const RAW = readHtml(TARGET);

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass++; if (process.env.VERBOSE) console.log('  ✓ ' + msg); }
  else { fail++; console.error('  ✗ ' + msg); }
}

function P(id, n, cls) { return { id: id, name: n, cls: cls, member: 'member', grade: 'ippan', entry_no: Number(id.slice(1)), yomi: '', member_id: null }; }
function fxState(date, opts) {
  opts = opts || {};
  const A = [P('a1', '架空1郎', 'A'), P('a2', '架空2郎', 'A'), P('a3', '架空3郎', 'A'), P('a4', '架空4郎', 'A')];
  if (opts.oddA) A.push(P('a5', '架空5郎', 'A'));
  const s = {
    players: { A: A, B: [P('b1', '架空6郎', 'B'), P('b2', '架空7郎', 'B')] },
    rounds: 4, pairings: { A: [], B: [] }, results: { A: [], B: [] }, started: false,
    classes: [{ id: 'A', name: 'Aクラス', started: false }, { id: 'B', name: 'Bクラス', started: false }],
    report: { date: date },
  };
  if (opts.bStarted) { s.classes[1].started = true; s.started = true; s.pairings.B = [{ p1: 'b1', p2: 'b2', winner: null, lastModifiedBy: 'auto' }]; }
  return s;
}

function boot(date, opts) {
  const app = loadApp(TARGET);
  const today = app.call('todayYmd');
  const st = fxState(date === 'TODAY' ? today : date, opts);
  app.state = app.call('normalizeState', st);
  const log = { confirms: [], alerts: [], answer: (opts && 'answer' in opts) ? opts.answer : true };
  app.call('__setAppModalTestResolver', function (type, message) {
    if (type === 'confirm') { log.confirms.push(String(message)); return log.answer; }
    if (type === 'alert') { log.alerts.push(String(message)); return true; }
    return '';
  });
  ['renderTournament', 'renderResults', 'renderRegList', 'showTab', 'promptMilestoneBackup', 'renderAllClassPanes', 'showMsg'].forEach(function (n) { if (app.has(n)) app.stub(n, function () {}); });
  return { app: app, log: log, today: today };
}
const isDateAsk = (m) => m.indexOf('開催日が ') === 0;

// ======================================================================== P: 純関数
{
  const app = loadApp(TARGET);
  const mm = app.fn('tournamentDateMismatch');
  const NONE = { date: null, today: null };
  const f = (d, t) => { const r = mm(d, t); return r === null ? NONE : r; };
  assert(f('2026-12-11', '2026-12-13').date === '2026-12-11' && f('2026-12-11', '2026-12-13').today === '2026-12-13', 'P1 開催日が過去（11日）で今日が 13日 → {date,today} を返す');
  assert(f('2026-12-20', '2026-12-13').date === '2026-12-20', 'P2 開催日が未来でも「今日と違う」として返す');
  assert(f('2026-12-13', '2026-12-13') === NONE, 'P3 同じ日 → null');
  assert(f('', '2026-12-13') === NONE && f(null, '2026-12-13') === NONE && f(undefined, '2026-12-13') === NONE, 'P4 未入力（空・null・undefined）→ null');
  assert(f('こわれた値', '2026-12-13') === NONE, 'P5 不正な開催日 → null（例外を出さない）');
  assert(f('2026-12-11', '') === NONE && f('2026-12-11', 'x') === NONE, 'P6 今日が不正 → null');
  assert(f('2026年12月11日', '2026-12-13').date === '2026-12-11', 'P7 旧形式（YYYY年M月D日）の開催日も正規化して比べる');
  const any = app.fn('hasAnyClassStartedIn');
  assert(any({ classes: [{ id: 'A', started: false }, { id: 'B', started: true }] }) === true, 'P8 どれか 1 クラスでも開始済み → true');
  assert(any({ classes: [{ id: 'A', started: false }] }) === false && any({ classes: [] }) === false, 'P9 どれも未開始・クラスなし → false');
  assert(any(null) === false && any({}) === false && any({ classes: [null] }) === false, 'P10 null・classes なし・穴あき → false（例外を出さない）');
  const msg = app.fn('buildTournamentDateMismatchMessage')({ date: '2026-12-11', today: '2026-12-13' });
  assert(msg.indexOf('開催日が 2026年12月11日 になっています（今日は 2026年12月13日）。') === 0, 'P11 文面は「開催日が ◯ になっています（今日は ◯）。」で始まる');
  assert(msg.indexOf('開催日を今日の日付に直しますか？') > 0, 'P12 何を聞いているかが入る');
  assert(msg.indexOf('どちらを選んでも、このまま開始します。') > 0, 'P13 どちらを選んでも開始することが入る（止めない）');
  assert(msg.indexOf('「⚙ 大会の設定」でいつでも変更できます') > 0, 'P14 後から直せる場所が入る');
}

// ======================================================================== G: 最初のクラス開始で知らせる（2 つの開始経路）
function startVia(env, via, cls) {
  if (via === 'full') env.app.call('startTournamentForClass', cls);
  else env.app.call('startClassPartial', cls);
}
['full', 'partial'].forEach(function (via) {
  const tag = via === 'full' ? '全員で開始' : '部分開始';
  {
    const env = boot('2020-01-05', { answer: true });
    startVia(env, via, 'A');
    const asks = env.log.confirms.filter(isDateAsk);
    assert(asks.length === 1, 'G1[' + tag + '] 開催日が今日と違う・どのクラスも未開始 → お知らせが 1 回出る');
    assert((asks[0] || '').indexOf('2020年1月5日') > 0, 'G2[' + tag + '] お知らせに、いまの開催日が入る');
    assert(env.app.state.report.date === env.today, 'G3[' + tag + '] 「今日の日付に直す」→ 開催日が今日になる');
    assert(env.app.call('isClassStarted', 'A') === true, 'G4[' + tag + '] 直したあと、開始は続行される');
    const saved = JSON.parse(env.app.localStorage.getItem('shogi_v4') || '{}');
    assert(saved.report && saved.report.date === env.today, 'G5[' + tag + '] 直した開催日は保存される');
    assert(saved.classes && saved.classes[0].started === true, 'G6[' + tag + '] 開始も保存される');
  }
  {
    const env = boot('2020-01-05', { answer: false });
    startVia(env, via, 'A');
    assert(env.log.confirms.filter(isDateAsk).length === 1, 'G7[' + tag + '] 「直さない」を選ぶ場合もお知らせは 1 回');
    assert(env.app.state.report.date === '2020-01-05', 'G8[' + tag + '] 「直さない」→ 開催日は変わらない（後日まとめて入力する場合）');
    assert(env.app.call('isClassStarted', 'A') === true, 'G9[' + tag + '] 「直さない」でも開始は続行される（止めない）');
  }
  {
    const env = boot('TODAY');
    startVia(env, via, 'A');
    assert(env.log.confirms.filter(isDateAsk).length === 0, 'N1[' + tag + '] 開催日が今日 → お知らせは出ない');
    assert(env.app.call('isClassStarted', 'A') === true, 'N2[' + tag + '] そのまま開始する');
  }
  {
    const env = boot('', {});
    env.app.state.report.date = '';   // 未入力のまま開始した場合
    startVia(env, via, 'A');
    assert(env.log.confirms.filter(isDateAsk).length === 0, 'N3[' + tag + '] 開催日が未入力 → お知らせは出ない');
    assert(env.app.call('isClassStarted', 'A') === true, 'N4[' + tag + '] そのまま開始する');
  }
  {
    const env = boot('2020-01-05', { bStarted: true });
    startVia(env, via, 'A');
    assert(env.log.confirms.filter(isDateAsk).length === 0, 'N5[' + tag + '] すでに別のクラスが開始済み → お知らせは出ない（1 大会につき最大 1 回）');
    assert(env.app.state.report.date === '2020-01-05' && env.app.call('isClassStarted', 'A') === true, 'N6[' + tag + '] 開催日は触らず、開始する');
  }
});
{
  // 2 クラスを続けて開始: 1 つ目で「直さない」を選んだら、2 つ目では聞かない
  const env = boot('2020-01-05', { answer: false });
  env.app.call('startTournamentForClass', 'A');
  env.app.call('startTournamentForClass', 'B');
  assert(env.log.confirms.filter(isDateAsk).length === 1, 'N7 1 つ目で「直さない」→ 2 つ目のクラス開始では聞かない');
  assert(env.app.call('isClassStarted', 'A') && env.app.call('isClassStarted', 'B'), 'N8 2 クラスとも開始している');
}
{
  // 検証で開始できないとき（奇数で「全員で開始」）は、お知らせも出さず何も変えない
  const env = boot('2020-01-05', { oddA: true });
  const before = JSON.stringify(env.app.state);
  env.app.call('startTournamentForClass', 'A');
  assert(env.log.confirms.filter(isDateAsk).length === 0, 'N9 開始できない（奇数）ときは、お知らせを出さない');
  assert(JSON.stringify(env.app.state) === before, 'N10 そのとき state は 1 文字も変わらない');
}
{
  // 開始済みのクラスをもう一度開始しようとしたとき
  const env = boot('2020-01-05', { bStarted: true });
  env.app.call('startClassPartial', 'B');
  assert(env.log.confirms.filter(isDateAsk).length === 0, 'N11 開始済みクラスの再開始では、お知らせを出さない');
}

// ======================================================================== S: 2 つの開催日欄は同じ値を指す
{
  const env = boot('2020-01-05');
  const doc = env.app.document;
  env.app.call('populateReportFields');
  const rep = doc.getElementById('rep-date'), setup = doc.getElementById('inp-setup-date');
  assert(rep.value === '2020-01-05', 'S1 準備: 最終結果タブの開催日欄に値が入る');
  assert(setup.value === '2020-01-05', 'S2 「⚙ 大会の設定」の開催日欄にも同じ値が入る（populateReportFields）');
  // 設定側で変える
  setup.value = '2026-01-15';
  env.app.call('onChangeSetupDate', { target: setup });
  assert(env.app.state.report.date === '2026-01-15', 'S3 設定側で変える → state.report.date が変わる');
  assert(rep.value === '2026-01-15', 'S4 設定側で変える → 最終結果タブの欄も追随する');
  assert(JSON.parse(env.app.localStorage.getItem('shogi_v4')).report.date === '2026-01-15', 'S5 設定側の変更は保存される');
  // 報告書側で変える
  rep.value = '2026-02-11';
  rep.setAttribute('data-report-field', 'date');
  env.app.call('updateReportFieldFromElement', rep, 'change');
  assert(env.app.state.report.date === '2026-02-11' && setup.value === '2026-02-11', 'S6 最終結果タブ側で変える → 設定側の欄も追随する');
  // 設定側を空にする
  setup.value = '';
  env.app.call('onChangeSetupDate', { target: setup });
  assert(env.app.state.report.date === '' && rep.value === '', 'S7 設定側を空にする → 両方とも空（最終結果タブ側を空にしたときと同じ）');
  // お知らせで直したとき
  env.app.call('applyTournamentDate', '2026-03-01');
  assert(env.app.state.report.date === '2026-03-01' && rep.value === '2026-03-01' && setup.value === '2026-03-01', 'S8 「今日の日付に直す」→ state と 2 つの欄が同じ値になる');
  assert(JSON.parse(env.app.localStorage.getItem('shogi_v4')).report.date === '2026-03-01', 'S8b 直した開催日は、その場で保存される');
  env.app.call('applyTournamentDate', 'こわれた値');
  assert(env.app.state.report.date === '2026-03-01', 'S9 不正な日付は適用しない');
}

// ======================================================================== H: 画面の器と結線
{
  const d0 = RAW.indexOf('<details id="reg-setup-details"'), d1 = RAW.indexOf('</details>', d0), DET = RAW.slice(d0, d1);
  assert(d0 > 0 && DET.indexOf('<input type="date" id="inp-setup-date" aria-labelledby="setup-date-heading">') > 0, 'H1 「⚙ 大会の設定」の中に開催日の入力欄（type=date）がある');
  assert(DET.indexOf('<h2 id="setup-date-heading">開催日</h2>') > 0, 'H2 欄の見出しは「開催日」（最終結果タブと同じ呼び名・同じ畳みの中の他の設定と同じ h2）');
  assert(DET.indexOf('id="setup-date-section"') < DET.indexOf('id="tournament-kind-section"'), 'H3 開催日は設定の先頭（大会の種類より上）');
  assert(DET.indexOf('⚙ 大会の設定（開催日・種類・クラス・回戦数）') > 0, 'H4 設定の見出しに「開催日」が入る（閉じた状態でも在りかが分かる）');
  const sec = DET.slice(DET.indexOf('id="setup-date-section"'), DET.indexOf('id="tournament-kind-section"'));
  assert(sec.indexOf('style=') < 0, 'H5 新しい欄はインライン style を使わない（STYLE-GUIDE §2.2-4。色・フォントは CSS クラス）');
  assert(/\.setup-date-note\{font-size:15px;color:#888\}/.test(RAW), 'H6 補足文のクラスが定義されている（床 15px）');
  assert(RAW.indexOf("setupDateEl_bind.addEventListener('change',onChangeSetupDate)") > 0, 'H7 設定側の欄は change で onChangeSetupDate に結線される');
  assert(RAW.indexOf("{okText:'今日の日付に直す',cancelText:'直さない'}") > 0, 'H8 ボタンは「今日の日付に直す」「直さない」（はい/キャンセルにしない）');
  // 2 つの開始経路とも、検証のあと・state を触る前に通す
  const full = RAW.slice(RAW.indexOf('function startTournamentForClass('), RAW.indexOf('function startClassPartial('));
  assert(full.indexOf('confirmTournamentDateBeforeStart(_startNow)') > 0 && full.indexOf('confirmTournamentDateBeforeStart(_startNow)') > full.indexOf('applyStartForCandidates([v.candidateClassId]);'), 'H9 「全員で開始」は開催日の確認を通す');
  assert(full.indexOf('if(!v.ok){') < full.indexOf('var _startNow=function(){'), 'H10 「全員で開始」: 検証で弾くのが先（開始できないときは聞かない）');
  const part = RAW.slice(RAW.indexOf('function startClassPartial('), RAW.indexOf('function getUnassignedFirstRoundPlayers('));
  assert(part.indexOf('confirmTournamentDateBeforeStart(_startNow)') > 0, 'H11 「部分開始」も開催日の確認を通す');
  assert(part.indexOf("if(v.kind!=='ok'){") < part.indexOf('var _startNow=function(){') && part.indexOf('setClassStarted(cls,true)') > part.indexOf('var _startNow=function(){'), 'H12 「部分開始」: 検証が先・state を触るのは確認のあと');
  // 開始の入口はこの 2 つだけ（増えたら、ここにも確認を通すかを決める）
  const starters = (RAW.match(/setClassStarted\([^,]+,true\)/g) || []).length;
  assert(starters === 2, 'H13 クラスを開始済みにする箇所は 2 つ（applyStartForCandidates・startClassPartial。実測 ' + starters + '）');
}

console.log('');
console.log('  TOURNAMENT-DATE-GUARD-001: PASS ' + pass + '件 / FAIL ' + fail + '件');
if (pass + fail < EXPECTED_CHECKS) { console.error('  ✗ 実行本数が下限 ' + EXPECTED_CHECKS + ' に届かない（' + (pass + fail) + '）'); process.exit(1); }
process.exit(fail === 0 ? 0 : 1);
