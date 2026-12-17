#!/usr/bin/env node
// Playwright E2E: LIVE-RESUME-001（Codex #1019 9巡目・作者承認 2026-12-17）
//   配信中にアプリを閉じて開き直しても、配信を止められる。
//   実ブラウザで、本当にページを開き直して確かめる（控えは localStorage）。
//   Supabase は使わない（loadCloudDeps・createClient・公開の読み取りを差し替える）。架空の名前のみ。
// 使い方: node test/e2e/live_resume_001.e2e.js   終了コード 0=全PASS / 1=失敗
const path = require('path');
const { chromium } = require('playwright');
const arg = process.argv[2];
const TARGET = arg ? (arg.startsWith('http') ? arg : 'file://' + path.resolve(arg)) : 'file://' + path.resolve(__dirname, '..', '..', 'shogi_v4.html');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const SLUG = 'live-demoDEMOdemo0123456789abcdef01';
// 差し替え: opts = { session:true|false, pub:true|false|null, stopError:false|true, offline:false|true }
const STUB = (opts) => {
  window.__calls = [];
  window.__opts = opts;
  loadCloudDeps = function () { return Promise.resolve(window.__opts.offline ? { offline: true } : { offline: false, cfg: true, sb: true }); };
  window.SHOGI_CLOUD_CONFIG = { url: 'https://example.test', publishableKey: 'k' };
  window.supabase = { createClient: function () { return {
    auth: { getSession: function () { return Promise.resolve({ data: { session: window.__opts.session ? { user: { id: 'u' } } : null } }); } },
    rpc: function (name, args) {
      window.__calls.push({ name: name, args: args });
      if (name === 'start_live_session') return Promise.resolve({ data: window.__opts.newSlug || 'live-demoDEMOdemo0123456789abcdef01', error: null });
      if (name === 'stop_live_session') return Promise.resolve(window.__opts.stopError ? { data: null, error: { message: '通信エラー（テスト）' } } : { data: true, error: null });
      return Promise.resolve({ data: 1, error: null });
    } }; } };
  loadLivePublicConfig = function () { return Promise.resolve(true); };
  window.SHOGI_LIVE_PUBLIC_CONFIG = { url: 'https://example.test', publishableKey: 'k' };
  window.fetch = function () {
    if (window.__opts.pub === null) return Promise.reject(new Error('offline'));
    return Promise.resolve({ ok: true, json: function () { return Promise.resolve(window.__opts.pub ? { payload: {}, updated_at: 'x' } : null); } });
  };
};
const UI = () => ({
  btn: document.getElementById('liveToggleBtn').textContent,
  bar: getComputedStyle(document.getElementById('live-bar')).display !== 'none',
  barMsg: document.getElementById('live-bar-status').textContent,
  status: document.getElementById('liveStatus').textContent,
  selDisabled: document.getElementById('liveDisplayMode').disabled,
  selValue: document.getElementById('liveDisplayMode').value,
  rec: localStorage.getItem('shogi_live_session_v1'),
  active: liveIsActive(), has: liveHasSession()
});
const SETUP = () => {
  state.classes = [{ id:'A', name:'Aクラス', started:true }];
  state.players = { A:[['架空 太郎','かくう たろう'],['試験 次郎','しけん じろう']].map((n,i) => ({ id:'p'+(i+1), name:n[0], yomi:n[1], entry_no:i+1, member:'member', grade:'ippan', cls:'A' })) };
  state.results = { A:[] }; state.pairings = { A:[{p1:'p1',p2:'p2'}] }; state.rounds = 4; save(); showTab('result'); renderResults();
};
const wait = (page, ms) => page.waitForTimeout(ms);
(async () => {
  console.log('E2E target:', TARGET);
  const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(TARGET); await wait(page, 300);
  await page.evaluate(SETUP);

  console.log('【1. 配信を始めると、控えが残る】');
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => { document.getElementById('liveDisplayMode').value = 'given+no'; const p = liveStartBroadcastUI(function(){}); await new Promise((r) => setTimeout(r, 150)); const m = document.getElementById('app-modal'); const b = Array.from(m.querySelectorAll('button')).find((x) => /OK|はい|開始/.test(x.innerText)) || m.querySelectorAll('button')[m.querySelectorAll('button').length - 1]; b.click(); await p; liveRefreshToggleUI(); await new Promise((r) => setTimeout(r, 100)); });
  let u = await page.evaluate(UI);
  ok(u.active && u.rec && JSON.parse(u.rec).slug === SLUG && JSON.parse(u.rec).mode === 'given+no', 'A1 始めると、公開コードと表示名がこの端末に控えられる');
  const leak = await page.evaluate((slug) => { const main = Object.keys(localStorage).filter((k) => k !== 'shogi_live_session_v1').map((k) => localStorage.getItem(k)).join('\n'); return { inState: JSON.stringify(state).indexOf(slug) >= 0, inOther: main.indexOf(slug) >= 0, inBackup: (typeof buildBackupJson === 'function' ? String(buildBackupJson()) : JSON.stringify(state)).indexOf(slug) >= 0 }; }, SLUG);
  ok(!leak.inState && !leak.inOther && !leak.inBackup, 'A2 控えは大会データ・バックアップには入らない（公開コードを持ち出さない）');

  console.log('【2. 開き直す（接続できない状態）→ 配信が続いていると分かる】');
  await page.reload(); await wait(page, 600);
  u = await page.evaluate(UI);
  ok(u.has && !u.active, 'B1 開き直すと「配信が続いている（引き継ぎ待ち）」になる');
  ok(u.btn === '⏹ ライブ配信を停止', 'B2 ボタンは「⏹ ライブ配信を停止」（「開始」に戻らない）');
  ok(u.bar && /アプリを開き直しました。前の配信は続いています/.test(u.barMsg), 'B3 配信中バーが出て、開き直したことと配信が続いていることを知らせる');
  ok(u.selDisabled && u.selValue === 'given+no', 'B4 表示名は始めたときのまま（選び直せない）');
  const barBox = await page.evaluate(() => { const b = document.getElementById('liveBarStopBtn'); const r = b.getBoundingClientRect(); return { vis: r.width > 0 && r.height > 0, h: Math.round(r.height), over: document.documentElement.scrollWidth - window.innerWidth }; });
  ok(barBox.vis && barBox.over <= 0, 'B5 バーの停止ボタンが見えていて、スマホ幅でページがはみ出さない（高さ ' + barBox.h + 'px は以前からのまま。この変更では触らない）');

  console.log('【3. ログインしていない → 止められない理由を出し、配信中の表示は残す】');
  await page.evaluate(STUB, { session: false, pub: true });
  await page.click('#liveBarStopBtn'); await wait(page, 300);
  u = await page.evaluate(UI);
  ok(/ログインしてから、もう一度「配信を停止」を押してください/.test(u.status) && u.has && u.rec && u.bar && u.btn === '⏹ ライブ配信を停止', 'C1 未ログイン: 理由を出す。控えとバーは残る');
  ok((await page.evaluate(() => window.__calls.filter((c) => c.name === 'stop_live_session').length)) === 0, 'C2 未ログインでは停止を送っていない');
  ok(/ログインしてから、もう一度「配信を停止」を押してください/.test(u.barMsg), 'C2b 止められない理由は、押した場所（配信中バー）にも出る');
  await page.click('#liveBarQrBtn'); await wait(page, 300);
  u = await page.evaluate(UI);
  ok(/QRを表示できません/.test(u.barMsg) && !(await page.evaluate(() => liveQrFullscreenIsOpen())), 'C2c 引き継げていないとき「QRを見せる」は、黙って何もしないのではなく理由を出す');
  await page.evaluate(STUB, { offline: true });
  await page.click('#liveBarStopBtn'); await wait(page, 300);
  u = await page.evaluate(UI);
  ok(/オフラインのため、前の配信に接続できません/.test(u.status) && u.has && u.rec, 'C3 オフライン: 理由を出す。控えは残る');

  console.log('【4. ログイン済み → 開き直したあとでも止められる】');
  await page.evaluate(STUB, { session: true, pub: true });
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  const calls = await page.evaluate(() => window.__calls);
  const stop = calls.filter((c) => c.name === 'stop_live_session');
  ok(stop.length === 1 && stop[0].args.slug === SLUG, 'D1 前の公開コードに対して停止が送られる');
  ok(!calls.some((c) => c.name === 'start_live_session'), 'D2 止めるために開始し直していない（QR を作り直さない）');
  ok(!u.has && !u.rec && !u.bar && u.btn === '📡 ライブ配信を開始' && /配信を停止しました/.test(u.status), 'D3 止まったあとは、控えもバーも消え、ボタンは「開始」に戻る');
  await page.reload(); await wait(page, 500);
  u = await page.evaluate(UI);
  ok(!u.has && !u.bar && u.btn === '📡 ライブ配信を開始', 'D4 もう一度開き直しても、配信中の表示は出ない');

  console.log('【5. 開き直したとき接続できれば、自動で引き継いで送信も再開する】');
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'given+no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => { _liveResumePending = null; await liveResumeBoot(function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); }); await new Promise((r) => setTimeout(r, 200)); });
  u = await page.evaluate(UI);
  ok(u.active && u.bar && /前の配信を引き継ぎました（表示名：姓＋番号）/.test(u.status), 'E1 接続できれば、ふつうの「配信中」に戻る');
  await page.click('#liveBarQrBtn'); await wait(page, 300);
  ok(await page.evaluate(() => liveQrFullscreenIsOpen() && document.getElementById('liveQrFsUrl').textContent.indexOf('live=live-demoDEMOdemo0123456789abcdef01') >= 0), 'E1b 引き継いだあとは「QRを見せる」で同じ QR が出る');
  await page.evaluate(() => liveHideQrFullscreen());
  const pubCall = await page.evaluate(() => window.__calls.find((c) => c.name === 'publish_live_snapshot'));
  ok(!!pubCall && pubCall.args.slug === SLUG && /"name":"架空（1）"/.test(JSON.stringify(pubCall.args)), 'E2 送信が再開し、表示名は始めたときのもの（姓＋番号）');
  await page.click('#liveBarStopBtn'); await wait(page, 300);

  console.log('【6. 表示名の控えが読めないときは「番号のみ」（名前を出す側に倒さない）】');
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'x' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => { _liveResumePending = null; await liveResumeBoot(function(){}); await new Promise((r) => setTimeout(r, 200)); });
  const pub2 = await page.evaluate(() => window.__calls.find((c) => c.name === 'publish_live_snapshot'));
  ok(!!pub2 && /"name":"1番"/.test(JSON.stringify(pub2.args)) && !/架空|太郎|かくう/.test(JSON.stringify(pub2.args)), 'F1 控えの表示名が読めないとき、送る中身は番号のみ');
  await page.click('#liveBarStopBtn'); await wait(page, 300);

  console.log('【7. すでに終わっている配信 → 控えを片付ける】');
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: false });
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  ok(!u.has && !u.rec && !u.bar && /前の配信は、すでに終了しています/.test(u.status), 'G1 終わっている配信: 控えとバーを消し、その旨を出す');
  ok((await page.evaluate(() => window.__calls.length)) === 0, 'G2 終わっている配信には何も送らない');

  console.log('【8. 公開中かどうか確かめられないとき → 引き継いで止める（止める側に倒す）】');
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: null });
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  ok((await page.evaluate(() => window.__calls.filter((c) => c.name === 'stop_live_session').length)) === 1 && !u.has && !u.rec, 'H1 確かめられないときも、停止を送る');

  console.log('【9. 停止に失敗 →「止まった」ことにしない】');
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true, stopError: true });
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  ok(u.has && u.rec && u.bar && u.btn === '⏹ ライブ配信を停止' && /配信を停止できませんでした/.test(u.status) && /配信を停止できませんでした/.test(u.barMsg), 'I1 停止に失敗: 配信中の表示と控えが残り、もう一度押すよう出る');
  await page.evaluate(() => { window.__opts.stopError = false; });
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  ok(!u.has && !u.rec && !u.bar && /配信を停止しました/.test(u.status), 'I2 もう一度押すと止まる');

  console.log('【10. 壊れた控え・参加者側の画面】');
  for (const bad of ['{', '{"slug":"x"}', '{"slug":123}', '"live-abcdefgh"', '{"slug":"live-<script>"}']) {
    await page.evaluate((b) => localStorage.setItem('shogi_live_session_v1', b), bad);
    await page.reload(); await wait(page, 350);
    u = await page.evaluate(UI);
    ok(!u.has && !u.bar && u.btn === '📡 ライブ配信を開始', 'J 壊れた控え（' + bad.slice(0, 20) + '）は無視して、ふつうに開く');
  }
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.goto(TARGET + '?live=' + SLUG + '#scoreboard'); await wait(page, 500);
  ok((await page.evaluate(() => liveHasSession())) === false, 'K 参加者側の画面（?live=）では、引き継ぎをしない');
  await page.evaluate(() => localStorage.removeItem('shogi_live_session_v1'));

  ok(errs.length === 0, 'Z ページのエラーが無い' + (errs.length ? '（' + errs[0] + '）' : ''));
  await browser.close();
  console.log('LIVE-RESUME-001 E2E: PASS=' + pass + ' FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})();
