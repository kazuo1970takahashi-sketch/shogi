#!/usr/bin/env node
// Playwright E2E: STALE-TAB-GUARD-001
//   同じブラウザで画面（タブ）を 2 つ開いたとき、古い画面が、別の画面の新しい成績を上書き・配信しない。
//   本当に 2 つのページを開き、ボタンを実際に押す（保存領域は共有）。クラウドは差し替え。架空の名前のみ。
//   「知らせを取りこぼした画面」= storage・focus・visibilitychange・pageshow を届かなくした画面（止まっていたタブの再現）。
//   保証しないこと: 別の端末・別のブラウザ。2 つの画面の入力を 1 つにまとめること。
// 使い方: node test/e2e/stale_tab_guard_001.e2e.js [HTML|URL]   終了コード 0=全PASS / 1=失敗
const path = require('path');
const { chromium } = require('playwright');
const arg = process.argv[2];
const TARGET = arg ? (arg.startsWith('http') ? arg : 'file://' + path.resolve(arg)) : 'file://' + path.resolve(__dirname, '..', '..', 'shogi_v4.html');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const INIT = () => {
  ['storage', 'focus', 'pageshow'].forEach((t) => window.addEventListener(t, (e) => { if (window.__miss) e.stopImmediatePropagation(); }, true));
  document.addEventListener('visibilitychange', (e) => { if (window.__miss) e.stopImmediatePropagation(); }, true);
  document.addEventListener('DOMContentLoaded', () => {
    window.loadCloudDeps = () => Promise.resolve(localStorage.getItem('__net') === 'off' ? { offline: true } : { offline: false, cfg: true, sb: true });
    window.SHOGI_CLOUD_CONFIG = window.SHOGI_LIVE_PUBLIC_CONFIG = { url: 'https://example.test', publishableKey: 'k' };
    window.loadLivePublicConfig = () => Promise.resolve(true);
    window.supabase = { createClient: () => ({
      auth: { getSession: () => Promise.resolve({ data: { session: { user: { id: 'u' } } } }) },
      rpc: (n, a) => { if (n === 'publish_live_snapshot') window.__pub(JSON.stringify(a.payload)); return Promise.resolve({ data: n === 'start_live_session' ? 'live-demoDEMOdemo0123456789abcdef01' : true, error: null }); } }) };
    window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ payload: {}, updated_at: 'x' }) });
  });
};
(async () => {
  console.log('E2E target:', TARGET);
  const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
  const errs = [];
  const world = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pubs = []; await ctx.addInitScript(INIT);
    await ctx.exposeBinding('__pub', (src, j) => { pubs.push({ page: src.page, rounds: (JSON.parse(j).state.results.A || []).length }); });
    const open = async (hash) => { const p = await ctx.newPage(); p.setDefaultTimeout(4000); p.on('pageerror', (e) => errs.push(String(e))); p.on('dialog', (d) => d.accept()); await p.goto(TARGET + (hash || '')); await p.waitForTimeout(450); return p; };
    return { ctx, open, pubs };
  };
  const okModal = async (p) => { for (let i = 0; i < 3; i++) { const m = p.locator('#app-modal .app-modal-ok'); if (await m.isVisible().catch(() => false)) { await m.click(); await p.waitForTimeout(150); } } };
  const setup = async (p) => { for (const n of ['架空一', '架空二', '架空三', '架空四']) { await p.fill('#inp-name', n); await p.click('#addBtn'); await p.waitForTimeout(40); await okModal(p); } await p.click('#tab-tournament'); await p.click('#startBtnClass_A'); await p.waitForTimeout(200); await okModal(p); };
  const winRound = async (p) => { await p.click('#tab-tournament'); for (let i = 0; i < 2; i++) { await p.click('#wb_A_' + i + '_p1'); await p.waitForTimeout(40); } await p.click('#submitBtn_A'); await p.waitForTimeout(250); await okModal(p); };
  const disk = (p) => p.evaluate(() => { const r = localStorage.getItem('shogi_v4'); return r === null ? null : JSON.parse(r).results.A.length; });
  const raw = (p) => p.evaluate(() => localStorage.getItem('shogi_v4'));
  const notice = (p) => p.evaluate(() => { const e = document.getElementById('stale-tab-notice'); return e ? e.innerText : ''; });
  const miss = (p) => p.evaluate(() => { window.__miss = true; });
  const tapWin = async (p) => { await p.click('#tab-tournament'); await p.click('#wb_A_0_p2'); await p.waitForTimeout(150); };
  const startLive = async (p) => { await p.evaluate(() => { liveStartBroadcastUI(() => {}); }); await p.waitForTimeout(200); await okModal(p); await p.waitForTimeout(200); };
  const menu = async (p, id) => { await p.click('#headerMenuBtn'); await p.click(id); await p.waitForTimeout(150); };
  let w, a, b;

  console.log('【A. 別の画面で更新された画面は、その場で止まる】');
  w = await world(); a = await w.open(); await setup(a); const r0 = await raw(a); b = await w.open();
  ok(await raw(a) === r0 && !(await notice(a)) && !(await notice(b)), 'A1 2つ目を開いただけでは、保存データは変わらず、案内も出ない');
  await winRound(a); await b.waitForTimeout(200);
  const t = await notice(b);
  ok(/別の画面（タブ）で、この大会が更新されました/.test(t) && /最新を読み込む/.test(t) && !/いまの操作は保存していません/.test(t), 'A2 1つ目で確定すると、2つ目に案内が出る（操作していないので「保存していません」とは言わない）');
  ok(!(await notice(a)), 'A3 操作した側には案内が出ない');
  const blocked = await b.click('#wb_A_0_p2', { timeout: 500 }).then(() => false, () => true);
  ok(blocked && await disk(a) === 1, 'A4 案内が出ている間は、うしろのボタンを押せない');
  await b.keyboard.press('Tab'); await b.keyboard.press('Escape');
  ok(await b.evaluate(() => document.activeElement.id === 'stale-tab-reload') && !!(await notice(b)), 'A5 Tab・Esc でも、うしろに移れず、閉じない');
  const box = await b.evaluate(() => { const r = document.getElementById('stale-tab-reload').getBoundingClientRect(); return { h: r.height, in: r.top >= 0 && r.bottom <= innerHeight, over: document.documentElement.scrollWidth - innerWidth }; });
  ok(box.h >= 44 && box.in && box.over <= 0, 'A6 ボタンは 44px 以上で、画面の中に収まる');
  await b.click('#stale-tab-reload'); await b.waitForTimeout(600);
  ok(!(await notice(b)) && await b.evaluate(() => state.results.A.length) === 1, 'A7 「最新を読み込む」で、確定した1回戦が見える');
  await winRound(b); await a.waitForTimeout(200);
  ok(await disk(a) === 2 && !!(await notice(a)), 'A8 読み込んだあとは続きを入力でき（2回戦ぶん保存）、今度は1つ目が止まる');
  await w.ctx.close();

  // 確認画面を出しているあいだに、別の画面が更新した（Codex #1029 P2）
  for (const key of ['Enter', 'Space']) {
    w = await world(); a = await w.open(); await setup(a); b = await w.open();
    await b.evaluate(() => { appConfirm('架空の確認', (v) => { if (v) localStorage.setItem('__confirmed', '1'); }); }); await b.waitForTimeout(150);
    await winRound(a); await b.waitForTimeout(200);
    await b.evaluate(() => { window.__old = 1; }); await b.focus('#stale-tab-reload'); await b.keyboard.press(key); await b.waitForTimeout(700);
    ok(await b.evaluate(() => !window.__old && localStorage.getItem('__confirmed') === null && state.results.A.length === 1), 'A9 確認画面の上に案内が出ても、' + key + ' は読み込み直しだけで、うしろの確認を承認しない');
    await w.ctx.close();
  }

  console.log('【B. 知らせを取りこぼした画面でも、上書きしない】');
  w = await world(); a = await w.open(); await setup(a); b = await w.open(); await miss(b); await winRound(a); await b.waitForTimeout(150);
  ok(!(await notice(b)), 'B0 前提: 知らせは届いていない');
  const before = await raw(a); await tapWin(b);
  ok(await raw(a) === before, 'B1 古い画面で勝敗を押しても、保存データは1文字も変わらない');
  ok(/いまの操作は保存していません/.test(await notice(b)), 'B2 その操作が保存されていないことを伝える');
  await b.click('#stale-tab-reload'); await b.waitForTimeout(600);
  ok(await b.evaluate(() => state.results.A.length) === 1, 'B3 読み込むと、確定した成績が残っている');
  await miss(b); await winRound(a); await b.evaluate(() => { window.__miss = false; window.dispatchEvent(new Event('focus')); });
  ok(!!(await notice(b)), 'B4 画面に戻った時点（focus）でも気づく');
  await w.ctx.close();

  console.log('【C. ライブ配信中: 古い画面から、古い成績を送らない】');
  for (const pending of [false, true]) {
    w = await world(); a = await w.open(); await setup(a); await startLive(a);
    if (pending) await a.evaluate(() => localStorage.setItem('__net', 'off'));
    b = await w.open();
    ok(await b.evaluate(() => liveHasSession()) && await b.evaluate(() => liveIsActive()) === !pending, 'C0 前提: 2つ目は' + (pending ? '引き継ぎ待ち' : '配信中'));
    await miss(b); await winRound(a); await a.waitForTimeout(2400); await a.evaluate(() => localStorage.setItem('__net', 'on'));
    const n = w.pubs.length; ok(n > 0 && w.pubs[n - 1].rounds === 1, 'C1 1つ目からは、1回戦ぶんの成績が送られている');
    await tapWin(b); await b.waitForTimeout(2600);
    ok(!w.pubs.slice(n).some((x) => x.page === b) && await disk(a) === 1, 'C2 古い画面で操作しても、そこからは何も送られない（' + (pending ? '引き継ぎ待ち＝Codex #1022 の指摘' : '配信中') + '）');
    ok(/保存とライブ配信への送信を止めています/.test(await notice(b)), 'C3 配信への送信も止めていると伝える');
    // save() を通らない送信（再送・遅れて走る送信）も、古い画面からは出ない
    const n2 = w.pubs.length;
    await b.evaluate(() => livePublishNow()); await b.waitForTimeout(400);
    ok(!w.pubs.slice(n2).some((x) => x.page === b), 'C5 古い画面で送信処理がじかに動いても（再送など）、送られない');
    await b.click('#stale-tab-reload'); await b.waitForTimeout(900); await winRound(b); await b.waitForTimeout(2600);
    ok(w.pubs[w.pubs.length - 1].page === b && w.pubs[w.pubs.length - 1].rounds === 2, 'C4 読み込んだあとは、続きの成績が送られる');
    await w.ctx.close();
  }

  console.log('【D. 全リセット・元に戻す・復元】');
  w = await world(); a = await w.open(); await setup(a); await winRound(a); b = await w.open(); await miss(b);
  await a.evaluate(() => resetAll()); await a.waitForTimeout(150); await okModal(a);
  ok(await raw(a) === null && !(await notice(a)), 'D1 前提: 1つ目で全リセットした（した側には案内が出ない）');
  await tapWin(b);
  ok(await raw(a) === null && !!(await notice(b)), 'D2 リセットの前から開いていた画面は、前の大会を保存し直さない');
  await a.click('#tab-reg'); await a.click('#reset-undo-btn'); await a.waitForTimeout(250);
  ok(await disk(a) === 1 && !(await notice(a)), 'D3 した側の「元に戻す」は、いままでどおり使える');
  await w.ctx.close();
  for (const [name, run] of [['元に戻す', 'undoLastReset()'], ['全リセット', 'resetAll()'], ['バックアップの復元', 'importTournamentBackupFromText(window.__bk)']]) {
    w = await world(); a = await w.open(); await setup(a); b = await w.open(); await miss(b);
    await b.evaluate(() => { window.__bk = serializeTournamentBackup(state, new Date().toISOString(), readClubProfileRaw()); captureResetSnapshot('all'); });
    await winRound(a); const keep = await raw(a); const undo = await a.evaluate(() => localStorage.getItem(UNDO_KEY));
    await b.evaluate((c) => { (0, eval)(c); }, run); await b.waitForTimeout(150); await okModal(b); await b.waitForTimeout(150);
    ok(await raw(a) === keep && await a.evaluate(() => localStorage.getItem(UNDO_KEY)) === undo && !!(await notice(b)), 'D4 古い画面からの「' + name + '」は、新しい成績を消さない');
    await w.ctx.close();
  }

  console.log('【E. 止めてはいけない場面】');
  w = await world(); a = await w.open(); await setup(a); await winRound(a);
  await a.evaluate(() => localStorage.clear()); await tapWin(a);
  ok(await disk(a) === 1 && !(await notice(a)), 'E1 保存領域が消えただけ（別の画面のリセットではない）なら、画面に残っている成績を保存し直せる');
  await a.evaluate(() => { window.__bk = serializeTournamentBackup(state, new Date().toISOString(), readClubProfileRaw()); });
  await a.evaluate(() => resetTournamentProgressOnly()); await a.waitForTimeout(150); await okModal(a);
  ok(await disk(a) === 0 && !(await notice(a)), 'E2 画面が1つなら、進行リセットで止まらない');
  await a.evaluate(() => importTournamentBackupFromText(window.__bk)); await a.waitForTimeout(150); await okModal(a); await a.waitForTimeout(150);
  ok(await disk(a) === 1 && !(await notice(a)), 'E3 画面が1つなら、復元で止まらない');
  await a.evaluate(() => resetAll()); await a.waitForTimeout(150); await okModal(a); await setup(a).catch(() => {});
  ok(await disk(a) === 0 && !(await notice(a)), 'E4 画面が1つなら、全リセットのあと次の大会を始められる');
  const sb = await w.open('#scoreboard'); await winRound(a); await sb.waitForTimeout(250);
  ok(!(await notice(sb)) && await sb.evaluate(() => state.results.A.length) === 1, 'E5 スマホ星取表の画面には案内を出さず、いままでどおり自動で更新される');
  await sb.evaluate(() => { location.hash = ''; }); await sb.waitForTimeout(250);
  ok(!(await notice(sb)), 'E6 星取表の画面から運営の画面に戻っても、最新なら案内は出ない');
  await w.ctx.close();
  // 保存できない端末（Codex #1029 P1）
  for (const mode of ['silent', 'throw']) {
    w = await world(); a = await w.open(); await setup(a); await winRound(a);
    await a.evaluate((m) => { const real = Storage.prototype.setItem; window.__heal = () => { Storage.prototype.setItem = real; }; Storage.prototype.setItem = function (k, v) { if (k === 'shogi_v4') { if (m === 'throw') throw new DOMException('x', 'QuotaExceededError'); return; } return real.call(this, k, v); }; }, mode);
    await tapWin(a); await a.click('#wb_A_1_p2'); await a.waitForTimeout(150); const quiet = !(await notice(a));
    await a.evaluate(() => { window.__heal(); save(); });
    ok(quiet && !(await notice(a)) && await a.evaluate(() => localStorage.getItem('shogi_v4') === JSON.stringify(state)), 'E8 保存に失敗しても（' + mode + '）案内は出ず、直ったら入力がそのまま保存される');
    await w.ctx.close();
  }
  // 古い保存場所（shogi_v3）だけに大会があり、もう書き込めない端末
  w = await world(); a = await w.open(); await setup(a); await winRound(a);
  await a.evaluate(() => { const r = localStorage.getItem('shogi_v4'); localStorage.clear(); localStorage.setItem('shogi_v3', r); }); await a.reload(); await a.waitForTimeout(450);
  const had = await a.evaluate(() => state.players.A.length);
  await a.evaluate(() => { localStorage.removeItem('shogi_v4'); Storage.prototype.setItem = function () { throw new DOMException('x', 'QuotaExceededError'); }; });
  await a.evaluate(() => resetAll()); await a.waitForTimeout(150); await okModal(a); await a.reload(); await a.waitForTimeout(450);
  ok(had === 4 && await a.evaluate(() => (state.players.A || []).length === 0 && localStorage.getItem('shogi_v3') === null), 'E9 書き込めない端末でも、全リセットした大会は開き直しても戻ってこない');
  await w.ctx.close();
  // この端末でまだ何も保存していないとき
  w = await world(); a = await w.open(); b = await w.open(); await miss(b);
  await a.fill('#inp-name', '架空一'); await a.click('#addBtn'); await a.waitForTimeout(150); const first = await raw(a);
  await b.fill('#inp-name', '架空二'); await b.click('#addBtn'); await b.waitForTimeout(150);
  ok(await raw(a) === first && !!(await notice(b)), 'E7 最初の1人を登録する前から2つ開いていても、上書きしない');
  await w.ctx.close();

  ok(errs.length === 0, 'Z 画面のエラーなし ' + errs.slice(0, 2).join(' / '));
  await browser.close();
  console.log('PASS=' + pass + ' FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('✗ 例外:', e.message); process.exit(1); });
