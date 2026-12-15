#!/usr/bin/env node
// Playwright E2E: SIM-PAGE-001（通しテストのブラウザ版ページ test/tools/sim_page/index.html が動くこと）
//   このページはステージングにだけ置き、Safari・実機で通しテストを回すために使う。
//   ここでは「ページそのものが壊れていないか」を Chromium で確かめる:
//     P1 10 大会を回して「違反なし」で終わる（中身は tournament_sim_001 と同じ core）
//     P2 回した量が空でない
//     P3 終わったあと、このブラウザの保存データがテスト前と完全に同じ（ログイン情報 sb- も含めて）
//     P4 途中でページを閉じても、開き直すと「テスト前のデータに戻す」が出て、押すと完全に戻る
//     P5 ステージング以外のホスト名では実行できない
//     P7 途中で終わった控えが残ったまま再実行し、実行中に「テスト前のデータに戻す」を押しても元のデータを失わない
//     P8 クラウドの確認ができなかったとき（設定なし）は「違反なし」と表示しない
//   保証しないこと: Safari・実機での動き（それを確かめるのがこのページの役目）／本物のクラウドへの送信。
//   アプリ本体と同じ場所から配る必要があるので、テストの中で小さな配信サーバーを立てる（127.0.0.1 のみ）。
const path = require('path');
const fs = require('fs');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = process.argv[2] && !process.argv[2].startsWith('http') ? path.resolve(process.argv[2]) : path.join(ROOT, 'shogi_v4.html');
const EXEC = process.env.PW_CHROME || undefined;
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } }

// ステージングと同じ並び: /shogi_v4.html と /sim/index.html・/sim/tournament_sim_core.js
const FILES = {
  '/shogi_v4.html': APP,
  '/sim/index.html': path.join(ROOT, 'test', 'tools', 'sim_page', 'index.html'),
  '/sim/tournament_sim_core.js': path.join(ROOT, 'test', 'lib', 'tournament_sim_core.js')
};
function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = FILES[req.url.split('?')[0]];
      if (!f) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

(async () => {
  const srv = await serve(), base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch({ executablePath: EXEC });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push(String(e.message)));
  pg.on('dialog', (d) => { errs.push('dialog: ' + d.message()); d.accept().catch(() => {}); });
  await pg.route('**/*', (r) => r.request().url().startsWith(base + '/') ? r.continue() : r.abort());
  const dump = () => pg.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]])); });

  // 利用者のデータに見立てたもの（架空）を先に入れておく
  await pg.goto(base + '/shogi_v4.html');
  await pg.waitForFunction(() => typeof addPlayer === 'function');
  await pg.evaluate(() => {
    __setAppModalTestResolver(function (t) { return t === 'prompt' ? '' : true; });
    ['架空 利用者1', '架空 利用者2', '架空 利用者3'].forEach(function (n) { document.getElementById('inp-name').value = n; document.getElementById('inp-class').value = 'A'; addPlayer(); });
    localStorage.setItem('sb-simtest-auth-token', 'dummy-not-a-real-token');
    localStorage.setItem('some_other_key', 'そのまま残るはず');
  });
  const before = await dump();
  ok(JSON.parse(before).length >= 3 && before.indexOf('架空 利用者2') > 0, 'P0 前提: テスト前のデータ（参加者 3 人・ログイン情報・その他）が入っている');

  // P1〜P3
  await pg.goto(base + '/sim/index.html');
  await pg.selectOption('#selCount', '10');
  await pg.click('#btnStart');
  await pg.waitForFunction(() => !document.getElementById('btnStart').disabled && /結果:/.test(document.getElementById('log').innerText), null, { timeout: 150000 });
  const sum = await pg.evaluate(() => document.getElementById('summary').innerText);
  const log = await pg.evaluate(() => document.getElementById('log').innerText);
  ok(/結果: 違反なし（10 大会/.test(sum), 'P1 10 大会を回して「違反なし」（' + sum.replace(/\s+/g, ' ') + '）');
  const m = /確定した回戦 (\d+)・卓 (\d+)・不戦勝 (\d+)/.exec(log) || [];
  ok(Number(m[1]) >= 30 && Number(m[2]) >= 30 && Number(m[3]) >= 5 && /2 台で分担: [1-9]/.test(log), 'P2 回した量が空でない（回戦 ' + m[1] + '・卓 ' + m[2] + '・不戦勝 ' + m[3] + '・分担あり）');
  ok((await dump()) === before && /テスト前のデータに戻しました/.test(log), 'P3 終わったあと、保存データがテスト前と完全に同じ（ログイン情報も）');

  // P4 途中で閉じる
  await pg.selectOption('#selCount', '40');
  await pg.click('#btnStart');
  await pg.waitForFunction(() => /実行中… [3-9] \//.test(document.getElementById('summary').innerText), null, { timeout: 60000 });
  const mid = await dump();
  await pg.goto(base + '/sim/index.html');
  ok(mid !== before && await pg.isVisible('#resume'), 'P4a 途中で閉じると保存データはテスト中のもの → 開き直すと「テスト前のデータに戻す」が出る');
  // P7 控えが残ったまま再実行 → 実行中に「戻す」を押す（押せないはず。無理に呼んでも効かない）→ 終わると元どおり
  await pg.selectOption('#selCount', '10');
  await pg.click('#btnStart');
  await pg.waitForFunction(() => /実行中… [3-9] \//.test(document.getElementById('summary').innerText), null, { timeout: 60000 });
  const midRun = await pg.evaluate(() => { const b = document.getElementById('btnRestore'); const d = b.disabled; b.disabled = false; b.click(); return { disabled: d, backup: localStorage.getItem('simpage_backup_v1') != null }; });
  ok(midRun.disabled === true && midRun.backup === true, 'P7a 実行中は「テスト前のデータに戻す」を押せず、無理に押しても控えは消えない');
  await pg.waitForFunction(() => !document.getElementById('btnStart').disabled && /結果:/.test(document.getElementById('log').innerText), null, { timeout: 150000 });
  ok((await dump()) === before && !(await pg.isVisible('#resume')), 'P7b 控えが残ったまま再実行しても、終わるとテスト前のデータに完全に戻る');

  // P8 クラウドの確認ができないとき（このテスト用サーバーにはクラウド設定が無い）は「違反なし」と出さない
  await pg.check('#chkCloud');
  await pg.click('#btnStart');
  await pg.waitForFunction(() => !document.getElementById('btnStart').disabled && /結果:/.test(document.getElementById('log').innerText), null, { timeout: 150000 });
  const sum8 = await pg.evaluate(() => ({ t: document.getElementById('summary').innerText, ng: !!document.querySelector('#summary .ng'), log: document.getElementById('log').innerText }));
  ok(/クラウドの確認ができていません/.test(sum8.t) && !/結果: 違反なし/.test(sum8.t) && sum8.ng && !/結果: 違反なし/.test(sum8.log), 'P8 クラウドの確認ができなかったら「違反なし」と出さず赤で知らせる（' + sum8.t.replace(/\s+/g, ' ') + '）');
  ok((await dump()) === before, 'P8b そのあとも保存データはテスト前と同じ');

  // P4b 途中で閉じた控えから戻す
  await pg.selectOption('#selCount', '40');
  await pg.click('#btnStart');
  await pg.waitForFunction(() => /実行中… [3-9] \//.test(document.getElementById('summary').innerText), null, { timeout: 60000 });
  await pg.goto(base + '/sim/index.html');
  await pg.click('#btnRestore');
  ok((await dump()) === before && !(await pg.isVisible('#resume')), 'P4b 「テスト前のデータに戻す」で完全に元どおりになり、表示が消える');

  // P5 ステージング以外のホスト名では実行しない（別のホスト名で同じページを配って、実際に開く）
  await pg.unroute('**/*');
  await pg.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'other-host.test') { const f = FILES[u.pathname]; if (f) return r.fulfill({ status: 200, contentType: f.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8', body: fs.readFileSync(f) }); return r.fulfill({ status: 404, body: '' }); }
    return r.request().url().startsWith(base + '/') ? r.continue() : r.abort();
  });
  await pg.goto('http://other-host.test/sim/index.html');
  const other = await pg.evaluate(() => ({ disabled: document.getElementById('btnStart').disabled, text: document.getElementById('summary').innerText }));
  ok(other.disabled === true && /ステージング専用/.test(other.text), 'P5 ステージング以外のホスト名（other-host.test）では開始ボタンを押せず、理由が出る');
  ok(errs.length === 0, 'P6 例外・予期しないダイアログなし' + (errs[0] ? '（' + errs[0].slice(0, 120) + '）' : ''));

  await browser.close(); srv.close();
  console.log('SIM-PAGE-001 e2e: ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(String(e.stack || e).slice(0, 1200)); process.exit(1); });
