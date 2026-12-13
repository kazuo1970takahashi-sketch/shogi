#!/usr/bin/env node
// Playwright E2E: CLASS-CHANGE-AFTER-RESULT-001（#993）
//   実ブラウザで「名簿から受付 → 対局した人をタップ → ○クラスへ変更」を人間と同じ経路で押し、
//     ・対局に関わった人は、理由のモーダルが出て止まる（人数・組み合わせ・結果は不変）
//     ・そのあと対局管理が例外なく描画され、次の回戦を確定できる
//     ・待機者・開始前の人は従来どおり確認→変更できる
//   を確かめる。fixture は完全架空・ネットワークは遮断。
//
// 使い方: node test/e2e/class_change_after_result_993.e2e.js [html-or-url]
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

// 画面を組み立てる（登録→開始まで）。対象者の id / member_id を返す。
function setup(scenario) {
  __setAppModalTestResolver(function (t) { return t === 'prompt' ? '' : true; });
  function reg(n, c) { document.getElementById('inp-name').value = n; document.getElementById('inp-class').value = c; addPlayer(); }
  var n = (scenario === 'waiting') ? 5 : 6;
  for (var i = 0; i < n; i++) reg('架空 ' + i, 'A');
  saveData();   // 参加者を名簿に反映（「名簿から受付」に並べるため）
  var id;
  if (scenario === 'has_results') {
    startTournamentForClass('A');
    state.pairings.A.forEach(function (m, i) { setWinner('A', i, m.p1); });
    submitRound('A');
    id = state.results.A[0][0].p1;
    // 「結果はあるが、いまの組み合わせには居ない」人を作る（棄権にして 2回戦を組み直す）
    toggleWithdrawn(id, 'A'); state.pairings.A = []; generatePairing('A');
  }
  if (scenario === 'in_pairing') { startTournamentForClass('A'); id = state.pairings.A[0].p1; }
  if (scenario === 'waiting') {
    startClassPartial('A'); onClickAddAllTables('A');
    var inP = {}; state.pairings.A.forEach(function (m) { inP[m.p1] = 1; inP[m.p2] = 1; });
    id = state.players.A.filter(function (p) { return !inP[p.id]; })[0].id;
  }
  if (scenario === 'unstarted') { id = state.players.A[0].id; }
  __setAppModalTestResolver(null);   // ここから先は本物のモーダルを出す
  var p = state.players.A.filter(function (x) { return x.id === id; })[0];
  return { id: id, mid: p.member_id, name: p.name };
}

async function run(browser, scenario) {
  const ctx = await browser.newContext({ viewport: { width: 414, height: 896 } });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push(String(e.message)));
  pg.on('dialog', (d) => d.accept());
  await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url() === TARGET) ? r.continue() : r.abort());
  await pg.goto(TARGET);
  await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof __setAppModalTestResolver === 'function');
  const t = await pg.evaluate(setup, scenario);
  const snap = () => pg.evaluate(() => JSON.stringify({ players: state.players, pairings: state.pairings, results: state.results }));
  const s0 = await snap();
  await pg.click('#tab-reg');
  await pg.click('#ppToggleBtn');
  await pg.click('[data-mid="' + t.mid + '"]');
  await pg.click('.pp-sheet-change');
  await pg.waitForSelector('#app-modal button');
  const modal = await pg.evaluate(() => {
    var m = document.getElementById('app-modal');
    return { text: m.innerText.replace(/\s+/g, ' '), buttons: Array.prototype.map.call(m.querySelectorAll('button'), function (b) { return b.innerText; }) };
  });
  await pg.evaluate(() => { var bs = document.getElementById('app-modal').querySelectorAll('button'); bs[bs.length - 1].click(); });
  await pg.waitForTimeout(300);
  const s1 = await snap();
  const after = await pg.evaluate((id) => ({
    inA: state.players.A.some(function (p) { return p.id === id; }),
    inB: (state.players.B || []).some(function (p) { return p.id === id; }),
    regMsg: document.getElementById('reg-msg').innerText || '',
  }), t.id);
  const close = await pg.$('#ppFullscreenCloseBtn');
  if (close && await close.isVisible()) await close.click();
  await pg.click('#tab-tournament');
  await pg.waitForTimeout(200);
  // 止めたあと、当日の運営が続けられるか: いまの回戦を全部入力して確定する
  const cont = await pg.evaluate(() => {
    __setAppModalTestResolver(function (t) { return t === 'prompt' ? '' : true; });
    var before = state.results.A.length, err = null;
    try {
      renderTournament('A');
      if (state.pairings.A.length) {
        state.pairings.A.forEach(function (m, i) { if (m.p1 && m.p2) setWinner('A', i, m.p1); });
        submitRound('A');
      }
    } catch (e) { err = String(e.message); }
    return { err: err, before: before, after: state.results.A.length, hadPairs: before !== state.results.A.length };
  });
  await ctx.close();
  return { t, modal, unchanged: s0 === s1, after, cont, errs };
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });

  console.log('【A. 勝敗結果がある人（いまの組み合わせには居ない）】');
  let r = await run(browser, 'has_results');
  ok(r.modal.buttons.length === 1 && r.modal.buttons[0] === 'OK', 'A1 出るのは OK だけのモーダル（「変更しますか?」の確認ではない）');
  ok(r.modal.text.indexOf(r.t.name + 'さんには Aクラス で1試合分の勝敗結果があるため、クラスを変更できません。') >= 0, 'A2 理由に 氏名・元クラス・試合数 が入る');
  ok(r.modal.text.indexOf('「大会進行データをリセット」') >= 0, 'A3 次の行動（大会進行データをリセット）が入る');
  ok(r.unchanged, 'A4 参加者・組み合わせ・結果は 1 文字も変わらない');
  ok(r.after.inA && !r.after.inB, 'A5 その人は A に居るまま（B には居ない）');
  ok(r.after.regMsg.indexOf('クラスを変更できません') >= 0, 'A6 受付タブの通知欄（#reg-msg）にも同じ理由が残る');
  ok(r.cont.err === null && r.cont.after === r.cont.before + 1, 'A7 そのあと対局管理が描画でき、次の回戦を確定できる（' + r.cont.before + '→' + r.cont.after + '回戦・例外: ' + r.cont.err + '）');
  ok(r.errs.length === 0, 'A8 ページのエラー 0 件（実際: ' + r.errs.join(' / ') + '）');

  console.log('【B. いまの組み合わせに入っている人】');
  r = await run(browser, 'in_pairing');
  ok(r.modal.buttons.length === 1, 'B1 OK だけのモーダルで止まる');
  ok(r.modal.text.indexOf('現在の組み合わせに入っているため、クラスを変更できません。') >= 0 && r.modal.text.indexOf('その対局の「変更」') >= 0, 'B2 理由と次の行動（対局の「変更」）が入る');
  ok(r.unchanged && r.after.inA && !r.after.inB, 'B3 何も変わらない');
  ok(r.cont.err === null && r.cont.after === r.cont.before + 1 && r.errs.length === 0, 'B4 そのまま 1回戦を確定できる・エラー 0 件');

  console.log('【C. 部分開始の待機者（まだ誰とも当たっていない）】');
  r = await run(browser, 'waiting');
  ok(r.modal.buttons.length === 2 && r.modal.text.indexOf('Bクラス に変更しますか?') >= 0, 'C1 従来どおり「変更しますか?」の確認が出る');
  ok(!r.after.inA && r.after.inB, 'C2 「はい」で B へ移る（従来どおり）');
  ok(r.cont.err === null && r.errs.length === 0, 'C3 対局管理は例外なく描画・確定できる・エラー 0 件');

  console.log('【D. 開始前】');
  r = await run(browser, 'unstarted');
  ok(r.modal.buttons.length === 2 && !r.after.inA && r.after.inB, 'D1 従来どおり確認→変更できる');
  ok(r.errs.length === 0, 'D2 エラー 0 件');

  await browser.close();
  console.log('');
  console.log('  CLASS-CHANGE-AFTER-RESULT-001 e2e (#993): ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail === 0 && pass >= 17 ? 0 : 1);
})().catch((e) => { console.error('ERR', e && e.stack || e); process.exit(1); });
