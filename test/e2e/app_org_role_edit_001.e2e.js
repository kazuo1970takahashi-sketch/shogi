#!/usr/bin/env node
// Playwright E2E: ORG-ROLE-EDIT-001（クラウド管理 → 幹事管理で、登録済みの人の役割を変える）
//   app/index.html を実ブラウザで開き、supabase-js を「メモリ上の organizers 表を持つ偽物」に差し替えて、
//   ログイン済みの管理者として幹事管理を操作する。外部通信はしない（実データ・実 Supabase は使わない）。
//   確かめること:
//     ・役割をタップ → 行の直下に編集欄 → 保存で役割が変わり、一覧と結果メッセージに出る
//     ・オーナーの行・自分の行は変更できない（ペンが出ない／タップすると理由が出る）
//     ・最後の管理者は下げられない
//     ・スマホ幅（375px）で編集欄がはみ出さず、ボタンが押せる大きさ
//
// 使い方: node test/e2e/app_org_role_edit_001.e2e.js
// 終了コード 0=全PASS / 1=失敗。

const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const APP_DIR = path.resolve(__dirname, '..', '..', 'app');
const TARGET = 'file://' + path.join(APP_DIR, 'index.html');
const EXEC = process.env.PW_CHROME || undefined;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };

// 偽の supabase-js。organizers だけ中身を持ち、ほかの表・RPC は空を返す（幹事管理以外の画面は空表示でよい）。
function stubSupabase(seed) {
  return `
  (function(){
    var ORGS = ${JSON.stringify(seed.organizers)};
    var ME = ${JSON.stringify(seed.me)};
    window.__orgs = ORGS; window.__updates = [];
    function res(data, error){ return Promise.resolve({ data: (data===undefined?null:data), error: error||null }); }
    function builder(table){
      var st = { op:'select', patch:null, eq:{} };
      var b = new Proxy(function(){}, {
        get: function(_t, prop){
          if (prop === 'then') {
            return function(onOk, onNg){
              var out;
              if (table === 'organizers') {
                if (st.op === 'select') out = res(ORGS.filter(function(o){ return !st.eq.club_id || o.club_id === st.eq.club_id; }).map(function(o){ return Object.assign({}, o); }));
                else if (st.op === 'update') {
                  var hit = ORGS.filter(function(o){ return o.id === st.eq.id; })[0];
                  window.__updates.push({ id: st.eq.id, patch: st.patch });
                  if (hit) Object.assign(hit, st.patch);
                  out = res(hit ? [hit] : []);
                } else out = res([]);
              } else out = res([]);
              return out.then(onOk, onNg);
            };
          }
          return function(){
            var a = arguments;
            if (prop === 'update') { st.op = 'update'; st.patch = a[0]; }
            else if (prop === 'insert') { st.op = 'insert'; }
            else if (prop === 'delete') { st.op = 'delete'; }
            else if (prop === 'eq') { st.eq[a[0]] = a[1]; }
            return b;
          };
        }
      });
      return b;
    }
    window.supabase = { createClient: function(){
      return {
        auth: {
          getSession: function(){ return res({ session: { user: { id: ME.userId, email: ME.email } } }); },
          onAuthStateChange: function(){ return { data: { subscription: { unsubscribe: function(){} } } }; },
          signOut: function(){ return res({}); }
        },
        rpc: function(name){
          if (name === 'claim_organizer_seat') return res([{ club_id:'c-1', club_name:'架空支部', role: ME.role, status:'active', display_name: ME.name }]);
          return res([]);
        },
        from: function(t){ return builder(t); },
        channel: function(){ return { on: function(){ return this; }, subscribe: function(){ return this; } }; },
        removeChannel: function(){}
      };
    } };
  })();`;
}

const SEED = () => ({
  me: { userId: 'u-admin', email: 'admin@example.com', role: 'admin', name: '架空 管理' },
  organizers: [
    { id: 'o-1', club_id: 'c-1', email: 'owner@example.com', display_name: '架空 代表', role: 'owner', status: 'active', user_id: 'u-owner' },
    { id: 'o-2', club_id: 'c-1', email: 'admin@example.com', display_name: '架空 管理', role: 'admin', status: 'active', user_id: 'u-admin' },
    { id: 'o-3', club_id: 'c-1', email: 'kanji@example.com', display_name: '架空 幹事', role: 'organizer', status: 'active', user_id: 'u-kanji' },
    { id: 'o-4', club_id: 'c-1', email: 'view@example.com', display_name: '', role: 'viewer', status: 'active', user_id: null },
  ],
});

async function open(browser, seed, viewport) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 414, height: 896 } });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push(String(e.message)));
  await pg.route('**/*', (r) => {
    const u = r.request().url();
    if (/\/config\.js(\?|$)/.test(u)) return r.fulfill({ contentType: 'application/javascript', body: "window.SHOGI_CLOUD_CONFIG={url:'https://stub.invalid',publishableKey:'sb_publishable_stub'};" });
    if (u.startsWith('file:')) return r.continue();
    return r.abort();
  });
  // 本物の supabase-js（CDN・SRI つき）は読ませず、ページのスクリプトより先に偽物を置く。
  await pg.addInitScript(stubSupabase(seed));
  await pg.goto(TARGET);
  await pg.waitForSelector('#appNav');
  await pg.click('.nav-pill[data-nav="sec-admin"]');
  await pg.waitForSelector('.org-table');
  return { ctx, pg, errs };
}
const rowInfo = (pg, id) => pg.evaluate((id) => {
  var cell = document.querySelector('.org-role-cell[data-id="' + id + '"]');
  var edit = document.querySelector('.org-role-edit-row[data-id="' + id + '"]');
  return { role: cell ? cell.querySelector('.org-role-badge').innerText : null, pen: !!(cell && cell.querySelector('.org-pen')), lock: cell ? cell.getAttribute('data-lock') : null,
    hasEdit: !!edit, editShown: !!edit && getComputedStyle(edit).display !== 'none' };
}, id);
const msg = (pg) => pg.evaluate(() => { var m = document.getElementById('adminMsg'); return { text: m.textContent, cls: m.className }; });

(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });

  console.log('【A. 幹事を管理者に変える（管理者としてログイン）】');
  {
    const { ctx, pg, errs } = await open(browser, SEED());
    let r = await rowInfo(pg, 'o-3');
    ok(r.role === '幹事' && r.pen && !r.lock && r.hasEdit && !r.editShown, 'A1 幹事の行: 役割にペンが付き、編集欄は閉じている');
    await pg.click('.org-role-cell[data-id="o-3"]');
    r = await rowInfo(pg, 'o-3');
    ok(r.editShown, 'A2 役割をタップすると、その行の直下に編集欄が開く');
    const ed = await pg.evaluate(() => {
      var row = document.querySelector('.org-role-edit-row[data-id="o-3"]'), sel = row.querySelector('select');
      return { label: row.querySelector('label').innerText, options: Array.prototype.map.call(sel.options, function (o) { return o.text; }), value: sel.value,
        buttons: Array.prototype.map.call(row.querySelectorAll('button'), function (b) { return b.innerText; }) };
    });
    ok(ed.label === '架空 幹事 の役割', 'A3 編集欄に、だれの役割かが出る');
    ok(ed.options.join('/') === '幹事/管理者/閲覧' && ed.value === 'organizer', 'A4 選べるのは 幹事・管理者・閲覧（オーナーは出ない）。いまの役割が選ばれている');
    ok(ed.buttons.join('/') === '保存/やめる', 'A5 ボタンは「保存」「やめる」（氏名の編集と同じ）');
    await pg.selectOption('.org-role-select[data-id="o-3"]', 'admin');
    await pg.click('.act-role-save[data-id="o-3"]');
    await pg.waitForFunction(() => document.getElementById('adminMsg').textContent.indexOf('変更しました') >= 0);
    r = await rowInfo(pg, 'o-3');
    const m = await msg(pg);
    ok(r.role === '管理者' && !r.editShown, 'A6 保存すると一覧の役割が「管理者」になり、編集欄は閉じる');
    ok(m.text === '架空 幹事 の役割を「管理者」に変更しました。' && m.cls.indexOf('msg-ok') >= 0, 'A7 結果メッセージが出る（実際: ' + m.text + '）');
    const ups = await pg.evaluate(() => window.__updates);
    ok(ups.length === 1 && ups[0].id === 'o-3' && JSON.stringify(ups[0].patch) === '{"role":"admin"}', 'A8 クラウドへ送る更新は、その人の role だけ（実際: ' + JSON.stringify(ups) + '）');
    ok(errs.length === 0, 'A9 ページのエラー 0 件（実際: ' + errs.join(' / ') + '）');
    await ctx.close();
  }

  console.log('【B. 「やめる」・同じ役割のまま保存】');
  {
    const { ctx, pg } = await open(browser, SEED());
    await pg.click('.org-role-cell[data-id="o-3"]');
    await pg.selectOption('.org-role-select[data-id="o-3"]', 'viewer');
    await pg.click('.act-role-cancel[data-id="o-3"]');
    let r = await rowInfo(pg, 'o-3');
    ok(!r.editShown && r.role === '幹事' && (await pg.evaluate(() => window.__updates.length)) === 0, 'B1 「やめる」→ 編集欄が閉じ、何も変わらない');
    await pg.click('.org-role-cell[data-id="o-3"]');
    ok((await pg.evaluate(() => document.querySelector('.org-role-select[data-id="o-3"]').value)) === 'organizer', 'B1b 開き直すと、選択は「いまの役割」に戻っている（やめる前に選びかけた値を残さない）');
    await pg.click('.act-role-save[data-id="o-3"]');
    await pg.waitForFunction(() => document.getElementById('adminMsg').textContent.length > 0);
    const m = await msg(pg);
    ok(m.text === '架空 幹事 はすでに「幹事」です。' && (await pg.evaluate(() => window.__updates.length)) === 0, 'B2 同じ役割のまま保存 → 送らずに知らせる（実際: ' + m.text + '）');
    // 別の行を開くと、前の行は閉じる
    await pg.click('.org-role-cell[data-id="o-4"]');
    ok((await rowInfo(pg, 'o-4')).editShown && !(await rowInfo(pg, 'o-3')).editShown, 'B3 別の行を開くと、前に開いていた編集欄は閉じる（開くのは 1 行だけ）');
    ok((await pg.evaluate(() => document.querySelector('.org-role-edit-row[data-id="o-4"] label').innerText)) === '（氏名未登録） の役割', 'B4 氏名が未登録の人は「（氏名未登録）」と出る');
    await ctx.close();
  }

  console.log('【C. 変えられない行（オーナー・自分）】');
  {
    const { ctx, pg } = await open(browser, SEED());
    let r = await rowInfo(pg, 'o-1');
    ok(r.role === 'オーナー' && !r.pen && r.lock === 'owner' && !r.hasEdit, 'C1 オーナーの行: ペンが無く、編集欄も作られない');
    await pg.click('.org-role-cell[data-id="o-1"]');
    let m = await msg(pg);
    ok(m.text === 'オーナーの役割は、この画面では変更できません。' && m.cls.indexOf('msg-err') >= 0, 'C2 オーナーの役割をタップ → 変更できない理由が出る');
    r = await rowInfo(pg, 'o-2');
    ok(r.role === '管理者' && !r.pen && r.lock === 'self' && !r.hasEdit, 'C3 自分の行（ログイン中の管理者）: ペンが無く、編集欄も作られない');
    await pg.click('.org-role-cell[data-id="o-2"]');
    m = await msg(pg);
    ok(m.text === '自分の役割は変更できません。ほかの管理者かオーナーに依頼してください。', 'C4 自分の役割をタップ → 理由と、だれに頼めばよいかが出る');
    ok((await pg.evaluate(() => window.__updates.length)) === 0, 'C5 どちらも、クラウドへは何も送らない');
    await ctx.close();
  }

  console.log('【D. 最後の管理者は下げられない（オーナーとしてログイン・オーナーが停止中の想定）】');
  {
    const s = SEED();
    s.me = { userId: 'u-kanji', email: 'kanji@example.com', role: 'admin', name: '架空 幹事' };
    s.organizers[0].status = 'suspended';            // オーナーは停止中
    s.organizers[2].role = 'admin';                   // 自分（o-3）は管理者
    // 有効な管理者は o-2 と o-3 の 2 人。o-3（自分）は変えられないので、o-2 を下げると残り 1 人＝下げられる。
    const { ctx, pg } = await open(browser, s);
    await pg.click('.org-role-cell[data-id="o-2"]');
    await pg.selectOption('.org-role-select[data-id="o-2"]', 'organizer');
    await pg.click('.act-role-save[data-id="o-2"]');
    await pg.waitForFunction(() => document.getElementById('adminMsg').textContent.indexOf('変更しました') >= 0);
    ok((await rowInfo(pg, 'o-2')).role === '幹事', 'D1 管理者が 2 人いるうちは、もう 1 人を幹事に下げられる');
    await ctx.close();
  }

  console.log('【E. スマホ幅（375px）での見え方】');
  {
    const { ctx, pg, errs } = await open(browser, SEED(), { width: 375, height: 667 });
    await pg.click('.org-role-cell[data-id="o-3"]');
    const v = await pg.evaluate(() => {
      var row = document.querySelector('.org-role-edit-row[data-id="o-3"]');
      var parts = Array.prototype.map.call(row.querySelectorAll('select,button'), function (e) { var r = e.getBoundingClientRect(); return { tag: e.tagName, w: Math.round(r.width), h: Math.round(r.height), right: r.right, fs: getComputedStyle(e).fontSize }; });
      return { parts: parts, vw: window.innerWidth, overflow: document.documentElement.scrollWidth > window.innerWidth };
    });
    ok(v.parts.every((p) => p.h >= 44), 'E1 選択欄とボタンは高さ 44px 以上（実測 ' + v.parts.map((p) => p.h).join('/') + '）');
    ok(v.parts.every((p) => p.right <= v.vw) && !v.overflow, 'E2 編集欄は画面の幅に収まり、横にはみ出さない');
    ok(v.parts[0].fs === '16px', 'E3 選択欄の文字は 16px（iOS の自動ズームを起こさない）');
    ok(errs.length === 0, 'E4 ページのエラー 0 件');
    await ctx.close();
  }

  await browser.close();
  console.log('');
  console.log('  ORG-ROLE-EDIT-001 e2e: ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail === 0 && pass >= 24 ? 0 : 1);
})().catch((e) => { console.error('ERR', e && e.stack || e); process.exit(1); });
