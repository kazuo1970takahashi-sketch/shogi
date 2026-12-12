#!/usr/bin/env node
// CHARACTERIZATION: 過去参加者パネル（buildPastParticipantsPanelHtml / matchesPastParticipantQuery）。
//   Issue #283 Phase A deliverable 3。被覆マップで「被覆ゼロ」と判定された過去参加者パネルの
//   描画・検索判定の分岐を現状挙動として固定する。
//
//   対象（shogi_v4.html）:
//     - matchesPastParticipantQuery(member, query): 氏名（漢字部分一致）OR ふりがな一致 の判定（純）。
//     - buildPastParticipantsPanelHtml(master, filter, yomiRow, quickFilter): 過去参加者一覧 HTML。
//         deleted 除外・検索/50音タブ/クイックフィルタ・グローバル state.players による
//         A済/B済/未エントリーの3セクション分割・XSS エスケープ。
//   quickFilter は今日非依存の no_yomi / 不正値のみ検証（recent_last/within_3mo は todayYmd 依存のため
//   本ファイルでは不採用＝FixedDate を持つ test_golden_master_001.js 側で byte 固定する）。
//   B-4a（#293）追加: 50音「他」/特定行のフィルタ・並び順（最終参加日降順）・不正 quickFilter・
//   検索 value と member id の XSS エスケープ・C 以降クラス在籍の現状 section（「C 落ち」＝未修正仕様）・
//   last_attended 空・全角空白検索。すべて今日非依存・完全架空。shogi_v4.html は一切変更しない。

const fs = require('fs');

function extractScripts(p){
  const html = fs.readFileSync(p, 'utf8');
  const scripts = [];
  const re = /<script[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while((m=re.exec(html))!==null)scripts.push(m[1]);
  return scripts.join('\n');
}

function makeContext(){
  function makeNode(tag){
    return { nodeType:1, tagName:String(tag||'div'), id:'', className:'', value:'', innerHTML:'',
      style:{}, _attrs:{}, childNodes:[], appendChild:function(c){ this.childNodes.push(c); return c; },
      setAttribute:function(){}, getAttribute:function(){ return null; }, addEventListener:function(){},
      querySelector:function(){ return null; }, querySelectorAll:function(){ return []; } };
  }
  var elements={};
  var docMock={ getElementById:function(id){ if(!elements[id]){ var n=makeNode('div'); n.id=id; elements[id]=n; } return elements[id]; },
    createElement:function(tag){ return makeNode(tag); }, createTextNode:function(t){ return {nodeType:3,textContent:String(t==null?'':t)}; },
    body:makeNode('body'), addEventListener:function(){}, querySelector:function(){ return null; }, querySelectorAll:function(){ return []; } };
  var winMock={ innerWidth:1024, addEventListener:function(){}, open:function(){ return {focus:function(){},print:function(){},close:function(){}}; } };
  var localStorageMock={ _:{}, getItem:function(k){ return (k in this._)?this._[k]:null; }, setItem:function(k,v){ this._[k]=String(v); }, removeItem:function(k){ delete this._[k]; } };
  return { document:docMock, window:winMock, localStorage:localStorageMock };
}

const targetPath = process.argv[2];
if(!targetPath){ console.error('Usage: node test_char_past_participants_001.js <html>'); process.exit(1); }

function loadEnv(){
  const ctx = makeContext();
  const js = extractScripts(targetPath);
  const cryptoMock = { randomUUID(){ return '00000000-0000-0000-0000-000000000000'; } };
  const fn = new Function(
    'document','window','localStorage','crypto','alert','confirm','prompt','FileReader','Blob','URL','console','Promise','setTimeout',
    `${js};
     return {
       matchesPastParticipantQuery:matchesPastParticipantQuery,
       _setState:function(s){ state=s; },
       _getState:function(){ return state; }
     };`
  );
  return fn(
    ctx.document, ctx.window, ctx.localStorage, cryptoMock,
    function(){}, function(){ return true; }, function(){ return ''; },
    function(){}, function(){ return null; }, {createObjectURL:function(){ return 'blob:mock'; }, revokeObjectURL:function(){}},
    {log(){},warn(){},error(){}}, Promise, function(){ return 0; }
  );
}

let pass=0, fail=0;
function ok(msg){ pass++; if(process.env.VERBOSE) console.log('  ✓ '+msg); }
function ng(msg){ fail++; console.error('  ✗ '+msg); }
function assert(cond,msg){ cond?ok(msg):ng(msg); }
function has(html,s){ return html.indexOf(s)>=0; }

const env = loadEnv();

function mkMaster(){
  return { schema_version:1, members:[
    {id:'m-001',name:'架空一郎',yomi:'かくいちろう',last_class:'A',last_attended:'2026-05-10',first_attended:'2025-01-01',attendance_count:3,tournament_ids:['t1','t2','t3'],deleted:false,deleted_at:null,note:'',member:'member',grade:'ippan',city:''},
    {id:'m-002',name:'架空二郎',yomi:'',last_class:'B',last_attended:'2026-04-10',first_attended:'2025-02-01',attendance_count:1,tournament_ids:['t1'],deleted:false,deleted_at:null,note:'',member:'other',grade:'ippan',city:''},
    {id:'m-003',name:'架空三郎',yomi:'かくうさぶろう',last_class:'A',last_attended:'2026-06-01',first_attended:'2024-12-01',attendance_count:2,tournament_ids:['t2','t3'],deleted:false,deleted_at:null,note:'',member:'member',grade:'ippan',city:''},
    {id:'m-del',name:'架空削除済',yomi:'かくうさくじょ',last_class:'A',last_attended:'2026-01-01',first_attended:'2025-01-01',attendance_count:1,tournament_ids:['t1'],deleted:true,deleted_at:'2026-02-01',note:'',member:'member',grade:'ippan',city:''}
  ]};
}

// =====================================================================
// matchesPastParticipantQuery（検索判定・純）
// =====================================================================
(function(){
  var m1 = mkMaster().members[0]; // 架空一郎 / かくいちろう
  assert(env.matchesPastParticipantQuery(m1,'')===true, 'PQ1 空クエリは全員ヒット（true）');
  assert(env.matchesPastParticipantQuery(m1,'一郎')===true, 'PQ2 氏名の部分一致（漢字）でヒット');
  assert(env.matchesPastParticipantQuery(m1,'いちろう')===true, 'PQ3 ふりがな（ひらがな）部分一致でヒット');
  assert(env.matchesPastParticipantQuery(m1,'イチロウ')===true, 'PQ4 カタカナ入力も正規化されて yomi にヒット');
  assert(env.matchesPastParticipantQuery(m1,'存在しない')===false, 'PQ5 該当なしは false');
})();

// PB（buildPastParticipantsPanelHtml の一覧 HTML）: 旧パネルは DEAD-CODE-798-S2 で撤去（現行の描画は buildPpDenseListHtml＝test_pp_dense.js が見ている）。
//   検索判定 matchesPastParticipantQuery は現行でも使うので、上の PQ はそのまま残す。

console.log('  過去参加者パネル characterization テスト: PASS '+pass+'件 / FAIL '+fail+'件');
process.exit(fail ? 1 : 0);
