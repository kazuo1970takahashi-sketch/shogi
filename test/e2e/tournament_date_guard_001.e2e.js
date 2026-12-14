#!/usr/bin/env node
// Playwright E2E: TOURNAMENT-DATE-GUARD-001（開催日の取り違えを防ぐ）
//   利用者の報告（2026-12-14）を、実ブラウザでそのまま再現する:
//     11 日に準備でアプリを開く → 13 日（当日）に開き直す → クラスを開始する
//   確かめること:
//     ・修正前は何も出ずに 11 日のまま開始していた。修正後は開始の直前に知らせる
//     ・「今日の日付に直す」→ 開催日が 13 日になり開始する／「直さない」→ 11 日のまま開始する（どちらも止めない）
//     ・開催日が今日のとき・2 つ目のクラスのときは何も出ない
//     ・「⚙ 大会の設定」の開催日欄と、最終結果タブの開催日欄が、同じ値で互いに追随し、再読込しても残る
//   時刻は Playwright の clock で固定（実時間に依存しない）。fixture は完全架空・ネットワークは遮断。
//
// 使い方: node test/e2e/tournament_date_guard_001.e2e.js [html-or-url]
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

const DAY_PREP = '2026-12-11T20:00:00+09:00';   // 準備で開いた日
const DAY_EVENT = '2026-12-13T09:30:00+09:00';  // 大会当日

async function open(browser, viewport) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 414, height: 896 }, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push(String(e.message)));
  pg.on('dialog', (d) => d.accept());
  await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url() === TARGET) ? r.continue() : r.abort());
  await pg.clock.install({ time: new Date(DAY_PREP) });
  await pg.goto(TARGET);
  await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
  return { ctx, pg, errs };
}
// 準備の日に参加者を入れる（A=4 名、B=2 名）。開催日はアプリが自動で入れる（＝準備の日）。
async function prep(pg, n) {
  await pg.evaluate((n) => {
    function reg(nm, c) { document.getElementById('inp-name').value = nm; document.getElementById('inp-class').value = c; addPlayer(); }
    for (var i = 0; i < n; i++) reg('架空 ' + i + '郎', 'A');
    reg('架空 B1', 'B'); reg('架空 B2', 'B');
  }, n || 4);
}
// 当日に開き直す
async function reopenOn(pg, iso) {
  await pg.clock.setFixedTime(new Date(iso));
  await pg.reload();
  await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
}
const modalInfo = (pg) => pg.evaluate(() => {
  var m = document.getElementById('app-modal');
  if (!m || getComputedStyle(m).display === 'none') return null;
  var box = m.querySelector('.app-modal-box').getBoundingClientRect();
  return { text: m.querySelector('.app-modal-msg').innerText, buttons: Array.prototype.map.call(m.querySelectorAll('button'), function (b) { return b.innerText; }),
    inView: box.top >= 0 && box.bottom <= window.innerHeight };
});
const snap = (pg) => pg.evaluate(() => ({
  date: state.report.date, startedA: isClassStarted('A'), startedB: isClassStarted('B'),
  rep: document.getElementById('rep-date').value, setup: document.getElementById('inp-setup-date').value,
  saved: (JSON.parse(localStorage.getItem('shogi_v4') || '{}').report || {}).date,
}));
async function clickStart(pg, id) {
  await pg.click('#tab-tournament');
  await pg.click('#' + id);
  await pg.waitForTimeout(200);
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });

  console.log('【A. 11 日に準備 → 13 日に開始 →「今日の日付に直す」（全員で開始）】');
  {
    const { ctx, pg, errs } = await open(browser);
    await prep(pg, 4);
    let s = await snap(pg);
    ok(s.date === '2026-12-11', 'A1 準備の日に開くと、開催日は自動で 12/11 になる（従来どおり）');
    await reopenOn(pg, DAY_EVENT);
    s = await snap(pg);
    ok(s.date === '2026-12-11' && s.rep === '2026-12-11', 'A2 当日に開き直しても 12/11 のまま（これが報告された状況）');
    ok(s.setup === '2026-12-11', 'A3 「⚙ 大会の設定」の開催日欄にも 12/11 が出ている');
    await clickStart(pg, 'startBtnClass_A');
    const m = await modalInfo(pg);
    ok(!!m && m.text.indexOf('開催日が 2026年12月11日 になっています（今日は 2026年12月13日）。') === 0, 'A4 開始を押すと、開催日が今日と違うことを知らせる');
    ok(!!m && m.buttons.length === 2 && m.buttons[0] === '直さない' && m.buttons[1] === '今日の日付に直す', 'A5 ボタンは「直さない」「今日の日付に直す」');
    ok(!!m && m.inView, 'A6 お知らせは画面内に収まっている');
    s = await snap(pg);
    ok(s.startedA === false, 'A7 答えるまでは、まだ開始していない');
    await pg.click('#app-modal .app-modal-ok');
    await pg.waitForTimeout(250);
    s = await snap(pg);
    ok(s.date === '2026-12-13' && s.saved === '2026-12-13', 'A8 「今日の日付に直す」→ 開催日が 12/13 になり、保存される');
    ok(s.startedA === true, 'A9 そのまま A クラスが開始される');
    ok(s.rep === '2026-12-13' && s.setup === '2026-12-13', 'A10 2 つの開催日欄とも 12/13 になる');
    ok(await pg.evaluate(() => state.pairings.A.length === 2), 'A11 1 回戦の組み合わせができている（4 名 → 2 卓）');
    // 2 つ目のクラスでは聞かない
    await clickStart(pg, 'startBtnClass_B');
    ok((await modalInfo(pg)) === null && (await snap(pg)).startedB === true, 'A12 2 つ目のクラスの開始では何も出ず、そのまま開始する');
    ok(errs.length === 0, 'A13 ページのエラー 0 件（実際: ' + errs.join(' / ') + '）');
    await ctx.close();
  }

  console.log('【B. 「直さない」（後日まとめて入力する場合）・部分開始】');
  {
    const { ctx, pg, errs } = await open(browser);
    await prep(pg, 5);   // 奇数 → 部分開始を使う
    await reopenOn(pg, DAY_EVENT);
    await clickStart(pg, 'startBtnPartial_A');
    const m = await modalInfo(pg);
    ok(!!m && m.text.indexOf('開催日が 2026年12月11日 になっています') === 0, 'B1 部分開始でも同じお知らせが出る');
    await pg.click('#app-modal .app-modal-cancel');
    await pg.waitForTimeout(250);
    const s = await snap(pg);
    ok(s.date === '2026-12-11' && s.saved === '2026-12-11', 'B2 「直さない」→ 開催日は 12/11 のまま');
    ok(s.startedA === true, 'B3 それでも部分開始は続行される（止めない）');
    await clickStart(pg, 'startBtnClass_B');
    ok((await modalInfo(pg)) === null && (await snap(pg)).startedB === true, 'B4 「直さない」を選んだあと、2 つ目のクラスでは聞かない');
    ok(errs.length === 0, 'B5 ページのエラー 0 件');
    await ctx.close();
  }

  console.log('【C. 開催日が今日のとき】');
  {
    const { ctx, pg, errs } = await open(browser);
    await prep(pg, 4);   // 同じ日に準備して、そのまま開始
    await clickStart(pg, 'startBtnClass_A');
    const s = await snap(pg);
    ok((await modalInfo(pg)) === null, 'C1 開催日が今日なら、何も出ない');
    ok(s.startedA === true && s.date === '2026-12-11', 'C2 そのまま開始する');
    ok(errs.length === 0, 'C3 ページのエラー 0 件');
    await ctx.close();
  }

  console.log('【D. 「⚙ 大会の設定」の開催日欄】');
  {
    const { ctx, pg, errs } = await open(browser, { width: 375, height: 667 });
    await prep(pg, 4);
    const closed = await pg.evaluate(() => { var d = document.getElementById('reg-setup-details'); return { open: d.open, summary: d.querySelector('summary').innerText }; });
    ok(closed.summary.indexOf('⚙ 大会の設定（開催日・種類・クラス・回戦数）') === 0, 'D1 設定の見出しに「開催日」が入っている（閉じていても在りかが分かる）');
    await pg.click('#reg-setup-details > summary');
    const vis = await pg.evaluate(() => {
      var el = document.getElementById('inp-setup-date'), r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      var lab = document.getElementById('setup-date-heading'), note = document.querySelector('.setup-date-note');
      return { h: Math.round(r.height), w: Math.round(r.width), fs: cs.fontSize, visible: r.height > 0 && r.width > 0, label: lab.innerText, labelled: el.getAttribute('aria-labelledby') === 'setup-date-heading', labFs: getComputedStyle(lab).fontSize, noteFs: getComputedStyle(note).fontSize,
        overflow: document.documentElement.scrollWidth > window.innerWidth };
    });
    ok(vis.visible && vis.label === '開催日' && vis.labelled, 'D2 設定を開くと、先頭に「開催日」の欄が見える（見出しと入力欄が結び付いている）');
    ok(vis.h >= 44 && vis.fs === '16px', 'D3 入力欄は高さ 44px 以上（STYLE-GUIDE §10.3）・文字 16px（iOS の自動ズームを起こさない。実測 ' + vis.h + 'px / ' + vis.fs + '）');
    ok(parseFloat(vis.labFs) >= 15 && parseFloat(vis.noteFs) >= 15, 'D4 見出しと補足文は 15px 以上（実測 ' + vis.labFs + ' / ' + vis.noteFs + '）');
    ok(!vis.overflow, 'D5 375px 幅で横にはみ出さない');
    // 設定側で変える → 最終結果タブ側に反映・保存
    await pg.fill('#inp-setup-date', '2026-12-13');
    await pg.dispatchEvent('#inp-setup-date', 'change');
    let s = await snap(pg);
    ok(s.date === '2026-12-13' && s.rep === '2026-12-13' && s.saved === '2026-12-13', 'D6 設定側で変える → 最終結果タブの開催日欄も同じ値になり、保存される');
    // 最終結果タブ側で変える → 設定側に反映
    await pg.click('#tab-result');
    await pg.fill('#rep-date', '2026-12-20');
    await pg.dispatchEvent('#rep-date', 'change');
    s = await snap(pg);
    ok(s.date === '2026-12-20' && s.setup === '2026-12-20', 'D7 最終結果タブ側で変える → 設定側の欄も同じ値になる');
    // 再読込しても残る
    await pg.reload();
    await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
    s = await snap(pg);
    ok(s.date === '2026-12-20' && s.rep === '2026-12-20' && s.setup === '2026-12-20', 'D8 再読込しても 2 つの欄とも同じ値で残る');
    // 開催日を前もって大会の日に合わせておけば、当日は何も出ない
    await pg.clock.setFixedTime(new Date('2026-12-20T09:00:00+09:00'));
    await pg.reload();
    await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
    await clickStart(pg, 'startBtnClass_A');
    ok((await modalInfo(pg)) === null && (await snap(pg)).startedA === true, 'D9 前もって開催日を大会の日に合わせておけば、当日の開始では何も出ない');
    ok(errs.length === 0, 'D10 ページのエラー 0 件（実際: ' + errs.join(' / ') + '）');
    await ctx.close();
  }

  await browser.close();
  console.log('');
  console.log('  TOURNAMENT-DATE-GUARD-001 e2e: ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail === 0 && pass >= 31 ? 0 : 1);
})().catch((e) => { console.error('ERR', e && e.stack || e); process.exit(1); });
