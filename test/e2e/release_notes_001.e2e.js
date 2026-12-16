#!/usr/bin/env node
// Playwright E2E: RELEASE-NOTES-001（版番号・更新のお知らせ・版が上がった直後の 1 回だけのお知らせ）
//   実ブラウザで確かめること:
//     E1 どのタブでも最下部に版番号と「更新のお知らせ」「個人情報の取り扱い」「利用規約」が見える（押せる大きさ）
//     E2 「更新のお知らせ」を押すとモーダルが開き、全部の版が読め、3 通りの閉じ方で閉じる
//     E3 はじめての端末ではお知らせの帯は出ない（＝使い始めの人を驚かせない）
//     E4 前から使っていた端末（記録なし）では帯が出る →「閉じる」で消え、開き直しても出ない
//     E5 1 つ前の版まで見ていた端末では帯が出る →「くわしく見る」でモーダルが開き、帯は消える
//     E6 参加者向けの表示（#scoreboard）では帯を出さず、「見た」とも記録しない
//     E7 幅 375px で横にはみ出さない・文字は 15px 以上・印刷では出ない
//   fixture は完全架空・ネットワークは遮断。
// 使い方: node test/e2e/release_notes_001.e2e.js [html-or-url]
const path = require('path');
const { chromium } = require('playwright');
const arg = process.argv[2];
const TARGET = arg ? (arg.startsWith('http') ? arg : 'file://' + path.resolve(arg)) : 'file://' + path.resolve(__dirname, '..', '..', 'shogi_v4.html');
const EXEC = process.env.PW_CHROME || undefined;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const KEY = 'shogi_release_seen_v1';

async function open(browser, opts) {
  opts = opts || {};
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 375, height: 812 }, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push(String(e.message)));
  await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url().split('#')[0] === TARGET) ? r.continue() : r.abort());
  if (opts.seed) await pg.addInitScript((seed) => { if (!sessionStorage.getItem('__seeded')) { sessionStorage.setItem('__seeded', '1'); Object.keys(seed).forEach((k) => localStorage.setItem(k, seed[k])); } }, opts.seed);
  await pg.goto(TARGET + (opts.hash || ''));
  await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object' && !!document.getElementById('app-footer'));
  return { ctx, pg, errs };
}
const noticeShown = (pg) => pg.evaluate(() => { const e = document.getElementById('release-notice'); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; });
const seen = (pg) => pg.evaluate((k) => localStorage.getItem(k), KEY);

(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });
  try {
    // ---- E1・E2・E3・E7: はじめての端末 ----
    let { ctx, pg, errs } = await open(browser);
    const cur = await pg.evaluate(() => ({ v: RELEASE_NOTES[0].v, label: formatReleaseLabel(RELEASE_NOTES[0]), n: RELEASE_NOTES.length }));
    ok(!(await noticeShown(pg)) && (await seen(pg)) === String(cur.v), 'E3 はじめての端末: お知らせの帯は出ず、いまの版を「見た」と記録する（版 ' + cur.v + '）');
    const tabs = ['tab-reg', 'tab-tournament', 'tab-result', 'tab-master', 'tab-history'];
    let allTabs = true, detail = [];
    for (const t of tabs) {
      await pg.evaluate((t) => { const b = document.getElementById(t); if (b) b.click(); }, t);
      await pg.waitForTimeout(60);
      // いちばん下までスクロールして、4 つの要素がどれも「実際に押せる位置」にあるか（画面下に固定された帯の下に隠れていないか）を見る
      const has = await pg.evaluate((t) => { if (!document.getElementById(t)) return 'no-tab'; window.scrollTo(0, document.documentElement.scrollHeight);
        const ids = ['app-version-label', 'app-footer-notes', 'app-footer-privacy', 'app-footer-terms'];
        const hidden = ids.filter((id) => { const e = document.getElementById(id); if (!e) return true; const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(hit === e || (hit && e.contains(hit))); });
        return hidden.length ? 'hidden:' + hidden.join('+') : 'ok'; }, t);
      if (has !== 'ok') allTabs = false; detail.push(t + '=' + has);
    }
    ok(allTabs, 'E1a どのタブでも、いちばん下までスクロールすれば版番号と 3 つのリンクが隠れずに押せる（' + detail.join(' ') + '）');
    await pg.evaluate(() => document.getElementById('tab-reg').click());
    const foot = await pg.evaluate(() => {
      const q = (id) => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); return { h: Math.round(r.height), w: Math.round(r.width), fs: parseFloat(getComputedStyle(e).fontSize), text: e.textContent, href: e.getAttribute('href'), target: e.getAttribute('target') }; };
      return { label: q('app-version-label'), notes: q('app-footer-notes'), privacy: q('app-footer-privacy'), terms: q('app-footer-terms'), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    ok(foot.label && foot.label.text === cur.label && foot.label.fs >= 15, 'E1b 版の表示は「' + cur.label + '」・文字 ' + (foot.label && foot.label.fs) + 'px');
    ok([foot.notes, foot.privacy, foot.terms].every((x) => x && x.h >= 44 && x.fs >= 15), 'E1c 「更新のお知らせ」「個人情報の取り扱い」「利用規約」は高さ 44px 以上・文字 15px 以上（' + [foot.notes, foot.privacy, foot.terms].map((x) => x && x.h).join(',') + '）');
    ok(foot.privacy.href === 'docs/privacy.html' && foot.terms.href === 'docs/terms.html' && foot.privacy.target === '_blank', 'E1d 規約のリンク先（別タブ）');
    ok(foot.overflow <= 0, 'E7a 幅 375px で横にはみ出さない（はみ出し ' + foot.overflow + 'px）');
    await pg.click('#app-footer-notes');
    const m = await pg.evaluate(() => { const e = document.getElementById('release-notes-modal'); if (!e) return null; const card = e.firstElementChild.getBoundingClientRect(); const small = Array.prototype.filter.call(e.querySelectorAll('*'), (x) => x.children.length === 0 && x.textContent.trim() && parseFloat(getComputedStyle(x).fontSize) < 15).length; return { h4: e.querySelectorAll('h4').length, li: e.querySelectorAll('li').length, cur: (e.textContent.match(/← いまの版/g) || []).length, fits: card.right <= window.innerWidth && card.left >= 0, small: small, x: document.getElementById('release-notes-close-x').getBoundingClientRect().height, focus: document.activeElement && document.activeElement.id }; });
    const total = await pg.evaluate(() => RELEASE_NOTES.reduce((a, r) => a + r.items.length, 0));
    ok(m && m.h4 === cur.n && m.li === total && m.cur === 1, 'E2a モーダルに全部の版（' + cur.n + '）と全部の説明（' + total + ' 行）が出て、「いまの版」は 1 つ');
    ok(m && m.fits && m.small === 0 && m.x >= 44 && m.focus === 'release-notes-close-x', 'E2b モーダルは画面に収まり・文字 15px 以上・「✕ 閉じる」は 44px 以上でフォーカスが移る');
    await pg.click('#release-notes-close-x'); const c1 = !(await pg.$('#release-notes-modal'));
    await pg.click('#app-footer-notes'); await pg.click('#release-notes-close'); const c2 = !(await pg.$('#release-notes-modal'));
    await pg.click('#app-footer-notes'); await pg.mouse.click(5, 5); const c3 = !(await pg.$('#release-notes-modal'));
    await pg.click('#app-footer-notes'); await pg.click('#release-notes-title'); const c4 = !!(await pg.$('#release-notes-modal')); await pg.click('#release-notes-close');
    ok(c1 && c2 && c3 && c4, 'E2c 「✕ 閉じる」「閉じる」背景のタップで閉じ、中身のタップでは閉じない');
    // E2d キーボード: 開いている間は裏の画面に行けない・Esc で閉じる・閉じたら元のボタンへ戻る
    await pg.focus('#app-footer-notes'); await pg.keyboard.press('Enter');
    const k0 = await pg.evaluate(() => ({ open: !!document.getElementById('release-notes-modal'), inert: Array.prototype.filter.call(document.body.children, (e) => e.id !== 'release-notes-modal' && e.tagName !== 'SCRIPT' && e.tagName !== 'STYLE' && !e.hasAttribute('inert')).map((e) => e.id || e.className || e.tagName) }));
    let stayed = true; const seenIds = {};
    for (let i = 0; i < 7; i++) { await pg.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab'); const w = await pg.evaluate(() => { const m = document.getElementById('release-notes-modal'); const a = document.activeElement; return { inside: !!m && m.contains(a), id: a && a.id }; }); if (!w.inside) stayed = false; seenIds[w.id] = 1; }
    ok(k0.open && k0.inert.length === 0 && stayed && seenIds['release-notes-close'] && seenIds['release-notes-close-x'], 'E2d 開いている間、Tab／Shift+Tab は中の 2 つのボタンを行き来するだけで、裏の画面は操作できない（inert でない要素 ' + JSON.stringify(k0.inert) + '）');
    // 裏のタブを Enter で押せないこと（フォーカスを無理に裏へ移そうとしても移らない）
    const behind = await pg.evaluate(() => { const t = document.getElementById('tab-history'); t.focus(); return document.activeElement === t; });
    await pg.keyboard.press('Escape');
    const k1 = await pg.evaluate(() => ({ open: !!document.getElementById('release-notes-modal'), focus: document.activeElement && document.activeElement.id, inertLeft: document.querySelectorAll('body > [inert]').length }));
    ok(!behind && !k1.open && k1.focus === 'app-footer-notes' && k1.inertLeft === 0, 'E2e 裏のボタンにはフォーカスを移せず、Esc で閉じると「更新のお知らせ」のボタンへ戻り、裏の画面は元どおり操作できる（残った inert ' + k1.inertLeft + '）');
    await pg.click('#tab-history'); const usableAfter = await pg.evaluate(() => getComputedStyle(document.getElementById('pane-history')).display !== 'none'); await pg.click('#tab-reg');
    ok(usableAfter, 'E2f 閉じたあと、タブの切り替えがふつうにできる');
    await pg.emulateMedia({ media: 'print' });
    const pr = await pg.evaluate(() => getComputedStyle(document.getElementById('app-footer')).display + '/' + getComputedStyle(document.getElementById('release-notice')).display);
    await pg.emulateMedia({ media: 'screen' });
    ok(pr === 'none/none', 'E7b 印刷には出ない（' + pr + '）');
    ok(errs.length === 0, 'E0 ここまで画面のエラーなし' + (errs.length ? '（' + errs[0] + '）' : ''));
    await ctx.close();

    // ---- E1e: PC 幅でも隠れない ----
    ({ ctx, pg, errs } = await open(browser, { viewport: { width: 1100, height: 760 } }));
    let wide = [];
    for (const t of ['tab-reg', 'tab-tournament', 'tab-result', 'tab-master', 'tab-history']) {
      await pg.evaluate((t) => { const b = document.getElementById(t); if (b) b.click(); }, t); await pg.waitForTimeout(60);
      const h = await pg.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); return ['app-version-label', 'app-footer-notes', 'app-footer-privacy', 'app-footer-terms'].filter((id) => { const e = document.getElementById(id); const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(hit === e || (hit && e.contains(hit))); }).length; });
      wide.push(h);
    }
    ok(wide.every((n) => n === 0), 'E1e 幅 1100px でも、どのタブでも隠れずに押せる（隠れた数 ' + wide.join(',') + '）');
    await ctx.close();

    // ---- E4: 前から使っていた端末（「見た版」の記録なし）----
    ({ ctx, pg, errs } = await open(browser, { seed: { shogi_branch_master: JSON.stringify({ schema_version: 1, members: [] }) } }));
    const n4 = await pg.evaluate(() => { const e = document.getElementById('release-notice'); const btns = Array.prototype.map.call(e.querySelectorAll('button'), (b) => Math.round(b.getBoundingClientRect().height)); return { text: e.textContent, li: e.querySelectorAll('li').length, btns: btns, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, top: e.getBoundingClientRect().top, tabTop: document.querySelector('.tab-bar').getBoundingClientRect().top }; });
    ok((await noticeShown(pg)) && /新しい版になりました/.test(n4.text) && n4.text.indexOf('版 ' + cur.v) >= 0 && (await seen(pg)) === null, 'E4a 前から使っていた端末: 帯が出る（まだ「見た」とは記録しない）');
    ok(n4.li >= 1 && n4.li <= 4 && n4.btns.length === 2 && n4.btns.every((h) => h >= 44) && n4.overflow <= 0 && n4.top < n4.tabTop, 'E4b 帯は 3 行まで・ボタン 2 つは 44px 以上・はみ出しなし・タブの上に出る（行 ' + n4.li + '・ボタン ' + n4.btns.join(',') + '）');
    const usable = await pg.evaluate(() => { document.getElementById('inp-name').value = '架空 太郎'; addPlayer(); return state.players && Object.keys(state.players).reduce((a, k) => a + state.players[k].length, 0); });
    ok(usable === 1, 'E4c 帯が出ていても、そのまま参加者を登録できる（操作は止めない）');
    await pg.click('#release-notice-close');
    ok(!(await noticeShown(pg)) && (await seen(pg)) === String(cur.v), 'E4d 「閉じる」で消え、「見た」と記録する');
    await pg.reload(); await pg.waitForFunction(() => !!document.getElementById('app-version-label'));
    ok(!(await noticeShown(pg)), 'E4e 開き直しても、もう出ない');
    await ctx.close();

    // ---- E5: 1 つ前の版まで見ていた端末 ----
    const seed5 = {}; seed5[KEY] = String(cur.v - 1);
    ({ ctx, pg, errs } = await open(browser, { seed: seed5 }));
    ok(await noticeShown(pg), 'E5a 1 つ前の版まで見ていた端末: 帯が出る');
    await pg.click('#release-notice-more');
    ok(!!(await pg.$('#release-notes-modal')) && !(await noticeShown(pg)) && (await seen(pg)) === String(cur.v), 'E5b 「くわしく見る」でモーダルが開き、帯は消えて「見た」と記録する');
    await ctx.close();
    const seed5b = {}; seed5b[KEY] = String(cur.v);
    ({ ctx, pg, errs } = await open(browser, { seed: seed5b }));
    ok(!(await noticeShown(pg)), 'E5c いまの版を見たあとの端末: 帯は出ない');
    await ctx.close();

    // ---- E6: 参加者向けの表示 ----
    const seed6 = {}; seed6[KEY] = String(cur.v - 1);
    ({ ctx, pg, errs } = await open(browser, { seed: seed6, hash: '#scoreboard' }));
    ok(!(await noticeShown(pg)) && (await seen(pg)) === String(cur.v - 1), 'E6 参加者向けの表示では帯を出さず、「見た」とも記録しない');
    const f6 = await pg.evaluate(() => { const f = document.getElementById('app-footer'); return { html: f.innerHTML.length, links: document.querySelectorAll('#app-footer a, #app-footer button').length }; });
    ok(f6.html === 0 && f6.links === 0, 'E6b 参加者向けの表示では、最下部の版番号・リンクも出さない（押せるものを増やさない）');
    await ctx.close();
    // 幹事の画面から「スマホ星取表」をその場で開いたとき（body.sb-active）も、下に隠れた版番号の行は出さない
    ({ ctx, pg, errs } = await open(browser));
    const sb = await pg.evaluate(() => { document.body.classList.add('sb-active'); const r = getComputedStyle(document.getElementById('app-footer')).display; document.body.classList.remove('sb-active'); return r + '/' + getComputedStyle(document.getElementById('app-footer')).display; });
    ok(/^none\/(?!none)/.test(sb), 'E6c 星取表を重ねて表示している間は最下部の行を隠し、閉じると戻る（' + sb + '）');
    await ctx.close();
    // ---- E9: 最下部の行の 4 項目（版・更新のお知らせ・個人情報の取り扱い・利用規約）の文字の高さがそろう ----
    //   作者指摘 2026-12-16: 「更新のお知らせ」だけ少し下にずれて見えた（ボタンだけ行の高さが違っていた）。
    {
      const o9 = await open(browser, { viewport: { width: 1000, height: 900 } });
      const r9 = await o9.pg.evaluate(() => ['app-version-label', 'app-footer-notes', 'app-footer-privacy', 'app-footer-terms'].map((id) => { const e = document.getElementById(id), g = document.createRange(); g.selectNodeContents(e); const t = g.getBoundingClientRect(), cs = getComputedStyle(e); return { top: t.top, bottom: t.bottom, lh: cs.lineHeight, fs: cs.fontSize }; }));
      const tops = r9.map((x) => x.top), bots = r9.map((x) => x.bottom);
      ok(Math.max.apply(null, tops) - Math.min.apply(null, tops) < 0.25 && Math.max.apply(null, bots) - Math.min.apply(null, bots) < 0.25, 'E9 最下部の 4 項目の文字の上端・下端がそろっている（上端 ' + tops.map((v) => v.toFixed(1)).join(',') + '）');
      ok(new Set(r9.map((x) => x.lh)).size === 1 && new Set(r9.map((x) => x.fs)).size === 1, 'E9b 4 項目の文字の大きさ・行の高さが同じ（' + r9.map((x) => x.fs + '/' + x.lh).join(' ') + '）');
      await o9.ctx.close();
    }

    // ---- E8: 個人情報の取り扱い・利用規約のページ（ファイルで開いたときだけ。URL 指定のときは配信側で確かめる）----
    if (TARGET.startsWith('file://')) {
      const c8 = await browser.newContext({ viewport: { width: 375, height: 812 }, locale: 'ja-JP' });
      const p8 = await c8.newPage();
      for (const f of ['privacy', 'terms']) {
        await p8.goto(TARGET.replace(/[^/]+$/, '') + 'docs/' + f + '.html');
        const r = await p8.evaluate(() => ({ overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, min: Math.min.apply(null, Array.prototype.filter.call(document.querySelectorAll('body *'), (e) => e.children.length === 0 && e.textContent.trim()).map((e) => parseFloat(getComputedStyle(e).fontSize))), h1: (document.querySelector('h1') || {}).textContent, back: !!document.querySelector('a.back[href="../index.html"]'), mail: document.querySelectorAll('a[href^="mailto:"]').length }));
        ok(r.overflow <= 0 && r.min >= 15 && !!r.h1 && r.back && r.mail >= 1, 'E8 docs/' + f + '.html: 幅 375px ではみ出さず・文字 15px 以上・窓口の連絡先と戻るリンクがある（はみ出し ' + r.overflow + 'px・最小 ' + r.min + 'px）');
      }
      await c8.close();
    }
  } finally { await browser.close(); }
  console.log('RELEASE-NOTES-001 e2e: ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
