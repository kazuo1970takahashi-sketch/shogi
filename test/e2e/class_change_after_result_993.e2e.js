#!/usr/bin/env node
// Playwright E2E: CLASS-CHANGE-AFTER-RESULT-001（#993）
//   実ブラウザで「名簿から受付 → 対局した人をタップ → ○クラスへ変更」を人間と同じ経路で押し、
//     ・対局に関わった人は、押したシートの中に理由が出て止まる（人数・組み合わせ・結果は不変）
//       ＝STYLE-GUIDE §3 N5（発生元の画面内スロット・role=alert・danger 面色）。別のダイアログは出さない
//     ・もう 1 つの入口（参加者カードの「⋯ 編集」シート）でも同じ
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

async function run(browser, scenario, via) {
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
  let sheetSel, btnSel;
  if (via === 'pes') {
    // 参加者カードの「⋯ 編集」→ シート
    const row = pg.locator('div').filter({ hasText: t.name }).filter({ has: pg.locator('.player-row-buttons') }).last();
    await row.locator('.player-row-buttons button', { hasText: '編集' }).click();
    sheetSel = '#player-edit-sheet'; btnSel = '.pes-change';
  } else {
    // 「名簿から受付」→ 受付済みの人をタップ → シート
    await pg.click('#ppToggleBtn');
    await pg.click('[data-mid="' + t.mid + '"]');
    sheetSel = '#pp-dense-sheet'; btnSel = '.pp-sheet-change';
  }
  await pg.waitForSelector(sheetSel + ' ' + btnSel);
  const slotBefore = await pg.evaluate((s) => { var e = document.querySelector(s + ' .cls-chg-blocked'); var b = e ? e.querySelector('.cls-chg-blocked-body') : null; return e ? { hidden: e.hidden, shown: getComputedStyle(e).display !== 'none', text: b ? b.textContent : null } : null; }, sheetSel);
  await pg.click(sheetSel + ' ' + btnSel);
  await pg.waitForTimeout(300);
  // 押した直後の画面: シートが残っているか／シート内スロット／アプリ内モーダル
  const view = await pg.evaluate((s) => {
    var sheet = document.querySelector(s), slot = sheet ? sheet.querySelector('.cls-chg-blocked') : null;
    var m = document.getElementById('app-modal');
    var modalShown = !!(m && m.querySelector('button') && getComputedStyle(m).display !== 'none');
    var o = { sheetOpen: !!sheet, modalShown: modalShown, slot: null, modal: null };
    if (slot) {
      var r = slot.getBoundingClientRect(), cs = getComputedStyle(slot);
      var top = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(10, r.height / 2));
      o.slot = { hidden: slot.hidden, text: slot.innerText.replace(/\s+/g, ' '), role: slot.getAttribute('role'),
        inView: r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight, onTop: !!top && slot.contains(top),
        color: cs.color, bg: cs.backgroundColor };
    }
    if (modalShown) o.modal = { text: m.innerText.replace(/\s+/g, ' '), buttons: Array.prototype.map.call(m.querySelectorAll('button'), function (b) { return b.innerText; }) };
    return o;
  }, sheetSel);
  if (view.modalShown) { await pg.evaluate(() => { var bs = document.getElementById('app-modal').querySelectorAll('button'); bs[bs.length - 1].click(); }); await pg.waitForTimeout(300); }
  const s1 = await snap();
  // シートが残っていれば「キャンセル」で閉じられること
  let cancelCloses = null;
  if (view.sheetOpen) {
    await pg.click(sheetSel + ' ' + (via === 'pes' ? '#pes-cancel' : '#pp-sheet-cancel'));
    cancelCloses = await pg.evaluate((s) => !document.querySelector(s), sheetSel);
  }
  const after = await pg.evaluate((id) => ({
    inA: state.players.A.some(function (p) { return p.id === id; }),
    inB: (state.players.B || []).some(function (p) { return p.id === id; }),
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
    return { err: err, before: before, after: state.results.A.length };
  });
  await ctx.close();
  return { t, slotBefore, view, unchanged: s0 === s1, cancelCloses, after, cont, errs };
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });
  const slotText = (r) => (r.view.slot && !r.view.slot.hidden) ? r.view.slot.text : '';

  console.log('【A. 勝敗結果がある人（いまの組み合わせには居ない）・「名簿から受付」のシート】');
  let r = await run(browser, 'has_results', 'pp');
  ok(r.slotBefore && r.slotBefore.hidden === true && r.slotBefore.shown === false && r.slotBefore.text === '', 'A1 シートを開いた時点では、理由の欄は空で非表示（押す前に赤を出さない）');
  ok(r.view.sheetOpen && !r.view.modalShown, 'A2 押すとシートは開いたまま・別のダイアログは出ない（「変更しますか?」も出ない）');
  ok(slotText(r).indexOf('⚠ クラスを変更できません') === 0, 'A3 シートの中に見出し「⚠ クラスを変更できません」が出る');
  ok(slotText(r).indexOf(r.t.name + 'さんには Aクラス で1試合分の勝敗結果があるため、クラスを変更できません。') >= 0, 'A4 理由に 氏名・元クラス・試合数 が入る');
  ok(slotText(r).indexOf('「大会進行データをリセット」') >= 0, 'A5 次の行動（大会進行データをリセット）が入る');
  ok(r.view.slot && r.view.slot.role === 'alert' && r.view.slot.color === 'rgb(165, 14, 14)' && r.view.slot.bg === 'rgb(253, 236, 234)', 'A6 欄は role=alert・danger 面色（#a50e0e / #fdecea）');
  ok(r.view.slot && r.view.slot.inView && r.view.slot.onTop, 'A7 理由は画面内に収まり、ほかの要素に隠れていない（スクロール不要）');
  ok(r.unchanged && r.after.inA && !r.after.inB, 'A8 参加者・組み合わせ・結果は 1 文字も変わらない');
  ok(r.cancelCloses === true, 'A9 「キャンセル」でシートを閉じられる');
  ok(r.cont.err === null && r.cont.after === r.cont.before + 1, 'A10 そのあと対局管理が描画でき、次の回戦を確定できる（' + r.cont.before + '→' + r.cont.after + '回戦・例外: ' + r.cont.err + '）');
  ok(r.errs.length === 0, 'A11 ページのエラー 0 件（実際: ' + r.errs.join(' / ') + '）');

  console.log('【B. いまの組み合わせに入っている人・「名簿から受付」のシート】');
  r = await run(browser, 'in_pairing', 'pp');
  ok(r.view.sheetOpen && !r.view.modalShown, 'B1 シートは開いたまま・別のダイアログは出ない');
  ok(slotText(r).indexOf('現在の組み合わせに入っているため、クラスを変更できません。') >= 0 && slotText(r).indexOf('その対局の「変更」') >= 0, 'B2 理由と次の行動（対局の「変更」）がシートの中に出る');
  ok(r.unchanged && r.after.inA && !r.after.inB, 'B3 何も変わらない');
  ok(r.cont.err === null && r.cont.after === r.cont.before + 1 && r.errs.length === 0, 'B4 そのまま 1回戦を確定できる・エラー 0 件');

  console.log('【E. 参加者カードの「⋯ 編集」シート（もう 1 つの入口）】');
  r = await run(browser, 'has_results', 'pes');
  ok(r.slotBefore && r.slotBefore.hidden === true && r.slotBefore.shown === false, 'E1 シートを開いた時点では理由の欄は非表示');
  ok(r.view.sheetOpen && !r.view.modalShown, 'E2 押すとシートは開いたまま・別のダイアログは出ない');
  ok(slotText(r).indexOf('⚠ クラスを変更できません') === 0 && slotText(r).indexOf('1試合分の勝敗結果') >= 0, 'E3 シートの中に見出しと理由が出る');
  ok(r.view.slot && r.view.slot.inView && r.view.slot.onTop, 'E4 理由は画面内に収まり、隠れていない');
  ok(r.unchanged && r.after.inA && !r.after.inB && r.errs.length === 0, 'E5 何も変わらない・エラー 0 件');
  r = await run(browser, 'in_pairing', 'pes');
  ok(r.view.sheetOpen && !r.view.modalShown && slotText(r).indexOf('現在の組み合わせに入っている') >= 0 && r.unchanged, 'E6 組み合わせに居る人も同じくシートの中で止まる');

  console.log('【C. 部分開始の待機者（まだ誰とも当たっていない）】');
  r = await run(browser, 'waiting', 'pp');
  ok(!r.view.sheetOpen && r.view.modalShown && r.view.modal.buttons.length === 2 && r.view.modal.text.indexOf('Bクラス に変更しますか?') >= 0, 'C1 従来どおりシートが閉じて「変更しますか?」の確認が出る');
  ok(!r.after.inA && r.after.inB, 'C2 「はい」で B へ移る（従来どおり）');
  ok(r.cont.err === null && r.errs.length === 0, 'C3 対局管理は例外なく描画・確定できる・エラー 0 件');

  console.log('【D. 開始前】');
  r = await run(browser, 'unstarted', 'pp');
  ok(!r.view.sheetOpen && r.view.modalShown && !r.after.inA && r.after.inB, 'D1 従来どおり確認→変更できる（名簿から受付）');
  r = await run(browser, 'unstarted', 'pes');
  ok(!r.view.sheetOpen && r.view.modalShown && !r.after.inA && r.after.inB, 'D2 従来どおり確認→変更できる（⋯ 編集）');
  ok(r.errs.length === 0, 'D3 エラー 0 件');

  await browser.close();
  console.log('');
  console.log('  CLASS-CHANGE-AFTER-RESULT-001 e2e (#993): ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail === 0 && pass >= 27 ? 0 : 1);
})().catch((e) => { console.error('ERR', e && e.stack || e); process.exit(1); });
