#!/usr/bin/env node
// Playwright E2E: LIVE-RESUME-001 場面の総当たり（作者指摘 2026-12-18「最初に場面を想定する」「モグラ叩きをしない」）
//   開き直したあとの配信について、起こりうる場面を「組み合わせ」で作り、どの組み合わせでも守る約束を確かめる。
//   個別の場面を 1 つずつ足すのではなく、約束（下の P1〜P7）を全部の組み合わせに当てる。
//
//   場面の軸:
//     置かれた状況 ctx  = 画面（運営／閲覧専用）× ログイン（OK／なし／オフライン／別のクラブ）× 配信（公開中／終了／確かめられない）× 控え（ふつう／大会が入れ替わった印）
//     きっかけ trigger  = 開き直し／「QRを見せる」／ネットが戻る／成績を入力／その 4 つが同時
//     待たせる場所 gate = 接続づくり／公開中かの確認
//     途中の出来事 mid  = なし／停止／停止が失敗／別の画面が保存／別の画面が全リセット（印あり・印なし）／別の画面が同じ内容を復元（印だけ）／この画面で復元／閲覧専用の画面へ移る／別の画面が止めて新しい配信を開始
//     最後の操作 fin    = なし／停止／停止が失敗（配信中に押して通信エラー、を含む）
//
//   約束:
//     P1 送ってはいけないとき（閲覧専用・大会が入れ替わった・別の画面のほうが新しい・停止を押した・配信が終わっている）は、成績を 1 回も送らない。
//     P2 じゃまが何も無いときは、引き継いで成績を送る（送信が再開する）。
//     P3 停止が通ったら、配信中の表示も控えも残らない。送信の予約も残らない。
//     P4 停止が通っていない（ログインなし・オフライン・別のクラブ・通信エラー）のに、控えを消さない・止まった表示にしない。
//     P5 止める相手は、いつも控えの公開コード。新しい配信を勝手に始めない。
//     P6 別の画面が始めた別の配信の控えは、消さない。
//     P7 表示名は、控えより名前を出す側に変わらない。ページのエラーが無い。
//     P8 バーの文言（送信が止まっている／いない）が、実際の状態と食い違わない（例外なし）。配信が続いているあいだはバーが出ている。
//     P9 「成績の送信は止まっています」と出ていて、ログインOK・公開中なら、「QRを見せる」で送信が再開する（マニュアルの案内どおり）。
//   ここで確かめないもの（live_resume_001.e2e.js が受け持つ）: 実際にページを開き直す動き・控えを保存できないとき・
//     バックアップに控えが混ざらないこと・「停止」が接続待ちのあいだに「QRを見せる」で引き継ぎが済む順・開き直したあとに印が残ること。
//   Supabase は使わない（差し替え）。架空の名前のみ。
// 使い方: node test/e2e/live_resume_matrix_001.e2e.js   終了コード 0=全PASS / 1=失敗
const path = require('path');
const { chromium } = require('playwright');
const arg = process.argv[2];
const TARGET = arg ? (arg.startsWith('http') ? arg : 'file://' + path.resolve(arg)) : 'file://' + path.resolve(__dirname, '..', '..', 'shogi_v4.html');
const X = 'live-demoDEMOdemo0123456789abcdef01';
const Y = 'live-YYYYyyyy0123456789abcdefYYYYyy02';

const CTXS = [
  { id: '運営・ログインOK・公開中', route: 'op', auth: 'ok', server: 'public', rec: 'plain' },
  { id: '運営・ログインOK・終了済み', route: 'op', auth: 'ok', server: 'ended', rec: 'plain' },
  { id: '運営・ログインOK・確かめられない', route: 'op', auth: 'ok', server: 'unknown', rec: 'plain' },
  { id: '運営・ログインOK・公開中・入れ替わりの印', route: 'op', auth: 'ok', server: 'public', rec: 'changed' },
  { id: '運営・ログインなし・公開中', route: 'op', auth: 'none', server: 'public', rec: 'plain' },
  { id: '運営・オフライン・公開中', route: 'op', auth: 'offline', server: 'public', rec: 'plain' },
  { id: '運営・別のクラブ・公開中', route: 'op', auth: 'otherclub', server: 'public', rec: 'plain' },
  { id: '閲覧専用・ログインOK・公開中', route: 'viewer', auth: 'ok', server: 'public', rec: 'plain' }
];
const TRIGGERS = ['boot', 'qr', 'online', 'input', 'all']; // all = 4 つが同時に重なる
const MIDS = ['none', 'stop', 'stopFail', 'otherSave', 'otherResetMarked', 'otherResetBare', 'otherMarkOnly', 'thisRestore', 'toViewer', 'otherStopStartY'];
const FINS = ['none', 'stop', 'stopFail'];
const cases = [];
for (const c of CTXS) for (const t of TRIGGERS) for (const m of MIDS) for (const f of FINS) {
  const gates = (c === CTXS[0]) ? ['public', 'client'] : ['public'];
  for (const g of gates) cases.push({ ctx: c, trigger: t, mid: m, fin: f, gate: g });
}

// ページの中で 1 場面を実行して、起きたことを返す
const RUN = async (k) => {
  const KEY = 'shogi_live_session_v1';
  const tick = (ms) => new Promise((r) => setTimeout(r, ms));
  // --- 片付け（前の場面の持ち越しを無くす） ---
  localStorage.removeItem(KEY); // 控えを消してから画面を戻す（戻った拍子に引き継ぎが始まらないように）
  if (location.hash) { location.hash = ''; await tick(5); }
  _liveSlug = ''; _liveClient = null; _livePublishQueued = false; _livePublishing = false; _liveResumeUnsaved = false;
  if (_livePublishTimer != null) { clearTimeout(_livePublishTimer); _livePublishTimer = null; }
  _liveResumePending = null; _liveResumeClientP = null; _liveResumeAdoptAt = 0;
  const ov = document.getElementById('live-qr-overlay'); if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
  localStorage.setItem(STORAGE_KEY, window.__baseState); load();
  // --- 差し替え ---
  const S = { auth: k.ctx.auth, server: k.ctx.server, stopError: false, calls: [], yStarted: false };
  let relC, relP; const gateC = new Promise((r) => { relC = r; }); const gateP = new Promise((r) => { relP = r; });
  let gatedC = (k.gate === 'client'), gatedP = (k.gate === 'public');
  loadCloudDeps = function () {
    const go = () => (S.auth === 'offline' ? { offline: true } : { offline: false, cfg: true, sb: true });
    if (gatedC) return gateC.then(go); // 放すまで、重なった分も全部待たせる
    return Promise.resolve().then(go);
  };
  window.SHOGI_CLOUD_CONFIG = { url: 'https://example.test', publishableKey: 'k' };
  window.supabase = { createClient: function () { return {
    auth: { getSession: function () { return Promise.resolve({ data: { session: (S.auth === 'ok' || S.auth === 'otherclub') ? { user: { id: 'u' } } : null } }); } },
    rpc: function (name, args) {
      S.calls.push({ name: name, slug: args && args.slug, mode: args && args.payload && args.payload.display_mode, json: name === 'publish_live_snapshot' ? JSON.stringify(args.payload) : '' });
      if (name === 'stop_live_session') {
        if (S.stopError) return Promise.resolve({ data: null, error: { message: '通信エラー（テスト）' } });
        if (S.auth === 'otherclub') return Promise.resolve({ data: false, error: null });
        if (args.slug === k.X) S.server = 'ended';
        return Promise.resolve({ data: true, error: null });
      }
      if (name === 'publish_live_snapshot' && S.auth === 'otherclub') return Promise.resolve({ data: null, error: { message: 'not allowed' } });
      return Promise.resolve({ data: 1, error: null });
    } }; } };
  loadLivePublicConfig = function () { return Promise.resolve(true); };
  window.SHOGI_LIVE_PUBLIC_CONFIG = { url: 'https://example.test', publishableKey: 'k' };
  window.fetch = function (u, o) {
    const slug = JSON.parse(o.body).slug;
    const go = () => {
      if (slug === k.Y) return { ok: true, json: () => Promise.resolve(S.yStarted ? { payload: {} } : null) };
      if (S.server === 'unknown') throw new Error('offline');
      return { ok: true, json: () => Promise.resolve(S.server === 'public' ? { payload: {}, updated_at: 'x' } : null) };
    };
    if (gatedP) return gateP.then(go);
    return Promise.resolve().then(go);
  };
  // --- 状況を作る ---
  localStorage.setItem(KEY, JSON.stringify(k.ctx.rec === 'changed' ? { slug: k.X, mode: 'no', changed: true } : { slug: k.X, mode: 'no' }));
  _liveResumeBootRaw = localStorage.getItem(STORAGE_KEY);
  const setSt = function (m) { applyCloudStatus(document.getElementById('liveStatus'), m); };
  setSt('');
  if (k.ctx.route === 'viewer') { location.hash = '#scoreboard'; await tick(5); }
  _liveResumePending = liveResumeRead(); _liveDisplayMode = _liveResumePending.mode;
  liveRefreshToggleUI(); liveUpdateBar(liveResumeBarMsg());
  // --- きっかけ ---
  let pend = [];
  if (k.trigger === 'boot') pend.push(liveResumeAdopt(setSt));
  else if (k.trigger === 'qr') document.getElementById('liveBarQrBtn').click();
  else if (k.trigger === 'online') window.dispatchEvent(new Event('online'));
  else if (k.trigger === 'input') liveSchedulePublish();
  else if (k.trigger === 'all') { pend.push(liveResumeAdopt(setSt)); window.dispatchEvent(new Event('online')); liveSchedulePublish(); document.getElementById('liveBarQrBtn').click(); }
  await tick(8);
  // --- 途中の出来事（引き継ぎの確認が通信中のあいだ） ---
  let stopRes = null, stopAskedAt = -1;
  const doStop = () => { stopAskedAt = S.calls.length; return liveStopBroadcastUI(setSt).then((r) => { stopRes = r; liveRefreshToggleUI(); }); };
  if (k.mid === 'stop') pend.push(doStop());
  else if (k.mid === 'stopFail') { S.stopError = true; pend.push(doStop()); }
  else if (k.mid === 'otherSave') { const o = JSON.parse(localStorage.getItem(STORAGE_KEY)); o.__otherTab = 'newer'; localStorage.setItem(STORAGE_KEY, JSON.stringify(o)); }
  else if (k.mid === 'otherResetMarked') { localStorage.setItem(KEY, JSON.stringify({ slug: k.X, mode: 'no', changed: true })); localStorage.removeItem(STORAGE_KEY); }
  else if (k.mid === 'otherResetBare') { localStorage.removeItem(STORAGE_KEY); }
  else if (k.mid === 'otherMarkOnly') { localStorage.setItem(KEY, JSON.stringify({ slug: k.X, mode: 'no', changed: true })); } // 別の画面が同じ内容を復元した（印だけが付く）
  else if (k.mid === 'thisRestore') { applyLoadedJson(JSON.stringify(state)); }
  else if (k.mid === 'toViewer') { location.hash = '#scoreboard'; await tick(5); }
  else if (k.mid === 'otherStopStartY') { S.server = 'ended'; S.yStarted = true; localStorage.setItem(KEY, JSON.stringify({ slug: k.Y, mode: 'no' })); }
  await tick(8);
  gatedC = false; gatedP = false; relC(); relP();
  await Promise.all(pend.map((p) => Promise.resolve(p).catch(() => null))); await tick(25);
  S.stopError = false;
  const midState = { active: liveIsActive(), has: liveHasSession() };
  // --- 最後の操作 ---
  let finStop = null;
  if ((k.fin === 'stop' || k.fin === 'stopFail') && liveHasSession()) { if (stopAskedAt < 0) stopAskedAt = S.calls.length; S.stopError = (k.fin === 'stopFail'); finStop = await liveStopBroadcastUI(setSt); S.stopError = false; liveRefreshToggleUI(); await tick(15); }
  const recRaw = localStorage.getItem(KEY); let rec = null; try { rec = JSON.parse(recRaw); } catch (e) {}
  const out = {
    calls: S.calls.slice(), serverEnd: S.server, mid: midState, stopRes: stopRes, finStop: finStop, stopAskedAt: stopAskedAt,
    active: liveIsActive(), has: liveHasSession(), rec: rec, timer: _livePublishTimer != null, modeNow: _liveDisplayMode,
    status: document.getElementById('liveStatus').textContent,
    barShown: getComputedStyle(document.getElementById('live-bar')).display !== 'none', barMsg: document.getElementById('live-bar-status').textContent,
    btn: document.getElementById('liveToggleBtn').textContent
  };
  // P9 用: 「成績の送信は止まっています」と出ている状態から「QRを見せる」で再開できるか（マニュアルの案内どおり）
  out.qrTried = false;
  if (out.has && !out.active && /成績の送信は止まっています/.test(out.barMsg) && !location.hash) {
    out.qrTried = true; const n0 = S.calls.length;
    document.getElementById('liveBarQrBtn').click(); await tick(40);
    out.qrActive = liveIsActive(); out.qrPubs = S.calls.slice(n0).filter((c) => c.name === 'publish_live_snapshot').length;
    out.qrBar = document.getElementById('live-bar-status').textContent;
    const ov2 = document.getElementById('live-qr-overlay'); if (ov2 && ov2.parentNode) ov2.parentNode.removeChild(ov2);
  }
  localStorage.removeItem(KEY); _liveResumePending = null;
  if (location.hash) { location.hash = ''; await tick(5); }
  return out;
};

(async () => {
  console.log('E2E target:', TARGET);
  const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(TARGET); await page.waitForTimeout(300);
  await page.evaluate(() => {
    state.classes = [{ id:'A', name:'Aクラス', started:true }];
    state.players = { A:[['架空 太郎','かくう たろう'],['試験 次郎','しけん じろう']].map((n,i) => ({ id:'p'+(i+1), name:n[0], yomi:n[1], entry_no:i+1, member:'member', grade:'ippan', cls:'A' })) };
    state.results = { A:[] }; state.pairings = { A:[{p1:'p1',p2:'p2'}] }; state.rounds = 4; save();
    window.__baseState = localStorage.getItem(STORAGE_KEY);
  });

  const viol = {}; let nViol = 0, nCase = 0, nP2 = 0, nP9 = 0;
  const bad = (p, k, why) => { nViol++; const key = p; (viol[key] = viol[key] || []).push('[' + k.ctx.id + '｜' + k.trigger + '｜待ち=' + k.gate + '｜途中=' + k.mid + '｜最後=' + k.fin + '] ' + why); };
  for (const k of cases) {
    nCase++;
    const r = await page.evaluate(RUN, Object.assign({ X: X, Y: Y }, k));
    const pubs = r.calls.filter((c) => c.name === 'publish_live_snapshot');
    const stops = r.calls.filter((c) => c.name === 'stop_live_session');
    const stopPressed = (k.mid === 'stop' || k.mid === 'stopFail' || (k.fin === 'stop' && r.stopAskedAt >= 0));
    const midStop = (k.mid === 'stop' || k.mid === 'stopFail');
    // P1
    const forbid = k.ctx.route === 'viewer' || k.ctx.rec === 'changed' || k.ctx.server === 'ended' ||
      ['stop', 'stopFail', 'otherSave', 'otherResetMarked', 'otherResetBare', 'otherMarkOnly', 'thisRestore', 'toViewer', 'otherStopStartY'].indexOf(k.mid) >= 0;
    if (forbid && pubs.length) bad('P1 送ってはいけないときに成績を送った', k, '送信 ' + pubs.length + ' 回');
    if (r.stopAskedAt >= 0 && r.calls.slice(r.stopAskedAt).some((c) => c.name === 'publish_live_snapshot')) bad('P1 停止を押したあとに成績を送った', k, '');
    // P2
    if (!forbid && k.ctx.auth === 'ok' && k.ctx.route === 'op') {
      nP2++;
      if (!pubs.length || !r.mid.active) bad('P2 じゃまが無いのに送信が再開しない', k, '送信 ' + pubs.length + ' 回・引き継ぎ ' + r.mid.active);
    }
    // P3 / P4
    const lastStopOk = (r.finStop && r.finStop.ok) || (!r.finStop && r.stopRes && r.stopRes.ok);
    const canStop = (k.ctx.auth === 'ok');
    if (stopPressed && lastStopOk) {
      if (r.has || r.active || r.timer) bad('P3 停止が通ったのに配信中の表示・送信の予約が残った', k, JSON.stringify({ has: r.has, active: r.active, timer: r.timer }));
      if (r.rec && r.rec.slug === X) bad('P3 停止が通ったのに控えが残った', k, '');
      if (r.btn !== '📡 ライブ配信を開始') bad('P3 停止が通ったのにボタンが「開始」に戻らない', k, r.btn);
      if (!canStop && k.ctx.server === 'public' && k.mid !== 'otherStopStartY') bad('P4 止められないはずの状況で「停止できた」ことになった', k, k.ctx.auth);
    }
    const xGone = !(r.rec && r.rec.slug === X);
    const xReallyEnded = (r.serverEnd === 'ended');
    if (xGone && !xReallyEnded && k.mid !== 'otherStopStartY') bad('P4 配信が続いているのに控えが消えた', k, 'server=' + r.serverEnd);
    if (!xGone && k.ctx.route === 'op' && k.mid !== 'toViewer' && !r.has) bad('P4 控えがあるのに止めるボタンが出ない', k, '');
    if (stopPressed && canStop && k.fin === 'stop' && !lastStopOk && r.serverEnd !== 'ended') bad('P3 ログインOKで停止を押したのに止まらない', k, r.status);
    if (stopPressed && canStop && k.fin === 'stop' && k.mid !== 'otherStopStartY' && !stops.length && k.ctx.server !== 'ended') bad('P3 停止を押したのに停止を送っていない', k, r.status);
    if (/配信を停止しました/.test(r.status) && r.serverEnd === 'public') bad('P4 配信が続いているのに「停止しました」と出た', k, '');
    // P8 バーの文言と実際の状態が食い違わない（マニュアルはこの文言で見分けさせている）
    const saysStopped = /成績の送信は止まっています|成績は送っていません/.test(r.barMsg);
    if (r.barShown && saysStopped && r.active) bad('P8 バーは「送信が止まっている」と言うのに、実際は送信中', k, r.barMsg);
    if (r.barShown && r.has && !r.active && k.mid !== 'toViewer' && k.ctx.route === 'op' && !saysStopped) bad('P8 送信が止まっているのに、バーがそう言わない', k, r.barMsg);
    if (r.has && k.ctx.route === 'op' && k.mid !== 'toViewer' && !r.barShown) bad('P8 配信が続いているのにバーが出ていない', k, '');
    // P9 「成績の送信は止まっています」と出ていて、ログインOK・配信が公開中なら、「QRを見せる」で送信が再開する
    if (r.qrTried && k.ctx.auth === 'ok' && r.serverEnd === 'public') {
      nP9++;
      if (!(r.qrActive && r.qrPubs >= 1)) bad('P9 「送信は止まっています」から「QRを見せる」で再開しない', k, r.barMsg + ' → ' + r.qrBar);
    }
    // P5
    if (stops.some((c) => c.slug !== X)) bad('P5 控えと違う公開コードを止めた', k, stops.map((c) => c.slug).join(','));
    if (pubs.some((c) => c.slug !== X)) bad('P5 控えと違う公開コードへ送った', k, '');
    if (r.calls.some((c) => c.name === 'start_live_session')) bad('P5 新しい配信を勝手に始めた', k, '');
    // P6
    if (k.mid === 'otherStopStartY' && !(r.rec && r.rec.slug === Y)) bad('P6 別の画面が始めた配信の控えを消した', k, JSON.stringify(r.rec));
    // P7
    if (pubs.some((c) => !/"name":"1番"/.test(c.json) || /架空|太郎|試験|次郎|かくう|しけん/.test(c.json))) bad('P7 「番号のみ」の配信で名前を送った', k, '');
  }
  const keys = Object.keys(viol);
  console.log('場面 ' + nCase + ' 通り（うち「送信が再開するはず」' + nP2 + ' 通り）');
  for (const p of ['P1 送ってはいけないときに成績を送った', 'P1 停止を押したあとに成績を送った', 'P2 じゃまが無いのに送信が再開しない', 'P3 停止が通ったのに配信中の表示・送信の予約が残った', 'P3 停止が通ったのに控えが残った', 'P3 停止が通ったのにボタンが「開始」に戻らない', 'P3 ログインOKで停止を押したのに止まらない', 'P3 停止を押したのに停止を送っていない', 'P4 止められないはずの状況で「停止できた」ことになった', 'P4 配信が続いているのに控えが消えた', 'P4 控えがあるのに止めるボタンが出ない', 'P4 配信が続いているのに「停止しました」と出た', 'P8 バーは「送信が止まっている」と言うのに、実際は送信中', 'P8 送信が止まっているのに、バーがそう言わない', 'P8 配信が続いているのにバーが出ていない', 'P9 「送信は止まっています」から「QRを見せる」で再開しない', 'P5 控えと違う公開コードを止めた', 'P5 控えと違う公開コードへ送った', 'P5 新しい配信を勝手に始めた', 'P6 別の画面が始めた配信の控えを消した', 'P7 「番号のみ」の配信で名前を送った']) {
    const v = viol[p] || [];
    if (!v.length) console.log('  ✓ ' + p.replace(/^(P\d) /, '$1 違反なし: ') + '（全 ' + nCase + ' 通り）');
    else { console.log('  ✗ FAIL: ' + p + ' — ' + v.length + ' 通り'); v.slice(0, 6).forEach((x) => console.log('      ' + x)); }
  }
  console.log('  （P9 を確かめた場面 ' + nP9 + ' 通り）');
  if (nP9 < 8) { nViol++; console.log('  ✗ FAIL: P9 を確かめた場面が少なすぎる（' + nP9 + '）'); }
  if (nP2 < 8) { nViol++; console.log('  ✗ FAIL: 「送信が再開するはず」の場面が少なすぎる（' + nP2 + '）'); }
  if (errs.length) { nViol++; console.log('  ✗ FAIL: ページのエラー ' + errs[0]); } else console.log('  ✓ ページのエラーが無い');
  await browser.close();
  console.log('LIVE-RESUME-MATRIX-001 E2E: 場面=' + nCase + ' 違反=' + nViol + ' FAIL=' + (nViol ? 1 : 0));
  process.exit(nViol ? 1 : 0);
})();
