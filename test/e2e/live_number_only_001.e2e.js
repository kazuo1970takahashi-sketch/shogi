#!/usr/bin/env node
// Playwright E2E: LIVE-NUMBER-ONLY-001（作者裁定 2026-12-17）
//   実ブラウザで確かめること:
//     (1) 表示名の選択欄は、開いた直後「番号のみ」
//     (2) 「番号のみ」で送る中身に、名前の文字が入らない（実際の送信経路 livePublishNow が渡す payload を捕まえる）
//     (3) QR の下にお知らせの文が出る。「🖨 掲示用の紙を印刷」で QR・文・アドレスの入った紙が開く
//     (4) 配信開始の確認文が、表示名ごとに違う（名前を出すときだけ「了解が要ります」）
//     (5) 参加者側の星取表は「N番」で表示され、番号で探せる
//   Supabase は使わない（_liveClient を差し替える）。架空の名前のみ。
// 使い方: node test/e2e/live_number_only_001.e2e.js   終了コード 0=全PASS / 1=失敗
const path = require('path');
const { chromium } = require('playwright');
const arg = process.argv[2];
const TARGET = arg ? (arg.startsWith('http') ? arg : 'file://' + path.resolve(arg)) : 'file://' + path.resolve(__dirname, '..', '..', 'shogi_v4.html');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const SETUP = () => {
  state.classes = [{ id:'A', name:'Aクラス', started:true }];
  state.players = { A:[['架空 太郎','かくう たろう'],['試験 次郎','しけん じろう'],['見本 三郎','みほん さぶろう'],['仮名 四郎','かめい しろう']].map((n,i) => ({ id:'p'+(i+1), name:n[0], yomi:n[1], entry_no:i+1, member:'member', grade:'ippan', cls:'A' })) };
  state.results = { A:[[{p1:'p1',p2:'p2',winner:'p1'},{p1:'p3',p2:'p4',winner:'p3'}]] };
  state.pairings = { A:[{p1:'p1',p2:'p3'},{p1:'p2',p2:'p4'}] };
  state.rounds = 4; showTab('result'); renderResults();
};
(async () => {
  console.log('E2E target:', TARGET);
  const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(TARGET); await page.waitForTimeout(300);
  await page.evaluate(SETUP);

  console.log('【1. 既定】');
  ok(await page.evaluate(() => document.getElementById('liveDisplayMode').value) === 'no', 'A1 表示名の選択欄は、開いた直後「番号のみ」');
  ok(await page.evaluate(() => document.getElementById('liveDisplayMode').selectedOptions[0].textContent) === '番号のみ（おすすめ・名前は出ません）', 'A2 選ばれている項目の文言');

  console.log('【2. 確認文】');
  const confirmText = async (mode) => page.evaluate(async (m) => {
    document.getElementById('liveDisplayMode').value = m;
    const p = liveStartBroadcastUI(function(){});
    await new Promise((r) => setTimeout(r, 150));
    const md = document.getElementById('app-modal');
    const t = (md && md.querySelector('.app-modal-msg')) ? md.querySelector('.app-modal-msg').innerText : '';
    const btns = md ? Array.from(md.querySelectorAll('button')) : [];
    const cancel = btns.find((b) => /キャンセル|いいえ/.test(b.innerText)) || btns[0];
    if (cancel) cancel.click();
    await p.catch(() => {});
    return t;
  }, mode);
  const cNo = await confirmText('no'), cGiven = await confirmText('given+no'), cFull = await confirmText('full');
  ok(/参加者の番号と成績を、インターネットで配信します。お名前は出ません。/.test(cNo) && !/了解が要ります/.test(cNo), 'B1 番号のみ: 「お名前は出ません」。了解の文は出ない');
  ok(/お名前（姓＋番号）/.test(cGiven) && /了解が要ります/.test(cGiven), 'B2 姓＋番号: 「了解が要ります」が出る');
  ok(/お名前（フルネーム）/.test(cFull) && /了解が得られない方がいるときは、「番号のみ」を選んでください。/.test(cFull), 'B3 フルネーム: 得られなければ番号のみ、と出る');
  ok(await page.evaluate(() => liveIsActive()) === false, 'B4 キャンセルしたので配信は始まっていない');

  console.log('【3. 送る中身（実際の送信経路）】');
  const sent = await page.evaluate(async () => {
    const calls = [];
    document.getElementById('liveDisplayMode').value = 'no';
    _liveDisplayMode = liveNormalizeMode(document.getElementById('liveDisplayMode').value);
    _liveSlug = 'live-demoDEMOdemo0123456789abcdef01';
    _liveClient = { rpc: function (name, args) { calls.push({ name: name, args: args }); return Promise.resolve({ data: 1, error: null }); } };
    await livePublishNow();
    return calls;
  });
  const pub = sent.find((c) => c.name === 'publish_live_snapshot');
  const wire = JSON.stringify(pub ? pub.args : {});
  ok(!!pub, 'C1 送信（publish_live_snapshot）が呼ばれた');
  ok(['架空','太郎','試験','次郎','見本','三郎','仮名','四郎','かくう','しけん','みほん','かめい'].every((w) => wire.indexOf(w) === -1), 'C2 送る中身に、氏名・ふりがなの文字が入っていない');
  ok(/"name":"1番"/.test(wire) && /"name":"4番"/.test(wire) && /"winner":"p1"/.test(wire), 'C3 番号と勝敗は入っている');
  ok(!/member|grade|yomi/.test(wire), 'C4 会員区分・会費区分・ふりがなの欄も無い');

  console.log('【4. お知らせの文と掲示用の紙】');
  await page.evaluate(() => { liveShowQr(_liveSlug); liveRefreshToggleUI(); document.getElementById('liveQrBox').open = true; });
  const notice = await page.evaluate(() => { const e = document.getElementById('liveQrNotice'); const r = e.getBoundingClientRect(); return { t: e.textContent, w: r.width, h: r.height, fs: parseFloat(getComputedStyle(e).fontSize) }; });
  ok(/番号だけでインターネットに配信しています。お名前は出ません。/.test(notice.t) && notice.h > 0 && notice.fs >= 15, 'D1 QR の下に、お知らせの文が見えている（15px 以上）');
  const btn = await page.evaluate(() => { const b = document.getElementById('liveQrPrintBtn'); const r = b.getBoundingClientRect(); return { t: b.textContent, h: Math.round(r.height), vis: r.width > 0 }; });
  ok(btn.vis && btn.t === '🖨 掲示用の紙を印刷' && btn.h >= 44, 'D2 「🖨 掲示用の紙を印刷」が見えていて、押しやすい大きさ（' + btn.h + 'px）');
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(over <= 0, 'D3 スマホ幅でページが横にはみ出さない（' + over + 'px）');
  await page.evaluate(() => { window.__opened = null; const o = window.open; window.open = function (u) { window.__opened = u; return { focus: function () {} }; }; });
  //   QR の欄が落ち着くのを待つ（QR の部品の読み込みは非同期。読み込みの成否が、このあと欄を書き換える操作と前後しないようにする）
  await page.waitForFunction(() => { const q = document.getElementById('liveQr'); return !!q && (q.querySelector('svg') || (q.textContent || '').trim() !== ''); }, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(200);
  //   QR がまだ出来ていない（欄が空）→ 紙を開かず、待つよう出す
  await page.evaluate(() => { document.getElementById('liveQr').innerHTML = ''; });
  await page.click('#liveQrPrintBtn');
  const waitQ = await page.evaluate(() => ({ opened: window.__opened, st: document.getElementById('liveStatus').textContent }));
  ok(waitQ.opened === null && /QRを準備しています。数秒待ってから/.test(waitQ.st), 'D3b QR の準備中は、QR の無い紙を開かず、待つよう出す');
  //   QR を作れなかった（欄に断り書き）→ アドレスだけの紙になると伝えてから開く
  await page.evaluate(() => { document.getElementById('liveQr').textContent = '（QRを生成できませんでした。上のURLを掲示してください）'; });
  await page.click('#liveQrPrintBtn');
  const failQ = await page.evaluate(async () => { const st = document.getElementById('liveStatus').textContent; const t = window.__opened ? await (await fetch(window.__opened)).text() : ''; window.__opened = null; return { st, t }; });
  ok(/QRコードを作れませんでした。下のアドレスを/.test(failQ.t) && /live=live-demoDEMOdemo0123456789abcdef01/.test(failQ.t) && /アドレスだけの紙を開きました/.test(failQ.st), 'D3c QR を作れなかったときは、アドレスだけの紙になり、そのことを紙と画面の両方に出す');
  const look = await page.evaluate(() => { const n = getComputedStyle(document.getElementById('liveQrNotice')), b = document.getElementById('liveQrPrintBtn'); return { nbg: n.backgroundColor, nbd: n.borderTopColor, ncol: n.color, bstyle: b.getAttribute('style') || '' }; });
  ok(look.nbg === 'rgb(238, 242, 247)' && look.nbd === 'rgb(204, 204, 204)' && look.ncol === 'rgb(68, 68, 68)' && !/color|background|border/.test(look.bstyle), 'D3d お知らせの枠は規約の info の色（#eef2f7 / #ccc / #444）。印刷ボタンに色の直書きが無い');
  await page.evaluate(() => { document.getElementById('liveQr').innerHTML = '<svg id="fakeqr" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>'; });
  await page.click('#liveQrPrintBtn');
  const sheet = await page.evaluate(async () => { if (!window.__opened) return ''; const r = await fetch(window.__opened); return await r.text(); });
  ok(/id="fakeqr"/.test(sheet) && /番号だけでインターネットに配信しています。お名前は出ません。/.test(sheet) && /live=live-demoDEMOdemo0123456789abcdef01/.test(sheet), 'D4 掲示用の紙に、QR・お知らせの文・アドレスが入っている');
  ok(!/架空|太郎|試験/.test(sheet), 'D5 掲示用の紙に、参加者の名前は入っていない');
  await page.evaluate(() => { _liveClient = null; _liveSlug = ''; });
  const stoppedMsg = await page.evaluate(() => { window.__opened = null; livePrintNoticeSheet(); return { opened: window.__opened, st: document.getElementById('liveStatus').textContent }; });
  ok(stoppedMsg.opened === null && /配信を開始してから印刷してください/.test(stoppedMsg.st), 'D6 配信していないときは紙を開かず、理由を出す');

  console.log('【5. 参加者側の見え方（実際の ?live= の画面・番号で探す）】');
  //   配信の中身（番号のみ）を、実際に配信で使う受け口（sbSetLiveEnvelope）へ渡す。運営の画面のデータを書き換えて代用しない。
  const SLUG5 = 'live-demoDEMOdemo0123456789abcdef01';
  const payload = await page.evaluate(() => { save(); return buildPublicLiveSnapshot(state, { display_mode: 'no' }); });
  const liveView = async (label, c) => {
    const pg = await c.newPage(); const e2 = []; pg.on('pageerror', (e) => e2.push(String(e)));
    await pg.goto(TARGET + '?live=' + SLUG5 + '#scoreboard'); await pg.waitForTimeout(400);
    const localNames = await pg.evaluate(() => JSON.stringify(state.players || {}));
    await pg.evaluate((a) => { sbSetLiveEnvelope({ slug: a.slug, version: 1, updated_at: new Date().toISOString(), payload: a.payload }); renderScoreboard(); }, { slug: SLUG5, payload });
    await pg.waitForTimeout(300);
    const body = await pg.evaluate(() => document.getElementById('scoreboard-view').innerText);
    await pg.fill('#sb-search-input', '1'); await pg.waitForTimeout(200);
    const cand = await pg.evaluate(() => { const b = document.getElementById('sb-fres'); return { text: b.innerText, n: b.querySelectorAll('[data-sbpick]').length }; });
    const pick = await pg.$('#sb-fres [data-sbpick]'); if (pick) await pick.click(); await pg.waitForTimeout(250);
    const focused = await pg.evaluate(() => document.getElementById('scoreboard-view').innerText);
    await pg.close();
    return { label, localHasNames: /架空/.test(localNames), body, cand, focused, errs: e2 };
  };
  // (a) 運営のデータが残っている端末（この検査のブラウザ。save() 済み）
  const a = await liveView('運営のデータあり', ctx);
  ok(a.localHasNames, 'E0 前提: この端末には運営のデータ（氏名）が残っている');
  ok(/1番/.test(a.body) && /4番/.test(a.body) && !/架空|太郎|試験|見本|仮名/.test(a.body), 'E1 [運営のデータあり] 星取表は「N番」で出て、名前は出ない');
  ok(a.cand.n >= 1 && /1番/.test(a.cand.text) && !/架空|太郎|試験|見本|仮名/.test(a.cand.text), 'E2 [運営のデータあり] 番号で探した候補にも、手元の氏名は出ない（候補 ' + a.cand.n + ' 件）');
  ok(/1番/.test(a.focused) && !/架空|太郎|試験|見本|仮名/.test(a.focused), 'E3 [運営のデータあり] 候補を選んだあとの画面にも、名前は出ない');
  // (b) 参加者の端末（何も入っていないブラウザ）
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const b2 = await liveView('空の端末', ctx2);
  ok(!b2.localHasNames, 'E4 前提: 参加者の端末には運営のデータが無い');
  ok(/1番/.test(b2.body) && /4番/.test(b2.body), 'E5 [参加者の端末] 星取表が「N番」で出る');
  ok(b2.cand.n >= 1 && /1番/.test(b2.cand.text), 'E6 [参加者の端末] 番号で探すと候補が出る（以前は、参加者の端末では候補が出なかった。候補 ' + b2.cand.n + ' 件）');
  ok(/1番/.test(b2.focused), 'E7 [参加者の端末] 候補を選ぶと、その人の成績が出る');
  ok(a.errs.length === 0 && b2.errs.length === 0, 'E8 参加者側の画面でページのエラーが無い');
  await ctx2.close();

  ok(errs.length === 0, 'Z ページのエラーが無い' + (errs.length ? '（' + errs[0] + '）' : ''));
  await browser.close();
  console.log('LIVE-NUMBER-ONLY-001 E2E: PASS=' + pass + ' FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})();
