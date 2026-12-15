#!/usr/bin/env node
// Playwright E2E: BYE-WIN-001（抜け番の不戦勝）
//   実ブラウザで、5名のクラスを「部分開始 → まとめて1局目作成 → 勝敗入力 → 確定」と人間と同じ経路で進め、
//     ・確定の前に「◯◯さんは不戦勝（1勝）になります」と出る
//     ・確定すると、抜け番の 1 人に不戦勝が付き、暫定成績・過去の結果・最終結果・星取表に出る
//     ・2回戦の抜け番は別の人になり、確定で 2 人目の不戦勝が付く
//     ・再読み込みしても残る
//     ・「不戦勝を取り消す」で消せる（確認つき）
//     ・偶数（4名）のクラスでは何も出ない
//   を確かめる。fixture は完全架空・ネットワークは遮断。
//
// 使い方: node test/e2e/bye_win_001.e2e.js [html-or-url]
// 終了コード 0=全PASS / 1=失敗。

const path = require('path');
const { chromium } = require('playwright');

const arg = process.argv[2];
const TARGET = arg
  ? (arg.startsWith('http') ? arg : 'file://' + path.resolve(arg))
  : 'file://' + path.resolve(__dirname, '..', '..', 'shogi_v4.html');
const EXEC = process.env.PW_CHROME || undefined;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };

async function open(browser) {
  const ctx = await browser.newContext({ viewport: { width: 414, height: 896 } });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push(String(e.message)));
  pg.on('dialog', (d) => d.accept());
  await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url() === TARGET) ? r.continue() : r.abort());
  await pg.goto(TARGET);
  await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
  return { ctx, pg, errs };
}
// 参加者を登録する（A に nA 名・B に nB 名）。開催日は今日にしておく（別のお知らせを出さないため）。
async function register(pg, nA, nB) {
  await pg.evaluate(([a, b]) => {
    __setAppModalTestResolver(function (t) { return t === 'prompt' ? '' : true; });
    function reg(n, c) { document.getElementById('inp-name').value = n; document.getElementById('inp-class').value = c; addPlayer(); }
    for (var i = 1; i <= a; i++) reg('架空 A' + i, 'A');
    for (var j = 1; j <= b; j++) reg('架空 B' + j, 'B');
    if (typeof todayYmd === 'function' && state.report) state.report.date = todayYmd();
    save();
    __setAppModalTestResolver(null);
  }, [nA, nB]);
}
async function modalOk(pg) {
  await pg.waitForSelector('#app-modal .app-modal-ok', { state: 'visible', timeout: 5000 });
  await pg.click('#app-modal .app-modal-ok');
}
// いまの回戦の全卓で p1 を勝ちにする（勝敗ボタンを実際に押す）。
async function enterAll(pg, cls) {
  const n = await pg.evaluate((c) => state.pairings[c].length, cls);
  for (let i = 0; i < n; i++) {
    const id = await pg.evaluate(([c, k]) => state.pairings[c][k].p1, [cls, i]);
    await pg.evaluate(([c, k, w]) => setWinner(c, k, w), [cls, i, id]);
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });

  // ================================================================ 5名（奇数）
  {
    const { ctx, pg, errs } = await open(browser);
    await register(pg, 5, 4);
    await pg.click('#tab-tournament');
    // 部分開始 → まとめて1局目作成（確認は「はい」）
    await pg.waitForSelector('#startBtnPartial_A', { state: 'visible' });
    await pg.click('#startBtnPartial_A');
    await pg.waitForFunction(() => isClassStarted('A'));
    const addAll = await pg.$('[id^="addAllTablesBtn_A"], #addAllTablesBtn_A');
    ok(!!addAll, 'A0 「未手合いをまとめて1局目作成」ボタンがある');
    await addAll.click();
    await modalOk(pg);
    await pg.waitForFunction(() => state.pairings.A.length === 2);
    const waiter1 = await pg.evaluate(() => { var inP = {}; state.pairings.A.forEach(function (m) { inP[m.p1] = 1; inP[m.p2] = 1; }); return state.players.A.filter(function (p) { return !inP[p.id]; })[0]; });
    await enterAll(pg, 'A');
    const note1 = await pg.evaluate(() => document.getElementById('tournament-A') ? document.getElementById('tournament-A').innerText : document.body.innerText);
    ok(note1.indexOf(waiter1.name + 'さんは1局目の抜け番として不戦勝（1勝）になります') >= 0, 'A1 確定の前に「（氏名）さんは1局目の抜け番として不戦勝（1勝）になります」と出る');
    ok(note1.indexOf('「棄権」にしてください') >= 0, 'A2 来ていない場合の手段（棄権）が添えてある');
    await pg.click('#submitBtn_A');
    await pg.waitForFunction(() => state.results.A.length === 1);
    const r1 = await pg.evaluate(() => ({ byes: state.byes.A.slice(), wins: getWins('A'), pair: state.pairings.A.map(function (m) { return [m.p1, m.p2]; }) }));
    ok(r1.byes.length === 1 && r1.byes[0] === waiter1.id, 'A3 確定で、抜け番だった人に 1回戦の不戦勝が記録される');
    ok(r1.wins[waiter1.id] === 1, 'A4 その人の勝ち数は 1');
    const in2 = {}; r1.pair.forEach((p) => { in2[p[0]] = 1; in2[p[1]] = 1; });
    ok(r1.pair.length === 2 && in2[waiter1.id] === 1, 'A5 2回戦が 2 卓で組まれ、1回戦の抜け番は対局に入る');
    const txt2 = await pg.evaluate(() => document.body.innerText);
    const waiter2 = await pg.evaluate(() => { var inP = {}; state.pairings.A.forEach(function (m) { inP[m.p1] = 1; inP[m.p2] = 1; }); return state.players.A.filter(function (p) { return !inP[p.id]; })[0]; });
    ok(waiter2.id !== waiter1.id && txt2.indexOf(waiter2.name + 'さんは今回戦の抜け番です') >= 0, 'A6 2回戦は別の人が抜け番になり、「（氏名）さんは今回戦の抜け番です…不戦勝（1勝）」と出る');
    // 過去の結果に不戦勝の行
    const pastBtn = await pg.$('#cancelbye_A_0');
    ok(!!pastBtn, 'A7 過去の結果（1回戦）に「不戦勝を取り消す」ボタンがある');
    const lineTxt = await pg.evaluate(() => { var b = document.getElementById('cancelbye_A_0'); return b ? b.parentNode.innerText : ''; });
    ok(lineTxt.indexOf(waiter1.name) >= 0 && lineTxt.indexOf('不戦勝（1勝）') >= 0, 'A8 その行に氏名と「□ 不戦勝（1勝）」');
    const lineLook = await pg.evaluate(() => { var l = document.querySelector('.bye-line'), m = document.querySelector('.past-match, .result-row, .pm-row') || l.previousElementSibling, cs = getComputedStyle(l), ms = m ? getComputedStyle(m) : null; return { head: l.firstElementChild.innerText, first: l.innerText.replace(/\s+/g, ' ').indexOf('抜け番') === 0, border: cs.borderTopStyle, bg: cs.backgroundColor, prevBg: ms ? ms.backgroundColor : '', over: document.documentElement.scrollWidth > innerWidth }; });
    ok(lineLook.head === '抜け番' && lineLook.first, 'A8b 不戦勝の行は「抜け番」で始まる');
    ok(lineLook.border === 'dashed' && lineLook.bg !== lineLook.prevBg && !lineLook.over, 'A8c 対局の行と見た目が違う（破線の枠・地の色が違う）・横にはみ出さない（実測 ' + lineLook.bg + ' / 直前の行 ' + lineLook.prevBg + '）');
    // 見た目: ボタンは 44px 以上・文字 15px 以上
    const box = await pg.evaluate(() => { var b = document.getElementById('cancelbye_A_0'); if (!b) return null; var r = b.getBoundingClientRect(); return { h: r.height, fs: parseFloat(getComputedStyle(b).fontSize), pfs: parseFloat(getComputedStyle(b.parentNode).fontSize) }; });
    ok(box && box.h >= 44 && box.fs >= 15 && box.pfs >= 15, 'A9 取り消しボタンは高さ 44px 以上・文字 15px 以上（' + JSON.stringify(box) + '）');
    const col = await pg.evaluate(() => { var cs = getComputedStyle(document.getElementById('cancelbye_A_0')); return cs.backgroundColor + ' / ' + cs.color; });
    ok(col === 'rgb(163, 45, 45) / rgb(255, 255, 255)', 'A9b 取り消しボタンは危険色（赤地に白文字・実測 ' + col + '）');
    // 2回戦を確定
    await enterAll(pg, 'A');
    await pg.click('#submitBtn_A');
    await pg.waitForFunction(() => state.results.A.length === 2);
    const r2 = await pg.evaluate(() => ({ byes: state.byes.A.slice(), fin: calcFinal('A').map(function (f) { return { id: f.p.id, A: f.A, L: f.played - f.A, B: f.B }; }) }));
    ok(r2.byes.length === 2 && r2.byes[1] === waiter2.id, 'A10 2回戦の確定で 2 人目の不戦勝が記録される');
    const sumA = r2.fin.reduce((s, f) => s + f.A, 0), sumL = r2.fin.reduce((s, f) => s + f.L, 0);
    ok(sumA === 6 && sumL === 4, 'A11 勝ちの合計 6（対局 4＋不戦勝 2）・負けの合計 4（対局 4）');
    ok(r2.fin.every((f) => f.L >= 0), 'A12 負け数がマイナスになる人がいない');
    // 最終結果タブ
    await pg.click('#tab-result');
    await pg.waitForTimeout(150);
    const resTxt = await pg.evaluate(() => document.body.innerText);
    ok((resTxt.match(/不戦勝/g) || []).length >= 2, 'A13 最終結果に「不戦勝」が 2 か所以上出る');
    // 星取表（運営タブ内の組み立て関数をそのまま実行して HTML を見る）
    const sb = await pg.evaluate(() => buildScoreboardClassTableHtml('A'));
    ok((sb.match(/sb-mark-bye/g) || []).length === 2, 'A14 星取表に「□」が 2 つ');
    // 印刷用の最終結果（別タブに渡す HTML を横取りして中身を見る）
    const printed = await pg.evaluate(() => {
      var RealBlob = window.Blob, got = '';
      window.Blob = function (parts, opts) { if (opts && /text\/html/.test(opts.type || '')) got = parts.join(''); return new RealBlob(parts, opts); };
      var ro = window.open; window.open = function () { return null; };
      var ra = window.alert; window.alert = function () {};
      try { printResults(); } finally { window.Blob = RealBlob; window.open = ro; window.alert = ra; }
      return got;
    });
    ok((printed.match(/不戦勝/g) || []).length === 2 && (printed.match(/□/g) || []).length === 2, 'A14b 印刷用の最終結果にも「□ 不戦勝」が 2 か所');
    // 配信用 snapshot → 受け取った側で同じ勝ち数になる
    const same = await pg.evaluate(() => {
      var snap = buildPublicLiveSnapshot(state, {});
      var back = normalizeState(JSON.parse(JSON.stringify(snap.state)));
      return JSON.stringify(back.byes.A) === JSON.stringify(state.byes.A);
    });
    ok(same, 'A15 配信用 snapshot を読み込んだ側でも不戦勝が同じ');
    // 再読み込み
    await pg.reload();
    await pg.waitForFunction(() => typeof state === 'object' && state.results && state.results.A && state.results.A.length === 2);
    const afterReload = await pg.evaluate(() => ({ byes: state.byes.A.slice(), w: getWins('A') }));
    ok(JSON.stringify(afterReload.byes) === JSON.stringify(r2.byes) && afterReload.w[waiter1.id] >= 1, 'A16 再読み込みしても不戦勝が残る');
    // 取り消し（まず「やめる」、次に「取り消す」）
    await pg.click('#tab-tournament');
    await pg.waitForSelector('#cancelbye_A_0', { state: 'attached' });
    await pg.evaluate(() => document.getElementById('cancelbye_A_0').scrollIntoView({ block: 'center' }));
    await pg.click('#cancelbye_A_0');
    await pg.waitForSelector('#app-modal .app-modal-cancel', { state: 'visible' });
    const mtxt = await pg.evaluate(() => document.getElementById('app-modal').innerText);
    ok(mtxt.indexOf(waiter1.name + 'さんの1回戦の不戦勝を取り消します') >= 0 && mtxt.indexOf('元には戻せません') >= 0, 'A17 取り消しの確認に、だれの・何回戦の不戦勝かと「元には戻せません」');
    await pg.click('#app-modal .app-modal-cancel');
    ok(await pg.evaluate((id) => state.byes.A[0] === id, waiter1.id), 'A18 「やめる」では取り消されない');
    await pg.click('#cancelbye_A_0');
    await modalOk(pg);
    await pg.waitForFunction(() => state.byes.A[0] === null);
    const afterCancel = await pg.evaluate((id) => ({ w: getWins('A')[id], btn: !!document.getElementById('cancelbye_A_0'), btn1: !!document.getElementById('cancelbye_A_1'), saved: JSON.parse(localStorage.getItem(STORAGE_KEY)).byes.A }), waiter1.id);
    ok(afterCancel.btn === false && afterCancel.btn1 === true, 'A19 取り消した回戦の行は消え、2回戦の不戦勝の行は残る');
    ok(afterCancel.saved[0] === null && afterCancel.saved[1] === waiter2.id, 'A20 保存された内容も同じ');
    ok(errs.length === 0, 'A21 例外なし' + (errs.length ? '（' + errs[0] + '）' : ''));
    await ctx.close();
  }

  // ================================================================ 4名（偶数）: 何も出ない
  {
    const { ctx, pg, errs } = await open(browser);
    await register(pg, 4, 0);
    await pg.click('#tab-tournament');
    await pg.waitForSelector('#startBtnClass_A', { state: 'visible' });
    await pg.click('#startBtnClass_A');
    await pg.waitForFunction(() => state.pairings.A.length === 2);
    await enterAll(pg, 'A');
    const t1 = await pg.evaluate(() => document.body.innerText);
    ok(t1.indexOf('抜け番') < 0 && t1.indexOf('不戦勝（1勝）') < 0, 'B1 偶数: 確定の前に不戦勝の案内は出ない');
    await pg.click('#submitBtn_A');
    await pg.waitForFunction(() => state.results.A.length === 1);
    const e = await pg.evaluate(() => ({ byes: state.byes.A.slice(), btn: !!document.querySelector('[id^="cancelbye_"]'), sb: buildScoreboardClassTableHtml('A').indexOf('sb-mark-bye') }));
    ok(JSON.stringify(e.byes) === '[null]' && e.btn === false && e.sb < 0, 'B2 偶数: 不戦勝なし・取り消しボタンなし・星取表に印なし');
    ok(errs.length === 0, 'B3 例外なし');
    await ctx.close();
  }

  await browser.close();
  console.log('');
  console.log('BYE-WIN-001 e2e: ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('ERR', e && e.stack || e); process.exit(1); });
