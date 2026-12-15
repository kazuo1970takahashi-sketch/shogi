#!/usr/bin/env node
// BYE-WIN-001（作者裁定 2026-12-14）: 抜け番の不戦勝。
//   回戦を確定したとき、組み合わせに入っていない在籍者（棄権者を除く）が「1人だけ」なら、その人に不戦勝（1勝）を記録する。
//   2人以上のときは付けない。順位では勝ち数（A）に 1 を足し、本人の B・C には何も足さない。
//   観点:
//     R  byeRoundsIn / byeCountsIn（読むときの絞り込み＝古い値・不正な値を数えない）
//     N  normalizeState（保存・復元・旧データ）
//     K  byeCandidateForCurrentRound（誰が不戦勝になるか）
//     S  submitRound（確定で記録する・2人以上は付けない・偶数は付けない・リセット後の古い値を書き直す）
//     F  calcFinal / getWins（勝ち数・負け数・B・C・順位）
//     P  組み合わせ（不戦勝を含めた勝ち数で組む・抜け番が同じ人に続かない）
//     D  表示（最終結果・星取表・過去の結果・確定前の案内・対局カードの勝敗数）
//     X  取り消し
//     G  守り（クラス変更・削除）
//     O  外へ出すデータ（配信用 snapshot・クラウド送信・匿名投影）
//     E  偶数の大会は何も変わらない
//   実ブラウザでの通しは test/e2e/bye_win_001.e2e.js。fixture は完全架空・ネットワークアクセスなし。
// 使い方: node test/test_bye_win_001.js <html>

const path = require('path');
const { loadApp, readHtml } = require(path.join(__dirname, 'lib', 'app_harness.js'));

const TARGET = process.argv[2] || 'shogi_v4.html';
const EXPECTED_CHECKS = 94;
const RAW = readHtml(TARGET);

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass++; if (process.env.VERBOSE) console.log('  ✓ ' + msg); }
  else { fail++; console.error('  ✗ ' + msg); }
}

function P(id, withdrawn) {
  const p = { id: id, name: '架空' + id, cls: id[0].toUpperCase(), member: 'member', grade: 'ippan', entry_no: Number(id.slice(1)), yomi: '' };
  if (withdrawn) p.withdrawn = true;
  return p;
}
function M(a, b, w) { return { p1: a, p2: b, winner: w === undefined ? null : w, lastModifiedBy: 'auto' }; }
function base(n, rounds) {
  const ps = []; for (let i = 1; i <= n; i++) ps.push(P('a' + i));
  return {
    players: { A: ps, B: [] }, rounds: rounds || 4, pairings: { A: [], B: [] }, results: { A: [], B: [] },
    started: true, classes: [{ id: 'A', name: 'Aクラス', started: true }, { id: 'B', name: 'Bクラス', started: false }], report: {},
  };
}
// アプリを読み込み、state を入れて返す（normalizeState を通す＝実際の読込と同じ形）。
function boot(raw) {
  const app = loadApp(TARGET);
  app.state = app.call('normalizeState', raw);
  app.call('__setAppModalTestResolver', function (t) { return t === 'prompt' ? '' : true; });
  return app;
}
const st = (app) => app.state;

// ======================================================================== R: 読むときの絞り込み
{
  const app = loadApp(TARGET);
  const f = app.fn('byeRoundsIn'), c = app.fn('byeCountsIn');
  const s = base(5);
  s.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')], [M('a1', 'a3', 'a1'), M('a2', 'a5', 'a5')]];
  s.byes = { A: ['a5', 'a4'] };
  assert(JSON.stringify(f(s, 'A')) === '["a5","a4"]', 'R1 確定済みの回戦ごとに不戦勝の id を返す');
  assert(JSON.stringify(c(s, 'A')) === '{"a5":1,"a4":1}', 'R2 id → 回数');
  s.byes.A = ['a5', 'a4', 'a1', 'a2'];
  assert(f(s, 'A').length === 2, 'R3 確定済みの回戦数より先の要素は読まない（リセット後に残った古い値を数えない）');
  s.byes.A = ['zz', 'a4'];
  assert(JSON.stringify(f(s, 'A')) === '[null,"a4"]', 'R4 このクラスに居ない id は null');
  s.byes.A = ['a1', 'a4'];
  assert(JSON.stringify(f(s, 'A')) === '[null,"a4"]', 'R5 その回戦で対局している人（a1）は null（対局と不戦勝は両立しない）');
  s.byes.A = [null, 5, '', {}];
  assert(JSON.stringify(f(s, 'A')) === '[null,null]', 'R6 null・数値・空文字・オブジェクトは null');
  s.byes = undefined;
  assert(JSON.stringify(f(s, 'A')) === '[null,null]' && JSON.stringify(c(s, 'A')) === '{}', 'R7 byes が無い（旧データ）→ 全部 null・回数は空');
  s.byes = { A: 'a5' };
  assert(JSON.stringify(f(s, 'A')) === '[null,null]', 'R8 byes[cls] が配列でない → 全部 null（例外を出さない）');
  assert(JSON.stringify(f(null, 'A')) === '[]' && JSON.stringify(f({}, 'A')) === '[]' && JSON.stringify(f(s, 'Z')) === '[]', 'R9 state が null・空・知らないクラス → []');
  s.byes = { A: ['a5', 'a5'] }; s.results.A[1] = [M('a1', 'a3', 'a1')];
  assert(c(s, 'A').a5 === 2, 'R10 同じ人が 2 回なら 2');
}

// ======================================================================== N: normalizeState
{
  const app = loadApp(TARGET);
  const nz = (raw) => app.call('normalizeState', raw);
  const s = base(5);
  s.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')]];
  s.byes = { A: ['a5'] };
  const n1 = nz(JSON.parse(JSON.stringify(s)));
  assert(JSON.stringify(n1.byes) === '{"A":["a5"],"B":[]}', 'N1 保存した不戦勝は読込後も残る（クラスごとの配列）');
  assert(JSON.stringify(nz(JSON.parse(JSON.stringify(n1))).byes) === JSON.stringify(n1.byes), 'N2 2 回通しても同じ（往復で変わらない）');
  const old = base(5); old.results.A = s.results.A;
  assert(JSON.stringify(nz(old).byes) === '{"A":[null],"B":[]}', 'N3 旧データ（byes なし）は不戦勝なし（長さは確定済みの回戦数）');
  const bad = base(5); bad.results.A = s.results.A; bad.byes = { A: ['a1', 'a5', 'a5'], Z: ['a5'] };
  assert(JSON.stringify(nz(bad).byes) === '{"A":[null],"B":[]}', 'N4 対局した人の id・回戦数を超える要素・知らないクラスは落とす');
  const gone = base(5); gone.results.A = s.results.A; gone.byes = { A: ['a9'] };
  assert(nz(gone).byes.A[0] === null, 'N5 居ない人の id は null');
  const junk = base(5); junk.results.A = s.results.A; junk.byes = 'x';
  assert(JSON.stringify(nz(junk).byes) === '{"A":[null],"B":[]}', 'N6 byes が文字列でも壊れない');
}

// ======================================================================== K: 誰が不戦勝になるか
{
  const k = (raw) => { const app = boot(raw); return app.call('byeCandidateForCurrentRound', 'A'); };
  const s5 = base(5); s5.pairings.A = [M('a1', 'a2'), M('a3', 'a4')];
  assert(k(s5) === 'a5', 'K1 5名で 2 卓 → 残った 1 人（a5）');
  const s6 = base(6); s6.pairings.A = [M('a1', 'a2'), M('a3', 'a4')];
  assert(k(s6) === null, 'K2 6名で 2 卓（2 人残り）→ null（付けない）');
  const s4 = base(4); s4.pairings.A = [M('a1', 'a2'), M('a3', 'a4')];
  assert(k(s4) === null, 'K3 4名で 2 卓（残りなし）→ null');
  const sw = base(6); sw.players.A[5].withdrawn = true; sw.pairings.A = [M('a1', 'a2'), M('a3', 'a4')];
  assert(k(sw) === 'a5', 'K4 残り 2 人のうち 1 人が棄権 → 在籍の 1 人（a5）');
  const sw2 = base(5); sw2.players.A[4].withdrawn = true; sw2.pairings.A = [M('a1', 'a2'), M('a3', 'a4')];
  assert(k(sw2) === null, 'K5 残った 1 人が棄権者 → null（棄権の人には付けない）');
  const s0 = base(5);
  assert(k(s0) === null, 'K6 組み合わせが空 → null');
  const s3 = base(3); s3.pairings.A = [M('a2', 'a3')];
  assert(k(s3) === 'a1', 'K7 3名で 1 卓 → 先頭の人でも拾う（並び順に依らない）');
}

// ======================================================================== S: submitRound
{
  // 5名・1回戦を 2 卓で確定 → a5 が不戦勝
  const s = base(5); s.pairings.A = [M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')];
  const app = boot(s);
  app.call('submitRound', 'A');
  assert(st(app).results.A.length === 1, 'S1 確定できる');
  assert(JSON.stringify(st(app).byes.A) === '["a5"]', 'S2 残った 1 人（a5）がその回戦の不戦勝として記録される');
  assert(app.call('getWins', 'A').a5 === 1, 'S3 a5 の勝ち数は 1');
  const persisted = JSON.parse(app.get('localStorage').getItem(app.get('STORAGE_KEY')));
  assert(JSON.stringify(persisted.byes.A) === '["a5"]', 'S4 保存された内容にも入っている');
  // 2回戦が自動で組まれる。a5 は不戦勝を含めた 1 勝として組まれ、抜け番は別の人
  const p2 = st(app).pairings.A;
  const in2 = {}; p2.forEach((m) => { in2[m.p1] = 1; in2[m.p2] = 1; });
  assert(p2.length === 2 && in2.a5 === 1, 'S5 2回戦は 2 卓・a5 は組み合わせに入る（抜け番が同じ人に続かない）');
  const waiter2 = ['a1', 'a2', 'a3', 'a4', 'a5'].filter((id) => !in2[id])[0];
  assert(app.call('byeCandidateForCurrentRound', 'A') === waiter2 && waiter2 !== 'a5', 'S6 2回戦の抜け番（次の不戦勝の候補）は a5 以外');
  p2.forEach((m, i) => app.call('setWinner', 'A', i, m.p1));
  app.call('submitRound', 'A');
  assert(JSON.stringify(st(app).byes.A) === JSON.stringify(['a5', waiter2]), 'S7 2回戦の確定で 2 人目の不戦勝が積まれる');

  // 6名・2 卓だけで確定（2 人残り）→ 付けない
  const s6 = base(6); s6.pairings.A = [M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')];
  const app6 = boot(s6); app6.call('submitRound', 'A');
  assert(st(app6).results.A.length === 1 && JSON.stringify(st(app6).byes.A) === '[null]', 'S8 2 人残ったまま確定 → 不戦勝なし（null）');
  assert(app6.call('getWins', 'A').a5 === 0 && app6.call('getWins', 'A').a6 === 0, 'S9 残った 2 人の勝ち数は 0 のまま');

  // 4名（偶数）→ 付けない
  const s4 = base(4); s4.pairings.A = [M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')];
  const app4 = boot(s4); app4.call('submitRound', 'A');
  assert(JSON.stringify(st(app4).byes.A) === '[null]', 'S10 偶数で全員対局 → 不戦勝なし');

  // 残った 1 人が棄権者 → 付けない
  const sw = base(5); sw.players.A[4].withdrawn = true; sw.pairings.A = [M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')];
  const appw = boot(sw); appw.call('submitRound', 'A');
  assert(JSON.stringify(st(appw).byes.A) === '[null]' && appw.call('getWins', 'A').a5 === 0, 'S11 残った 1 人が棄権者 → 不戦勝なし');

  // リセット後に古い値が残っていても、確定で書き直される
  const sr = base(4); sr.pairings.A = [M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')];
  const appr = boot(sr);
  st(appr).byes = { A: ['a4', 'a3', 'a2'] };   // 前の大会の残り（results は空）
  assert(appr.call('getWins', 'A').a4 === 0, 'S12 確定済みの回戦が無いあいだ、古い値は数えない');
  appr.call('submitRound', 'A');
  assert(JSON.stringify(st(appr).byes.A) === '[null]', 'S13 確定で、その回戦の値を書き直し、先の古い値も切り落とす');

  // 未入力があれば確定できない（不戦勝も付かない）
  const su = base(5); su.pairings.A = [M('a1', 'a2', 'a1'), M('a3', 'a4')];
  const appu = boot(su); appu.set('alert', function () {}); appu.call('submitRound', 'A');
  assert(st(appu).results.A.length === 0 && (st(appu).byes.A || []).length === 0, 'S14 未入力があって確定できないときは、不戦勝も記録しない');
}

// ======================================================================== F: 順位
{
  // 5名・2回戦まで。1回戦: a1○a2 / a3○a4 / a5 不戦勝。2回戦: a1○a5 / a3○a2 / a4 不戦勝。
  const s = base(5);
  s.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')], [M('a1', 'a5', 'a1'), M('a3', 'a2', 'a3')]];
  s.byes = { A: ['a5', 'a4'] };
  const app = boot(s);
  const fin = app.call('calcFinal', 'A'); const by = {}; fin.forEach((r) => { by[r.p.id] = r; });
  assert(by.a5.A === 1 && by.a4.A === 1, 'F1 不戦勝の人（a5・a4）の勝ち数は 1');
  assert(by.a5.played - by.a5.A === 1 && by.a4.played - by.a4.A === 1, 'F2 負け数（played−A）は実際に負けた 1（不戦勝で減らない・増えない）');
  assert(by.a1.A === 2 && by.a1.played - by.a1.A === 0 && by.a2.A === 0 && by.a2.played - by.a2.A === 2, 'F3 対局だけの人の勝ち負けは従来どおり');
  // a5 の相手は a1（2勝）だけ → B=2。不戦勝ぶんは B に何も足さない
  assert(by.a5.B === 2 && by.a5.C === 0, 'F4 不戦勝の人の B は対局した相手の勝ち数だけ（a5: a1 の 2）・C は 0');
  // a4 の相手は a3（2勝）だけ
  assert(by.a4.B === 2 && by.a4.C === 0, 'F5 a4 も同じ（a3 の 2）');
  // a1 の相手は a2（0勝）と a5（不戦勝込み 1 勝）→ B=1・C=1
  assert(by.a1.B === 1 && by.a1.C === 1, 'F6 ほかの人から見た「相手の勝ち数」には、相手の不戦勝が含まれる（a1: 0+1）');
  // a3 の相手は a4（不戦勝込み 1）と a2（0）
  assert(by.a3.B === 1 && by.a3.C === 1, 'F7 a3 も同じ');
  const w = app.call('getWins', 'A');
  assert(w.a1 === 2 && w.a3 === 2 && w.a5 === 1 && w.a4 === 1 && w.a2 === 0, 'F8 getWins も同じ勝ち数（組み合わせ・暫定成績と最終結果で食い違わない）');
  fin.forEach((r) => { if (r.A !== w[r.p.id]) fail++; }); pass++;
  const ranks = app.call('computeDisplayRanks', fin, 'A');
  const rk = {}; fin.forEach((r, i) => { rk[r.p.id] = ranks[i]; });
  assert(rk.a1 === 1 && rk.a3 === 1 && rk.a5 === 3 && rk.a4 === 3 && rk.a2 === 5, 'F9 順位: 2勝が 1 位タイ・不戦勝込み 1 勝が 3 位タイ・0 勝が 5 位');

  // 同じ 1 勝でも、実際に勝った人が上（不戦勝は B に 0）
  const t = base(5);
  t.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')], [M('a1', 'a3', 'a1'), M('a2', 'a5', 'a2')]];
  t.byes = { A: ['a5', 'a4'] };
  const appt = boot(t);
  const ft = appt.call('calcFinal', 'A'); const ord = ft.map((r) => r.p.id);
  const bt = {}; ft.forEach((r) => { bt[r.p.id] = r; });
  // 1 勝: a2（a1 に負け・a5 に勝ち: B=2+1=3）／a3（a4 に勝ち・a1 に負け: B=1+2=3・C=1）／a5（不戦勝・a2 に負け: B=1）／a4（a3 に負け・不戦勝: B=1）
  assert(bt.a2.A === 1 && bt.a3.A === 1 && bt.a5.A === 1 && bt.a4.A === 1, 'F10 4 人が 1 勝で並ぶ');
  assert(bt.a5.B === 1 && bt.a4.B === 1 && bt.a2.B === 3 && bt.a3.B === 3, 'F11 B: 不戦勝込みの 1 勝（a5・a4）は 1、対局で 1 勝（a2・a3）は 3');
  assert(ord.indexOf('a2') < ord.indexOf('a5') && ord.indexOf('a3') < ord.indexOf('a4'), 'F12 同じ 1 勝なら、対局で勝った人が不戦勝の人より上に並ぶ');

  // 取り消すと勝ち数が戻る
  appt.call('cancelByeForRound', 'A', 0);
  assert(st(appt).byes.A[0] === null && st(appt).byes.A[1] === 'a4' && appt.call('getWins', 'A').a5 === 0, 'X1 取り消すとその回戦だけ null になり、勝ち数が 1 減る（ほかの回戦の不戦勝は残る）');
  const after = {}; appt.call('calcFinal', 'A').forEach((r) => { after[r.p.id] = r; });
  assert(after.a5.A === 0 && after.a5.played === 1 && after.a2.B === 2, 'X2 順位計算にも反映（a5 は 0 勝 1 敗・a2 の B は 3 → 2）');
  appt.call('__setAppModalTestResolver', function () { return false; });
  appt.call('cancelByeForRound', 'A', 1);
  assert(st(appt).byes.A[1] === 'a4', 'X3 確認で「やめる」を選ぶと取り消さない');
  appt.call('__setAppModalTestResolver', function () { return true; });
  appt.call('cancelByeForRound', 'A', 0);
  assert(st(appt).byes.A[1] === 'a4', 'X4 不戦勝の無い回戦に対しては何もしない');
}

// ======================================================================== P: 組み合わせ
{
  // 3名 4回戦を回し切る。毎回 1 人が抜け番。全員が対局し、同じ人が続けて抜け番にならない
  let consecutive = 0, wrongCount = 0, noWinMismatch = 0;
  for (let trial = 0; trial < 40; trial++) {
    const s = base(3); const app = boot(s);
    app.call('generatePairing', 'A');
    for (let r = 0; r < 4; r++) {
      st(app).pairings.A.forEach((m, i) => app.call('setWinner', 'A', i, (trial + r + i) % 2 ? m.p1 : m.p2));
      app.call('submitRound', 'A');
    }
    const byes = app.call('getByeRounds', 'A');
    if (byes.length !== 4 || byes.some((b) => !b)) wrongCount++;
    const cnt = { a1: 0, a2: 0, a3: 0 }; byes.forEach((b) => { if (b) cnt[b]++; });
    if (Math.max(cnt.a1, cnt.a2, cnt.a3) - Math.min(cnt.a1, cnt.a2, cnt.a3) > 1) consecutive++;
    const w = app.call('getWins', 'A'); let sum = 0; Object.keys(w).forEach((k) => { sum += w[k]; });
    if (sum !== 8) noWinMismatch++;   // 4回戦 ×（対局 1 勝＋不戦勝 1）＝ 8
  }
  assert(wrongCount === 0, 'P1 3名 4回戦 × 40 回: 毎回戦 1 人ずつ不戦勝が付く');
  assert(consecutive === 0, 'P2 不戦勝の回数は人によって 1 回までしか違わない（4回戦を 3 人で分ける＝2・1・1。同じ人に偏らない）');
  assert(noWinMismatch === 0, 'P3 勝ち数の合計は毎回 8（対局 4 勝＋不戦勝 4）');

  // 評価（⚠バナーの元）: 不戦勝を含めた勝ち数で見る
  const app = loadApp(TARGET);
  const ev = app.fn('evaluatePairingQuality');
  const players = [P('a1'), P('a2'), P('a3'), P('a4'), P('a5')];
  const results = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')]];
  const pairings = [M('a1', 'a5'), M('a3', 'a2')];   // a5 は不戦勝で 1 勝 → a1(1)-a5(1) は同勝数
  const q0 = ev(pairings, results, players);
  const q1 = ev(pairings, results, players, { a5: 1 });
  assert(JSON.stringify(ev(pairings, results, players, undefined)) === JSON.stringify(q0), 'P4 第4引数なしは従来と同じ結果');
  assert(JSON.stringify(q0) !== JSON.stringify(q1), 'P5 不戦勝を渡すと評価が変わる（a5 を 1 勝として見る）');
}

// ======================================================================== D: 表示
{
  const s = base(5);
  s.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')]];
  s.byes = { A: ['a5'] };
  s.pairings.A = [M('a1', 'a3'), M('a2', 'a5')];   // 2回戦: a4 が抜け番
  const app = boot(s);
  const wins = app.call('getWins', 'A');
  const mob = app.call('buildResultsRoundCellMobileHtml', 'A', 'a5', 0, wins);
  assert(mob.indexOf('□') >= 0 && mob.indexOf('不戦勝') >= 0 && mob.indexOf('1回戦') >= 0, 'D1 最終結果（スマホ）: a5 の 1回戦は「□ 不戦勝」');
  const desk = app.call('buildResultsRoundCellDesktopHtml', 'A', 'a5', 0, wins);
  assert(/^<td>.*□.*不戦勝.*<\/td>$/.test(desk), 'D2 最終結果（PC）: 同じく「□ 不戦勝」');
  assert(app.call('buildResultsRoundCellDesktopHtml', 'A', 'a5', 1, wins) === '<td style="color:#ccc">-</td>', 'D3 まだ確定していない回戦は従来どおり「-」');
  assert(app.call('buildResultsRoundCellDesktopHtml', 'A', 'a1', 0, wins).indexOf('不戦勝') < 0, 'D4 対局した人のセルには出ない');
  const past = app.call('buildPastResultsHtml', 'A');
  assert(past.indexOf('id="cancelbye_A_0"') >= 0 && past.indexOf('□ 不戦勝（1勝）') >= 0 && past.indexOf('架空a5') >= 0, 'D5 過去の結果: 1回戦に「（氏名）□ 不戦勝（1勝）」と「不戦勝を取り消す」');
  const cur = app.call('buildCurrentPairingsHtml', 'A', 2, false);
  assert(cur.indexOf('架空a4さんは今回戦の抜け番です') >= 0 && cur.indexOf('不戦勝（1勝）') >= 0 && cur.indexOf('棄権') >= 0, 'D6 確定前の案内: 抜け番 1 人のとき「確定すると不戦勝（1勝）」＋避ける手段（棄権）');
  assert(cur.indexOf('不戦勝にはなりません') < 0, 'D7 そのとき「不戦勝にはなりません」は出さない');
  // 対局カードの勝敗数: a5 は不戦勝 1 → 「1勝0敗」
  assert(cur.indexOf('1勝0敗') >= 0, 'D8 対局カードの勝敗数に不戦勝が入る（a5: 1勝0敗）');
  // ⚠バナーの評価に、不戦勝の回数が渡っている
  const appq = boot(JSON.parse(JSON.stringify(s)));
  appq.spy('evaluatePairingQuality');
  appq.call('buildCurrentPairingsHtml', 'A', 2, false);
  const qc = appq.calls('evaluatePairingQuality');
  assert(qc.length >= 1 && JSON.stringify(qc[0].args ? qc[0].args[3] : qc[0][3]) === '{"a5":1}', 'D8b 組み合わせの評価（⚠バナー）に不戦勝の回数を渡している');
  // 「1 手で良くなる」の探索も、同じ不戦勝込みの勝ち数で比べる（Codex P1: 抜けると、悪くなる手を勧めることがある）
  const appo = boot(JSON.parse(JSON.stringify(s)));
  appo.spy('evaluatePairingQuality');
  appo.call('findOneStepImprovement', 'A');
  const oc = appo.calls('evaluatePairingQuality');
  const ocArg = function (c) { return JSON.stringify(c.args ? c.args[3] : c[3]); };
  assert(oc.length >= 1 && oc.every(function (c) { return ocArg(c) === '{"a5":1}'; }), 'D8c 「1 手で良くなる」の探索は、基準・候補のすべての評価に不戦勝の回数を渡している（' + oc.length + ' 回）');
  assert(/<div class="bye-line"><span class="bye-line-head">抜け番<\/span><span class="bye-line-name">[^<]*架空a5/.test(past), 'D5c 不戦勝の行は先頭に「抜け番」の札が付く（対局の行と見分けるため・BYE-LINE-LABEL-001）');
  {
    // 補助のグレーは既存の値を使う（STYLE-GUIDE §1）。この行のために新しい色を足していない。
    const css = (RAW.match(/\.bye-line\{[^}]*\}/) || [''])[0] + (RAW.match(/\.bye-line-head\{[^}]*\}/) || [''])[0];
    const cols = css.match(/#[0-9a-fA-F]{3,6}\b/g) || [];
    assert(cols.length >= 3 && cols.every(function (c) { return ['#fff', '#ccc', '#eee', '#444'].indexOf(c.toLowerCase()) >= 0; }), 'D5d 不戦勝の行の色は既存の値だけ（実測 ' + cols.join(' ') + '）');
  }
  assert(/class="btn-danger" id="cancelbye_A_0"/.test(past), 'D5b 「不戦勝を取り消す」は危険色のボタン（btn-danger・STYLE-GUIDE §2.1）');
  // 暫定成績: 不戦勝 1 の a5 は「1勝0敗」（対局数にも不戦勝を足す。足さないと 1勝-1敗 になる＝Codex 2巡目 P1）
  const sg = app.call('buildScoreGridHtml', 'A', s.players.A.slice(), wins, false);
  assert(sg.indexOf('-1敗') < 0 && !/勝-\d/.test(sg), 'D8d 暫定成績に負の負け数が出ない');
  const sgA5 = sg.split('<div class="score-card">').filter(function (x) { return x.indexOf('架空a5') >= 0; })[0] || '';
  assert(sgA5.indexOf('1勝0敗') >= 0, 'D8e 暫定成績: 不戦勝 1 の人は「1勝0敗」');
  // 抜け番が 2 人（a4 と、あとから足した a6）→ 従来の案内
  const s2 = JSON.parse(JSON.stringify(s)); s2.players.A.push(P('a6'));
  const app2 = boot(s2);
  const cur2 = app2.call('buildCurrentPairingsHtml', 'A', 2, false);
  assert(cur2.indexOf('不戦勝にはなりません') >= 0 && cur2.indexOf('抜け番です') < 0, 'D9 待機が 2 人のときは従来の案内（不戦勝にはなりません）');
  // 不戦勝 1 ＋ 1 敗 → 「1勝1敗」
  const s3 = base(5);
  s3.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')], [M('a1', 'a5', 'a1'), M('a3', 'a2', 'a3')]];
  s3.byes = { A: ['a5', 'a4'] }; s3.pairings.A = [M('a5', 'a4'), M('a1', 'a3')];
  const app3 = boot(s3);
  const cur3 = app3.call('buildCurrentPairingsHtml', 'A', 3, false);
  assert((cur3.match(/1勝1敗/g) || []).length >= 2 && cur3.indexOf('1勝0敗') < 0, 'D10 不戦勝 1 ＋ 1 敗の人は「1勝1敗」（負けが消えない）');
  // 星取表
  const sb = app.call('buildScoreboardClassTableHtml', 'A');
  assert(sb.indexOf('sb-mark-bye') >= 0 && sb.indexOf('不戦勝') >= 0, 'D11 星取表: 不戦勝の回戦に「□ 不戦勝」');
  const hist = app.call('sbOpponentsByRound', 'A', 'a5');
  assert(hist.length === 1 && hist[0].bye === true && hist[0].round === 1 && hist[0].won === true, 'D12 個人の対戦履歴: 1回戦は不戦勝の行');
  assert(app.call('sbOpponentsByRound', 'A', 'a1').every((e) => !e.bye), 'D13 対局した人の履歴には不戦勝の行が無い');
  const pv = app.call('buildScoreboardPlayerViewHtml', 'A', 'a5');
  assert(pv.indexOf('不戦勝') >= 0 && pv.indexOf('<b>1</b> 勝 <b>0</b> 敗') >= 0, 'D14 星取表の個人ビュー: 「1 勝 0 敗」と不戦勝の行');
  // ヘルプ
  assert(RAW.indexOf('回戦を確定した時点で抜け番が1人だけなら、その人は不戦勝（1勝）になります') >= 0, 'D15 ヘルプの文言を更新');
  assert(RAW.indexOf("'参加人数が奇数のときは、1人が待機になります（不戦勝にはなりません）") < 0, 'D16 ヘルプから古い文言（不戦勝にはなりません）を外した');
}

// ======================================================================== G: 守り
{
  const app = loadApp(TARGET);
  const f = app.fn('classChangeBlockReason');
  const s = base(5);
  s.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')]]; s.byes = { A: ['a5'] };
  const r = f('a5', 'A', s);
  assert(r && r.kind === 'has_results' && r.count === 1, 'G1 不戦勝だけの人（a5）もクラス変更を止める（has_results・1）');
  s.byes = { A: [null] };
  assert(f('a5', 'A', s) === null, 'G2 不戦勝が無ければ従来どおり変更できる');
  // 削除
  const sd = base(5); sd.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')]]; sd.byes = { A: ['a5'] };
  const appd = boot(sd); const msgs = []; appd.set('alert', function (m) { msgs.push(String(m)); });
  appd.call('removePlayer', 'a5', 'A');
  assert(st(appd).players.A.length === 5 && msgs.length === 1, 'G3 不戦勝のある人は削除できない（過去の成績として守る）');
}

// ======================================================================== O: 外へ出すデータ
{
  const s = base(5);
  s.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')]]; s.byes = { A: ['a5'] };
  const app = boot(s);
  const snap = app.call('buildPublicLiveSnapshot', st(app), {});
  assert(snap && snap.state && JSON.stringify(snap.state.byes) === '{"A":["a5"]}', 'O1 配信用 snapshot に不戦勝が載る（不戦勝のあるクラスだけ）');
  const back = app.call('normalizeState', JSON.parse(JSON.stringify(snap.state)));
  assert(JSON.stringify(back.byes.A) === '["a5"]', 'O2 受け取った側が読み込んでも不戦勝が残る');
  const s0 = base(4); s0.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')]];
  const app0 = boot(s0);
  const snap0 = app0.call('buildPublicLiveSnapshot', st(app0), {});
  assert(!('byes' in snap0.state), 'O3 不戦勝の無い大会の snapshot は従来と同じ形（byes を載せない）');
  const anon = app.call('buildBackupAnonymous', st(app));
  const ea = {}; anon.entries.forEach((e) => { ea[e.player_ref] = e; });
  assert(ea.a5.wins === 1 && ea.a5.games === 0 && ea.a1.wins === 1 && ea.a1.games === 1, 'O4 匿名投影: 不戦勝は wins に入り、games（実際の対局数）には入らない');
  assert(anon.matches.length === 2, 'O5 匿名投影の matches には不戦勝を載せない（相手がいない）');
}

// ======================================================================== E: 偶数の大会は何も変わらない
{
  const s = base(6, 3); const app = boot(s);
  app.call('generatePairing', 'A');
  for (let r = 0; r < 3; r++) {
    st(app).pairings.A.forEach((m, i) => app.call('setWinner', 'A', i, (r + i) % 2 ? m.p1 : m.p2));
    app.call('submitRound', 'A');
  }
  assert(JSON.stringify(st(app).byes.A) === '[null,null,null]', 'E1 6名 3回戦: 不戦勝は 1 つも付かない');
  const fin = app.call('calcFinal', 'A');
  let okSum = true; fin.forEach((r) => { if (r.played !== 3) okSum = false; });
  assert(okSum, 'E2 全員 3 局（played=3）');
  const past = app.call('buildPastResultsHtml', 'A');
  assert(past.indexOf('cancelbye_') < 0 && past.indexOf('不戦勝') < 0, 'E3 過去の結果に不戦勝の行・ボタンは出ない');
  assert(app.call('buildScoreboardClassTableHtml', 'A').indexOf('sb-mark-bye') < 0, 'E4 星取表にも出ない');
}

console.log('');
console.log('  BYE-WIN-001: PASS ' + pass + '件 / FAIL ' + fail + '件');
if (pass + fail < EXPECTED_CHECKS) { console.error('  ✗ 実行本数が下限 ' + EXPECTED_CHECKS + ' に届かない（' + (pass + fail) + '）'); process.exit(1); }
process.exit(fail === 0 ? 0 : 1);
