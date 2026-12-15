#!/usr/bin/env node
// @suite: CLOUD-SNAPSHOT-MERGE-001 2 台で級を分担して送っても、クラウドの星取表に両方の級が残る
//   これまで: 星取表は大会ごとに 1 行を丸ごと置き換えていたので、あとから送った端末の級だけが残った。
//   これから: 送る前にクラウドの星取表を読み、「この端末に参加者の居ない級」はクラウド側を残して合成する。
//   M = 合成の規則（純関数 mergeCloudSnapshotClasses）／ W = 送信の流れ（syncTournamentToCloud・状態を持つ偽クラウド）
//   実データ不使用（架空の名前のみ）。
const H=require('./lib/app_harness');
const target=process.argv[2]||'shogi_v4.html';
const app=H.loadApp(target,{overrides:{crypto:{randomUUID(){return '00000000-0000-0000-0000-000000000000';},getRandomValues(a){return a;}}}});
const C=app.ctx;
let pass=0,fail=0; function ok(c,m){if(c)pass++;else{fail++;console.log('  FAIL: '+m);}}
const J=(v)=>JSON.parse(JSON.stringify(v));
// 端末 A（A級だけ）・端末 B（B級だけ。A級は定義だけあって空）
function stA(){ return { tournament_id:'t_2001_01_01_1234', rounds:2, classes:[{id:'A',name:'A',started:true},{id:'B',name:'B'}],
  players:{ A:[{id:'pa1',name:'架空 甲',member_id:'m1',entry_no:1},{id:'pa2',name:'架空 乙',member_id:'m2',entry_no:2},{id:'pa3',name:'架空 丙',member_id:'m3',entry_no:3}], B:[] },
  results:{ A:[[{p1:'pa1',p2:'pa2',winner:'pa1'}],[{p1:'pa1',p2:'pa3',winner:'pa3'}]], B:[] }, byes:{ A:['pa3','pa2'] },
  pairings:{ A:[], B:[] }, report:{ date:'2001-01-01', title:'架空の例会' } }; }
function stB(){ return { tournament_id:'t_2001_01_01_1234', rounds:4, classes:[{id:'A',name:'A'},{id:'B',name:'B',started:true,rounds:1}],
  players:{ A:[], B:[{id:'pb1',name:'架空 丁',member_id:'m4',entry_no:1},{id:'pb2',name:'架空 戊',member_id:'m5',entry_no:2}] },
  results:{ A:[], B:[[{p1:'pb1',p2:'pb2',winner:'pb2'}]] }, pairings:{ A:[], B:[] }, report:{ date:'2001-01-01', title:'架空の例会' } }; }
const snap=(st)=>C.buildPublicLiveSnapshot(st,{display_mode:'full'});
const board=(sn)=>String(C.buildCloudSnapshotScoreboardHtml(sn)).replace(/<rt>[^<]*<\/rt>/g,'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();

// ---- M. 合成の規則 ----
const a=snap(stA()), b=snap(stB());
ok(typeof C.mergeCloudSnapshotClasses==='function','M0 mergeCloudSnapshotClasses がある');
ok(C.mergeCloudSnapshotClasses(a,null)===a&&C.mergeCloudSnapshotClasses(a,undefined)===a,'M1 クラウドに何も無ければ、この端末の内容そのまま（従来どおり）');
ok(C.mergeCloudSnapshotClasses(a,{})===a&&C.mergeCloudSnapshotClasses(a,'x')===a&&C.mergeCloudSnapshotClasses(a,{state:null})===a,'M2 クラウド側が壊れた形でも、この端末の内容そのまま（例外なし）');
const ab=C.mergeCloudSnapshotClasses(b,a);   // A が先に送り、B があとから送る
ok(ab!==b&&JSON.stringify(b)===JSON.stringify(snap(stB())),'M3 合成は引数を書き換えない');
ok(ab.state.players.A.length===3&&ab.state.players.B.length===2,'M4 あとから送った端末に居ない級（A）の参加者が残り、自分の級（B）もある');
ok(JSON.stringify(ab.state.results.A)===JSON.stringify(a.state.results.A)&&JSON.stringify(ab.state.results.B)===JSON.stringify(b.state.results.B),'M5 両方の級の確定結果がそのまま');
ok(ab.state.byes&&JSON.stringify(ab.state.byes.A)===JSON.stringify(a.state.byes.A),'M6 残した級の不戦勝もそのまま');
const defA=ab.state.classes.filter((c)=>c.id==='A')[0];
ok(defA&&defA.rounds===2&&defA.started===true&&ab.state.rounds===4,'M7 残した級の回戦数は明示する（全体回戦数が端末で違っても崩れない: A=2・全体=4）');
ok(ab.state.classes.map((c)=>c.id).join(',')==='A,B','M8 級の並びは変わらない');
ok(ab.meta.status==='final'&&ab.meta.title==='架空の例会','M9 両方の級が終わっていれば final（合成後に数え直す）');
const bd=board(ab);
ok(bd.indexOf(board(a))>=0&&bd.indexOf(board(b))>=0&&board(a).length>20&&board(b).length>20,'M10 合成した星取表に、各端末の星取表がそのまま入っている');
const ba=C.mergeCloudSnapshotClasses(a,b);   // 逆の順
ok(ba.state.players.A.length===3&&ba.state.players.B.length===2&&ba.state.classes.filter((c)=>c.id==='B')[0].rounds===1,'M11 逆の順（B が先・A があと）でも両方残る');
ok(board(ba).indexOf(board(a))>=0&&board(ba).indexOf(board(b))>=0,'M12 逆の順でも星取表は両方そのまま');
// 3 回目: A が結果を直して送り直す → A は新しい内容、B は残る
const a2s=stA(); a2s.results.A[1][0].winner='pa1'; const a2=snap(a2s);
const ab2=C.mergeCloudSnapshotClasses(a2,ab);
ok(ab2.state.results.A[1][0].winner==='pa1'&&ab2.state.players.B.length===2,'M13 送り直すと自分の級は新しい内容になり、もう 1 台の級は残る');
// 自分の級は必ず自分の内容（クラウド側の同じ級は使わない）
const stale=J(a); stale.state.players.A.push({id:'old',name:'架空 古'});
ok(C.mergeCloudSnapshotClasses(a,stale)===a,'M14 この端末に参加者の居る級は、クラウド側の同じ級を混ぜない');
// 別の端末が同じ級（A）を別の人で送っていても、この端末に参加者が居る級はこの端末の内容だけにする
const other=J(a); other.state.players.A=[{id:'x1',name:'架空 別1'},{id:'x2',name:'架空 別2'}]; other.state.results.A=[[{p1:'x1',p2:'x2',winner:'x1'}]]; delete other.state.byes;
ok(C.mergeCloudSnapshotClasses(a,other)===a,'M14b 別の端末が同じ級を送っていても、この端末に参加者の居る級はこの端末の内容');
// 同じ端末で A級の人を全員 B級へ移して送り直す → クラウドの A級（同じ人の id）は残さない
const moved={ tournament_id:'t', rounds:2, classes:[{id:'A',name:'A'},{id:'B',name:'B'}], players:{A:[],B:[{id:'pa1',name:'架空 甲'},{id:'pa2',name:'架空 乙'},{id:'pa3',name:'架空 丙'}]}, results:{A:[],B:[]}, pairings:{}, report:{title:'架空の例会'} };
const mv=C.mergeCloudSnapshotClasses(snap(moved),a);
ok(mv.state.players.A.length===0&&mv.state.players.B.length===3,'M15 同じ端末で級を移して空にした級は残さない（同じ人が 2 つの級に出ない）');
// 進行中の級が混ざれば in_progress
const half=stA(); half.results.A=[half.results.A[0]]; 
ok(C.mergeCloudSnapshotClasses(b,snap(half)).meta.status==='in_progress','M16 残した級が途中なら in_progress');
// クラウド側にしか無い級（この端末に定義も無い）は末尾に足す
const onlyB={ tournament_id:'t', rounds:1, classes:[{id:'B',name:'B',started:true}], players:{B:stB().players.B}, results:{B:stB().results.B}, pairings:{}, report:{title:'架空の例会'} };
const ob=C.mergeCloudSnapshotClasses(snap(onlyB),a);
ok(ob.state.classes.map((c)=>c.id).join(',')==='B,A'&&ob.state.players.A.length===3,'M17 この端末に定義の無い級も残る（末尾に足す）');
// 不戦勝の無い級を残すとき、この端末側の同じ級の不戦勝の残りかすを持ち込まない
const bNoBye=J(b); const aWithBye=J(a); aWithBye.state.byes={A:['pa3','pa2'],B:['zzz']};
ok(!(C.mergeCloudSnapshotClasses(aWithBye,bNoBye).state.byes||{}).B,'M18 残した級に不戦勝が無ければ、不戦勝の記録を付けない');

// ---- W. 送信の流れ（読んでから書く）----
function fakeCloud(){
  var db={snap:null,calls:[],failRead:false};
  function up(table,rows,opts){ var b={_sel:null}; b.select=function(c){this._sel=c;return this;};
    b.then=function(res,rej){ db.calls.push('upsert:'+table); var data=null;
      if(table==='players')data=(Array.isArray(rows)?rows:[rows]).map(function(r){return {id:'pl-'+r.member_id,member_id:r.member_id};});
      if(table==='tournaments')data=[{id:'t-uuid'}];
      if(table==='tournament_snapshots')db.snap=J(rows.snapshot);
      return Promise.resolve({data:data,error:null}).then(res,rej); }; return b; }
  function sel(table){ var b={}; b.eq=function(){return this;};
    b.then=function(res,rej){ db.calls.push('select:'+table);
      if(db.failRead)return Promise.resolve({data:null,error:{message:'denied'}}).then(res,rej);
      return Promise.resolve({data:(table==='tournament_snapshots'&&db.snap)?[{snapshot:J(db.snap)}]:[],error:null}).then(res,rej); }; return b; }
  db.client={from:function(t){return {upsert:function(r,o){return up(t,r,o);},select:function(){return sel(t);}};}};
  return db;
}
const master={members:[{id:'m1',name:'架空 甲'},{id:'m2',name:'架空 乙'},{id:'m3',name:'架空 丙'},{id:'m4',name:'架空 丁'},{id:'m5',name:'架空 戊'}]};
(async function(){
  const db=fakeCloud();
  C.state=stA(); const r1=await C.syncTournamentToCloud(db.client,master,{clubId:'club-x'});
  ok(r1.ok===true&&r1.snapshot_ok===true&&db.snap.state.players.A.length===3,'W1 1 台目（A級）の送信で星取表が入る');
  C.state=stB(); const r2=await C.syncTournamentToCloud(db.client,master,{clubId:'club-x'});
  ok(r2.ok===true&&r2.snapshot_ok===true,'W2 2 台目（B級）の送信も成立');
  ok(db.snap.state.players.A.length===3&&db.snap.state.players.B.length===2,'W3 2 台目のあとも、クラウドの星取表に A級・B級の両方が居る');
  const bw=board(db.snap);
  ok(bw.indexOf(board(snap(stA())))>=0&&bw.indexOf(board(snap(stB())))>=0,'W4 クラウドの星取表に、各端末の星取表がそのまま入っている');
  const tail=db.calls.slice(-2).join(',');
  ok(tail==='select:tournament_snapshots,upsert:tournament_snapshots','W5 星取表は読んでから書く (got '+tail+')');
  C.state=stA(); await C.syncTournamentToCloud(db.client,master,{clubId:'club-x'});
  ok(db.snap.state.players.A.length===3&&db.snap.state.players.B.length===2,'W6 1 台目が送り直しても両方残る');
  // 読めないときは書かない（クラウドの内容はそのまま）
  const before=JSON.stringify(db.snap); db.failRead=true; const n0=db.calls.filter((c)=>c==='upsert:tournament_snapshots').length;
  C.state=stB(); const r3=await C.syncTournamentToCloud(db.client,master,{clubId:'club-x'});
  ok(r3.ok===true&&r3.snapshot_ok===false&&JSON.stringify(db.snap)===before&&db.calls.filter((c)=>c==='upsert:tournament_snapshots').length===n0,'W7 既存の星取表を読めないときは書かない（送信は成立・クラウドの星取表は変わらない）');
  // 1 台だけの大会は従来と同じ内容
  const solo=fakeCloud(); C.state=stA(); await C.syncTournamentToCloud(solo.client,master,{clubId:'club-x'});
  ok(JSON.stringify(solo.snap)===JSON.stringify(snap(stA())),'W8 1 台だけなら、送る星取表は従来と 1 文字も変わらない');
  await C.syncTournamentToCloud(solo.client,master,{clubId:'club-x'});
  ok(JSON.stringify(solo.snap)===JSON.stringify(snap(stA())),'W9 1 台で送り直しても従来と同じ');
  console.log('  CLOUD-SNAPSHOT-MERGE-001: PASS '+pass+'件 / FAIL '+fail+'件');
  process.exit(fail?1:0);
})().catch(function(e){ console.error(String(e&&e.stack||e)); process.exit(1); });
