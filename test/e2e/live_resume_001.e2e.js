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
// 差し替え: opts = { session:true|false, pub:true|false|null, stopError:false|true, stopFalse:false|true, offline:false|true }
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
      if (name === 'stop_live_session' && window.__opts.stopFalse) return Promise.resolve({ data: false, error: null });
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
  const leak = await page.evaluate((slug) => { const main = Object.keys(localStorage).filter((k) => k !== 'shogi_live_session_v1').map((k) => localStorage.getItem(k)).join('\n'); return { inState: JSON.stringify(state).indexOf(slug) >= 0, inOther: main.indexOf(slug) >= 0, inBackup: String(serializeTournamentBackup(state, new Date().toISOString(), readClubProfileRaw())).indexOf(slug) >= 0, backupLen: String(serializeTournamentBackup(state, new Date().toISOString(), readClubProfileRaw())).length }; }, SLUG);
  ok(!leak.inState && !leak.inOther && !leak.inBackup && leak.backupLen > 100, 'A2 控えは大会データにも、実際に書き出されるバックアップ（serializeTournamentBackup）にも入らない');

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
  ok(!calls.some((c) => c.name === 'publish_live_snapshot'), 'D2b 止めるための接続では、成績を送っていない');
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

  console.log('【7. すでに終わっている配信】');
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: false });
  await page.evaluate(async () => { _liveResumePending = null; await liveResumeBoot(function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); }); await new Promise((r) => setTimeout(r, 200)); liveRefreshToggleUI(); });
  u = await page.evaluate(UI);
  ok(!u.has && !u.rec && !u.bar && /前の配信は、すでに終了しています/.test(u.status), 'G1 開き直したとき、終わっている配信なら控えとバーを消し、その旨を出す');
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

  console.log('【11. 別のタブで始めた別の配信の控えを消さない（Codex #1021）】');
  //   このタブは配信 X を引き継いでいる。別のタブが X を止めて Y を始めた（控えは Y）。このタブで X を止めても、Y の控えは残す。
  const SLUG_Y = 'live-YYYYyyyy0123456789abcdefYYYYyy02';
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => { _liveResumePending = null; await liveResumeBoot(function(){}); await new Promise((r) => setTimeout(r, 200)); });
  await page.evaluate((y) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: y, mode: 'given+no' })), SLUG_Y);
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  const recY = await page.evaluate(() => localStorage.getItem('shogi_live_session_v1'));
  ok(!!recY && JSON.parse(recY).slug === SLUG_Y, 'L1 引き継いだ配信 X を止めても、別のタブが始めた配信 Y の控えは残る');
  await page.reload(); await wait(page, 500);
  u = await page.evaluate(UI);
  ok(u.has && u.btn === '⏹ ライブ配信を停止' && u.selValue === 'given+no', 'L2 開き直すと、Y が続いていると分かり、止められる');
  //   引き継ぎ待ちの X を止める場合も同じ
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate((y) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: y, mode: 'no' })), SLUG_Y);
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  const recY2 = await page.evaluate(() => ({ rec: localStorage.getItem('shogi_live_session_v1'), stops: window.__calls.filter((c) => c.name === 'stop_live_session').map((c) => c.args.slug) }));
  ok(!!recY2.rec && JSON.parse(recY2.rec).slug === SLUG_Y && recY2.stops.length === 1 && recY2.stops[0] === SLUG, 'L3 引き継ぎ待ちの X を止めたときも、Y の控えは残る（止めたのは X）');
  await page.evaluate(() => localStorage.removeItem('shogi_live_session_v1'));

  console.log('【12. 起動時の引き継ぎの最中に「停止」を押しても、停止が実行される（Codex #1021）】');
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  const race = await page.evaluate(async () => {
    // 公開中かの確認を遅らせ、そのあいだに「停止」を押す
    let release; const gate = new Promise((r) => { release = r; });
    const realFetch = window.fetch;
    window.fetch = function () { return gate.then(() => realFetch.apply(window, arguments)); };
    _liveResumePending = null;
    const boot = liveResumeBoot(function(){});
    await new Promise((r) => setTimeout(r, 80));
    const stopP = liveStopBroadcastUI(function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); });
    await new Promise((r) => setTimeout(r, 80));
    release();
    const rs = await stopP; await boot; await new Promise((r) => setTimeout(r, 300));
    liveRefreshToggleUI();
    return { rs: rs, stops: window.__calls.filter((c) => c.name === 'stop_live_session').length, has: liveHasSession(), rec: localStorage.getItem('shogi_live_session_v1'), timer: _livePublishTimer };
  });
  ok(race.stops >= 1, 'M1 引き継ぎの最中に押した「停止」が、取り落とされずに送られる（' + race.stops + ' 回）');
  ok(!race.has && !race.rec, 'M2 そのあと、配信中の表示も控えも残らない');
  const afterRace = await page.evaluate(async () => { const n = window.__calls.length; liveSchedulePublish(); await new Promise((r) => setTimeout(r, 2600)); return window.__calls.length - n; });
  ok(afterRace === 0, 'M3 止めたあとは、成績を入力しても何も送られない');

  //   逆の順: 「停止」が接続を待っているあいだに、「QRを見せる」を押して引き継ぎが先に済む
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  const race2 = await page.evaluate(async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const realFetch = window.fetch;
    window.fetch = function () { return gate.then(() => realFetch.apply(window, arguments)); };
    _liveResumePending = null;
    const boot = liveResumeBoot(function(){});
    await new Promise((r) => setTimeout(r, 80));           // 引き継ぎは「公開中か」の確認待ち
    const realDeps = loadCloudDeps;
    loadCloudDeps = function () { return new Promise((r) => setTimeout(r, 250)).then(() => realDeps()); }; // 停止の接続を遅らせる
    const stopP = liveStopBroadcastUI(function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); });
    _liveResumePending.stopAsked = false; liveResumeAdopt(function(){});   // 「QRを見せる」を押したのと同じ
    release();                                              // そのあいだに引き継ぎが済む
    await boot; await new Promise((r) => setTimeout(r, 60));
    const adoptedMid = liveIsActive();
    const rs = await stopP; loadCloudDeps = realDeps; await new Promise((r) => setTimeout(r, 300));
    liveRefreshToggleUI();
    return { adoptedMid: adoptedMid, stops: window.__calls.filter((c) => c.name === 'stop_live_session').length, has: liveHasSession(), rec: localStorage.getItem('shogi_live_session_v1') };
  });
  ok(race2.adoptedMid, 'M4 前提: 「停止」が接続を待っているあいだに、「QRを見せる」で引き継ぎが先に済んだ');
  ok(race2.stops >= 1 && !race2.has && !race2.rec, 'M5 その場合も「停止」は取り落とされず、配信が止まる（' + race2.stops + ' 回）');

  console.log('【13. 大会が入れ替わったあとは、前の公開コードへ成績を送らない（Codex #1021）】');
  //   名前を出す設定で配信 → 開き直す（接続できない）→ 全リセットして別の大会を登録 → 接続できるようになってから「停止」
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'full' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { offline: true });
  await page.evaluate(async () => {
    const p = resetAll(); await new Promise((r) => setTimeout(r, 200));
    const m = document.getElementById('app-modal'); const b = Array.from(m.querySelectorAll('button')); (b.find((x) => /リセット|OK|はい/.test(x.innerText)) || b[b.length - 1]).click();
    await new Promise((r) => setTimeout(r, 400));
    state.classes = [{ id:'A', name:'Aクラス', started:true }];
    state.players = { A:[{ id:'q1', name:'別大会 花子', yomi:'べつたいかい はなこ', entry_no:1, member:'member', grade:'ippan', cls:'A' }, { id:'q2', name:'別大会 月子', yomi:'べつたいかい つきこ', entry_no:2, member:'member', grade:'ippan', cls:'A' }] };
    state.results = { A:[] }; state.pairings = { A:[{p1:'q1',p2:'q2'}] }; save();
  });
  let recC = await page.evaluate(() => JSON.parse(localStorage.getItem('shogi_live_session_v1') || 'null'));
  ok(recC && recC.slug === SLUG && recC.changed === true, 'N1 全リセットで、控えに「大会が入れ替わった」印が付く（控えそのものは残る＝止められる）');
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => { window.dispatchEvent(new Event('online')); liveSchedulePublish(); await new Promise((r) => setTimeout(r, 400)); });
  u = await page.evaluate(UI);
  ok(u.has && !u.active && (await page.evaluate(() => window.__calls.length)) === 0, 'N2 ネットが戻っても・成績を入力しても、引き継がず、何も送らない');
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => { _liveResumePending = null; await liveResumeBoot(function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); }); await new Promise((r) => setTimeout(r, 300)); });
  u = await page.evaluate(UI);
  ok(u.has && !u.active && /大会のデータが入れ替わったので、成績は送っていません/.test(u.barMsg) && (await page.evaluate(() => window.__calls.length)) === 0, 'N3 開き直しても同じ。バーに「入れ替わったので送っていない。停止を」と出る');
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  const callsN = await page.evaluate(() => window.__calls);
  u = await page.evaluate(UI);
  ok(callsN.length === 1 && callsN[0].name === 'stop_live_session' && callsN[0].args.slug === SLUG && !/別大会|花子|月子/.test(JSON.stringify(callsN)), 'N4 「停止」で送られるのは停止だけ。別の大会の名前・成績は、前の公開コードへ一度も送られない');
  ok(!u.has && !u.rec, 'N5 止まったあとは、控えも表示も残らない');
  //   バックアップからの復元でも同じ印が付く
  await page.evaluate((s) => { localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })); applyLoadedJson(JSON.stringify(state)); }, SLUG);
  recC = await page.evaluate(() => JSON.parse(localStorage.getItem('shogi_live_session_v1') || 'null'));
  ok(recC && recC.changed === true, 'N6 バックアップからの復元でも、控えに同じ印が付く');
  await page.evaluate(() => localStorage.removeItem('shogi_live_session_v1'));

  console.log('【14. 引き継ぎ待ちから、送信が自分で再開する（Codex #1021）】');
  await page.evaluate(SETUP);
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  u = await page.evaluate(UI);
  ok(u.has && !u.active, 'P0 前提: 開き直して、引き継ぎ待ち');
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => { _liveResumeAdoptAt = 0; liveSchedulePublish(); await new Promise((r) => setTimeout(r, 500)); });
  u = await page.evaluate(UI);
  ok(u.active && (await page.evaluate(() => window.__calls.some((c) => c.name === 'publish_live_snapshot'))), 'P1 接続できる状態で成績を入力すると、引き継いで送信が再開する');
  await page.click('#liveBarStopBtn'); await wait(page, 300);
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => { window.dispatchEvent(new Event('online')); await new Promise((r) => setTimeout(r, 500)); });
  u = await page.evaluate(UI);
  ok(u.active, 'P2 ネットにつながり直したときも、引き継いで送信が再開する');
  await page.click('#liveBarStopBtn'); await wait(page, 300);

  console.log('【15. 控えを保存できなかったとき、始めた場所に知らせる（Codex #1021）】');
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k === 'shogi_live_session_v1') throw new Error('quota'); return orig.apply(this, arguments); };
    document.getElementById('liveDisplayMode').value = 'no';
    const p = liveStartBroadcastUI(function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); }); await new Promise((r) => setTimeout(r, 150));
    const m = document.getElementById('app-modal'); const b = Array.from(m.querySelectorAll('button')); (b.find((x) => /OK|はい|開始/.test(x.innerText)) || b[b.length - 1]).click();
    await p; liveRefreshToggleUI(); await new Promise((r) => setTimeout(r, 100));
    Storage.prototype.setItem = orig;
  });
  u = await page.evaluate(UI);
  ok(!/送信は止まっています|送っていません/.test(u.barMsg) && (await page.evaluate(() => window.__calls.some((c) => c.name === 'publish_live_snapshot'))), 'Q2 そのお知らせは「送信が止まっている」とは言わない。実際に成績は送られている（Codex 6巡目）');
  ok(u.active && !u.rec && /控えを保存できませんでした。アプリを閉じる前に、必ず「配信を停止」を押してください/.test(u.status) && /閉じる前に必ず「配信を停止」/.test(u.barMsg), 'Q1 控えを書けなかったら、配信欄とバーの両方に「閉じる前に必ず停止を」と出る');
  await page.click('#liveBarStopBtn'); await wait(page, 300);

  console.log('【16. 停止が「何も止めなかった」（false）と返ったら、止まったことにしない（Codex #1021 2巡目）】');
  //   配信を始めたのとは別のクラブのアカウントでログインし直した場合、データベースはエラーではなく false を返す
  await page.evaluate(SETUP);
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true, stopFalse: true });
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  ok(u.has && !!u.rec && /配信は続いています。この配信を始めたクラブの幹事アカウントでログインし直してから/.test(u.status), 'R1 引き継ぎ待ちの停止: false が返ったら控えもバーも残し、元のアカウントでの操作を案内する');
  await page.evaluate(STUB, { session: true, pub: true });
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  ok(!u.has && !u.rec, 'R2 元のアカウントに戻れば、同じボタンで止められる');
  //   引き継いだあと（配信中）の停止でも同じ
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => { _liveResumePending = null; await liveResumeBoot(function(){}); await new Promise((r) => setTimeout(r, 200)); });
  await page.evaluate(() => { window.__opts.stopFalse = true; });
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  ok(u.has && !!u.rec && /この配信を始めたクラブの幹事アカウント/.test(u.barMsg), 'R3 配信中の停止: false が返ったら控えを残し、バーに案内を出す');
  const afterFalse = await page.evaluate(async () => { const n = window.__calls.length; liveSchedulePublish(); await new Promise((r) => setTimeout(r, 2600)); return window.__calls.slice(n).filter((c) => c.name === 'publish_live_snapshot').length; });
  ok(afterFalse === 0, 'R4 止められなかったあと、成績の送信が勝手に続かない');
  //   すでに終わっている配信なら、false でも片付ける
  await page.evaluate(() => { window.__opts.pub = false; });
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  ok(!u.has && !u.rec, 'R5 false でも、配信がすでに終わっていると確かめられたら片付ける');

  //   起動時の確認が長引いているあいだに「停止」を押し、その停止が失敗 → あとから確認が済んでも、送信を再開しない（Codex 3巡目）
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true, stopError: true });
  const late = await page.evaluate(async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const realFetch = window.fetch;
    window.fetch = function () { return gate.then(() => realFetch.apply(window, arguments)); };
    _liveResumePending = null; _liveResumeBootRaw = localStorage.getItem(STORAGE_KEY);
    const boot = liveResumeBoot(function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); });
    await new Promise((r) => setTimeout(r, 80));
    const rs = await liveStopBroadcastUI(function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); });
    await new Promise((r) => setTimeout(r, 80));
    release(); await boot; await new Promise((r) => setTimeout(r, 400));
    liveRefreshToggleUI();
    return { stopOk: rs && rs.ok, active: liveIsActive(), has: liveHasSession(), pubs: window.__calls.filter((c) => c.name === 'publish_live_snapshot').length, status: document.getElementById('liveStatus').textContent };
  });
  ok(late.stopOk === false && late.has && !late.active && late.pubs === 0, 'R6 停止が失敗したあとで起動時の確認が済んでも、引き継がず、成績を送らない（送信 ' + late.pubs + ' 回）');
  ok(/配信を停止できませんでした/.test(late.status), 'R7 停止できなかった案内が、引き継ぎの表示に書き換えられない');
  await page.evaluate(() => { window.__opts.stopError = false; });
  await page.click('#liveBarQrBtn'); await wait(page, 500);
  u = await page.evaluate(UI);
  ok(u.active, 'R8 自分で「QRを見せる」を押せば、あらためて引き継ぐ');
  await page.evaluate(() => { const o = document.getElementById('live-qr-overlay'); if (o) { const b = o.querySelector('button'); if (b) b.click(); } });
  await page.evaluate(async () => { await liveStopBroadcastUI(function(){}); liveRefreshToggleUI(); });
  u = await page.evaluate(UI);
  ok(!u.has && !u.rec, 'R9 そのあと、ふつうに止められる');

  console.log('【17. 別の画面（タブ）の新しい成績を、古い成績で上書きしない（Codex #1021 2巡目）】');
  await page.evaluate(SETUP);
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  const stale = await page.evaluate(async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const realFetch = window.fetch;
    window.fetch = function () { return gate.then(() => realFetch.apply(window, arguments)); };
    _liveResumePending = null;
    _liveResumeBootRaw = localStorage.getItem(STORAGE_KEY);
    const boot = liveResumeBoot(function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); });
    await new Promise((r) => setTimeout(r, 80));
    // 別の画面が、あとから新しい成績を保存した
    const other = JSON.parse(localStorage.getItem(STORAGE_KEY)); other.__otherTab = 'newer';
    localStorage.setItem(STORAGE_KEY, JSON.stringify(other));
    release(); await boot; await new Promise((r) => setTimeout(r, 300));
    return { active: liveIsActive(), has: liveHasSession(), pubs: window.__calls.filter((c) => c.name === 'publish_live_snapshot').length };
  });
  u = await page.evaluate(UI);
  ok(!stale.active && stale.has && stale.pubs === 0, 'S1 別の画面があとから保存していたら、引き継がず、この画面の古い成績を送らない');
  ok(/別の画面（タブ）でこの大会が更新されているので、この画面からは成績は送っていません/.test(u.barMsg), 'S2 バーに、その理由と「開き直して」が出る');
  await page.evaluate(async () => { window.dispatchEvent(new Event('online')); await new Promise((r) => setTimeout(r, 400)); });
  ok((await page.evaluate(() => window.__calls.filter((c) => c.name === 'publish_live_snapshot').length)) === 0, 'S3 ネットがつながり直しても、古い成績は送らない');
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  const callsS = await page.evaluate(() => window.__calls.map((c) => c.name));
  ok(!u.has && !u.rec && callsS.length === 1 && callsS[0] === 'stop_live_session', 'S4 その画面からでも、止めることはできる（送るのは停止だけ）');
  //   開き直せば（この画面が最新を読み込めば）、引き継いで送る
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'no' })), SLUG);
  await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  await page.evaluate(async () => { _liveResumePending = null; _liveResumeBootRaw = localStorage.getItem(STORAGE_KEY); await liveResumeBoot(function(){}); await new Promise((r) => setTimeout(r, 300)); });
  u = await page.evaluate(UI);
  ok(u.active && (await page.evaluate(() => window.__calls.some((c) => c.name === 'publish_live_snapshot'))), 'S5 開き直した画面は、引き継いで送信する');
  await page.click('#liveBarStopBtn'); await wait(page, 300);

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

  console.log('【18. 閲覧専用の画面（スマホ星取表）からは引き継がない・別の画面の全リセットを見落とさない（Codex #1021 4巡目）】');
  await page.goto(TARGET); await wait(page, 300);
  await page.evaluate(SETUP);
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'full' })), SLUG);
  await page.goto(TARGET + '#scoreboard'); await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { session: true, pub: true });
  let v = await page.evaluate(async () => {
    window.dispatchEvent(new Event('online')); liveSchedulePublish();
    const direct = await liveResumeAdopt(function(){});
    _liveResumePending = { slug: JSON.parse(localStorage.getItem('shogi_live_session_v1')).slug, mode: 'full', changed: false };
    const forced = await liveResumeAdopt(function(){});
    await new Promise((r) => setTimeout(r, 400));
    const out = { has0: direct.step, forced: forced.step, active: liveIsActive(), calls: window.__calls.length, bar: (function () { const b = document.getElementById('live-bar'); return !!b && b.style.display !== 'none' && b.offsetParent !== null; })() };
    _liveResumePending = null; liveUpdateBar('');
    return out;
  });
  ok(v.has0 === 'none' && v.calls === 0 && !v.active, 'T1 スマホ星取表の画面では、開いても・ネットが戻っても、引き継ぎを始めず何も送らない');
  ok(v.forced === 'viewer', 'T2 引き継ぎ待ちが残っていても、閲覧専用の画面からは引き継がない');
  await page.evaluate(async () => { location.hash = ''; await new Promise((r) => setTimeout(r, 500)); liveRefreshToggleUI(); });
  u = await page.evaluate(UI);
  ok(u.has, 'T3 運営の画面に戻ると、前の配信が続いていると分かり、止められる');
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  //   別の画面で全リセットされた（端末の控えに印）。この画面のメモリの控えは古いまま → 引き継がない
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'full' })), SLUG);
  await page.goto(TARGET); await page.reload(); await wait(page, 500);
  await page.evaluate(STUB, { offline: true });
  await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'full', changed: true })), SLUG);
  await page.evaluate(STUB, { session: true, pub: true });
  v = await page.evaluate(async () => { const memBefore = _liveResumePending && _liveResumePending.changed; _liveResumeBootRaw = localStorage.getItem(STORAGE_KEY); const r = await liveResumeAdopt(function(){}); await new Promise((r2) => setTimeout(r2, 300)); return { memBefore: memBefore, step: r.step, active: liveIsActive(), calls: window.__calls.length }; });
  ok(v.memBefore === false && v.step === 'changed-tournament' && !v.active && v.calls === 0, 'T4 別の画面で全リセットされていたら（端末の控えに印）、この画面は引き継がず、何も送らない');
  await page.click('#liveBarStopBtn'); await wait(page, 400);
  u = await page.evaluate(UI);
  ok(!u.has && !u.rec, 'T5 止めることはできる');
  //   引き継ぎの確認が通信中のあいだに、別の画面で全リセットされた（Codex 5巡目）
  for (const kase of [{ id: 'T6', mark: true, label: '控えに印が付き、大会データが消えた' }, { id: 'T7', mark: false, label: '大会データだけが消えた' }]) {
    await page.goto(TARGET); await wait(page, 300);
    await page.evaluate(SETUP);
    await page.evaluate((s) => localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: s, mode: 'full' })), SLUG);
    await page.reload(); await wait(page, 500);
    await page.evaluate(STUB, { session: true, pub: true });
    v = await page.evaluate(async (a) => {
      let release; const gate = new Promise((r) => { release = r; });
      const realFetch = window.fetch;
      window.fetch = function () { return gate.then(() => realFetch.apply(window, arguments)); };
      _liveResumePending = null; _liveResumeBootRaw = localStorage.getItem(STORAGE_KEY);
      const boot = liveResumeBoot(function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); });
      await new Promise((r) => setTimeout(r, 80));
      if (a.mark) localStorage.setItem('shogi_live_session_v1', JSON.stringify({ slug: a.slug, mode: 'full', changed: true }));
      localStorage.removeItem(STORAGE_KEY);
      release(); const r = await boot; await new Promise((r2) => setTimeout(r2, 300));
      return { step: r.step, active: liveIsActive(), has: liveHasSession(), calls: window.__calls.length };
    }, { mark: kase.mark, slug: SLUG });
    ok(!v.active && v.has && v.calls === 0 && v.step === (kase.mark ? 'changed-tournament' : 'stale-tab'), kase.id + ' 確認の通信中に別の画面で全リセット（' + kase.label + '）→ 引き継がず、古い成績を送らない（' + v.step + '）');
    await page.click('#liveBarStopBtn'); await wait(page, 400);
    const cs = await page.evaluate(() => window.__calls.map((c) => c.name));
    ok(cs.length === 1 && cs[0] === 'stop_live_session', kase.id + 'b 止めることはできる（送るのは停止だけ）');
  }
  await page.evaluate(() => localStorage.removeItem('shogi_live_session_v1'));
  await page.evaluate(() => localStorage.removeItem('shogi_live_session_v1'));

  ok(errs.length === 0, 'Z ページのエラーが無い' + (errs.length ? '（' + errs[0] + '）' : ''));
  await browser.close();
  console.log('LIVE-RESUME-001 E2E: PASS=' + pass + ' FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})();
