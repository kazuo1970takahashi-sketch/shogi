#!/usr/bin/env node
// Playwright E2E: CLOUD-EXPORT-001（クラウド管理 → 幹事管理 →「クラウドのデータを書き出す」）
//   app/index.html を実ブラウザで開き、supabase-js を「メモリ上の表を持つ偽物」に差し替える。外部通信なし・架空データのみ。
//   確かめること:
//     ・管理者: ボタンを押すとファイルが 1 つ保存され、中身がクラウドの表と一致する（1000 行を超える表も全部）
//     ・クラウドへは 1 回も書かない
//     ・読めなかったとき・つながりが食い違ったときは、保存せず赤で理由を出す
//     ・幹事（管理者でない）には出ない／スマホ幅ではみ出さない・ボタンが押せる大きさ
// 使い方: node test/e2e/cloud_export_001.e2e.js   終了コード 0=全PASS / 1=失敗。
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const APP_DIR = path.resolve(__dirname, '..', '..', 'app');
const TARGET = 'file://' + path.join(APP_DIR, 'index.html');
const EXEC = process.env.PW_CHROME || undefined;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };

function seedDb(nMembers) {
  const C = 'c-1', db = { clubs: [{ id: C, name: '架空支部' }, { id: 'c-2', name: '他クラブ' }], organizers: [], members: [], players: [], tournaments: [], entries: [], tournament_snapshots: [] };
  db.organizers.push({ id: 'o-1', club_id: C, email: 'owner@example.com', display_name: '架空 代表', role: 'owner', status: 'active', user_id: 'u-owner' });
  db.organizers.push({ id: 'o-2', club_id: C, email: 'admin@example.com', display_name: '架空 管理', role: 'admin', status: 'active', user_id: 'u-admin' });
  db.organizers.push({ id: 'o-9', club_id: 'c-2', email: 'x@example.com', display_name: '他', role: 'owner', status: 'active', user_id: 'u-x' });
  for (let i = 0; i < nMembers; i++) { const id = 'm_' + String(i).padStart(5, '0'); db.members.push({ member_id: id, club_id: C, name: '架空 ' + i + '番', yomi: 'かくう', grade: 'ippan' }); db.players.push({ id: 'p-' + String(i).padStart(5, '0'), club_id: C, member_id: id }); }
  db.members.push({ member_id: 'm_x', club_id: 'c-2', name: '他クラブ 一郎' });
  db.tournaments.push({ id: 't-1', club_id: C, name: '十二月例会（架空）', date: '2026-12-12' });
  db.tournament_snapshots.push({ tournament_id: 't-1', club_id: C, snapshot: { schema_version: 1, meta: { title: '十二月例会（架空）' } } });
  for (let i = 0; i < nMembers; i++) db.entries.push({ id: 'e-' + String(i).padStart(5, '0'), club_id: C, tournament_id: 't-1', player_id: 'p-' + String(i).padStart(5, '0'), class: 'A', wins: i % 4, tiebreak: 1.5 });
  return db;
}
function stubSupabase(db, me, opt) {
  return `
  (function(){
    var DB = ${JSON.stringify(db)}, ME = ${JSON.stringify(me)}, OPT = ${JSON.stringify(opt || {})};
    window.__writes = []; window.__reads = [];
    function res(data, error){ return Promise.resolve({ data: (data===undefined?null:data), error: error||null }); }
    function builder(table){
      var st = { op:'select', eq:{}, order:null, range:null };
      var b = new Proxy(function(){}, { get: function(_t, prop){
        if (prop === 'then') return function(onOk, onNg){
          var out;
          if (st.op !== 'select') { window.__writes.push({ table: table, op: st.op }); out = res([]); }
          else {
            window.__reads.push({ table: table, range: st.range });
            if (OPT.failTable === table && st.range) out = res(null, { message: 'stub-fail' });
            else {
              var rows = (DB[table] || []).filter(function(r){ for (var k in st.eq) { if (r[k] !== st.eq[k]) return false; } return true; });
              if (st.order) rows = rows.slice().sort(function(x,y){ return String(x[st.order]) < String(y[st.order]) ? -1 : 1; });
              if (st.range) rows = rows.slice(st.range[0], st.range[1] + 1);
              if (OPT.dropLastPlayer && table === 'players' && st.range && rows.length) rows = rows.slice(0, rows.length - 1);
              out = res(JSON.parse(JSON.stringify(rows)));
            }
          }
          return out.then(onOk, onNg);
        };
        return function(){ var a = arguments;
          if (prop === 'update' || prop === 'insert' || prop === 'delete' || prop === 'upsert') st.op = prop;
          else if (prop === 'eq') st.eq[a[0]] = a[1];
          else if (prop === 'order') st.order = a[0];
          else if (prop === 'range') st.range = [a[0], a[1]];
          return b; };
      } });
      return b;
    }
    window.supabase = { createClient: function(){ return {
      auth: { getSession: function(){ return res({ session: { user: { id: ME.userId, email: ME.email } } }); },
        onAuthStateChange: function(){ return { data: { subscription: { unsubscribe: function(){} } } }; }, signOut: function(){ return res({}); } },
      rpc: function(name){ window.__writes.push({ rpc: name });
        if (name === 'claim_organizer_seat') return res([{ club_id:'c-1', club_name:'架空支部', role: ME.role, status:'active', display_name: ME.name }]);
        return res([]); },
      from: function(t){ return builder(t); },
      channel: function(){ return { on: function(){ return this; }, subscribe: function(){ return this; } }; }, removeChannel: function(){}
    }; } };
  })();`;
}
async function open(browser, db, me, opt, viewport) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 414, height: 896 }, acceptDownloads: true });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', (e) => errs.push(String(e.message)));
  await pg.route('**/*', (r) => { const u = r.request().url();
    if (/\/config\.js(\?|$)/.test(u)) return r.fulfill({ contentType: 'application/javascript', body: "window.SHOGI_CLOUD_CONFIG={url:'https://stub.invalid',publishableKey:'sb_publishable_stub'};" });
    if (u.startsWith('file:') || u.startsWith('blob:')) return r.continue();
    return r.abort(); });
  await pg.addInitScript(stubSupabase(db, me, opt));
  await pg.goto(TARGET);
  await pg.waitForSelector('#appNav');
  return { ctx, pg, errs };
}
const ADMIN = { userId: 'u-admin', email: 'admin@example.com', role: 'admin', name: '架空 管理' };
const KANJI = { userId: 'u-kanji', email: 'kanji@example.com', role: 'organizer', name: '架空 幹事' };
const status = (pg) => pg.evaluate(() => { var m = document.getElementById('exportStatus'); return { text: m.textContent, cls: m.className }; });

(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });

  console.log('【A. 管理者が書き出す（会員 1203 名＝1000 行を超える）】');
  {
    const db = seedDb(1203);
    const { ctx, pg, errs } = await open(browser, db, ADMIN);
    await pg.click('.nav-pill[data-nav="sec-admin"]');
    await pg.waitForSelector('#exportRunBtn');
    ok((await pg.textContent('#exportLast')) === 'この端末では、まだ書き出していません。', 'A1 はじめは「まだ書き出していません」');
    const writesBefore = await pg.evaluate(() => window.__writes.filter((w) => !w.rpc).length);
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#exportRunBtn')]);
    await pg.waitForFunction(() => document.getElementById('exportStatus').textContent.indexOf('書き出しました') >= 0);
    ok(/^shogi-cloud-backup_\d{8}\.json$/.test(dl.suggestedFilename()), 'A2 ファイルが 1 つ保存される（' + dl.suggestedFilename() + '）');
    const obj = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    ok(obj.format === 'shogi-tour-cloud-export' && obj.schema_version === 1 && obj.club_id === 'c-1' && obj.club_name === '架空支部' && /^\d{4}-\d\d-\d\dT/.test(obj.exported_at), 'A3 形式・クラブ・日時が入っている');
    const mine = (t) => db[t].filter((r) => (t === 'clubs' ? r.id : r.club_id) === 'c-1');
    const same = (t, key) => JSON.stringify(obj.tables[t].slice().sort((a, b) => (String(a[key]) < String(b[key]) ? -1 : 1))) === JSON.stringify(mine(t).slice().sort((a, b) => (String(a[key]) < String(b[key]) ? -1 : 1)));
    ok(same('members', 'member_id') && obj.tables.members.length === 1203, 'A4 会員 1203 名が全部・そのまま入っている');
    ok(same('players', 'id') && same('entries', 'id') && obj.tables.entries.length === 1203, 'A5 選手・成績も全部・そのまま');
    ok(same('clubs', 'id') && same('organizers', 'id') && same('tournaments', 'id') && same('tournament_snapshots', 'tournament_id'), 'A6 クラブ・幹事・大会・星取表もそのまま');
    ok(JSON.stringify(obj).indexOf('他クラブ') < 0, 'A7 他クラブの行は入っていない');
    const st = await status(pg);
    ok(st.text === '書き出しました：会員 1203 名・大会 1 件・成績 1203 件・星取表 1 件・幹事 2 名' && st.cls.indexOf('msg-ok') >= 0, 'A8 結果に件数が出る（' + st.text + '）');
    ok(/^この端末での前回の書き出し: \d{4}年\d{1,2}月\d{1,2}日（今日）$/.test(await pg.textContent('#exportLast')), 'A9 「前回の書き出し」が今日になる');
    ok((await pg.evaluate(() => window.__writes.filter((w) => !w.rpc).length)) === writesBefore, 'A10 クラウドへは 1 回も書いていない');
    ok((await pg.evaluate(() => document.getElementById('exportRunBtn').disabled)) === false, 'A11 終わったらボタンがまた押せる');
    await pg.reload(); await pg.waitForSelector('#appNav'); await pg.click('.nav-pill[data-nav="sec-admin"]');
    ok(/（今日）$/.test(await pg.textContent('#exportLast')), 'A12 開き直しても「前回の書き出し」が残っている');
    ok(errs.length === 0, 'A13 ページのエラー 0 件（' + errs.join(' / ') + '）');
    await ctx.close();
  }

  console.log('【B. うまくいかないとき】');
  {
    let { ctx, pg } = await open(browser, seedDb(5), ADMIN, { failTable: 'entries' });
    await pg.click('.nav-pill[data-nav="sec-admin"]'); await pg.waitForSelector('#exportRunBtn');
    let got = false; pg.on('download', () => { got = true; });
    await pg.click('#exportRunBtn');
    await pg.waitForFunction(() => document.getElementById('exportStatus').className.indexOf('msg-err') >= 0);
    let st = await status(pg);
    ok(/^書き出せませんでした（entries）/.test(st.text) && !got, 'B1 途中の表を読めなければ、保存せず赤で出す（' + st.text + '）');
    ok((await pg.textContent('#exportLast')) === 'この端末では、まだ書き出していません。' && !(await pg.evaluate(() => document.getElementById('exportRunBtn').disabled)), 'B2 「前回の書き出し」は変わらず、ボタンはまた押せる');
    await ctx.close();
    ({ ctx, pg } = await open(browser, seedDb(5), ADMIN, { dropLastPlayer: true }));
    await pg.click('.nav-pill[data-nav="sec-admin"]'); await pg.waitForSelector('#exportRunBtn');
    got = false; pg.on('download', () => { got = true; });
    await pg.click('#exportRunBtn');
    await pg.waitForFunction(() => document.getElementById('exportStatus').className.indexOf('msg-err') >= 0);
    st = await status(pg);
    ok(/途中でデータが変わった可能性/.test(st.text) && !got, 'B3 表どうしのつながりが食い違ったら、保存せずやり直しを促す（' + st.text + '）');
    await ctx.close();
  }

  console.log('【C. 出る人・見た目】');
  {
    let { ctx, pg } = await open(browser, seedDb(3), KANJI);
    ok((await pg.evaluate(() => !!document.getElementById('exportPanel') || !!document.getElementById('exportRunBtn'))) === false, 'C1 幹事（管理者でない）の画面には出ない');
    await ctx.close();
    ({ ctx, pg } = await open(browser, seedDb(3), ADMIN, null, { width: 375, height: 800 }));
    await pg.click('.nav-pill[data-nav="sec-admin"]'); await pg.waitForSelector('#exportRunBtn');
    const m = await pg.evaluate(() => { var b = document.getElementById('exportRunBtn').getBoundingClientRect(), p = document.getElementById('exportPanel');
      var fs = Array.prototype.map.call(p.querySelectorAll('h2,p,button'), function (e) { return parseFloat(getComputedStyle(e).fontSize); });
      return { h: b.height, right: b.right, over: document.documentElement.scrollWidth - document.documentElement.clientWidth, minFont: Math.min.apply(null, fs), inline: p.querySelectorAll('[style]').length }; });
    ok(m.h >= 44 && m.right <= 375, 'C2 スマホ幅（375px）でボタンが押せる大きさ（高さ ' + m.h + 'px）・画面に収まる');
    ok(m.over <= 0, 'C3 横にはみ出さない（' + m.over + 'px）');
    ok(m.inline === 0, 'C4 パネルにインライン style が無い');
    console.log('    （参考）パネル内の最小の文字 ' + m.minFont + 'px');
    await pg.screenshot({ path: '/tmp/cloud_export_375.png', fullPage: false });
    await pg.locator('#exportPanel').screenshot({ path: '/tmp/cloud_export_panel.png' });
    await ctx.close();
  }
  await browser.close();
  console.log('  CLOUD-EXPORT-001 e2e: PASS ' + pass + '件 / FAIL ' + fail + '件');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
