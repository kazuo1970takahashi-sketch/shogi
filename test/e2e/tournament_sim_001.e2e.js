#!/usr/bin/env node
// Playwright E2E: TOURNAMENT-SIM-001（大会を最初から最後まで自動で回して「起きてはいけないこと」を確かめる）
//
//   なぜ要るか（2026-12-14 の実例）:
//     ・暫定成績に「1勝-1敗」が出た（#1001 の Codex 2巡目）
//     ・同じ人が 2 回続けて不戦勝になった（#1003・作者が画面で発見）
//     どちらも、機能 1 つだけを見るテストでは通り、大会を通しで回して初めて出た。
//
//   何をするか:
//     seed ごとに「人数（奇数・偶数）・クラス数・回戦数・棄権・途中参加・過去結果の修正・勝敗」と、運営が手で行う操作
//     （対戦相手の変更・組み合わせの再生成・不戦勝の取り消し・棄権からの復帰）を乱数で決め、
//     実ブラウザの本物のアプリで、受付 → 開始 → 勝敗入力 → 確定 … → 最終結果 まで進める。
//     進めるたびに、下の「起きてはいけないこと」を、アプリの計算とは別に数え直して照合する。
//     乱数は seed で固定（アプリ側の Math.random も差し替える）＝ 同じ seed は同じ大会になる（再現できる）。
//
//   起きてはいけないこと（I1〜I14）:
//     I1  画面のどこかに負の勝ち数・負け数が出る
//     I2  勝ち数が「別に数え直した値」と食い違う（getWins / 最終結果 / 対局数）
//     I3  B（対戦相手の勝数合計）・C（勝った相手の勝数合計）が数え直した値と食い違う
//     I4  暫定成績の「◯勝◯敗」が最終結果と食い違う
//     I5  順位が 1 から始まらない・飛ぶ・戻る
//     I6  新しい回戦の組み合わせに、同じ人が 2 回出る／棄権した人が入る／卓の数が足りない
//     I7  まだ抜けていない人が居るのに、抜けたことのある人が抜け番になる
//     I8  不戦勝の記録が実態と合わない（対局した人に付く・居ない人に付く・回戦数とずれる・抜け番 1 人なのに付かない）
//     I9  クラウドへ送る成績が最終結果と食い違う
//     I10 クラウドの過去大会の星取表（送ったデータから組み立て）が、この端末の星取表と違う
//     I11 保存した内容を読み直すと、結果や不戦勝が変わる
//     I12 再読み込みすると順位表が変わる
//     I13 回戦を確定できない（確定を押しても進まない）・予期しない警告ダイアログが出る
//     I14 例外（pageerror）が出る
//
//   このテストが保証しないこと:
//     ・Safari / 実機での表示。Chromium だけで回す。
//     ・クラスを途中で移す・リセットする・参加者を削除する、などの操作。
//     ・手で対戦相手を替えた回戦の「抜け番の公平」（運営の判断なので I7 は見ない。重複や卓数は見る）。
//     ・クラウドとの実際の通信（送る内容を組み立てるところまで）。
//     ・再戦が「避けられたのに出た」かどうか（件数を参考に出すだけ）。
//
// 使い方:
//   node test/e2e/tournament_sim_001.e2e.js [html-or-url]
//   SIM_SEEDS=1-300 node test/e2e/tournament_sim_001.e2e.js     # 本番前などに多めに回す（既定は 1-40）
//   SIM_VERBOSE=1 … で seed ごとの大会の形を出す
// 終了コード 0=違反なし / 1=違反あり。fixture は完全架空・ネットワークは遮断。

const path = require('path');
const { chromium } = require('playwright');

const arg = process.argv[2];
const TARGET = arg
  ? (arg.startsWith('http') ? arg : 'file://' + path.resolve(arg))
  : 'file://' + path.resolve(__dirname, '..', '..', 'shogi_v4.html');
const EXEC = process.env.PW_CHROME || undefined;
const VERBOSE = !!process.env.SIM_VERBOSE;

function parseSeeds(s) {
  const m = /^(\d+)-(\d+)$/.exec(String(s || '').trim());
  if (m) { const a = Number(m[1]), b = Number(m[2]); const out = []; for (let i = a; i <= b; i++) out.push(i); return out; }
  if (/^\d+$/.test(String(s || '').trim())) return [Number(s)];
  return null;
}
const SEEDS = parseSeeds(process.env.SIM_SEEDS) || parseSeeds('1-40');

// seed から決まる乱数（mulberry32）。node 側（大会の形）とページ側（アプリの Math.random）で別系列にする。
function rng(seed) {
  let a = (seed >>> 0) || 1;
  return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function makeScenario(seed) {
  const r = rng(seed * 7919 + 13);
  const pick = (a, b) => a + Math.floor(r() * (b - a + 1));
  // seed 1〜16 は「形を固定した少人数の奇数クラス」（出来事なし）。
  //   抜け番と再戦回避がぶつかるのは 5 名前後の 4 回戦以降に集中する（#1003 の実測: 5名4回戦で 12 回中 4 回）。
  //   乱数まかせだと既定の本数の中に 1 つも入らないことがあるので、必ず踏む。
  if (seed >= 1 && seed <= 16) {
    const g = [[5, 0, 4], [5, 0, 4], [5, 0, 5], [5, 5, 4], [5, 0, 6], [7, 0, 4], [5, 3, 4], [3, 0, 4], [5, 0, 4], [7, 5, 5], [5, 0, 5], [9, 0, 6], [5, 7, 4], [5, 0, 6], [7, 0, 6], [5, 5, 5]][seed - 1];
    return { seed: seed, nA: g[0], nB: g[1], rounds: g[2], events: [], winSeed: seed * 104729 + 7 };
  }
  // 少人数・奇数を厚めにする（抜け番・再戦の衝突は少人数で起きる）
  const sizes = [3, 4, 5, 5, 5, 6, 7, 7, 7, 8, 9, 9, 10, 11, 12, 13, 14, 17, 20, 25, 30];
  const nA = sizes[Math.floor(r() * sizes.length)];
  const nB = r() < 0.45 ? [3, 4, 5, 6, 7, 8, 9][Math.floor(r() * 7)] : 0;
  const rounds = [3, 4, 4, 4, 5, 6][Math.floor(r() * 6)];
  const events = [];
  const classes = nB ? ['A', 'B'] : ['A'];
  classes.forEach((c) => {
    const n = c === 'A' ? nA : nB;
    if (n >= 5 && r() < 0.35) events.push({ kind: 'withdraw', cls: c, afterRound: pick(1, rounds - 1), mid: r() < 0.5, pick: r() });
    if (n >= 6 && r() < 0.12) events.push({ kind: 'withdraw', cls: c, afterRound: pick(1, rounds - 1), mid: r() < 0.5, pick: r() });
    if (r() < 0.25) events.push({ kind: 'join', cls: c, afterRound: pick(1, Math.max(1, rounds - 1)) });
    if (r() < 0.25) events.push({ kind: 'edit', cls: c, afterRound: pick(1, rounds - 1), pickR: r(), pickM: r() });
    // 手で行う操作（運営が当日やること）
    if (n >= 4 && r() < 0.30) events.push({ kind: 'swap', cls: c, afterRound: pick(0, rounds - 1), pickT: r(), pickC: r(), role: r() < 0.5 ? 'p1' : 'p2' });
    if (n >= 4 && r() < 0.15) events.push({ kind: 'swap', cls: c, afterRound: pick(0, rounds - 1), pickT: r(), pickC: r(), role: r() < 0.5 ? 'p1' : 'p2' });
    if (r() < 0.15) events.push({ kind: 'regen', cls: c, afterRound: pick(1, rounds - 1) });
    if (n % 2 === 1 && r() < 0.20) events.push({ kind: 'cancelbye', cls: c, afterRound: pick(1, rounds - 1), pickR: r() });
    if (n >= 5 && r() < 0.20) events.push({ kind: 'return', cls: c, afterRound: pick(2, Math.max(2, rounds - 1)), pick: r() });
  });
  return { seed: seed, nA: nA, nB: nB, rounds: rounds, events: events, winSeed: seed * 104729 + 7 };
}

// ============================================================================ ページ内で 1 大会を回す
//   引数だけで動く（外の変数を参照しない）。違反は {id, round, cls, msg} の配列で返す。
async function runInPage(sc) {
  var V = [];              // 違反
  var stat = { rematch: 0, byes: 0, tables: 0, roundsDone: 0, withdraw: 0, join: 0, regen: 0, edit: 0, swap: 0, regenOnly: 0, cancelbye: 0, ret: 0 };
  function viol(id, cls, round, msg) { V.push({ id: id, cls: cls, round: round, msg: msg }); }
  function wait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  // 勝敗用の乱数（アプリの Math.random とは別）
  var wa = (sc.winSeed >>> 0) || 1;
  function wr() { wa |= 0; wa = (wa + 0x6D2B79F5) | 0; var t = Math.imul(wa ^ (wa >>> 15), 1 | wa); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }

  __setAppModalTestResolver(function (t) { return t === 'prompt' ? '' : true; });
  var seq = 0;
  function reg(cls) {
    seq++;
    document.getElementById('inp-name').value = '架空 ' + cls + seq + '番';
    document.getElementById('inp-class').value = cls;
    var before = state.players[cls].length;
    addPlayer();
    var ps = state.players[cls];
    if (ps.length !== before + 1) { viol('I13', cls, -1, '参加者を登録できなかった（' + seq + ' 人目）'); return null; }
    ps[ps.length - 1].member_id = 'm-sim-' + cls + '-' + seq;   // クラウドへ送る成績の照合用（架空）
    return ps[ps.length - 1];
  }
  var classes = sc.nB ? ['A', 'B'] : ['A'];

  // ---- 回戦数（開始前に設定の select で選ぶ）
  var sel = document.getElementById('inp-rounds');
  if (sel) { sel.value = String(sc.rounds); onChangeRounds(); }
  if (roundsForClass('A') !== sc.rounds) viol('I13', 'A', -1, '回戦数を ' + sc.rounds + ' に設定できなかった（実際 ' + roundsForClass('A') + '）');

  var i;
  for (i = 0; i < sc.nA; i++) reg('A');
  for (i = 0; i < sc.nB; i++) reg('B');
  if (typeof todayYmd === 'function' && state.report) state.report.date = todayYmd();
  save();

  // ---------------------------------------------------------------- 別に数え直す
  function active(cls) { return state.players[cls].filter(function (p) { return !p.withdrawn; }); }
  function indep(cls) {
    var w = {}, played = {}, opp = {}, beat = {}, byeN = {};
    state.players[cls].forEach(function (p) { w[p.id] = 0; played[p.id] = 0; opp[p.id] = []; beat[p.id] = []; byeN[p.id] = 0; });
    state.results[cls].forEach(function (round) {
      round.forEach(function (m) {
        if (!m || !m.winner) return;
        if (w[m.winner] != null) w[m.winner]++;
        if (played[m.p1] != null) { played[m.p1]++; opp[m.p1].push(m.p2); }
        if (played[m.p2] != null) { played[m.p2]++; opp[m.p2].push(m.p1); }
        var loser = m.winner === m.p1 ? m.p2 : m.p1;
        if (beat[m.winner]) beat[m.winner].push(loser);
      });
    });
    var byes = (state.byes && state.byes[cls]) || [];
    byes.forEach(function (b) { if (b && w[b] != null) { w[b]++; played[b]++; byeN[b]++; } });
    var B = {}, C = {};
    Object.keys(w).forEach(function (id) {
      B[id] = opp[id].reduce(function (a, o) { return a + (w[o] || 0); }, 0);
      C[id] = beat[id].reduce(function (a, o) { return a + (w[o] || 0); }, 0);
    });
    return { w: w, played: played, B: B, C: C, byeN: byeN };
  }
  // 過去の回戦で「居なかった」回数（組み合わせを作るときと同じ数え方: その回戦の結果に名前が無い）
  function sitOut(cls) {
    var s = {};
    state.players[cls].forEach(function (p) { s[p.id] = 0; });
    state.results[cls].forEach(function (round) {
      var inR = {};
      round.forEach(function (m) { if (m.p1) inR[m.p1] = 1; if (m.p2) inR[m.p2] = 1; });
      state.players[cls].forEach(function (p) { if (!inR[p.id]) s[p.id]++; });
    });
    return s;
  }
  function text(html) { return String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); }

  // ---------------------------------------------------------------- 新しい組み合わせの検査（I6・I7）
  function checkNewPairing(cls, round, label, skipFair) {
    var ps = state.pairings[cls] || [];
    var act = active(cls), actIds = {};
    act.forEach(function (p) { actIds[p.id] = 1; });
    var seen = {}, dup = false, wd = false;
    ps.forEach(function (m) {
      [m.p1, m.p2].forEach(function (id) { if (seen[id]) dup = true; seen[id] = 1; if (!actIds[id]) wd = true; });
      if (m.p1 === m.p2) dup = true;
    });
    if (dup) viol('I6', cls, round, label + ': 同じ人が組み合わせに 2 回出ている');
    // 手で替えた直後（skipFair）は、回戦の途中で棄権した人が「相手の勝ち」で卓に残っていてよい＝ここでは見ない
    //   （替えて入れた人が棄権者でないことは doSwap 側で見る）。
    if (wd && !skipFair) viol('I6', cls, round, label + ': 棄権した人（または居ない人）が組み合わせに入っている');
    if (skipFair) {
      var known = {}; state.players[cls].forEach(function (p) { known[p.id] = 1; });
      ps.forEach(function (m) { if (!known[m.p1] || !known[m.p2]) viol('I6', cls, round, label + ': 登録されていない人が組み合わせに入っている'); });
    }
    if (!skipFair && act.length >= 2 && ps.length !== Math.floor(act.length / 2)) viol('I6', cls, round, label + ': 卓の数が ' + ps.length + '（対局できる人 ' + act.length + ' 人なら ' + Math.floor(act.length / 2) + ' 卓のはず）');
    var left = act.filter(function (p) { return !seen[p.id]; });
    if (left.length === 1 && !skipFair) {
      var so = sitOut(cls), min = Infinity;
      act.forEach(function (p) { if (so[p.id] < min) min = so[p.id]; });
      if (so[left[0].id] > min) viol('I7', cls, round, label + ': 抜け番 ' + left[0].name + ' はすでに ' + so[left[0].id] + ' 回抜けている（まだ ' + min + ' 回の人が居る）');
    }
    // 参考: 再戦の件数
    var met = {};
    state.results[cls].forEach(function (rd) { rd.forEach(function (m) { met[[m.p1, m.p2].sort().join('|')] = 1; }); });
    if (!skipFair) { ps.forEach(function (m) { if (met[[m.p1, m.p2].sort().join('|')]) stat.rematch++; }); stat.tables += ps.length; }
  }

  // ---------------------------------------------------------------- 成績まわりの検査（I1〜I5・I8〜I11）
  function checkStandings(cls, round, label) {
    var ind = indep(cls), w = getWins(cls), fin = calcFinal(cls);
    var ids = state.players[cls].map(function (p) { return p.id; });
    // I2
    ids.forEach(function (id) { if ((w[id] || 0) !== ind.w[id]) viol('I2', cls, round, label + ': getWins の勝ち数 ' + (w[id] || 0) + ' ≠ 数え直し ' + ind.w[id] + '（' + getName(id, cls) + '）'); });
    if (fin.length !== ids.length) viol('I2', cls, round, label + ': 最終結果の人数 ' + fin.length + ' ≠ 参加者 ' + ids.length);
    fin.forEach(function (f) {
      var id = f.p.id, nm = f.p.name;
      if (f.A !== ind.w[id]) viol('I2', cls, round, label + ': 最終結果の勝ち数 ' + f.A + ' ≠ 数え直し ' + ind.w[id] + '（' + nm + '）');
      if (f.played !== ind.played[id]) viol('I2', cls, round, label + ': 最終結果の対局数 ' + f.played + ' ≠ 数え直し ' + ind.played[id] + '（' + nm + '）');
      if (f.played - f.A < 0) viol('I1', cls, round, label + ': 負け数がマイナス（' + nm + '）');
      if (f.B !== ind.B[id]) viol('I3', cls, round, label + ': B ' + f.B + ' ≠ 数え直し ' + ind.B[id] + '（' + nm + '）');
      if (f.C !== ind.C[id]) viol('I3', cls, round, label + ': C ' + f.C + ' ≠ 数え直し ' + ind.C[id] + '（' + nm + '）');
    });
    // I5
    var ranks = computeDisplayRanks(fin, cls);
    for (var k = 0; k < ranks.length; k++) {
      var okRank = (k === 0) ? ranks[0] === 1 : (ranks[k] === ranks[k - 1] || ranks[k] === k + 1);
      if (!okRank) { viol('I5', cls, round, label + ': 順位の並びがおかしい ' + JSON.stringify(ranks)); break; }
    }
    for (var k2 = 1; k2 < fin.length; k2++) if (fin[k2].A > fin[k2 - 1].A) { viol('I5', cls, round, label + ': 勝ち数の少ない人が上に居る'); break; }
    // I4: 暫定成績（1 人 1 枚のカード）
    var sorted = state.players[cls].slice();
    var sg = buildScoreGridHtml(cls, sorted, w, false);
    var cards = sg.split('<div class="score-card">').slice(1);
    if (cards.length !== sorted.length) viol('I4', cls, round, label + ': 暫定成績の枚数 ' + cards.length + ' ≠ 参加者 ' + sorted.length);
    cards.forEach(function (c, idx) {
      var m = /(-?\d+)勝(-?\d+)敗/.exec(text(c)), p = sorted[idx];
      if (!m) { viol('I4', cls, round, label + ': 暫定成績に「◯勝◯敗」が無い（' + p.name + '）'); return; }
      if (Number(m[1]) !== ind.w[p.id] || Number(m[2]) !== ind.played[p.id] - ind.w[p.id]) viol('I4', cls, round, label + ': 暫定成績 ' + m[0] + ' ≠ 数え直し ' + ind.w[p.id] + '勝' + (ind.played[p.id] - ind.w[p.id]) + '敗（' + p.name + '）');
    });
    // I8: 不戦勝の記録
    var byes = (state.byes && state.byes[cls]) || [];
    if (byes.length > state.results[cls].length) viol('I8', cls, round, label + ': 不戦勝の記録 ' + byes.length + ' 回戦ぶん > 確定済み ' + state.results[cls].length + ' 回戦');
    byes.forEach(function (b, ri) {
      if (!b) return;
      if (ids.indexOf(b) < 0) viol('I8', cls, round, label + ': 居ない人に不戦勝（' + (ri + 1) + '回戦）');
      var rd = state.results[cls][ri] || [];
      if (rd.some(function (m) { return m.p1 === b || m.p2 === b; })) viol('I8', cls, round, label + ': その回戦で対局した人に不戦勝（' + (ri + 1) + '回戦・' + getName(b, cls) + '）');
    });
    // I9: クラウドへ送る成績
    var master = { members: [] };
    classes.forEach(function (c) { state.players[c].forEach(function (p) { master.members.push({ id: p.member_id, name: p.name, yomi: '' }); }); });
    var payload = buildCloudSyncPayload(master, {});
    var ent = payload.entries.filter(function (e) { return e['class'] === cls; });
    if (ent.length !== fin.length) viol('I9', cls, round, label + ': クラウドへ送る成績 ' + ent.length + ' 件 ≠ 参加者 ' + fin.length);
    var byMid = {};
    ent.forEach(function (e) { byMid[e.member_id] = e; });
    fin.forEach(function (f) {
      var e = byMid[f.p.member_id];
      if (!e) { viol('I9', cls, round, label + ': クラウドへ送る成績に居ない（' + f.p.name + '）'); return; }
      if (e.wins !== f.A || e.losses !== f.played - f.A || e.sos !== f.B || e.sodos !== f.C || e.losses < 0) viol('I9', cls, round, label + ': クラウドへ送る成績が最終結果と違う（' + f.p.name + ' 送る ' + e.wins + '-' + e.losses + ' / 画面 ' + f.A + '-' + (f.played - f.A) + '）');
    });
    // I11: 保存した内容を読み直す
    var raw = localStorage.getItem(STORAGE_KEY), back = null;
    try { back = normalizeState(JSON.parse(raw)); } catch (e) { back = null; }
    if (!back) viol('I11', cls, round, label + ': 保存した内容を読み直せない');
    else {
      if (JSON.stringify(back.results[cls]) !== JSON.stringify(state.results[cls])) viol('I11', cls, round, label + ': 読み直すと結果が変わる');
      if (JSON.stringify((back.byes && back.byes[cls]) || []) !== JSON.stringify(byes)) viol('I11', cls, round, label + ': 読み直すと不戦勝の記録が変わる');
    }
  }
  // 全タブの文字に負の数が出ていないか（I1）＋ クラウドの星取表（I10）
  function checkScreens(round, label) {
    ['tab-tournament', 'tab-result', 'tab-reg'].forEach(function (id) {
      var t = document.getElementById(id); if (t) t.click();
      var txt = document.body.innerText;
      var m = /[勝負敗][数：:\s]*-\d|-\d+\s*[勝敗]/.exec(txt);
      if (m) viol('I1', '-', round, label + ': 画面（' + id + '）に負の数「' + m[0].replace(/\s+/g, ' ') + '」');
    });
    var snap = JSON.parse(JSON.stringify(buildPublicLiveSnapshot(state, { display_mode: 'full' })));
    var cloud = buildCloudSnapshotScoreboardHtml(snap);
    var local = '';
    classes.forEach(function (c) { if (state.players[c].length) local += buildScoreboardClassTableHtml(c); });
    var strip = function (s) { return String(s).replace(/\s+/g, ''); };
    if (strip(cloud).indexOf(strip(local)) < 0) viol('I10', '-', round, label + ': クラウドの星取表が、この端末の星取表と違う');
    if (/-\d+\s*<\/td>/.test(cloud)) viol('I1', '-', round, label + ': クラウドの星取表に負の数');
  }

  // ---------------------------------------------------------------- 開始
  for (var ci = 0; ci < classes.length; ci++) {
    var cls0 = classes[ci], n0 = state.players[cls0].length;
    document.getElementById('tab-tournament').click();
    await wait(20);
    if (n0 % 2 === 0) {
      var sb = document.getElementById('startBtnClass_' + cls0);
      if (!sb) { viol('I13', cls0, 0, '開始ボタンが無い'); continue; }
      sb.click();
    } else {
      var pb = document.getElementById('startBtnPartial_' + cls0);
      if (!pb) { viol('I13', cls0, 0, '部分開始ボタンが無い'); continue; }
      pb.click(); await wait(40);
      var ab = document.querySelector('[id^="addAllTablesBtn_' + cls0 + '"]');
      if (!ab) { viol('I13', cls0, 0, '「まとめて1局目作成」ボタンが無い'); continue; }
      ab.click();
    }
    await wait(60);
    if (!isClassStarted(cls0)) { viol('I13', cls0, 0, 'クラスを開始できなかった'); continue; }
    checkNewPairing(cls0, 1, '開始直後');
  }

  // ---------------------------------------------------------------- 回戦を進める
  var PRE = { swap: 1, regen: 1 };   // 勝敗を入れる前（その回戦の組み合わせが出ている間）に行う操作
  function eventsFor(cls, afterRound, mid) {
    return sc.events.filter(function (e) {
      if (e.cls !== cls || e.afterRound !== afterRound) return false;
      if (e.kind === 'withdraw') return !!e.mid === !!mid;
      return PRE[e.kind] ? !!mid : !mid;
    });
  }
  // 対戦相手を手で替える（本物の画面: 「変更」→ 選び直す →「変更を保存」）
  async function doSwap(cls, e, r) {
    var ps = state.pairings[cls] || [];
    var open = []; ps.forEach(function (m, i) { if (!m.winner) open.push(i); });
    if (!open.length) return;
    var idx = open[Math.floor(e.pickT * open.length)], role = e.role;
    var cur = role === 'p1' ? ps[idx].p1 : ps[idx].p2;
    var cands = state.players[cls].filter(function (p) {
      if (p.id === cur) return false;
      var c = classifyChangePairingCandidate(cls, idx, p.id, role);
      return c && c.status === 'ok';
    });
    if (!cands.length) return;
    var x = cands[Math.floor(e.pickC * cands.length)];
    var btn = document.getElementById('chgbtn_' + cls + '_' + idx);
    if (!btn) { viol('I13', cls, r, '「変更」ボタンが無い（卓 ' + (idx + 1) + '）'); return; }
    var beforeJson = JSON.stringify(ps);
    btn.click(); await wait(20);
    var selEl = document.getElementById(role === 'p1' ? 'chg-p1' : 'chg-p2'), saveBtn = document.getElementById('chg-save');
    if (!selEl || !saveBtn) { viol('I13', cls, r, '対戦相手の変更画面が開かない'); return; }
    selEl.value = x.id;
    if (selEl.value !== x.id) { closeChangePairingModal(); return; }        // 選択肢に出ていない（選べない人）
    selEl.dispatchEvent(new Event('change', { bubbles: true }));
    saveBtn.click(); await wait(25);
    var errEl = document.getElementById('chg-err');
    if (document.getElementById('chg-modal')) {                             // 保存されず画面が残った
      var why = errEl && !errEl.hidden ? errEl.innerText.replace(/\s+/g, ' ').slice(0, 80) : '理由の表示なし';
      viol('I13', cls, r, '選べると判定された相手に替えられなかった（' + why + '）');
      closeChangePairingModal(); return;
    }
    if (JSON.stringify(state.pairings[cls]) === beforeJson) { viol('I13', cls, r, '対戦相手を替えたのに組み合わせが変わっていない'); return; }
    var now = state.pairings[cls][idx];
    if ((role === 'p1' ? now.p1 : now.p2) !== x.id) viol('I13', cls, r, '替えた相手が卓に入っていない');
    if (x.withdrawn) viol('I6', cls, r, '棄権した人を手で卓に入れられた（' + x.name + '）');
    if (state.pairings[cls].length !== JSON.parse(beforeJson).length) viol('I6', cls, r, '対戦相手を替えたら卓の数が変わった');
    stat.swap++;
    var savedP = null;
    try { savedP = JSON.parse(localStorage.getItem(STORAGE_KEY)).pairings[cls]; } catch (eP) { savedP = null; }
    if (JSON.stringify(savedP) !== JSON.stringify(state.pairings[cls])) viol('I11', cls, r, '対戦相手を替えた内容が保存されていない');
    checkNewPairing(cls, r, '対戦相手を手で替えたあと', true);
  }
  function doWithdraw(cls, e) {
    var act = active(cls);
    if (act.length <= 3) return;                       // 3 人以下にはしない（大会が成り立たない）
    var p = act[Math.floor(e.pick * act.length)];
    toggleWithdrawn(p.id, cls);
    if (p.withdrawn) stat.withdraw++; else viol('I13', cls, -1, '棄権にできなかった（' + p.name + '）');
  }
  for (var r = 1; r <= sc.rounds; r++) {
    for (var cj = 0; cj < classes.length; cj++) {
      var cls = classes[cj];
      if (!isClassStarted(cls) || state.results[cls].length >= roundsForClass(cls)) continue;
      // 回戦の途中の棄権（未入力の対局に居れば、相手の勝ちにする確認に「はい」）
      var pre = eventsFor(cls, r - 1, true);
      for (var pi2 = 0; pi2 < pre.length; pi2++) {
        var pe = pre[pi2];
        if (pe.kind === 'withdraw') doWithdraw(cls, pe);
        if (pe.kind === 'regen') {
          var rb0 = document.getElementById('repairBtn_' + cls);
          if (rb0) { document.getElementById('tab-tournament').click(); rb0 = document.getElementById('repairBtn_' + cls); }
          if (rb0) { rb0.click(); await wait(30); stat.regenOnly++; checkNewPairing(cls, r, '「組み合わせを再生成」のあと'); }
        }
        if (pe.kind === 'swap') { document.getElementById('tab-tournament').click(); await wait(10); await doSwap(cls, pe, r); }
      }
      await wait(10);
      // 勝敗を入れる
      var ps = state.pairings[cls];
      for (var mi = 0; mi < ps.length; mi++) {
        if (ps[mi].winner) continue;
        setWinner(cls, mi, wr() < 0.5 ? ps[mi].p1 : ps[mi].p2);
      }
      // 確定の直前: 抜け番がちょうど 1 人なら不戦勝が付くはず
      var inP = {};
      state.pairings[cls].forEach(function (m) { inP[m.p1] = 1; inP[m.p2] = 1; });
      var left = active(cls).filter(function (p) { return !inP[p.id]; });
      var before = state.results[cls].length;
      submitRound(cls);
      await wait(15);
      if (state.results[cls].length !== before + 1) { viol('I13', cls, r, '回戦を確定できなかった（卓 ' + ps.length + '・抜け番 ' + left.length + ' 人）'); continue; }
      stat.roundsDone++;
      var rec = ((state.byes && state.byes[cls]) || [])[before] || null;
      if (left.length === 1 && rec !== left[0].id) viol('I8', cls, r, '抜け番が 1 人（' + left[0].name + '）なのに不戦勝が付いていない');
      if (left.length !== 1 && rec) viol('I8', cls, r, '抜け番が ' + left.length + ' 人なのに不戦勝が付いている');
      if (rec) stat.byes++;
      checkStandings(cls, r, r + '回戦の確定後');
      if (state.results[cls].length < roundsForClass(cls)) checkNewPairing(cls, r + 1, (r + 1) + '回戦の組み合わせ');
      else if ((state.pairings[cls] || []).length) viol('I6', cls, r, '最終回戦のあとに組み合わせが残っている');

      // 回戦の合間の出来事
      var evs = eventsFor(cls, r, false);
      for (var ei = 0; ei < evs.length; ei++) {
        var e = evs[ei];
        if (state.results[cls].length >= roundsForClass(cls)) break;
        if (e.kind === 'withdraw') { doWithdraw(cls, e); await wait(10); }
        if (e.kind === 'join') {
          document.getElementById('tab-reg').click();
          var np = reg(cls);
          if (np) stat.join++;
          document.getElementById('tab-tournament').click(); await wait(20);
          // 途中参加のあとは「組み合わせを再生成」を押す（運営と同じ）。ボタンが出ていなければそのまま進める。
          var rb = document.getElementById('repairBtn_' + cls);
          if (np && rb) { rb.click(); await wait(30); stat.regen++; checkNewPairing(cls, r + 1, '途中参加のあとの再生成'); }
        }
        if (e.kind === 'cancelbye') {
          var byesNow = (state.byes && state.byes[cls]) || [], withBye = [];
          byesNow.forEach(function (b, bi) { if (b) withBye.push(bi); });
          if (withBye.length) {
            var bri = withBye[Math.floor(e.pickR * withBye.length)], who = byesNow[bri], wBefore = getWins(cls)[who] || 0;
            document.getElementById('tab-tournament').click(); await wait(15);
            var cb = document.getElementById('cancelbye_' + cls + '_' + bri);
            if (!cb) viol('I13', cls, r, '「不戦勝を取り消す」ボタンが無い（' + (bri + 1) + '回戦）');
            else {
              cb.click(); await wait(20);
              var byesAfter = (state.byes && state.byes[cls]) || [];
              if (byesAfter[bri]) viol('I8', cls, r, '不戦勝を取り消したのに記録が残っている');
              else { stat.cancelbye++; if ((getWins(cls)[who] || 0) !== wBefore - 1) viol('I2', cls, r, '不戦勝を取り消したのに勝ち数が 1 減っていない'); }
              checkStandings(cls, r, (bri + 1) + '回戦の不戦勝を取り消したあと');
            }
          }
        }
        if (e.kind === 'return') {
          var wds = state.players[cls].filter(function (p) { return p.withdrawn; });
          if (wds.length) {
            var back = wds[Math.floor(e.pick * wds.length)];
            toggleWithdrawn(back.id, cls); await wait(10);
            if (back.withdrawn) viol('I13', cls, r, '棄権から復帰できなかった（' + back.name + '）');
            else {
              stat.ret++;
              // 復帰した人は「次の回戦から」入る。いま出ている組み合わせは作り直さない限りそのまま。
              document.getElementById('tab-tournament').click(); await wait(15);
              var rb2 = document.getElementById('repairBtn_' + cls);
              var anyWinner = (state.pairings[cls] || []).some(function (m) { return m.winner; });
              if (rb2 && !anyWinner) { rb2.click(); await wait(30); checkNewPairing(cls, r + 1, '復帰のあとの再生成'); }
            }
          }
        }
        if (e.kind === 'edit') {
          var ri = Math.floor(e.pickR * state.results[cls].length), rd = state.results[cls][ri];
          if (rd && rd.length) {
            var mx = Math.floor(e.pickM * rd.length), cur = rd[mx].winner;
            editPastResult(cls, ri, mx);
            var btn = document.getElementById(cur === rd[mx].p1 ? 'ep-p2' : 'ep-p1');
            if (btn) btn.click(); else viol('I13', cls, r, '過去の結果を直す画面が開かない');
            await wait(15);
            if (state.results[cls][ri][mx].winner === cur) viol('I13', cls, r, '過去の結果を直せなかった'); else stat.edit++;
            checkStandings(cls, r, (ri + 1) + '回戦の結果を直したあと');
          }
        }
      }
    }
    checkScreens(r, r + '回戦のあと');
  }
  // 最後まで回ったか
  classes.forEach(function (c) {
    if (isClassStarted(c) && state.results[c].length !== roundsForClass(c)) viol('I13', c, sc.rounds, '最終回戦まで進まなかった（' + state.results[c].length + '/' + roundsForClass(c) + '）');
  });
  // 再読み込みの照合用
  var finalTable = {};
  classes.forEach(function (c) { finalTable[c] = calcFinal(c).map(function (f) { return [f.p.id, f.A, f.played, f.B, f.C]; }); });
  return { V: V, stat: stat, finalTable: finalTable, classes: classes };
}

// ============================================================================ 本体
(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });
  const t0 = Date.now();
  let bad = 0, total = { rematch: 0, byes: 0, tables: 0, roundsDone: 0, withdraw: 0, join: 0, regen: 0, edit: 0, swap: 0, regenOnly: 0, cancelbye: 0, ret: 0 };
  const failed = [];
  for (const seed of SEEDS) {
    const sc = makeScenario(seed);
    const ctx = await browser.newContext({ viewport: { width: 414, height: 896 }, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' });
    // アプリ側の乱数も seed で固定する（組み合わせのシャッフルなど）＝ 同じ seed は同じ大会
    await ctx.addInitScript((s) => {
      let a = (s >>> 0) || 1;
      Math.random = function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    }, seed * 31 + 5);
    const pg = await ctx.newPage();
    const errs = [], dialogs = [];
    pg.on('pageerror', (e) => errs.push(String(e.message)));
    pg.on('dialog', (d) => { dialogs.push(d.message()); d.accept().catch(() => {}); });
    await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url() === TARGET) ? r.continue() : r.abort());
    await pg.goto(TARGET);
    await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
    let res, V;
    try {
      res = await pg.evaluate(runInPage, sc);
      V = res.V.slice();
    } catch (e) {
      res = null; V = [{ id: 'I14', cls: '-', round: -1, msg: '途中で止まった: ' + String(e.message).split('\n')[0].slice(0, 200) }];
    }
    errs.forEach((m) => V.push({ id: 'I14', cls: '-', round: -1, msg: '例外: ' + m.slice(0, 200) }));
    dialogs.forEach((m) => V.push({ id: 'I13', cls: '-', round: -1, msg: '警告ダイアログ: ' + m.slice(0, 120) }));
    // I12: 再読み込みしても順位表が変わらない
    if (res) {
      await pg.reload();
      await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
      const after = await pg.evaluate((cs) => { const o = {}; cs.forEach((c) => { o[c] = calcFinal(c).map((f) => [f.p.id, f.A, f.played, f.B, f.C]); }); return o; }, res.classes);
      if (JSON.stringify(after) !== JSON.stringify(res.finalTable)) V.push({ id: 'I12', cls: '-', round: -1, msg: '再読み込みすると順位表が変わる' });
      Object.keys(total).forEach((k) => { total[k] += res.stat[k]; });
    }
    const shape = 'A' + sc.nA + (sc.nB ? '+B' + sc.nB : '') + '・' + sc.rounds + '回戦' + (sc.events.length ? '・' + sc.events.map((e) => ({ withdraw: '棄権', join: '途中参加', edit: '結果修正', swap: '相手変更', regen: '再生成', cancelbye: '不戦勝取消', 'return': '復帰' })[e.kind] + '(' + e.cls + e.afterRound + ')').join(' ') : '');
    if (V.length) {
      bad++; failed.push(seed);
      console.log('  ✗ seed ' + seed + '（' + shape + '）: 違反 ' + V.length + ' 件');
      const seen = {};
      V.forEach((v) => { const k = v.id + '|' + v.msg; if (seen[k]) return; seen[k] = 1; if (Object.keys(seen).length <= 8) console.log('      [' + v.id + '] ' + (v.cls !== '-' ? v.cls + 'クラス ' : '') + v.msg); });
    } else if (VERBOSE) {
      console.log('  ✓ seed ' + seed + '（' + shape + '）');
    }
    await ctx.close();
  }
  await browser.close();
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log('');
  console.log('  回した大会 ' + SEEDS.length + '（seed ' + SEEDS[0] + '〜' + SEEDS[SEEDS.length - 1] + '）・確定した回戦 ' + total.roundsDone + '・卓 ' + total.tables + '・不戦勝 ' + total.byes + '・再戦 ' + total.rematch + '（参考）・' + sec + ' 秒');
  console.log('  途中の出来事: 棄権 ' + total.withdraw + '・途中参加 ' + total.join + '（うち再生成 ' + total.regen + '）・過去の結果の修正 ' + total.edit);
  console.log('  手で行う操作: 対戦相手の変更 ' + total.swap + '・組み合わせの再生成 ' + total.regenOnly + '・不戦勝の取り消し ' + total.cancelbye + '・棄権からの復帰 ' + total.ret);
  // 「何も回っていないのに緑」を防ぐ下限
  let vacuous = false;
  if (total.roundsDone < SEEDS.length * 3 || total.tables < SEEDS.length * 3 || (SEEDS.length >= 20 && total.byes < 5) || (SEEDS.length >= 40 && (total.withdraw < 2 || total.join < 2 || total.edit < 2 || total.swap < 2 || total.regenOnly < 1 || total.cancelbye < 1))) {
    vacuous = true;
    console.log('  ✗ FAIL: 回した量が少なすぎる（検査が空回りしている疑い）');
  }
  console.log('TOURNAMENT-SIM-001 e2e: ' + (SEEDS.length - bad) + ' PASS / ' + (bad + (vacuous ? 1 : 0)) + ' FAIL' + (failed.length ? '（再現: SIM_SEEDS=' + failed[0] + ' SIM_VERBOSE=1）' : ''));
  process.exit(bad || vacuous ? 1 : 0);
})().catch((e) => { console.error(String(e.stack || e).slice(0, 1500)); process.exit(1); });
