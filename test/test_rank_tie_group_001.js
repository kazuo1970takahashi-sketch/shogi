// @suite: RANK-TIE-GROUP-001 — 同点（A・B・C が同じ）が 3 人以上のとき、順位が参加者の登録順で変わらない
//   作者裁定（2026-12-15）: 同点の人たちをグループとしてまとめ、グループ内の対局の「勝ち−負け」で順位を付ける。
//   同じなら同順位（くじ引き）。同点が 2 人のときは従来どおり。
//   旧: 2 人ずつの直接対決を並べ替えの比較に使っていたため、三すくみや一部未対局で比較が食い違い、
//       登録順どおりに別々の順位が付いた（本番 v162 でも同じ）。
//   fixture は架空のみ。
'use strict';
const path = require('path');
const { loadApp } = require(path.join(__dirname, 'lib', 'app_harness.js'));
const TARGET = process.argv[2] || path.join(__dirname, '..', 'shogi_v4.html');
let pass = 0, fail = 0;
function assert(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
const EXPECTED_CHECKS = 14;

function P(id) { return { id: id, name: '架空' + id, cls: 'A', member: 'member', grade: 'ippan', entry_no: Number(id.slice(1)), yomi: '' }; }
function M(a, b, w) { return { p1: a, p2: b, winner: w, lastModifiedBy: 'auto' }; }
function rankMap(order, results, byes) {
  const app = loadApp(TARGET);
  app.state = app.call('normalizeState', { players: { A: order.map(P), B: [] }, rounds: 6, pairings: { A: [], B: [] }, results: { A: results, B: [] }, byes: byes ? { A: byes } : undefined,
    started: true, classes: [{ id: 'A', name: 'Aクラス', started: true }, { id: 'B', name: 'Bクラス', started: false }], report: {} });
  const fin = app.call('calcFinal', 'A'), rk = app.call('computeDisplayRanks', fin, 'A');
  const o = {}; fin.forEach((f, i) => { o[f.p.id] = rk[i]; });
  return { ranks: o, abc: fin.map((f) => f.p.id + ':' + f.A + '/' + f.B + '/' + f.C).sort().join(' ') };
}
function perms(a) { if (a.length <= 1) return [a]; const out = []; a.forEach((x, i) => { perms(a.slice(0, i).concat(a.slice(i + 1))).forEach((p) => out.push([x].concat(p))); }); return out; }
function allOrdersSame(ids, results, byes) {
  const seen = {};
  perms(ids).forEach((o) => { seen[JSON.stringify(Object.keys(rankMap(o, results, byes).ranks).sort().map((k) => k + '=' + rankMap(o, results, byes).ranks[k]))] = 1; });
  return Object.keys(seen);
}

// ---------------------------------------------------------------- T: 三すくみ（a1>a2, a2>a3, a3>a1・毎回戦 1 人が不戦勝）
{
  const res = [[M('a1', 'a2', 'a1')], [M('a2', 'a3', 'a2')], [M('a3', 'a1', 'a3')]], byes = ['a3', 'a1', 'a2'];
  const r = rankMap(['a1', 'a2', 'a3'], res, byes);
  assert(/a1:2\/4\/2 a2:2\/4\/2 a3:2\/4\/2/.test(r.abc), 'T0 前提: 3 人とも A・B・C が同じ（' + r.abc + '）');
  assert(r.ranks.a1 === 1 && r.ranks.a2 === 1 && r.ranks.a3 === 1, 'T1 三すくみは 3 人とも 1 位（同順位）（実測 ' + JSON.stringify(r.ranks) + '）');
  const v = allOrdersSame(['a1', 'a2', 'a3'], res, byes);
  assert(v.length === 1, 'T2 登録順を 6 通りに入れ替えても順位は同じ（' + v.length + ' 通り）');
}

// ---------------------------------------------------------------- C: 同点 4 人が輪になっている／6 人 3 回戦の盤面
{
  // a1○a2, a4○a3, a3○a1, a2○a4（a1-a4・a2-a3 は未対局）。全員 1勝1敗で A・B・C が同じ。
  //   グループ内の成績は全員 0 → 全員同順位。旧実装は登録順で 1〜4 位を振っていた。
  const res = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a4')], [M('a3', 'a1', 'a3'), M('a2', 'a4', 'a2')]];
  const r = rankMap(['a1', 'a2', 'a3', 'a4'], res);
  assert(Object.keys(r.ranks).every((k) => r.ranks[k] === 1), 'C1 4 人が輪になって勝ち負けしている（全員 1勝1敗・同点）ときは全員同順位（' + JSON.stringify(r.ranks) + '）');
  assert(allOrdersSame(['a1', 'a2', 'a3', 'a4'], res).length === 1, 'C2 登録順 24 通りで順位は同じ');
}
{
  const ids = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];
  const res = [[M('a1', 'a2', 'a1'), M('a3', 'a4', 'a3'), M('a5', 'a6', 'a5')], [M('a3', 'a1', 'a3'), M('a2', 'a5', 'a2'), M('a6', 'a4', 'a6')], [M('a1', 'a6', 'a1'), M('a2', 'a4', 'a2'), M('a5', 'a3', 'a5')]];
  const r = rankMap(ids, res);
  assert(allOrdersSame(ids, res).length === 1, 'C3 6 人 3 回戦の盤面で、登録順 720 通りすべて同じ順位（' + r.abc + '）');
}

// ---------------------------------------------------------------- D: 同点が 2 人のときは従来どおり
{
  // 行を直接作って、グループ内の成績 H と順位だけを見る（A・B・C は同点になるよう手で与える）。
  const app = loadApp(TARGET);
  app.state = app.call('normalizeState', { players: { A: ['a1', 'a2'].map(P), B: [] }, rounds: 3, pairings: { A: [], B: [] }, results: { A: [[M('a1', 'a2', 'a1')]], B: [] }, started: true, classes: [{ id: 'A', name: 'Aクラス', started: true }], report: {} });
  const rows = [{ p: P('a1'), A: 2, B: 3, C: 1 }, { p: P('a2'), A: 2, B: 3, C: 1 }];
  app.call('assignTieGroupScores', rows, 'A');
  assert(rows[0].H === 1 && rows[1].H === -1, 'D1 同点 2 人・直接対決あり: 勝った側 +1・負けた側 −1');
  assert(JSON.stringify(app.call('computeDisplayRanks', rows.slice(), 'A')) === '[1,2]', 'D2 勝った側が上（1 位・2 位）');
  app.state.results.A = [[M('a1', 'a2', 'a1')], [M('a2', 'a1', 'a2')]];
  const rows2 = [{ p: P('a1'), A: 2, B: 3, C: 1 }, { p: P('a2'), A: 2, B: 3, C: 1 }];
  assert(JSON.stringify(app.call('computeDisplayRanks', rows2, 'A')) === '[1,1]', 'D3 1勝1敗なら同順位（#331 と同じ）');
  app.state.results.A = [];
  const rows3 = [{ p: P('a1'), A: 2, B: 3, C: 1 }, { p: P('a2'), A: 2, B: 3, C: 1 }, { p: P('a3'), A: 1, B: 3, C: 1 }];
  assert(JSON.stringify(app.call('computeDisplayRanks', rows3, 'A')) === '[1,1,3]', 'D4 未対局の同点 2 人は同順位・次は 3 位（欠番方式）');
  // グループの外の人との対局は数えない
  app.state.results.A = [[M('a1', 'a3', 'a1')], [M('a3', 'a2', 'a3')]];
  const rows4 = [{ p: P('a1'), A: 2, B: 3, C: 1 }, { p: P('a2'), A: 2, B: 3, C: 1 }, { p: P('a3'), A: 1, B: 3, C: 1 }];
  app.call('assignTieGroupScores', rows4, 'A');
  assert(rows4[0].H === 0 && rows4[1].H === 0 && rows4[2].H === 0, 'D5 同点グループの外の人との勝ち負けは H に入れない');
}

// ---------------------------------------------------------------- Q: 乱数の大会で、登録順を入れ替えても 1 人ずつの順位が変わらない
{
  let seed = 20261215; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let diff = 0, tiedGroups3 = 0, trials = 0, distinctInGroup = 0;
  for (let t = 0; t < 400; t++) {
    const n = 3 + Math.floor(rnd() * 8), ids = []; for (let i = 1; i <= n; i++) ids.push('a' + i);
    const rounds = 2 + Math.floor(rnd() * 4), res = [];
    for (let r = 0; r < rounds; r++) {
      const sh = ids.slice().sort(() => rnd() - 0.5), rd = [];
      for (let i = 0; i + 1 < sh.length; i += 2) rd.push(M(sh[i], sh[i + 1], rnd() < 0.5 ? sh[i] : sh[i + 1]));
      res.push(rd);
    }
    const base = rankMap(ids, res), rev = rankMap(ids.slice().reverse(), res), shf = rankMap(ids.slice().sort(() => rnd() - 0.5), res);
    trials++;
    if (JSON.stringify(Object.keys(base.ranks).sort().map((k) => base.ranks[k])) !== JSON.stringify(Object.keys(rev.ranks).sort().map((k) => rev.ranks[k])) ||
        JSON.stringify(Object.keys(base.ranks).sort().map((k) => base.ranks[k])) !== JSON.stringify(Object.keys(shf.ranks).sort().map((k) => shf.ranks[k]))) diff++;
    const g = {}; base.abc.split(' ').forEach((x) => { const k = x.split(':')[1]; (g[k] = g[k] || []).push(x.split(':')[0]); });
    Object.keys(g).forEach((k) => { if (g[k].length >= 3) { tiedGroups3++; const rs = {}; g[k].forEach((id) => { rs[base.ranks[id]] = 1; }); if (Object.keys(rs).length > 1) distinctInGroup++; } });
  }
  assert(diff === 0, 'Q1 乱数の大会 400 回: 登録順を逆・ばらばらにしても 1 人ずつの順位が同じ（食い違い ' + diff + '）');
  assert(tiedGroups3 >= 20, 'Q2 そのうち 3 人以上の同点グループが十分に出ている（' + tiedGroups3 + ' 回）＝検査が空回りしていない');
  assert(distinctInGroup >= 5, 'Q3 3 人以上の同点グループでも、成績に差があれば別の順位が付く（' + distinctInGroup + ' 回）＝何でも同順位にしていない');
}

console.log('');
console.log('  RANK-TIE-GROUP-001: PASS ' + pass + '件 / FAIL ' + fail + '件');
if (pass + fail < EXPECTED_CHECKS) { console.error('  ✗ 実行本数が下限 ' + EXPECTED_CHECKS + ' に届かない（' + (pass + fail) + '）'); process.exit(1); }
process.exit(fail === 0 ? 0 : 1);
