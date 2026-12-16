// test/lib/app_cloud_stub.js — クラウド管理（app/index.html）を、メモリ上の表を持つ偽クラウドで開くための共通部品。
//   外部通信なし・架空データのみ。cloud_export_001 と text_row_align_001 が使う。
'use strict';
const path = require('path');
const APP_DIR = path.resolve(__dirname, '..', '..', 'app');
const TARGET = 'file://' + path.join(APP_DIR, 'index.html');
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
    window.__writes = []; window.__reads = []; window.__pass = {};
    function res(data, error){ return Promise.resolve({ data: (data===undefined?null:data), error: error||null }); }
    function builder(table){
      var st = { op:'select', eq:{}, gt:null, order:null, limit:null };
      var b = new Proxy(function(){}, { get: function(_t, prop){
        if (prop === 'then') return function(onOk, onNg){
          var out;
          if (st.op !== 'select') { window.__writes.push({ table: table, op: st.op }); out = res([]); }
          else {
            window.__reads.push({ table: table, gt: st.gt });
            var paged = st.limit != null;
            if (paged && st.gt === null) { window.__pass[table] = (window.__pass[table] || 0) + 1; }
            if (OPT.changeOnPass2 === table && paged && st.gt === null && window.__pass[table] === 2) { DB[table][0] = Object.assign({}, DB[table][0], { name: '途中で書き換えた名前' }); }
            if (OPT.failTable === table && paged) out = res(null, { message: 'stub-fail' });
            else {
              var rows = (DB[table] || []).filter(function(r){ for (var k in st.eq) { if (r[k] !== st.eq[k]) return false; } return true; });
              if (st.gt) rows = rows.filter(function(r){ return String(r[st.gt[0]]) > String(st.gt[1]); });
              if (st.order) rows = rows.slice().sort(function(x,y){ return String(x[st.order]) < String(y[st.order]) ? -1 : 1; });
              if (paged) rows = rows.slice(0, st.limit);
              if (OPT.dropLastPlayer && table === 'players' && paged && rows.length && rows.length < st.limit) rows = rows.slice(0, rows.length - 1);
              out = res(JSON.parse(JSON.stringify(rows)));
            }
          }
          return out.then(onOk, onNg);
        };
        return function(){ var a = arguments;
          if (prop === 'update' || prop === 'insert' || prop === 'delete' || prop === 'upsert') st.op = prop;
          else if (prop === 'eq') st.eq[a[0]] = a[1];
          else if (prop === 'order') st.order = a[0];
          else if (prop === 'gt') st.gt = [a[0], a[1]];
          else if (prop === 'limit') st.limit = a[0];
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
module.exports = { seedDb, stubSupabase, open, ADMIN, KANJI, TARGET };
