#!/usr/bin/env node
// @suite: REPORT-TIE-WINNERS-001 報告書の入賞者は、画面の順位と同じ（同順位は同じ欄に全員）
//   T = 同順位の形ごと ／ N = 同順位が無い・対局が無い・人数が足りない ／ M = 総当たりに近い乱数の大会で、画面の順位と一致
//   保証しないこと: くじ引きで決めた順位を報告書に出すこと（その機能は無い）。
'use strict';
const H=require('./lib/app_harness');
const app=H.loadApp(process.argv[2]||'shogi_v4.html');
const C=app.ctx;
let pass=0,fail=0; function ok(c,m){if(c)pass++;else{fail++;console.log('  FAIL: '+m);}}
const nm=(i)=>'架空'+String.fromCharCode(0x3042+i*2)+(i+1);
function load(n,rounds,byes){   // rounds = [[ [勝者番号, 敗者番号], … ], …]
  const st=C.normalizeState({classes:[{id:'A',name:'Aクラス',started:true},{id:'B',name:'Bクラス',started:false}],rounds:4,started:true,
    players:{A:Array.from({length:n},(_,i)=>({id:'p'+i,name:nm(i),entry_no:i+1,city:'市'+(i+1)}))},
    results:{A:rounds.map((r)=>r.map(([w,l])=>({p1:'p'+w,p2:'p'+l,winner:'p'+w})))},byes:{A:byes||rounds.map(()=>null)}});
  H.setState?H.setState(app,st):(C.state=st);
}
// 報告書の HTML から、賞ごとの [氏名, 市町村] を読む（rowspan をほどく）
function awards(cls){
  const html=C.buildReportHtml(),out={}; let label=null,left=0;
  (html.match(/<tr>[\s\S]*?<\/tr>/g)||[]).forEach((tr)=>{
    const tds=[...tr.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((m)=>({a:m[1],t:m[2].replace(/<rt>[\s\S]*?<\/rt>/g,'').replace(/<div[\s\S]*?<\/div>/g,'').replace(/<[^>]+>/g,'').trim()}));
    if(left>0){ ok(tds.length===2,'X 同順位の2人目以降の行は、氏名と市町村の2つだけ'); left--; out[label].push([tds[0].t,tds[1].t]); return; }
    if(tds.length===3&&new RegExp('^'+cls+'級(優勝|準優勝|3位)$').test(tds[0].t)){ label=tds[0].t.slice(2); out[label]=[[tds[1].t,tds[2].t]]; left=parseInt((tds[0].a.match(/rowspan="(\d+)"/)||[])[1]||'1',10)-1; }
  });
  ok(left===0,'X rowspan の数と行の数が合っている');
  return out;
}
const J=(x)=>JSON.stringify(x), P=(...is)=>is.map((i)=>[nm(i),'市'+(i+1)]), NONE=[['同順位のため該当なし','']], BLANK=[['','']];
const is=(a,w,m)=>ok(J([a['優勝'],a['準優勝'],a['3位']])===J(w),m+' 実際 '+J(a));

// ---- T. 同順位 ----
load(4,[[[0,1],[2,3]]]);
is(awards('A'),[P(0,2),NONE,P(1,3)],'T1 1位が2人・3位が2人');
load(6,[[[0,1],[2,3],[4,5]]]);
is(awards('A'),[P(0,2,4),NONE,NONE],'T2 1位が3人（4位以下は載らない）');
load(8,[[[0,1],[2,3],[4,5],[6,7]]]);
is(awards('A'),[P(0,2,4,6),NONE,NONE],'T3 1位が4人（4人目も載る）');
load(5,[[[0,1],[2,3]],[[0,2],[4,1]]]);
{ const f=C.calcFinal('A'),rk=C.computeDisplayRanks(f,'A'); const by=(r)=>{const g=f.filter((_,i)=>rk[i]===r).map((x)=>[x.p.name,x.p.city]);return g.length?g:null;};
  ok(by(1).length===1,'T4 前提: 1位は1人'); const a=awards('A'); ok(J(a['優勝'])===J(by(1))&&J(a['準優勝'])===J(by(2)||NONE)&&J(a['3位'])===J(by(3)||NONE),'T4 1位が1人の大会でも、2位・3位が画面と同じ '+J(a)); }

// ---- N. 同順位でない場面 ----
load(3,[[[0,1]],[[0,2]],[[1,2]]]);
is(awards('A'),[P(0),P(1),P(2)],'N1 順位が分かれていれば従来どおり');
ok(C.buildReportHtml().indexOf('rowspan')<0&&C.buildReportHtml().indexOf('該当なし')<0,'N2 同順位が無ければ、rowspan も「該当なし」も出ない');
is(awards('B'),[BLANK,BLANK,BLANK],'N3 参加者のいないクラスは空欄');
load(6,[]);
is(awards('A'),[BLANK,BLANK,BLANK],'N4 1局も終わっていなければ空欄（登録順の人を入賞者にしない）');
load(2,[[[1,0]]]);
is(awards('A'),[P(1),P(0),BLANK],'N5 2人だけなら3位は空欄（「該当なし」ではない）');
load(2,[[[0,1]],[[1,0]]]);
is(awards('A'),[P(0,1),NONE,BLANK],'N6 2人が1勝1敗: 同じ1位。3位は人がいないので空欄');

// ---- M. 乱数の大会 ----
let x=20270101; const rnd=()=>(x=(x*1103515245+12345)&0x7fffffff)/0x7fffffff;
let tied=0,bad=[];
for(let t=0;t<300;t++){
  const n=4+2*Math.floor(rnd()*5),rs=[];
  for(let r=0;r<4;r++){ const o=Array.from({length:n},(_,i)=>i).sort(()=>rnd()-0.5),ms=[]; for(let i=0;i<n;i+=2)ms.push([o[i],o[i+1]]); rs.push(ms); }
  load(n,rs); const f=C.calcFinal('A'),rk=C.computeDisplayRanks(f,'A'),a=awards('A');
  if(new Set(rk.filter((r)=>r<=3)).size<rk.filter((r)=>r<=3).length)tied++;
  ['優勝','準優勝','3位'].forEach((l,k)=>{ const g=f.filter((_,i)=>rk[i]===k+1).map((q)=>[q.p.name,q.p.city]); if(J(a[l])!==J(g.length?g:NONE))bad.push(t+l); });
}
ok(tied>=20,'M1 前提: 同順位のある大会が十分ある（'+tied+'）');
ok(bad.length===0,'M2 どの大会でも、報告書の入賞者が画面の順位と同じ（違い '+bad.length+'）');

console.log('PASS='+pass+' FAIL='+fail);
process.exit(fail?1:0);
