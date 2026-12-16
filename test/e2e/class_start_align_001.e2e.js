#!/usr/bin/env node
// Playwright E2E: CLASS-START-ALIGN-001 対局管理の開始前、横に並ぶクラスの箱で高さがそろう
//   作者指摘 2026-12-16: 偶数のクラス（ボタン＋注記）と奇数のクラス（開始できない理由の案内）で上の段の高さが違い、
//     その下の「このクラスを部分開始」と「○クラス」の見出しが 5px ずれていた。
//   確かめること: 横並びの幅では「部分開始」ボタン・見出し・「未開始」の行の上端がクラス間で一致する／
//     縦並びの幅（スマホ）では余計な余白を足さない／片方を開始したあと・画面の幅を変えたあとも崩れない。
const path = require('path');
const { chromium } = require('playwright');
const TARGET = process.argv[2] || 'file://' + path.resolve(__dirname, '..', '..', 'shogi_v4.html');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const A = ['山田 太郎', '鈴木 一郎', '佐藤 花子', '田中 次郎'], B = ['高橋 三郎', '伊藤 さくら', '渡辺 健', '中村 勇気', '小林 誠'];
const measure = (pg) => pg.evaluate(() => {
  const top = (e) => (e ? Math.round(e.getBoundingClientRect().top * 10) / 10 : null);
  const pane = (c) => document.getElementById('pane-' + c);
  const out = {};
  ['A', 'B'].forEach((c) => { const p = pane(c), slot = p.querySelector('.class-start-slot'), h2 = [...p.querySelectorAll('h2')].filter((h) => h.getBoundingClientRect().height > 0)[0], st = [...p.querySelectorAll('p')].filter((x) => /未開始/.test(x.innerText))[0];
    out[c] = { partial: top(document.getElementById('startBtnPartial_' + c)), h2: top(h2), status: top(st), slotH: slot ? Math.round(slot.getBoundingClientRect().height * 10) / 10 : null, slotMin: slot ? slot.style.minHeight : null, paneTop: top(p) }; });
  return out;
});
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  const open = async (w) => { const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' }); const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(String(e.message)));
    await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url().split('#')[0] === TARGET) ? r.continue() : r.abort());
    await pg.goto(TARGET); await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
    await pg.evaluate(() => { document.getElementById('reg-manual-details').open = true; });
    for (const n of A) { await pg.fill('#inp-name', n); await pg.selectOption('#inp-class', 'A'); await pg.click('#addBtn'); }
    for (const n of B) { await pg.fill('#inp-name', n); await pg.selectOption('#inp-class', 'B'); await pg.click('#addBtn'); }
    await pg.click('#tab-tournament'); await pg.waitForTimeout(200);
    return { ctx, pg, errs }; };

  console.log('【横並び（幅 1000px）: 偶数 4 名の A と、奇数 5 名の B】');
  {
    const { ctx, pg, errs } = await open(1000);
    let m = await measure(pg);
    ok(m.A.paneTop === m.B.paneTop, 'H0 2 つの箱が横に並んでいる（前提）');
    ok(m.A.partial !== null && m.A.partial === m.B.partial, 'H1 「このクラスを部分開始」の上端が一致（A ' + m.A.partial + ' / B ' + m.B.partial + '）');
    ok(m.A.h2 !== null && m.A.h2 === m.B.h2, 'H2 「○クラス」の見出しの上端が一致（A ' + m.A.h2 + ' / B ' + m.B.h2 + '）');
    ok(m.A.status !== null && m.A.status === m.B.status, 'H3 「未開始（参加者 ○ 名）」の上端が一致（A ' + m.A.status + ' / B ' + m.B.status + '）');
    ok(m.A.slotH === m.B.slotH && m.A.slotH > 40, 'H4 「全員で開始」の段の高さが同じ（' + m.A.slotH + 'px）');
    // 画面の幅を変えても測り直す
    await pg.setViewportSize({ width: 820, height: 900 }); await pg.waitForTimeout(250);
    m = await measure(pg);
    ok(m.A.paneTop === m.B.paneTop && m.A.partial === m.B.partial && m.A.h2 === m.B.h2, 'H5 幅を 820px に変えたあともそろっている（部分開始 A ' + m.A.partial + ' / B ' + m.B.partial + '）');
    // 横並びから縦並びへ（端末を回す・窓を狭める）: 足していた高さを外す
    await pg.setViewportSize({ width: 375, height: 900 }); await pg.waitForTimeout(250);
    m = await measure(pg);
    ok(m.A.paneTop !== m.B.paneTop && m.A.slotMin === '' && m.B.slotMin === '', 'H5b 幅を 375px に狭めて縦並びになったら、足していた高さを外す（A「' + m.A.slotMin + '」/ B「' + m.B.slotMin + '」）');
    await pg.setViewportSize({ width: 1000, height: 900 }); await pg.waitForTimeout(250);
    // 参加者を 1 名足して B を偶数にする → どちらも「ボタン＋注記」になり、余計な余白を持たない
    await pg.click('#tab-reg'); await pg.fill('#inp-name', '加藤 実'); await pg.selectOption('#inp-class', 'B'); await pg.click('#addBtn'); await pg.click('#tab-tournament'); await pg.waitForTimeout(250);
    m = await measure(pg);
    const natural = await pg.evaluate(() => { const s = document.querySelector('#pane-A .class-start-slot'); const keep = s.style.minHeight; s.style.minHeight = ''; const h = Math.round(s.getBoundingClientRect().height * 10) / 10; s.style.minHeight = keep; return h; });
    ok(m.A.slotH === m.B.slotH && m.A.slotH === natural, 'H6 両方とも偶数になったら、段の高さは中身どおり（' + m.A.slotH + 'px・余白を足していない）');
    ok(m.A.partial === m.B.partial && m.A.h2 === m.B.h2, 'H7 そのときも「部分開始」と見出しはそろっている');
    // A だけ開始 → B の段に、もう相手のいない余白が残らない
    await pg.click('#startBtnClass_A'); await pg.waitForTimeout(250);
    for (let k = 0; k < 2; k++) { const b = pg.locator('#app-modal button', { hasText: /^(はい|OK|今日の日付に直す)$/ }).first(); if (await b.isVisible()) { await b.click(); await pg.waitForTimeout(150); } }
    const after = await pg.evaluate(() => { const s = document.querySelector('#pane-B .class-start-slot'); const withMin = s.getBoundingClientRect().height; const keep = s.style.minHeight; s.style.minHeight = ''; const nat = s.getBoundingClientRect().height; s.style.minHeight = keep; return { withMin: withMin, nat: nat, aSlot: !!document.querySelector('#pane-A .class-start-slot') }; });
    ok(after.aSlot === false && Math.abs(after.withMin - after.nat) < 0.5, 'H8 A を開始したあと、B の段に余計な余白が残らない（' + after.withMin + ' / 中身 ' + after.nat + '）');
    ok(errs.length === 0, 'H9 ページのエラー 0 件（' + errs.join(' / ') + '）');
    await ctx.close();
  }

  console.log('【縦並び（幅 375px）】');
  {
    const { ctx, pg, errs } = await open(375);
    const m = await measure(pg);
    ok(m.A.paneTop !== m.B.paneTop, 'V0 2 つの箱が縦に並んでいる（前提）');
    ok(m.A.slotMin === '' && m.B.slotMin === '', 'V1 縦に並ぶときは高さを足さない（min-height なし）');
    ok(m.A.partial !== null && m.B.partial !== null && m.B.partial > m.A.partial, 'V2 ボタンは両方とも出ている');
    ok(errs.length === 0, 'V3 ページのエラー 0 件');
    await ctx.close();
  }
  await browser.close();
  console.log('  CLASS-START-ALIGN-001 e2e: ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
