#!/usr/bin/env node
// Playwright E2E: RESULT-CARD-OPP-NAME-001 スマホ幅の最終結果カード: 対戦相手のマスの名前
//   確かめること（幅 375px・320px）: ふりがなが無い／番号・姓・名が 1 行ずつで姓の途中で折れない／マスからはみ出して切れない／
//     長い氏名（空白なし・片仮名の長い名）も切れない／カード上部の本人の名前にはふりがなが残る。
//   パソコン用の表（幅 1000・820・720px）: 対戦相手のマスは同じ出し方／本人の名前の列はふりがな付きのまま折れない／横にはみ出さない。
const path = require('path');
const { chromium } = require('playwright');
const TARGET = process.argv[2] || 'file://' + path.resolve(__dirname, '..', '..', 'shogi_v4.html');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const PLAYERS = [['長谷川 勇気', 'はせがわ ゆうき'], ['伊藤 さくら', 'いとう さくら'], ['渡辺 健', 'わたなべ けん'], ['勅使河原 龍之介', 'てしがわら りゅうのすけ'], ['アレクサンドル', 'あれくさんどる'], ['林 一', 'はやし はじめ']];
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  const run = async (W, label) => {
    const ctx = await browser.newContext({ viewport: { width: W, height: 900 }, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(String(e.message)));
    await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url().split('#')[0] === TARGET) ? r.continue() : r.abort());
    await pg.addInitScript(() => { let x = 7; Math.random = function () { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; }; });
    await pg.goto(TARGET); await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
    await pg.evaluate(() => { document.getElementById('reg-manual-details').open = true; });
    for (const p of PLAYERS) { await pg.fill('#inp-name', p[0]); await pg.fill('#inp-yomi', p[1]); await pg.selectOption('#inp-class', 'A'); await pg.click('#addBtn'); }
    await pg.click('#tab-tournament'); await pg.waitForTimeout(150); await pg.click('#startBtnClass_A'); await pg.waitForTimeout(200);
    const yes = async () => { for (let k = 0; k < 3; k++) { const b = pg.locator('#app-modal button', { hasText: /^(はい|OK|今日の日付に直す)$/ }).first(); if (await b.isVisible()) { await b.click(); await pg.waitForTimeout(120); } else break; } };
    await yes();
    for (let r = 0; r < 4; r++) { await pg.evaluate(() => { const bs = [...document.querySelectorAll('.winner-btn')]; for (let i = 0; i + 1 < bs.length; i += 2) { if (!bs[i].classList.contains('selected') && !bs[i + 1].classList.contains('selected')) bs[i].click(); } }); await pg.waitForTimeout(120); await pg.click('#submitBtn_A'); await pg.waitForTimeout(200); await yes(); if (await pg.locator('#backup-nudge').isVisible()) await pg.click('#backup-nudge-later'); }
    await pg.click('#tab-result'); await pg.waitForTimeout(250);
    const m = await pg.evaluate(() => {
      const nos = [...document.querySelectorAll('#result-list .rc-opp-no')].filter((e) => e.getBoundingClientRect().width > 0);
      const cells = nos.map((no) => { const box = no.parentNode, cell = box.parentNode; const parts = [...box.querySelectorAll('.rc-opp-part')];
        const rects = [no].concat(parts).map((e) => e.getBoundingClientRect()); const cr = cell.getBoundingClientRect();
        const lineH = parseFloat(getComputedStyle(box).lineHeight);
        return { text: [no].concat(parts).map((e) => e.textContent), ruby: box.querySelectorAll('ruby,rt').length, stacked: rects.every((r, i) => i === 0 || r.top >= rects[i - 1].bottom - 0.5),
          inside: rects.every((r) => r.left >= cr.left - 0.5 && r.right <= cr.right + 0.5), clipped: cell.scrollWidth > cell.clientWidth + 1 || cell.scrollHeight > cell.clientHeight + 1,
          lines: parts.map((e) => Math.round(e.getBoundingClientRect().height / lineH)) }; });
      const heads = [...document.querySelectorAll('#result-list ruby')].filter((e) => e.getBoundingClientRect().width > 0).length;
      return { cells, heads, over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    ok(m.cells.length === 24, label + ' 1 対戦相手のマスが 24 個（6 名 × 4 回戦）: ' + m.cells.length);
    ok(m.cells.every((c) => c.ruby === 0), label + ' 2 対戦相手のマスに、ふりがなが無い');
    ok(m.cells.every((c) => c.stacked), label + ' 3 番号・姓・名が上から 1 行ずつ並ぶ（横に並んだり重なったりしない）');
    ok(m.cells.every((c) => c.inside && !c.clipped), label + ' 4 どのマスも、文字がマスからはみ出して切れていない');
    const h = m.cells.filter((c) => c.text[1] === '長谷川')[0], t = m.cells.filter((c) => c.text[1] === '勅使河原')[0], a = m.cells.filter((c) => /^アレクサンドル/.test(c.text[1]))[0];
    ok(!!h && h.text.length === 3 && /^勇気\(\d\)$/.test(h.text[2]) && h.lines[0] === 1, label + ' 5 「長谷川 勇気」は 長谷川／勇気(n) の 2 行（姓の途中で折れない）: ' + JSON.stringify(h && h.text) + ' 行数 ' + JSON.stringify(h && h.lines));
    ok(!!t && t.text.length === 3 && /^龍之介\(\d\)$/.test(t.text[2]), label + ' 6 4 文字の姓「勅使河原」も 1 つの行のまとまり: ' + JSON.stringify(t && t.text));
    ok(!!a && a.text.length === 2 && a.lines[0] >= 2, label + ' 7 空白の無い長い氏名「アレクサンドル」は、切らずにマスの中で折り返す（' + (a && a.lines[0]) + ' 行）');
    ok(m.heads === 6, label + ' 8 カード上部の本人の名前には、ふりがなが残っている（' + m.heads + ' 個）');
    ok(m.over <= 0 && errs.length === 0, label + ' 9 横にはみ出さない・ページのエラー 0 件');
    if (W === 375) await pg.screenshot({ path: '/tmp/result_375_fixed.png', clip: { x: 0, y: 0, width: 375, height: 900 } });
    await ctx.close();
  };
  console.log('【幅 375px】'); await run(375, 'S');
  console.log('【幅 320px（小さいスマホ）】'); await run(320, 'XS');
  // パソコン用の表（幅 700px 以上）: 対戦相手のマスはスマホと同じ出し方。本人の名前の列は、ふりがな付きのまま折り返さない。
  for (const W of [1000, 820, 720]) {
    console.log('【幅 ' + W + 'px（パソコン用の表）】');
    const ctx = await browser.newContext({ viewport: { width: W, height: 900 }, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' }); const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(String(e.message)));
    await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url().split('#')[0] === TARGET) ? r.continue() : r.abort());
    await pg.addInitScript(() => { let x = 7; Math.random = function () { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; }; });
    await pg.goto(TARGET); await pg.waitForFunction(() => typeof addPlayer === 'function');
    await pg.evaluate(() => { document.getElementById('reg-manual-details').open = true; });
    for (const p of PLAYERS) { await pg.fill('#inp-name', p[0]); await pg.fill('#inp-yomi', p[1]); await pg.selectOption('#inp-class', 'A'); await pg.click('#addBtn'); }
    await pg.click('#tab-tournament'); await pg.waitForTimeout(150); await pg.click('#startBtnClass_A'); await pg.waitForTimeout(200);
    const yes = async () => { for (let k = 0; k < 3; k++) { const b = pg.locator('#app-modal button', { hasText: /^(はい|OK|今日の日付に直す)$/ }).first(); if (await b.isVisible()) { await b.click(); await pg.waitForTimeout(120); } else break; } };
    await yes();
    for (let r = 0; r < 4; r++) { await pg.evaluate(() => { const bs = [...document.querySelectorAll('.winner-btn')]; for (let i = 0; i + 1 < bs.length; i += 2) { if (!bs[i].classList.contains('selected') && !bs[i + 1].classList.contains('selected')) bs[i].click(); } }); await pg.waitForTimeout(120); await pg.click('#submitBtn_A'); await pg.waitForTimeout(200); await yes(); if (await pg.locator('#backup-nudge').isVisible()) await pg.click('#backup-nudge-later'); }
    await pg.click('#tab-result'); await pg.waitForTimeout(250);
    const d = await pg.evaluate(() => {
      const V = (e) => e.getBoundingClientRect().width > 0;
      const rubies = [...document.querySelectorAll('#result-list td ruby')].filter(V);
      const lines = (rb) => { const n = [...rb.childNodes].filter((x) => x.nodeType === 3 && x.textContent.trim())[0]; const g = document.createRange(); g.selectNodeContents(n); const t = {}; [...g.getClientRects()].forEach((r) => { if (r.width > 1) t[Math.round(r.top)] = 1; }); return Object.keys(t).length; };
      const opp = [...document.querySelectorAll('#result-list td .rc-opp-no')].filter(V);
      const cells = opp.map((no) => { const box = no.parentNode, td = box.closest('td'); const parts = [...box.querySelectorAll('.rc-opp-part')]; const rs = [no].concat(parts).map((e) => e.getBoundingClientRect()), tr = td.getBoundingClientRect();
        return { text: [no].concat(parts).map((e) => e.textContent), ruby: td.querySelectorAll('ruby').length, stacked: rs.every((r, i) => i === 0 || r.top >= rs[i - 1].bottom - 0.5), inside: rs.every((r) => r.left >= tr.left - 0.5 && r.right <= tr.right + 0.5) }; });
      const table = document.querySelector('#result-list table'), wrap = table.parentNode, wr = wrap.getBoundingClientRect(), tb = table.getBoundingClientRect();
      return { nameRubies: rubies.length, wrapped: rubies.filter((rb) => lines(rb) > 1).map((rb) => rb.textContent.slice(0, 8)), cells, tableOver: Math.round(tb.right - wr.right), wrapScroll: /(auto|scroll)/.test(getComputedStyle(wrap).overflowX), pageOver: document.documentElement.scrollWidth - document.documentElement.clientWidth, mobileShown: [...document.querySelectorAll('#result-list .rc-opp-no')].filter(V).length - opp.length };
    });
    ok(d.cells.length === 24 && d.mobileShown === 0, 'D' + W + '-1 表の対戦相手のマスが 24 個（スマホ用のカードは出ていない）: ' + d.cells.length);
    ok(d.cells.every((c) => c.ruby === 0 && c.stacked && c.inside), 'D' + W + '-2 対戦相手のマス: ふりがななし・番号／姓／名が 1 行ずつ・マスに収まる');
    const t = d.cells.filter((c) => c.text[1] === '勅使河原')[0];
    ok(!!t && /^龍之介\(\d\)$/.test(t.text[2]), 'D' + W + '-3 「勅使河原 龍之介」は 勅使河原／龍之介(n)（姓や名の途中で折れない）: ' + JSON.stringify(t && t.text));
    ok(d.nameRubies === 6 && d.wrapped.length === 0, 'D' + W + '-4 本人の名前の列: 6 名ともふりがな付きで、1 行のまま（折れた名前: ' + JSON.stringify(d.wrapped) + '）');
    ok(d.pageOver <= 0 && (d.tableOver <= 1 || d.wrapScroll) && errs.length === 0, 'D' + W + '-5 ページが横にはみ出さない（表のはみ出し ' + d.tableOver + 'px' + (d.wrapScroll ? '・表の枠の中で横に送れる' : '') + '）・エラー 0 件');
    if (W === 1000) await pg.locator('#result-list table').first().screenshot({ path: '/tmp/result_pc_fixed.png' });
    await ctx.close();
  }
  await browser.close();
  console.log('  RESULT-CARD-OPP-NAME-001 e2e: ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
