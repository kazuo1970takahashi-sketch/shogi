// @suite: BYE-ROTATION-FIRST-001 — 抜け番（不戦勝）は「同じ人に2回付けない」を再戦回避より優先する
//   作者報告（2026-12-14）: 5名4回戦で、同じ人が3・4回戦と続けて不戦勝になった。
//   原因: 再戦なしで組める抜け番を全候補から先に探していたため、まだ抜けていない人が居ても
//         すでに抜けた人が選ばれた。不戦勝＝1勝なので、対局で1勝もしていない人に2勝が付く。
//   fixture は架空のみ。
'use strict';
const path = require('path');
const { loadApp } = require(path.join(__dirname, 'lib', 'app_harness.js'));
const TARGET = process.argv[2] || path.join(__dirname, '..', 'shogi_v4.html');
let pass = 0, fail = 0;
function assert(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
const EXPECTED_CHECKS = 10;

function P(id) { return { id: id, name: '架空' + id, cls: 'A', member: 'member', grade: 'ippan', entry_no: Number(id.slice(1)), yomi: '' }; }
function M(a, b, w) { return { p1: a, p2: b, winner: w, lastModifiedBy: 'auto' }; }
function base(n, rounds) {
  const ps = []; for (let i = 1; i <= n; i++) ps.push(P('a' + i));
  return { players: { A: ps, B: [] }, rounds: rounds || 4, pairings: { A: [], B: [] }, results: { A: [], B: [] },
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

// ---------------------------------------------------------------- S: 作者が報告した盤面そのもの
//   1回戦: a1○a2 / a4○a3 / a5 抜け　2回戦: a5○a1 / a4○a2 / a3 抜け　3回戦: a1○a3 / a4○a5 / a2 抜け
//   4回戦: まだ抜けていないのは a1・a4。どちらを抜いても残り4人は再戦が避けられない（a2 を抜けば再戦なしで組める）。
{
  const s = base(5);
  s.results.A = [[M('a1', 'a2', 'a1'), M('a4', 'a3', 'a4')], [M('a5', 'a1', 'a5'), M('a4', 'a2', 'a4')], [M('a1', 'a3', 'a1'), M('a4', 'a5', 'a4')]];
  s.byes = { A: ['a5', 'a3', 'a2'] };
  const seen = {}; let twoTables = 0, repeat = 0;
  for (let t = 0; t < 60; t++) {
    const app = boot(JSON.parse(JSON.stringify(s)));
    app.call('generatePairing', 'A');
    const w = waiterOf(app);
    if (app.state.pairings.A.length === 2 && w.length === 1) twoTables++;
    seen[w[0]] = (seen[w[0]] || 0) + 1;
    if (['a2', 'a3', 'a5'].indexOf(w[0]) >= 0) repeat++;
  }
  assert(twoTables === 60, 'S1 4回戦は毎回 2 卓＋抜け番 1 人で組める');
  assert(repeat === 0, 'S2 すでに抜け番をした人（a2・a3・a5）は 60 回試しても抜け番にならない（実測 ' + JSON.stringify(seen) + '）');
  assert((seen.a1 || 0) + (seen.a4 || 0) === 60, 'S3 抜け番は、まだ抜けていない a1 か a4 から選ばれる');
  // 「1 手で良くなる」の提案が、すでに抜けた人をもう一度抜け番にする手を勧めない
  let badHint = 0, hints = {};
  for (let t = 0; t < 30; t++) {
    const app = boot(JSON.parse(JSON.stringify(s)));
    app.call('generatePairing', 'A');
    const mv = app.call('findOneStepImprovement', 'A');
    if (mv && mv.kind === 'replace' && ['a2', 'a3', 'a5'].indexOf(mv.dropped) >= 0) badHint++;
    hints[mv ? mv.kind + ':' + mv.dropped : 'なし'] = 1;
  }
  assert(badHint === 0, 'S4 入れ替えの提案は、すでに抜け番をした人を待機の人と替える手を勧めない（実測 ' + Object.keys(hints).join(',') + '）');
}

// ---------------------------------------------------------------- R: 再戦を避けられるときは今までどおり避ける
{
  // 5名・1回戦だけ済み（a5 抜け）。2回戦は a1〜a4 の誰かが抜け番で、再戦なしで組める。
  const s = base(5);
  s.results.A = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3')]]; s.byes = { A: ['a5'] };
  let rematch = 0, a5again = 0;
  for (let t = 0; t < 40; t++) {
    const app = boot(JSON.parse(JSON.stringify(s)));
    app.call('generatePairing', 'A');
    app.state.pairings.A.forEach((m) => { const k = [m.p1, m.p2].sort().join('-'); if (k === 'a1-a2' || k === 'a3-a4') rematch++; });
    if (waiterOf(app)[0] === 'a5') a5again++;
  }
  assert(rematch === 0, 'R1 再戦なしで組めるときは、再戦を作らない（40 回）');
  assert(a5again === 0, 'R2 そのときも、すでに抜けた a5 は抜け番にならない');
}

// ---------------------------------------------------------------- Q: 通しで回しても同じ人に偏らない
function runAll(n, rounds, trials) {
  let twice = 0, bad = 0;
  for (let t = 0; t < trials; t++) {
    const app = boot(base(n, rounds));
    app.call('generatePairing', 'A');
    for (let r = 0; r < rounds; r++) {
      app.state.pairings.A.forEach((m, i) => app.call('setWinner', 'A', i, ((t * 7 + r * 3 + i) % 3) ? m.p1 : m.p2));
      app.call('submitRound', 'A');
    }
    const byes = app.call('getByeRounds', 'A');
    if (byes.length !== rounds || byes.some((b) => !b)) bad++;
    const cnt = {}; byes.forEach((b) => { cnt[b] = (cnt[b] || 0) + 1; });
    const vals = app.state.players.A.map((p) => cnt[p.id] || 0);
    if (Math.max.apply(null, vals) - Math.min.apply(null, vals) > 1) twice++;
  }
  return { twice: twice, bad: bad };
}
{
  const r5 = runAll(5, 4, 80), r7 = runAll(7, 4, 80), r9 = runAll(9, 5, 40), r3 = runAll(3, 4, 40);
  assert(r5.bad + r7.bad + r9.bad + r3.bad === 0, 'Q0 毎回戦 1 人ずつ不戦勝が付く（3・5・7・9 名）');
  assert(r5.twice === 0, 'Q1 5名4回戦 × 80 回: 抜けていない人が居るのに 2 回目の抜け番になる人は出ない');
  assert(r7.twice === 0, 'Q2 7名4回戦 × 80 回: 同上');
  assert(r9.twice === 0, 'Q3 9名5回戦 × 40 回: 同上');
}

console.log('');
console.log('  BYE-ROTATION-FIRST-001: PASS ' + pass + '件 / FAIL ' + fail + '件');
if (pass + fail < EXPECTED_CHECKS) { console.error('  ✗ 実行本数が下限 ' + EXPECTED_CHECKS + ' に届かない（' + (pass + fail) + '）'); process.exit(1); }
process.exit(fail === 0 ? 0 : 1);
