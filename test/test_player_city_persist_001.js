#!/usr/bin/env node
// @suite: PLAYER-CITY-PERSIST-001 参加者の市町村が、再読み込み・復元で消えない
//   R = 読み込み（normalizeState）の往復 ／ M = 名簿から受付 → 往復 ／ U = 使う側（報告書・クラウド） ／ L = ライブ配信には出ない
//   保証しないこと: すでに消えたデータの復元（名簿の今の値では補わない）。
'use strict';
const H=require('./lib/app_harness');
const app=H.loadApp(process.argv[2]||'shogi_v4.html');
const C=app.ctx;
let pass=0,fail=0; function ok(c,m){if(c)pass++;else{fail++;console.log('  FAIL: '+m);}}
const trip=(s)=>C.normalizeState(JSON.parse(JSON.stringify(s)));
const base=(p)=>({classes:[{id:'A',name:'Aクラス',started:false}],players:{A:[Object.assign({id:'p1',name:'架空一郎',entry_no:1},p)]},results:{A:[]},pairings:{A:[]}});
const city=(p)=>trip(base(p)).players.A[0].city;

// ---- R. 往復 ----
ok(city({city:'沼津市'})==='沼津市','R1 市町村が残る');
ok(trip(trip(base({city:'沼津市'}))).players.A[0].city==='沼津市','R2 2回通しても残る');
ok(city({})===''&&city({city:null})===''&&city({city:123})===''&&city({city:{a:1}})==='','R3 無い・不正な値は空');
ok(city({city:'  三島市 '})==='三島市'&&city({city:'あ'.repeat(30)}).length===20,'R4 名簿と同じ整え方（前後の空白・20字）');
const full={member:'other',grade:'josei',member_id:'m1',yomi:'カクウ',withdrawn:true,yomiDirty:true,city:'沼津市'};
const src=base(full).players.A[0],out=trip(base(full)).players.A[0];
ok(Object.keys(src).every((k)=>out[k]===src[k]),'R5 参加者のほかの項目も変わらない（消えた項目: '+Object.keys(src).filter((k)=>out[k]!==src[k]).join()+'）');

// ---- M. 名簿から受付 ----
const st=trip(base({})); st.players.A=[];
const mem={id:'m9',name:'架空二郎',yomi:'カクウジロウ',member:'member',grade:'chu',city:'裾野市'};
const r=C.addPlayerFromMaster('m9','A',{schema_version:1,members:[mem]},st);
const before=st.players.A[0];
ok(!!before&&before.city==='裾野市','M1 前提: 受付した時点で市町村が入っている '+JSON.stringify(r));
const after=before?trip(st).players.A[0]:{};
ok(!!before&&Object.keys(before).every((k)=>JSON.stringify(after[k])===JSON.stringify(before[k])),'M2 受付した参加者の全項目が、往復で変わらない');

// ---- U. 使う側 ----
const snap=C.buildEntryAttrSnapshot(out);
ok(snap.city==='沼津市'&&snap.grade==='josei'&&snap.member_kind==='other','U1 クラウドの大会記録に入る値');
ok(C.buildPlayerAttrDisplayHtml(out).indexOf('沼津市')>=0,'U2 最終結果の表示');

// ---- L. ライブ配信 ----
['full','given+no','no'].forEach((m)=>ok(JSON.stringify(C.buildPublicLiveSnapshot(trip(base(full)),{display_mode:m})).indexOf('沼津市')<0,'L1 配信（'+m+'）に市町村が載らない'));

console.log('PASS='+pass+' FAIL='+fail);
process.exit(fail?1:0);
