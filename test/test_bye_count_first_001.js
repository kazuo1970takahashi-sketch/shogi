// @suite: BYE-COUNT-FIRST-001 — 途中参加の人がいても、抜け番（不戦勝）は「まだ不戦勝をもらっていない人」から選ぶ
//   作者裁定（2026-12-16）: 同じ人に不戦勝が 2 回付くのは避ける。途中参加の人が来た回戦で抜け番になるのは構わない。
//   それまで: 抜け番は「その回戦の記録に居ない回数」の少ない人から選んでいた。途中参加の人は参加前の回戦も数に入るので、
//             不戦勝 0 回の途中参加者より先に、すでに 1 回もらった人が 2 回目の不戦勝になった（Codex 指摘）。
//   いま: 不戦勝をもらった回数（少ない順）→ 記録に居ない回数（少ない順）→ 勝ち数（少ない順）。
//   fixture は架空のみ。
'use strict';
const path = require('path');
const { loadApp } = require(path.join(__dirname, 'lib', 'app_harness.js'));
const TARGET = process.argv[2] || path.join(__dirname, '..', 'shogi_v4.html');
let pass = 0, fail = 0;
function assert(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
const EXPECTED_CHECKS = 9;

function P(id, extra) { return Object.assign({ id: id, name: '架空' + id, cls: 'A', member: 'member', grade: 'ippan', entry_no: Number(id.slice(1)), yomi: '' }, extra || {}); }
function M(a, b, w) { return { p1: a, p2: b, winner: w, lastModifiedBy: 'auto' }; }
function base(ids) {
  return { players: { A: ids.map((x) => (typeof x === 'string' ? P(x) : x)), B: [] }, rounds: 6, pairings: { A: [], B: [] }, results: { A: [], B: [] },
    started: true, classes: [{ id: 'A', name: 'Aクラス', started: true }, { id: 'B', name: 'Bクラス', started: false }], report: {} };
}
function boot(raw) {
  const app = loadApp(TARGET);
  app.state = app.call('normalizeState', raw);
  app.call('__setAppModalTestResolver', function (t) { return t === 'prompt' ? '' : true; });
  return app;
}
function waiterOf(app) {
  const inP = {}; app.state.pairings.A.forEach((m) => { inP[m.p1] = 1; inP[m.p2] = 1; });
  return app.state.players.A.filter((p) => !inP[p.id] && !p.withdrawn).map((p) => p.id);
}
function tally(s, n) {
  const seen = {};
  for (let t = 0; t < (n || 60); t++) { const app = boot(JSON.parse(JSON.stringify(s))); app.call('generatePairing', 'A'); const w = waiterOf(app); seen[w.join('+')] = (seen[w.join('+')] || 0) + 1; }
  return seen;
}

// ---- S1: 3 人が 1 回ずつ不戦勝 → 2 人が途中参加。4 回戦の抜け番は、不戦勝 0 回の途中参加者（a4 か a5）
{
  const s = base(['a1', 'a2', 'a3', 'a4', 'a5']);
  s.results.A = [[M('a1', 'a2', 'a1')], [M('a1', 'a3', 'a3')], [M('a2', 'a3', 'a2')]];
  s.byes = { A: ['a3', 'a2', 'a1'] };
  const seen = tally(s);
  assert(Object.keys(seen).every((k) => k === 'a4' || k === 'a5'), 'S1 抜け番は途中参加の 2 人のどちらか（実際: ' + JSON.stringify(seen) + '）');
  assert(!seen.a1 && !seen.a2 && !seen.a3, 'S1 すでに不戦勝をもらった 3 人は、2 回目の抜け番にならない');
}
// ---- S2: 途中参加の 1 人が不戦勝をもらったあと。もう 1 人の途中参加者（0 回）が次の抜け番
{
  const s = base(['a1', 'a2', 'a3', 'a4', 'a5']);
  s.results.A = [[M('a1', 'a2', 'a1')], [M('a1', 'a3', 'a3')], [M('a2', 'a3', 'a2')], [M('a1', 'a5', 'a1'), M('a2', 'a3', 'a3')]];
  s.byes = { A: ['a3', 'a2', 'a1', 'a4'] };
  const seen = tally(s);
  assert(Object.keys(seen).length === 1 && seen.a5 === 60, 'S2 5 回戦の抜け番は、まだもらっていない a5 だけ（実際: ' + JSON.stringify(seen) + '）');
}
// ---- S3: 全員が 1 回ずつもらったあとは、2 回目が付く（そのときは全員が候補）
{
  const s = base(['a1', 'a2', 'a3']);
  s.results.A = [[M('a1', 'a2', 'a1')], [M('a1', 'a3', 'a3')], [M('a2', 'a3', 'a2')]];
  s.byes = { A: ['a3', 'a2', 'a1'] };
  const seen = tally(s, 30);
  assert(Object.keys(seen).every((k) => /^a[123]$/.test(k)) && Object.keys(seen).reduce((n, k) => n + seen[k], 0) === 30, 'S3 全員 1 回ずつのあとは、誰か 1 人が 2 回目（実際: ' + JSON.stringify(seen) + '）');
}
// ---- S4: 不戦勝の回数が同じ（0 回）なら従来どおり: 最初から居る人が先、途中参加の人は後（先に対局に入る）
{
  const s = base(['a1', 'a2', 'a3', 'a4', 'a5']);
  s.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')]];   // 1 回戦は 4 人で対局（抜け番なし）。2 回戦から a5 が参加
  s.byes = { A: [null] };
  const seen = tally(s);
  assert(!seen.a5, 'S4 不戦勝が全員 0 回のとき、途中参加の a5 は抜け番にならない（実際: ' + JSON.stringify(seen) + '）');
}
// ---- S5: 不戦勝を取り消した人（記録に居ないが 0 回）は、もう一度候補になる。ただし、待った回数が少ない人が先
{
  const s = base(['a1', 'a2', 'a3']);
  s.results.A = [[M('a1', 'a2', 'a1')]];
  s.byes = { A: [null] };   // a3 は 1 回戦で待ったが、不戦勝は取り消し
  const seen = tally(s, 30);
  assert(!seen.a3, 'S5 不戦勝を取り消して待っただけの人は、続けては抜け番にならない（実際: ' + JSON.stringify(seen) + '）');
}
// ---- S6: 棄権した人は数に入れない。残った人の中で、もらっていない人から
{
  const s = base(['a1', P('a2', { withdrawn: true }), P('a3', { withdrawn: true }), 'a4', 'a5']);
  s.results.A = [[M('a2', 'a3', 'a2')]];
  s.byes = { A: ['a1'] };
  const seen = tally(s);
  assert(!seen.a1 && Object.keys(seen).every((k) => k === 'a4' || k === 'a5'), 'S6 棄権が出たあとも、すでにもらった a1 は選ばれない（実際: ' + JSON.stringify(seen) + '）');
}
// ---- S7: 偶数なら抜け番なし（何も変えていない）
{
  const s = base(['a1', 'a2', 'a3', 'a4']);
  const app = boot(s); app.call('generatePairing', 'A');
  assert(app.state.pairings.A.length === 2 && waiterOf(app).length === 0, 'S7 偶数のクラスは全員が対局');
}
// ---- 道具の確かめ
assert(pass + fail === EXPECTED_CHECKS - 1, 'Z 検査の数が合っている（' + (pass + fail + 1) + ' / ' + EXPECTED_CHECKS + '）');
console.log('  BYE-COUNT-FIRST-001: PASS ' + pass + '件 / FAIL ' + fail + '件');
process.exit(fail ? 1 : 0);
