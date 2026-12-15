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
//     （対戦相手の変更・組み合わせの再生成・不戦勝の取り消し・棄権からの復帰・参加者の削除・クラスの移動・
//       リセット 3 種と「元に戻す」・クラスの追加/改名/削除・クラスごとの回戦数・ゲスト大会・
//       バックアップの書き出しと読み込み）を乱数で決め、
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
//     I13 回戦を確定できない（確定を押しても進まない）・予定にない警告が出る・できるはずの操作ができない
//     I14 例外（pageerror）が出る
//     I15 居ない人が結果や組み合わせに残る（対局に関わった人を削除・クラス移動できてしまう）・受付番号が重なる・
//         同じ会員が 2 か所に登録される
//     I16 同じ結果なのに、参加者の登録順（並び順）で順位が変わる
//   2 台で分担（S1〜S4）: 2 台とも送信できる／同じ運営共通キーで大会が 1 つにまとまる／読み出した成績が
//   2 台それぞれの最終結果と一致する／統合レポートに全員が 1 回ずつ出る。
//   リセットについては: 消えるべきものが消える／残るべきもの（参加者・他のクラス）が残る／「元に戻す」で
//   リセット前と同じ状態に戻る、を見る。
//
//   このテストが保証しないこと:
//     ・Safari / 実機での表示。Chromium だけで回す。
//     ・クラウドとの本物の通信（ネットワーク・ログイン・データベース側の権限や制約）。2 台分担と送信は、
//       クラウドの代わりに同じ形で受け答えする「入れ物」を相手にして、アプリ側の送信・読み出しの処理を通している。
//     ・2 台で同じ級を同時に入力する使い方（分担は「1 台 1 級」で回す）。
//     ・不戦勝だけがあって、いまの卓にも過去の対局にも居ない人の移動・削除（めったに起きず、乱数では踏みにくい）。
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
    return { seed: seed, nA: g[0], nB: g[1], rounds: g[2], events: [], winSeed: seed * 104729 + 7, roster: 0 };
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
    // 参加者の削除（開始前＝-1 / 大会の途中）。途中は「対局に関わった人は消せない」決まりのほうを主に踏む。
    if (n >= 5 && r() < 0.40) events.push({ kind: 'remove', cls: c, afterRound: r() < 0.3 ? -1 : pick(1, rounds - 1), pick: r() });
    // クラスの移動（名簿から登録した人だけが対象。2 クラスあるときだけ）
    if (nB && n >= 5 && r() < 0.50) events.push({ kind: 'move', cls: c, afterRound: r() < 0.35 ? -1 : pick(1, rounds - 1), pick: r() });
    // クラスのリセット（そのクラスだけ最初からやり直す。「元に戻す」は無い）
    if (r() < 0.10) events.push({ kind: 'resetclass', cls: c, afterRound: pick(1, rounds - 1) });
  });
  // 大会全体のリセット（1 大会に 1 回まで）。progress＝進行だけ消す／all＝全部消す。undo＝「元に戻す」を押す。
  const rr = r();
  if (rr < 0.10) events.push({ kind: 'resetprogress', cls: 'A', afterRound: pick(1, rounds - 1), undo: true });
  else if (rr < 0.17) events.push({ kind: 'resetprogress', cls: 'A', afterRound: pick(1, rounds - 1), undo: false });
  else if (rr < 0.24) events.push({ kind: 'resetall', cls: 'A', afterRound: pick(1, rounds - 1), undo: true });
  // 名簿（支部マスタ）から登録する人の割合。クラスの移動は名簿から登録した人にしかできない。
  const roster = [0, 0.5, 1][Math.floor(r() * 3)];
  const sc = { seed: seed, nA: nA, nB: nB, rounds: rounds, events: events, winSeed: seed * 104729 + 7, roster: nB ? Math.max(roster, 0.5) : roster };
  // 3 つ目のクラス（追加して改名する）・クラスごとの回戦数・空のクラスの追加と削除
  if (r() < 0.30) { sc.nC = [3, 4, 5, 6, 7][Math.floor(r() * 5)]; sc.nameC = '架空の級' + seed; sc.roundsC = r() < 0.6 ? [3, 4, 5][Math.floor(r() * 3)] : null; }
  if (nB && r() < 0.25) sc.roundsB = [3, 4, 5, 6][Math.floor(r() * 4)];
  sc.classAddDelete = r() < 0.5;
  // ゲスト大会（名簿に記録しない・クラウドへ送らない）
  if (r() < 0.12) { sc.guest = true; sc.roster = 0; sc.events = sc.events.filter((e) => e.kind !== 'move'); }
  // バックアップ → 消す → バックアップから戻す
  if (r() < 0.20) sc.events.push({ kind: 'backup', cls: 'A', afterRound: pick(1, rounds - 1) });
  return sc;
}

// ============================================================================ ページ内で 1 大会を回す
//   引数だけで動く（外の変数を参照しない）。違反は {id, round, cls, msg} の配列で返す。
async function runInPage(sc) {
  var V = [];              // 違反
  var stat = { rematch: 0, byes: 0, tables: 0, roundsDone: 0, withdraw: 0, join: 0, regen: 0, edit: 0, swap: 0, regenOnly: 0, cancelbye: 0, ret: 0, removed: 0, removeBlocked: 0, moved: 0, moveBlocked: 0, resetUndo: 0, resetRestart: 0, resetClass: 0, resetAll: 0, classAdd: 0, classRename: 0, classDel: 0, classDelBlocked: 0, classRounds: 0, guest: 0, backup: 0 };
  function viol(id, cls, round, msg) { V.push({ id: id, cls: cls, round: round, msg: msg }); }
  function wait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  // 勝敗用の乱数（アプリの Math.random とは別）
  var wa = (sc.winSeed >>> 0) || 1;
  function wr() { wa |= 0; wa = (wa + 0x6D2B79F5) | 0; var t = Math.imul(wa ^ (wa >>> 15), 1 | wa); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }

  var PROMPT = '';
  __setAppModalTestResolver(function (t) { return t === 'prompt' ? PROMPT : true; });
  // アプリが出す警告（alert）は記録する。「止められるはず」の操作で出たものだけ消し込み、残りは I13 の違反にする。
  var ALERTS = [];
  window.alert = function (m) { ALERTS.push(String(m)); };
  function takeAlert(re) { for (var q = 0; q < ALERTS.length; q++) { if (re.test(ALERTS[q])) { ALERTS.splice(q, 1); return true; } } return false; }
  var seq = 0;
  // 登録: 手入力（会員の紐付けなし → 照合用に架空の member_id を付ける）か、名簿（支部マスタ）から。
  function reg(cls, viaRoster) {
    seq++;
    var name = '架空 ' + cls + seq + '番', before = state.players[cls].length, p = null;
    if (viaRoster) {
      var mid = 'm-roster-' + cls + '-' + seq, ms = loadBranchMaster();
      ms.members.push({ id: mid, name: name, yomi: '', member: 'member', grade: 'ippan', last_class: cls });
      saveBranchMaster(ms);
      handlePastParticipantClassAdd(mid, cls);
      p = state.players[cls][state.players[cls].length - 1];
      if (state.players[cls].length !== before + 1 || !p || p.member_id !== mid) { viol('I13', cls, -1, '名簿から参加者を登録できなかった（' + seq + ' 人目）'); return null; }
      return p;
    }
    document.getElementById('inp-name').value = name;
    document.getElementById('inp-class').value = cls;
    addPlayer();
    var ps = state.players[cls];
    if (ps.length !== before + 1) { viol('I13', cls, -1, '参加者を登録できなかった（' + seq + ' 人目）'); return null; }
    if (!ps[ps.length - 1].member_id) ps[ps.length - 1].member_id = 'm-sim-' + cls + '-' + seq;   // クラウドへ送る成績の照合用（架空）
    return ps[ps.length - 1];
  }
  var classes = [];
  if (sc.nA) classes.push('A');
  if (sc.nB) classes.push('B');

  // ---- 回戦数（開始前に設定の select で選ぶ）
  var sel = document.getElementById('inp-rounds');
  if (sel) { sel.value = String(sc.rounds); onChangeRounds(); }
  if (roundsForClass('A') !== sc.rounds) viol('I13', 'A', -1, '回戦数を ' + sc.rounds + ' に設定できなかった（実際 ' + roundsForClass('A') + '）');

  // ---- ゲスト大会にする（開始前・参加者ゼロのうちに、設定の select で選ぶ）
  if (sc.guest) {
    var ks = document.getElementById('inp-tournament-kind');
    if (!ks) viol('I13', '-', -1, '大会の種類の選択欄が無い');
    else { ks.value = 'guest'; onChangeTournamentKind(); }
    if (!isGuestTournament(state)) viol('I13', '-', -1, 'ゲスト大会に切り替えられなかった'); else stat.guest++;
  }
  // ---- クラスの追加・改名（設定の「クラスを追加」と同じ入口）
  var clsC = null;
  if (sc.nC) {
    var before0 = state.classes.length, inpC = document.getElementById('inp-new-class');
    if (!inpC) viol('I13', '-', -1, '新しいクラス名の入力欄が無い');
    else {
      inpC.value = ''; onClickAddClass();
      if (state.classes.length !== before0 + 1) viol('I13', '-', -1, 'クラスを追加できなかった');
      else {
        clsC = state.classes[state.classes.length - 1].id; stat.classAdd++;
        if (!Array.isArray(state.players[clsC]) || !Array.isArray(state.results[clsC]) || !Array.isArray(state.pairings[clsC])) viol('I13', clsC, -1, '追加したクラスの入れ物が無い');
        PROMPT = sc.nameC; onClickRenameClass(clsC); PROMPT = '';
        var nm0 = ''; state.classes.forEach(function (k) { if (k.id === clsC) nm0 = k.name; });
        if (nm0 !== sc.nameC) viol('I13', clsC, -1, 'クラス名を変えられなかった（' + nm0 + '）'); else stat.classRename++;
        classes.push(clsC);
      }
    }
  }
  // ---- 空のクラスを足して消す／消せないクラスは消せない
  if (sc.classAddDelete) {
    var idTmp = addClass('一時の級');
    if (!idTmp) viol('I13', '-', -1, '一時のクラスを追加できなかった');
    else {
      onClickRemoveClass(idTmp);
      if (state.classes.some(function (k) { return k.id === idTmp; }) || state.players[idTmp] || state.results[idTmp] || state.pairings[idTmp]) viol('I13', idTmp, -1, '空のクラスを削除できなかった（またはデータが残った）');
      else stat.classDel++;
      if (document.getElementById('pane-' + idTmp) || document.getElementById('result-' + idTmp)) viol('I13', idTmp, -1, '削除したクラスの画面が残っている');
    }
    onClickRemoveClass('A');
    if (!state.classes.some(function (k) { return k.id === 'A'; }) || !takeAlert(/削除できません/)) viol('I13', 'A', -1, 'A クラスの削除が止まらなかった（または理由が出ない）'); else stat.classDelBlocked++;
  }
  var i;
  for (i = 0; i < sc.nA; i++) reg('A', wr() < sc.roster);
  for (i = 0; i < sc.nB; i++) reg('B', wr() < sc.roster);
  if (clsC) for (i = 0; i < sc.nC; i++) reg(clsC, wr() < sc.roster);
  if (clsC) {   // 参加者が居るクラスは削除できない
    onClickRemoveClass(clsC);
    if (!state.classes.some(function (k) { return k.id === clsC; }) || !takeAlert(/削除できません/)) viol('I13', clsC, -1, '参加者が居るクラスの削除が止まらなかった'); else stat.classDelBlocked++;
  }
  // ---- クラスごとの回戦数（開始前だけ変えられる）
  function setClassRounds(c, n) {
    onChangeClassRounds(c, String(n));
    if (roundsForClass(c) !== n) viol('I13', c, -1, 'クラスごとの回戦数を ' + n + ' にできなかった（実際 ' + roundsForClass(c) + '）'); else stat.classRounds++;
  }
  if (sc.roundsB && sc.nB) setClassRounds('B', sc.roundsB);
  if (clsC && sc.roundsC) setClassRounds(clsC, sc.roundsC);
  classes.forEach(function (c) { if (c !== 'B' && c !== clsC && roundsForClass(c) !== sc.rounds) viol('I13', c, -1, '他のクラスの回戦数まで変わった'); });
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
    var byes = ((state.byes && state.byes[cls]) || []).slice(0, state.results[cls].length);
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
    // I16: 順位は「参加者の並び順」で変わってはいけない（同じ結果なら、誰が先に登録されていても同じ順位）。
    //   参加者の並びを逆にして数え直し、1 人ずつ順位を比べる（比べたあと元に戻す）。
    var rankOf = {}; fin.forEach(function (f, ix) { rankOf[f.p.id] = ranks[ix]; });
    state.players[cls].reverse();
    var fin2 = calcFinal(cls), ranks2 = computeDisplayRanks(fin2, cls), diffR = [];
    state.players[cls].reverse();
    fin2.forEach(function (f, ix) { if (rankOf[f.p.id] !== ranks2[ix]) diffR.push(f.p.name + ' ' + rankOf[f.p.id] + '位↔' + ranks2[ix] + '位'); });
    if (diffR.length) viol('I16', cls, round, label + ': 同じ結果なのに、参加者の並び順で順位が変わる（' + diffR.slice(0, 3).join('・') + '）');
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
    var byes = ((state.byes && state.byes[cls]) || []).slice(0, state.results[cls].length);
    if (getByeRounds(cls).length > state.results[cls].length) viol('I8', cls, round, label + ': 不戦勝の記録 ' + getByeRounds(cls).length + ' 回戦ぶん > 確定済み ' + state.results[cls].length + ' 回戦');
    // I15: 居ない人が記録に残っていない・番号が重ならない・同じ会員が 2 クラスに居ない
    var idset = {}; ids.forEach(function (x) { idset[x] = 1; });
    state.results[cls].forEach(function (rd, ri) { rd.forEach(function (m) { if (!idset[m.p1] || !idset[m.p2]) viol('I15', cls, round, label + ': ' + (ri + 1) + '回戦の結果に、このクラスに居ない人が残っている'); }); });
    (state.pairings[cls] || []).forEach(function (m) { if (!idset[m.p1] || !idset[m.p2]) viol('I15', cls, round, label + ': いまの組み合わせに、このクラスに居ない人が残っている'); });
    var nos = {}; state.players[cls].forEach(function (p) { if (p.entry_no != null) { if (nos[p.entry_no]) viol('I15', cls, round, label + ': 受付番号 ' + p.entry_no + ' が重なっている'); nos[p.entry_no] = 1; } });
    var mids = {}; Object.keys(state.players).forEach(function (c) { state.players[c].forEach(function (p) { if (!p.member_id) return; if (mids[p.member_id]) viol('I15', cls, round, label + ': 同じ会員が 2 か所に登録されている（' + p.name + '）'); mids[p.member_id] = 1; }); });
    byes.forEach(function (b, ri) {
      if (!b) return;
      if (ids.indexOf(b) < 0) viol('I8', cls, round, label + ': 居ない人に不戦勝（' + (ri + 1) + '回戦）');
      var rd = state.results[cls][ri] || [];
      if (rd.some(function (m) { return m.p1 === b || m.p2 === b; })) viol('I8', cls, round, label + ': その回戦で対局した人に不戦勝（' + (ri + 1) + '回戦・' + getName(b, cls) + '）');
    });
    // I9: クラウドへ送る成績（ゲスト大会は送らないので見ない。送信が止まることは最後に確かめる）
    if (!sc.guest) {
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
    }
    // I11: 保存した内容を読み直す
    var raw = localStorage.getItem(STORAGE_KEY), back = null;
    try { back = normalizeState(JSON.parse(raw)); } catch (e) { back = null; }
    if (!back) viol('I11', cls, round, label + ': 保存した内容を読み直せない');
    else {
      if (JSON.stringify(back.results[cls]) !== JSON.stringify(state.results[cls])) viol('I11', cls, round, label + ': 読み直すと結果が変わる');
      if (JSON.stringify(((back.byes && back.byes[cls]) || []).slice(0, state.results[cls].length)) !== JSON.stringify(getByeRounds(cls))) viol('I11', cls, round, label + ': 読み直すと不戦勝の記録が変わる');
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
    state.classes.forEach(function (k) { if (state.players[k.id] && state.players[k.id].length) local += buildScoreboardClassTableHtml(k.id); });
    var strip = function (s) { return String(s).replace(/\s+/g, ''); };
    if (strip(cloud).indexOf(strip(local)) < 0) viol('I10', '-', round, label + ': クラウドの星取表が、この端末の星取表と違う');
    if (/-\d+\s*<\/td>/.test(cloud)) viol('I1', '-', round, label + ': クラウドの星取表に負の数');
  }

  // ---------------------------------------------------------------- 開始（偶数は通常の開始・奇数は部分開始＋まとめて1局目作成）
  async function startClass(cls, label) {
    document.getElementById('tab-tournament').click();
    await wait(20);
    var n = state.players[cls].length;
    if (n < 2) return false;
    if (n % 2 === 0) {
      var sb = document.getElementById('startBtnClass_' + cls);
      if (!sb) { viol('I13', cls, 0, label + ': 開始ボタンが無い'); return false; }
      sb.click();
    } else {
      var pb = document.getElementById('startBtnPartial_' + cls);
      if (!pb) { viol('I13', cls, 0, label + ': 部分開始ボタンが無い'); return false; }
      pb.click(); await wait(40);
      var ab = document.querySelector('[id^="addAllTablesBtn_' + cls + '"]');
      if (!ab) { viol('I13', cls, 0, label + ': 「まとめて1局目作成」ボタンが無い'); return false; }
      ab.click();
    }
    await wait(60);
    if (!isClassStarted(cls)) { viol('I13', cls, 0, label + ': クラスを開始できなかった（' + n + ' 人）'); return false; }
    // 開始のとき、棄権中の人が卓に入ることは無い前提で検査する（居れば I6）
    checkNewPairing(cls, 1, label);
    return true;
  }

  // ---------------------------------------------------------------- 出来事の振り分け
  //   afterRound=k は「そのクラスで k 回戦まで確定した時点」。-1 は開始前。PRE は勝敗を入れる前（組み合わせが出ている間）に行う。
  var PRE = { swap: 1, regen: 1 };
  function takeEvents(cls, k, pre) {
    var out = sc.events.filter(function (e) {
      if (e.done || e.cls !== cls || e.afterRound !== k) return false;
      if (e.kind === 'withdraw') return !!e.mid === !!pre;
      return PRE[e.kind] ? !!pre : !pre;
    });
    out.forEach(function (e) { e.done = true; });
    return out;
  }
  function doWithdraw(cls, e) {
    var act = active(cls);
    if (act.length <= 3) return;                       // 3 人以下にはしない（大会が成り立たない）
    var p = act[Math.floor(e.pick * act.length)];
    toggleWithdrawn(p.id, cls);
    if (p.withdrawn) stat.withdraw++; else viol('I13', cls, -1, '棄権にできなかった（' + p.name + '）');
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
  // そのクラスで「対局に関わった」か（アプリの判定を使わず、記録から数える）
  function involved(cls, id) {
    var inPair = (state.pairings[cls] || []).some(function (m) { return m.p1 === id || m.p2 === id; });
    var past = 0;
    state.results[cls].forEach(function (rd) { rd.forEach(function (m) { if (m.p1 === id || m.p2 === id) past++; }); });
    ((state.byes && state.byes[cls]) || []).slice(0, state.results[cls].length).forEach(function (b) { if (b === id) past++; });
    return { inPair: inPair, past: past };
  }
  // いまの組み合わせには居ないが、確定済みの回戦に対局や不戦勝がある人（抜け番・棄権した人など）
  function benched(cls) {
    return state.players[cls].filter(function (p) { var v = involved(cls, p.id); return !v.inPair && v.past > 0; });
  }
  // 参加者の削除
  async function doRemove(cls, e, r) {
    var ps = state.players[cls];
    if (ps.length < 5) return;
    var pool = benched(cls);
    var p = (pool.length && e.pick < 0.6) ? pool[Math.floor((e.pick / 0.6) * pool.length)] : ps[Math.floor(e.pick * ps.length)], inv = involved(cls, p.id);
    var expectBlocked = inv.inPair || (isClassStarted(cls) && inv.past > 0);
    var n0 = ps.length, a0 = ALERTS.length;
    removePlayer(p.id, cls); await wait(15);
    var still = state.players[cls].some(function (x) { return x.id === p.id; });
    if (expectBlocked) {
      if (!still) viol('I15', cls, r, '対局に関わった人を削除できてしまった（' + p.name + '）');
      if (!takeAlert(/削除できません/)) viol('I13', cls, r, '削除を止めたのに理由の表示が無い（' + p.name + '）');
      stat.removeBlocked++;
    } else {
      if (still || state.players[cls].length !== n0 - 1) viol('I13', cls, r, '削除できるはずの人を削除できなかった（' + p.name + '）');
      else {
        stat.removed++;
        var saved = null; try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)).players[cls]; } catch (eS) { saved = null; }
        if (!saved || saved.some(function (x) { return x.id === p.id; })) viol('I11', cls, r, '削除した内容が保存されていない');
      }
      if (ALERTS.length !== a0) viol('I13', cls, r, '削除できたのに警告が出た');
    }
    if (isClassStarted(cls)) checkStandings(cls, r, '参加者の削除を試したあと');
  }
  // クラスの移動（名簿の画面で、別のクラスのボタンを押したのと同じ入口）
  async function doMove(cls, e, r) {
    var others = classes.filter(function (c) { return c !== cls; });
    if (!others.length) return;
    var other = others[Math.floor(e.pick * 7919) % others.length];
    var linked = state.players[cls].filter(function (p) { return /^m-roster-/.test(p.member_id || ''); });
    if (!linked.length || state.players[cls].length < 5) return;
    var poolM = benched(cls).filter(function (x) { return /^m-roster-/.test(x.member_id || ''); });
    var p = (poolM.length && e.pick < 0.6) ? poolM[Math.floor((e.pick / 0.6) * poolM.length)] : linked[Math.floor(e.pick * linked.length)], inv = involved(cls, p.id);
    var expectBlocked = inv.inPair || inv.past > 0;
    var nOld = state.players[cls].length, nNew = state.players[other].length;
    handlePastParticipantClassAdd(p.member_id, other); await wait(20);
    var inOld = state.players[cls].some(function (x) { return x.id === p.id; });
    var inNew = state.players[other].some(function (x) { return x.id === p.id; });
    if (expectBlocked) {
      if (!inOld || inNew) viol('I15', cls, r, '対局に関わった人を別のクラスへ移せてしまった（' + p.name + '）');
      stat.moveBlocked++;
    } else {
      if (inOld || !inNew || state.players[cls].length !== nOld - 1 || state.players[other].length !== nNew + 1) viol('I13', cls, r, '移せるはずの人を別のクラスへ移せなかった（' + p.name + '）');
      else {
        stat.moved++;
        if (p.cls !== other) viol('I15', other, r, '移した人のクラスの記録が古いまま');
        // 移った先が進行中なら、途中参加と同じ（勝敗が未入力なら組み合わせを再生成）
        if (isClassStarted(other) && state.results[other].length < roundsForClass(other)) {
          document.getElementById('tab-tournament').click(); await wait(15);
          var rb = document.getElementById('repairBtn_' + other);
          var anyW = (state.pairings[other] || []).some(function (m) { return m.winner; });
          if (rb && !anyW) { rb.click(); await wait(30); checkNewPairing(other, state.results[other].length + 1, 'クラス移動のあとの再生成'); }
        }
      }
    }
    [cls, other].forEach(function (c) { if (isClassStarted(c)) checkStandings(c, r, 'クラスの移動を試したあと'); });
  }
  // リセットの前後を比べるための写し（不戦勝は「確定済みの回戦ぶん」だけ）
  //   「元に戻す」は、保存→読み込みと同じ整え直し（normalizeState）を通る。空の項目（例: 市町村が空文字）が
  //   落ちるのは再読み込みでも同じなので、比べる前の写しも同じ整え直しを通しておく。
  function pictureOf(st) {
    var o = { players: st.players, results: st.results, pairings: st.pairings, byes: {}, started: {}, rounds: st.rounds, kind: st.tournament_kind || 'normal',
      classes: (st.classes || []).map(function (k) { return [k.id, k.name, k.rounds == null ? null : k.rounds]; }) };
    Object.keys(st.players).forEach(function (c) {
      o.byes[c] = byeRoundsIn(st, c);
      o.started[c] = (st.classes || []).some(function (k) { return k && k.id === c && k.started === true; });
    });
    return JSON.stringify(o);
  }
  function picture() { return pictureOf(normalizeState(JSON.parse(JSON.stringify(state)))); }
  function allCleared(label, r, keepPlayers, before) {
    Object.keys(state.players).forEach(function (c) {
      if ((state.results[c] || []).length || (state.pairings[c] || []).length) viol('I13', c, r, label + ': 結果や組み合わせが残っている');
      if (isClassStarted(c)) viol('I13', c, r, label + ': クラスが開始済みのまま');
      if (getByeRounds(c).length) viol('I8', c, r, label + ': 不戦勝の記録が残っている');
      var w = getWins(c); Object.keys(w).forEach(function (id) { if (w[id]) viol('I2', c, r, label + ': 勝ち数が残っている'); });
    });
    if (keepPlayers && JSON.stringify(normalizeState(JSON.parse(JSON.stringify(state))).players) !== JSON.stringify(JSON.parse(before).players)) viol('I13', '-', r, label + ': 参加者一覧が変わった');
    if (!keepPlayers) Object.keys(state.players).forEach(function (c) { if (state.players[c].length) viol('I13', c, r, label + ': 参加者が残っている'); });
  }
  async function doUndo(label, r, before) {
    var okU = undoLastReset(); await wait(30);
    if (!okU) { viol('I13', '-', r, label + ': 「元に戻す」が失敗した'); return false; }
    if (pictureOf(state) !== before) { viol('I11', '-', r, label + ': 「元に戻す」で、リセット前と同じ状態に戻らない'); return false; }
    var back = null; try { back = normalizeState(JSON.parse(localStorage.getItem(STORAGE_KEY))); } catch (eB) { back = null; }
    if (!back || JSON.stringify(back.results) !== JSON.stringify(state.results) || JSON.stringify(back.players) !== JSON.stringify(state.players)) viol('I11', '-', r, label + ': 「元に戻す」の結果が保存されていない');
    classes.forEach(function (c) { if (isClassStarted(c)) checkStandings(c, r, label + '（元に戻したあと）'); });
    return true;
  }

  // ---------------------------------------------------------------- 開始前の出来事（削除・クラスの移動）
  for (var c0 = 0; c0 < classes.length; c0++) {
    var evs0 = takeEvents(classes[c0], -1, false);
    for (var e0 = 0; e0 < evs0.length; e0++) {
      if (evs0[e0].kind === 'remove') await doRemove(classes[c0], evs0[e0], 0);
      if (evs0[e0].kind === 'move') await doMove(classes[c0], evs0[e0], 0);
    }
  }
  for (var ci = 0; ci < classes.length; ci++) await startClass(classes[ci], '開始直後');

  // ---------------------------------------------------------------- 回戦を進める（全クラスが最終回戦を終えるまで）
  var guard = 0, GUARD_MAX = 6 * 4 + 16;
  function allDone() { return classes.every(function (c) { return !isClassStarted(c) ? state.players[c].length < 2 : state.results[c].length >= roundsForClass(c); }); }
  while (!allDone() && guard++ < GUARD_MAX) {
    var maxR = 0;
    for (var cj = 0; cj < classes.length; cj++) {
      var cls = classes[cj];
      if (!isClassStarted(cls)) { if (state.players[cls].length >= 2) await startClass(cls, 'リセットのあとの開始'); if (!isClassStarted(cls)) continue; }
      if (state.results[cls].length >= roundsForClass(cls)) continue;
      var k = state.results[cls].length, r = k + 1;
      if (r > maxR) maxR = r;
      // ---- 勝敗を入れる前の出来事
      var pre = takeEvents(cls, k, true);
      for (var pi2 = 0; pi2 < pre.length; pi2++) {
        var pe = pre[pi2];
        if (pe.kind === 'withdraw') doWithdraw(cls, pe);
        if (pe.kind === 'regen') {
          document.getElementById('tab-tournament').click(); await wait(10);
          var rb0 = document.getElementById('repairBtn_' + cls);
          if (rb0) { rb0.click(); await wait(30); stat.regenOnly++; checkNewPairing(cls, r, '「組み合わせを再生成」のあと'); }
        }
        if (pe.kind === 'swap') { document.getElementById('tab-tournament').click(); await wait(10); await doSwap(cls, pe, r); }
      }
      await wait(10);
      // ---- 勝敗を入れる
      var ps = state.pairings[cls];
      for (var mi = 0; mi < ps.length; mi++) {
        if (ps[mi].winner) continue;
        setWinner(cls, mi, wr() < 0.5 ? ps[mi].p1 : ps[mi].p2);
      }
      var inP = {};
      state.pairings[cls].forEach(function (m) { inP[m.p1] = 1; inP[m.p2] = 1; });
      var left = active(cls).filter(function (p) { return !inP[p.id]; });
      var before = state.results[cls].length;
      submitRound(cls);
      await wait(15);
      if (state.results[cls].length !== before + 1) { viol('I13', cls, r, '回戦を確定できなかった（卓 ' + ps.length + '・抜け番 ' + left.length + ' 人）'); guard = GUARD_MAX; break; }
      stat.roundsDone++;
      var rec = ((state.byes && state.byes[cls]) || [])[before] || null;
      if (left.length === 1 && rec !== left[0].id) viol('I8', cls, r, '抜け番が 1 人（' + left[0].name + '）なのに不戦勝が付いていない');
      if (left.length !== 1 && rec) viol('I8', cls, r, '抜け番が ' + left.length + ' 人なのに不戦勝が付いている');
      if (rec) stat.byes++;
      checkStandings(cls, r, r + '回戦の確定後');
      if (state.results[cls].length < roundsForClass(cls)) checkNewPairing(cls, r + 1, (r + 1) + '回戦の組み合わせ');
      else if ((state.pairings[cls] || []).length) viol('I6', cls, r, '最終回戦のあとに組み合わせが残っている');

      // ---- 回戦の合間の出来事
      var evs = takeEvents(cls, r, false), resetHappened = false;
      for (var ei = 0; ei < evs.length && !resetHappened; ei++) {
        var e = evs[ei];
        if (state.results[cls].length >= roundsForClass(cls)) break;
        if (e.kind === 'withdraw') { doWithdraw(cls, e); await wait(10); }
        if (e.kind === 'remove') await doRemove(cls, e, r);
        if (e.kind === 'move') await doMove(cls, e, r);
        if (e.kind === 'join') {
          document.getElementById('tab-reg').click();
          var np = reg(cls, wr() < sc.roster);
          if (np) stat.join++;
          document.getElementById('tab-tournament').click(); await wait(20);
          // 途中参加のあとは「組み合わせを再生成」を押す（運営と同じ）。ボタンが出ていなければそのまま進める。
          var rb = document.getElementById('repairBtn_' + cls);
          if (np && rb) { rb.click(); await wait(30); stat.regen++; checkNewPairing(cls, r + 1, '途中参加のあとの再生成'); }
        }
        if (e.kind === 'cancelbye') {
          var byesNow = getByeRounds(cls), withBye = [];
          byesNow.forEach(function (b, bi) { if (b) withBye.push(bi); });
          if (withBye.length) {
            var bri = withBye[Math.floor(e.pickR * withBye.length)], who = byesNow[bri], wBefore = getWins(cls)[who] || 0;
            document.getElementById('tab-tournament').click(); await wait(15);
            var cb = document.getElementById('cancelbye_' + cls + '_' + bri);
            if (!cb) viol('I13', cls, r, '「不戦勝を取り消す」ボタンが無い（' + (bri + 1) + '回戦）');
            else {
              cb.click(); await wait(20);
              if (getByeRounds(cls)[bri]) viol('I8', cls, r, '不戦勝を取り消したのに記録が残っている');
              else { stat.cancelbye++; if ((getWins(cls)[who] || 0) !== wBefore - 1) viol('I2', cls, r, '不戦勝を取り消したのに勝ち数が 1 減っていない'); }
              checkStandings(cls, r, (bri + 1) + '回戦の不戦勝を取り消したあと');
            }
          }
        }
        if (e.kind === 'return') {
          var wds = state.players[cls].filter(function (p) { return p.withdrawn; });
          if (wds.length) {
            var backP = wds[Math.floor(e.pick * wds.length)];
            toggleWithdrawn(backP.id, cls); await wait(10);
            if (backP.withdrawn) viol('I13', cls, r, '棄権から復帰できなかった（' + backP.name + '）');
            else {
              stat.ret++;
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
        if (e.kind === 'resetclass') {
          var snapOthers = function () { return JSON.stringify(classes.filter(function (c) { return c !== cls; }).map(function (c) { return [c, state.players[c], state.results[c], state.pairings[c], getByeRounds(c), isClassStarted(c)]; })); };
          var otherBefore = snapOthers();
          var mineBefore = JSON.stringify(state.players[cls]);
          resetClassForClass(cls); await wait(30);
          if (state.results[cls].length || state.pairings[cls].length || isClassStarted(cls)) viol('I13', cls, r, 'クラスのリセット: 結果・組み合わせ・開始済みが残っている');
          if (getByeRounds(cls).length) viol('I8', cls, r, 'クラスのリセット: 不戦勝の記録が残っている');
          var wz = getWins(cls); Object.keys(wz).forEach(function (id) { if (wz[id]) viol('I2', cls, r, 'クラスのリセット: 勝ち数が残っている（' + getName(id, cls) + '）'); });
          if (JSON.stringify(state.players[cls]) !== mineBefore) viol('I13', cls, r, 'クラスのリセット: 参加者一覧が変わった');
          if (snapOthers() !== otherBefore) viol('I13', cls, r, 'クラスのリセット: 他のクラスのデータが変わった');
          stat.resetClass++; resetHappened = true;      // このクラスは次の周で最初から始め直す
        }
        if (e.kind === 'backup') {
          var picB = picture();
          var textB = serializeTournamentBackup(state, '2026-01-01T00:00:00.000Z', readClubProfileRaw());
          // 読み込んではいけないファイル 3 種（それぞれ、ほかの点は本物のバックアップと同じにする＝その検査だけが効いているかを見る）
          var objB = JSON.parse(textB);
          var bads = [
            ['種類が違う', (function () { var o = JSON.parse(textB); o.kind = 'something_else'; return JSON.stringify(o); })()],
            ['版が違う', (function () { var o = JSON.parse(textB); o.schema_version = Number(objB.schema_version) + 99; return JSON.stringify(o); })()],
            ['途中で切れている', textB.slice(0, Math.floor(textB.length / 2))]
          ];
          for (var bi2 = 0; bi2 < bads.length; bi2++) {
            var okBad = importTournamentBackupFromText(bads[bi2][1]); await wait(20);
            if (okBad !== false || !takeAlert(/./)) viol('I13', '-', r, 'バックアップとして読めないファイル（' + bads[bi2][0] + '）を弾かなかった（または理由が出ない）');
            if (picture() !== picB) viol('I11', '-', r, '弾いたはずのファイル（' + bads[bi2][0] + '）で、いまのデータが変わった');
          }
          resetAll(); await wait(40);
          importTournamentBackupFromText(textB); await wait(60);
          if (pictureOf(state) !== picB) viol('I11', '-', r, 'バックアップから戻したら、書き出したときと違う状態になった');
          else {
            stat.backup++;
            var backB = null; try { backB = normalizeState(JSON.parse(localStorage.getItem(STORAGE_KEY))); } catch (eBB) { backB = null; }
            if (!backB || pictureOf(backB) !== picB) viol('I11', '-', r, 'バックアップから戻した内容が保存されていない');
          }
          classes.forEach(function (c) { if (isClassStarted(c)) checkStandings(c, r, 'バックアップから戻したあと'); });
          resetHappened = true;
        }
        if (e.kind === 'resetprogress' || e.kind === 'resetall') {
          var pic = picture(), lab = e.kind === 'resetall' ? 'すべてリセット' : '進行データのリセット';
          if (e.kind === 'resetall') resetAll(); else resetTournamentProgressOnly();
          await wait(40);
          allCleared(lab, r, e.kind !== 'resetall', pic);
          if (e.undo) { if (await doUndo(lab, r, pic)) { if (e.kind === 'resetall') stat.resetAll++; else stat.resetUndo++; } else { guard = GUARD_MAX; } }
          else { stat.resetRestart++; }                 // 元に戻さず、全クラスを最初から始め直す
          resetHappened = true;
        }
      }
      if (resetHappened) break;                         // クラスの並びを最初から見直す
    }
    checkScreens(maxR, maxR + '回戦のあと');
  }
  if (guard >= GUARD_MAX && !allDone()) viol('I13', '-', sc.rounds, '大会が最後まで進まなかった（途中で止まった）');
  if (sc.guest) {
    var sendRes = await sendTournamentToCloud(function () {});
    if (!sendRes || sendRes.ok !== false || sendRes.step !== 'guest-mode') viol('I9', '-', sc.rounds, 'ゲスト大会なのにクラウド送信が止まらなかった（' + JSON.stringify(sendRes).slice(0, 80) + '）');
  }
  ALERTS.forEach(function (m) { viol('I13', '-', -1, '予定にない警告: ' + m.replace(/\s+/g, ' ').slice(0, 100)); });
  // 最後まで回ったか
  classes.forEach(function (c) {
    if (isClassStarted(c) && state.results[c].length !== roundsForClass(c)) viol('I13', c, sc.rounds, '最終回戦まで進まなかった（' + state.results[c].length + '/' + roundsForClass(c) + '）');
  });
  // 再読み込みの照合用
  var finalTable = {};
  classes.forEach(function (c) { finalTable[c] = calcFinal(c).map(function (f) { return [f.p.id, f.A, f.played, f.B, f.C]; }); });
  return { V: V, stat: stat, finalTable: finalTable, classes: classes };
}

// ============================================================================ 2 台で分担して入力する（1 台目=A級・2 台目=B級）
//   クラウド（Supabase）の代わりに、同じ呼び出しに同じ形で答える「入れ物」を使う。2 台のあいだは、その中身を
//   受け渡す。アプリ側は本物の送信（syncTournamentToCloud）と本物の読み出し（fetchCloud…）をそのまま通る。
//   ＝ 通信・ログイン・データベース側の決まり（権限や制約）は見ていない。
async function splitInPage(a) {
  function fake(db) {
    if (!db.tables) db.tables = { members: [], players: [], tournaments: [], entries: [], tournament_snapshots: [] };
    if (!db.seq) db.seq = 1;
    function q(table) {
      var filters = [], op = null, rows = null, conflict = [], cols = null;
      function exec() {
        var T = db.tables[table];
        if (!T) return { data: null, error: { message: 'no table ' + table } };
        if (op === 'upsert') {
          var out = [];
          rows.forEach(function (r) {
            var hit = null;
            if (conflict.length) T.forEach(function (x) { if (conflict.every(function (k) { return x[k] === r[k]; })) hit = x; });
            if (hit) { Object.keys(r).forEach(function (k) { hit[k] = r[k]; }); out.push(hit); }
            else { var n = JSON.parse(JSON.stringify(r)); if (n.id == null && table !== 'tournament_snapshots') n.id = table + '-' + (db.seq++); T.push(n); out.push(n); }
          });
          return { data: cols ? JSON.parse(JSON.stringify(out)) : null, error: null };
        }
        var res = JSON.parse(JSON.stringify(T.filter(function (x) { return filters.every(function (f) { return x[f[0]] === f[1]; }); })));
        if (table === 'players' && /members\(/.test(cols || '')) res.forEach(function (pl) { var m = null; db.tables.members.forEach(function (x) { if (x.member_id === pl.member_id && x.club_id === pl.club_id) m = x; }); pl.members = m; });
        return { data: res, error: null };
      }
      var api = {
        upsert: function (r, o) { op = 'upsert'; rows = Array.isArray(r) ? r : [r]; conflict = String((o && o.onConflict) || '').split(',').filter(Boolean); return api; },
        select: function (c) { cols = c; if (!op) op = 'select'; return api; },
        eq: function (k, v) { filters.push([k, v]); return api; },
        then: function (f, g) { return Promise.resolve().then(exec).then(f, g); }
      };
      return api;
    }
    return { from: q };
  }
  var out = { errs: [] }, status = [];
  function st(m) { status.push(String(m)); }
  if (a.key) { var ap = applyOpsSharedKey(a.key, st); if (!ap || !ap.ok) out.errs.push('受け取ったキーに合わせられなかった: ' + status.join(' / ')); out.key = a.key; }
  else { out.key = issueOpsSharedKey(st); if (!/^\d{4}$/.test(out.key || '')) out.errs.push('運営共通キーを発行できなかった: ' + status.join(' / ')); }
  out.tid = state.tournament_id;
  var client = fake(a.db);
  out.send = await syncTournamentToCloud(client, loadBranchMaster(), { clubId: a.clubId });
  out.final = [];
  Object.keys(state.players).forEach(function (c) {
    if (!state.players[c].length) return;
    var fin = calcFinal(c), ranks = computeDisplayRanks(fin, c);
    fin.forEach(function (f, i) { out.final.push({ mid: f.p.member_id, name: f.p.name, cls: c, w: f.A, l: f.played - f.A, b: f.B, c: f.C, rank: ranks[i] }); });
  });
  if (a.read) {
    var tr = await fetchCloudTournamentIdByAppId(client, out.tid, a.clubId);
    var er = tr && tr.id ? await fetchCloudEntriesForTournament(client, tr.id, a.clubId) : { ok: false, entries: [] };
    var sn = tr && tr.id ? await fetchCloudSnapshotForTournament(client, tr.id) : { ok: false, snapshot: null };
    var txt = function (h) { return String(h).replace(/<rt>[^<]*<\/rt>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); };
    out.read = {
      ok: !!(tr && tr.ok && tr.id && er.ok),
      entries: (er.entries || []).map(function (e) { return { mid: e.players && e.players.member_id, cls: e['class'], w: e.wins, l: e.losses, b: e.sos, c: e.sodos, rank: e.final_rank }; }),
      reportPC: txt(buildCloudMergedReportHtml(er.entries || [], false)),
      reportSP: txt(buildCloudMergedReportHtml(er.entries || [], true)),
      board: txt(buildCloudSnapshotScoreboardHtml(sn.snapshot))
    };
  }
  out.db = a.db;
  out.nTournaments = a.db.tables.tournaments.length;
  return out;
}

// ============================================================================ 本体
(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });
  const t0 = Date.now();
  let bad = 0, total = { rematch: 0, byes: 0, tables: 0, roundsDone: 0, withdraw: 0, join: 0, regen: 0, edit: 0, swap: 0, regenOnly: 0, cancelbye: 0, ret: 0, removed: 0, removeBlocked: 0, moved: 0, moveBlocked: 0, resetUndo: 0, resetRestart: 0, resetClass: 0, resetAll: 0, classAdd: 0, classRename: 0, classDel: 0, classDelBlocked: 0, classRounds: 0, guest: 0, backup: 0 };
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
      if (JSON.stringify(after) !== JSON.stringify(res.finalTable)) {
        let detail = '';
        res.classes.forEach((c) => { const x = res.finalTable[c] || [], y = after[c] || []; for (let i = 0; i < Math.max(x.length, y.length); i++) { if (JSON.stringify(x[i]) !== JSON.stringify(y[i]) && !detail) detail = c + 'クラス ' + (i + 1) + ' 番目: 前 ' + JSON.stringify(x[i]) + ' → 後 ' + JSON.stringify(y[i]); } });
        V.push({ id: 'I12', cls: '-', round: -1, msg: '再読み込みすると順位表が変わる（' + detail + '）' });
      }
      Object.keys(total).forEach((k) => { total[k] += res.stat[k]; });
    }
    const shape = (sc.guest ? 'ゲスト・' : '') + 'A' + sc.nA + (sc.nB ? '+B' + sc.nB : '') + (sc.nC ? '+C' + sc.nC : '') + '・' + sc.rounds + '回戦' + (sc.roundsB ? '(B' + sc.roundsB + ')' : '') + (sc.roundsC ? '(C' + sc.roundsC + ')' : '') + (sc.events.length ? '・' + sc.events.map((e) => ({ withdraw: '棄権', join: '途中参加', edit: '結果修正', swap: '相手変更', regen: '再生成', cancelbye: '不戦勝取消', 'return': '復帰', remove: '削除', move: 'クラス移動', resetclass: 'クラスリセット', resetprogress: '進行リセット', resetall: '全リセット', backup: 'バックアップ' })[e.kind] + '(' + e.cls + e.afterRound + (e.undo === false ? '・やり直し' : '') + ')').join(' ') : '');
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
  // ---------------------------------------------------------------- 2 台で分担（A級と B級を別の端末で入力して、同じ大会として送る）
  const split = { runs: 0, bad: 0, boardOneClassOnly: 0 };
  for (const seed of SEEDS) {
    const base = makeScenario(seed);
    if (!base.nB || base.guest || !((seed <= 16) || seed % 3 === 0)) continue;
    split.runs++;
    const V = [];
    const devs = [];
    let db = {}, key = null;
    for (const d of [{ cls: 'A', n: base.nA }, { cls: 'B', n: base.nB }]) {
      const sc = { seed: seed, nA: d.cls === 'A' ? d.n : 0, nB: d.cls === 'B' ? d.n : 0, rounds: base.rounds, roster: 1, winSeed: base.winSeed + (d.cls === 'B' ? 17 : 0),
        events: base.events.filter((e) => e.cls === d.cls && ['withdraw', 'join', 'edit', 'swap', 'regen', 'cancelbye', 'return'].indexOf(e.kind) >= 0).map((e) => Object.assign({}, e)) };
      const ctx = await browser.newContext({ viewport: { width: 414, height: 896 }, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' });
      await ctx.addInitScript((s) => { let a = (s >>> 0) || 1; Math.random = function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }, seed * 31 + (d.cls === 'B' ? 6 : 5));
      const pg = await ctx.newPage();
      pg.on('pageerror', (e) => V.push('[I14] ' + d.cls + '級の端末で例外: ' + String(e.message).slice(0, 150)));
      await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url() === TARGET) ? r.continue() : r.abort());
      await pg.goto(TARGET);
      await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
      try {
        const res = await pg.evaluate(runInPage, sc);
        res.V.forEach((v) => V.push('[' + v.id + '] ' + d.cls + '級の端末: ' + v.msg));
        const o = await pg.evaluate(splitInPage, { db: db, key: key, clubId: 'club-sim', read: d.cls === 'B' });
        o.errs.forEach((m) => V.push('[S1] ' + d.cls + '級の端末: ' + m));
        db = o.db; key = o.key; devs.push(o);
      } catch (e) { V.push('[I14] ' + d.cls + '級の端末で止まった: ' + String(e.message).split('\n')[0].slice(0, 200)); }
      await ctx.close();
    }
    if (devs.length === 2) {
      const d1 = devs[0], d2 = devs[1], rd = d2.read || { entries: [], reportPC: '', reportSP: '', board: '' };
      // S1 送信が 2 台とも成功し、送れなかった人が居ない
      [d1, d2].forEach((d, i) => { if (!d.send || !d.send.ok || (d.send.counts && (d.send.counts.unresolved || d.send.counts.skipped))) V.push('[S1] ' + (i + 1) + ' 台目の送信が成功しなかった（' + JSON.stringify(d.send).slice(0, 120) + '）'); });
      // S2 同じキー・同じ大会 ID になり、クラウド側の大会は 1 つ
      if (!/^t_\d{4}_\d{2}_\d{2}_\d{4}$/.test(d1.tid || '') || d1.tid !== d2.tid || d1.key !== d2.key) V.push('[S2] 2 台の大会 ID が一致しない（' + d1.tid + ' / ' + d2.tid + '）');
      if (d2.nTournaments !== 1) V.push('[S2] クラウド側の大会が ' + d2.nTournaments + ' 個に割れた');
      // S3 読み出した成績は、2 台それぞれの最終結果を合わせたものと一致
      const want = d1.final.concat(d2.final), key2 = (x) => [x.mid, x.cls, x.w, x.l, x.b, x.c, x.rank].join('|');
      if (!rd.ok) V.push('[S3] クラウドから読み出せなかった');
      if (JSON.stringify(rd.entries.map(key2).sort()) !== JSON.stringify(want.map(key2).sort())) V.push('[S3] 読み出した成績（' + rd.entries.length + ' 件）が、2 台の最終結果（' + want.length + ' 件）と一致しない');
      // S4 統合レポート（PC 表示・スマホ表示）に全員が 1 回ずつ出る
      [['PC', rd.reportPC], ['スマホ', rd.reportSP]].forEach(([lab, tx]) => {
        want.forEach((p) => { const n = tx.split(p.name).length - 1; if (n !== 1) V.push('[S4] 統合レポート（' + lab + '）に ' + p.name + ' が ' + n + ' 回出ている'); });
        if (/-\d+\s*[勝敗]|[勝敗]\s*-\d/.test(tx)) V.push('[S4] 統合レポート（' + lab + '）に負の数');
      });
      // 参考（既知の制約）: 星取表は「あとから送った端末」の内容で置き換わる。両方の級が出ているかを数えるだけ（違反にはしない）。
      const hasA = d1.final.some((p) => rd.board.indexOf(p.name) >= 0), hasB = d2.final.some((p) => rd.board.indexOf(p.name) >= 0);
      if (!(hasA && hasB)) split.boardOneClassOnly++;
    }
    if (V.length) {
      split.bad++; bad++; failed.push(seed);
      console.log('  ✗ 分担 seed ' + seed + '（A' + base.nA + ' と B' + base.nB + ' を別の端末で）: 違反 ' + V.length + ' 件');
      V.slice(0, 8).forEach((m) => console.log('      ' + m));
    } else if (VERBOSE) console.log('  ✓ 分担 seed ' + seed + '（A' + base.nA + ' と B' + base.nB + '）');
  }
  await browser.close();
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log('');
  console.log('  回した大会 ' + SEEDS.length + '（seed ' + SEEDS[0] + '〜' + SEEDS[SEEDS.length - 1] + '）・確定した回戦 ' + total.roundsDone + '・卓 ' + total.tables + '・不戦勝 ' + total.byes + '・再戦 ' + total.rematch + '（参考）・' + sec + ' 秒');
  console.log('  途中の出来事: 棄権 ' + total.withdraw + '・途中参加 ' + total.join + '（うち再生成 ' + total.regen + '）・過去の結果の修正 ' + total.edit);
  console.log('  手で行う操作: 対戦相手の変更 ' + total.swap + '・組み合わせの再生成 ' + total.regenOnly + '・不戦勝の取り消し ' + total.cancelbye + '・棄権からの復帰 ' + total.ret);
  console.log('  削除: できた ' + total.removed + '／止めた ' + total.removeBlocked + '・クラスの移動: できた ' + total.moved + '／止めた ' + total.moveBlocked);
  console.log('  リセット: 進行→元に戻す ' + total.resetUndo + '・進行→やり直し ' + total.resetRestart + '・クラスだけ ' + total.resetClass + '・すべて→元に戻す ' + total.resetAll);
  console.log('  クラス: 追加 ' + total.classAdd + '・改名 ' + total.classRename + '・削除 ' + total.classDel + '（止めた ' + total.classDelBlocked + '）・クラスごとの回戦数 ' + total.classRounds + '／ゲスト大会 ' + total.guest + '／バックアップから戻す ' + total.backup);
  console.log('  2 台で分担: ' + split.runs + ' 回（違反 ' + split.bad + '）' + (split.boardOneClassOnly ? '・参考: クラウドの星取表に片方の級しか残らなかった ' + split.boardOneClassOnly + ' 回（既知の制約）' : ''));
  // 「何も回っていないのに緑」を防ぐ下限
  let vacuous = false;
  if (total.roundsDone < SEEDS.length * 3 || total.tables < SEEDS.length * 3 || (SEEDS.length >= 20 && total.byes < 5) || (SEEDS.length >= 40 && (total.withdraw < 2 || total.join < 2 || total.edit < 2 || total.swap < 2 || total.regenOnly < 1 || total.cancelbye < 1 || total.removeBlocked < 1 || total.moveBlocked < 1 || total.removed + total.moved < 1 || total.resetUndo + total.resetRestart + total.resetClass + total.resetAll < 2 || total.classAdd < 2 || total.classDel < 2 || total.classRounds < 1 || total.guest < 1 || total.backup < 1 || split.runs < 3))) {
    vacuous = true;
    console.log('  ✗ FAIL: 回した量が少なすぎる（検査が空回りしている疑い）');
  }
  console.log('TOURNAMENT-SIM-001 e2e: ' + (SEEDS.length - bad) + ' PASS / ' + (bad + (vacuous ? 1 : 0)) + ' FAIL' + (failed.length ? '（再現: SIM_SEEDS=' + failed[0] + ' SIM_VERBOSE=1）' : ''));
  process.exit(bad || vacuous ? 1 : 0);
})().catch((e) => { console.error(String(e.stack || e).slice(0, 1500)); process.exit(1); });
