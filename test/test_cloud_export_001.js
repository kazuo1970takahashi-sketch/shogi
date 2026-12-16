#!/usr/bin/env node
// @suite: CLOUD-EXPORT-001 クラウドのデータの書き出し（控え）と、戻すための SQL への変換
//   F = 全部の行を読む（1000 行ごとのページ分け）／ B = ファイルの中身 ／ V = つながりの確認 ／ T = 表示の文字列 ／ S = SQL への変換
//   実データ不使用（架空の値のみ）。
const path=require('path');
global.window=global;
require(path.resolve(__dirname,'..','app','auth.js'));
const A=global.ShogiAuth;
const SQL=require(path.resolve(__dirname,'..','scripts','cloud_export_to_sql.js'));
let pass=0,fail=0; function ok(c,m){if(c)pass++;else{fail++;console.log('  FAIL: '+m);}}
const J=(v)=>JSON.parse(JSON.stringify(v));
const CLUB='aaaaaaaa-0000-0000-0000-000000000001';

// 偽のクラウド: from(t).select('*').eq(col,v).gt(col,v).order(col).limit(n) に、表の中身をページで返す。呼ばれ方を記録する。
//   opt.onCall(st, db, n) は、n 回目の読み出しの直前に呼ばれる（読んでいる途中の書き込みを再現するため）。
function fake(db,opt){
  opt=opt||{}; const calls=[];
  return { calls, from(t){ const st={t,eq:{},gt:null,order:null,limit:null,range:null};
    const b={ select(c){st.sel=c;return b;}, eq(c,v){st.eq[c]=v;return b;}, gt(c,v){st.gt=[c,v];return b;}, order(c){st.order=c;return b;}, limit(n){st.limit=n;return b;}, range(x,y){st.range=[x,y];return b;},
      then(res,rej){ if(opt.onCall)opt.onCall(st,db,calls.length); calls.push(J(st));
        if(opt.fail===t)return Promise.resolve({data:null,error:{message:'boom-'+t}}).then(res,rej);
        if(opt.throwOn===t)return Promise.reject(new Error('net')).then(res,rej);
        let rows=(db[t]||[]).filter((r)=>Object.keys(st.eq).every((k)=>r[k]===st.eq[k]));
        if(st.gt)rows=rows.filter((r)=>String(r[st.gt[0]])>String(st.gt[1]));
        if(st.order)rows=rows.slice().sort((x,y)=>String(x[st.order])<String(y[st.order])?-1:1);
        if(st.range)rows=rows.slice(st.range[0],st.range[1]+1);
        if(st.limit!=null)rows=rows.slice(0,st.limit);
        return Promise.resolve({data:J(rows),error:null}).then(res,rej); } };
    return b; } };
}
function mkDb(nMembers){
  const db={clubs:[{id:CLUB,name:'架空支部'},{id:'c-2',name:'他クラブ'}],organizers:[],members:[],players:[],tournaments:[],entries:[],tournament_snapshots:[]};
  db.organizers.push({id:'o-1',club_id:CLUB,email:'owner@example.test',role:'owner',status:'active',user_id:'u-1',display_name:'架空 代表'});
  db.organizers.push({id:'o-x',club_id:'c-2',email:'x@example.test',role:'owner',status:'active',user_id:'u-9',display_name:'他'});
  for(let i=0;i<nMembers;i++){ const id='m_'+String(i).padStart(4,'0'); db.members.push({member_id:id,club_id:CLUB,name:'架空 '+i+'番',yomi:'かくう'}); db.players.push({id:'p-'+String(i).padStart(4,'0'),club_id:CLUB,member_id:id}); }
  db.members.push({member_id:'m_other',club_id:'c-2',name:'他クラブ 一郎'}); db.players.push({id:'p-other',club_id:'c-2',member_id:'m_other'});
  for(let t=0;t<3;t++){ const tid='t-'+t; db.tournaments.push({id:tid,club_id:CLUB,name:'例会'+t,date:'2026-0'+(t+1)+'-10'}); db.tournament_snapshots.push({tournament_id:tid,club_id:CLUB,snapshot:{schema_version:1,n:t}});
    for(let i=0;i<nMembers;i++)db.entries.push({id:'e-'+t+'-'+String(i).padStart(4,'0'),club_id:CLUB,tournament_id:tid,player_id:'p-'+String(i).padStart(4,'0'),class:'A',wins:i%3}); }
  db.tournaments.push({id:'t-other',club_id:'c-2',name:'他',date:'2026-01-01'}); db.entries.push({id:'e-other',club_id:'c-2',tournament_id:'t-other',player_id:'p-other',class:'A',wins:1});
  return db;
}

(async()=>{
  // ---- F. 全部の行を読む ----
  const db=mkDb(7); let cl=fake(db);
  let r=await A.fetchCloudExport(cl,CLUB,{pageSize:3});
  ok(r.ok===true,'F1 読める');
  ok(r.tables.members.length===7&&r.tables.players.length===7&&r.tables.entries.length===21&&r.tables.tournaments.length===3&&r.tables.tournament_snapshots.length===3&&r.tables.organizers.length===1&&r.tables.clubs.length===1,'F2 ページの上限（3 行）を超える表も全部読む（会員 7・成績 21）');
  ok(r.tables.members.every((m)=>m.club_id===CLUB)&&r.tables.entries.every((e)=>e.club_id===CLUB)&&r.tables.clubs[0].id===CLUB,'F3 自分のクラブの行だけ');
  const ent=cl.calls.filter((c)=>c.t==='entries');
  ok(ent.length===8&&ent[0].gt===null&&ent.slice(1).every((c)=>c.gt&&c.gt[0]==='id')&&ent.every((c)=>c.limit===3&&c.range===null)&&ent[1].gt[1]==='e-0-0002'&&ent[7].gt[1]==='e-2-0006','F4 次のページは「前のページの最後の行より後ろ」で読む（行番号では分けない）・0 行のページで止まる');
  ok(cl.calls.filter((c)=>c.t!=='clubs').every((c)=>c.eq.club_id===CLUB&&!!c.order&&c.sel==='*'),'F5 どの表もクラブで絞り、並び順を指定して読む');
  ok(A.CLOUD_EXPORT_TABLES.map((t)=>t.name+':'+t.order).join(',')==='organizers:id,members:member_id,players:id,tournaments:id,entries:id,tournament_snapshots:tournament_id','F6 並び順は、クラブの中で行が一意に決まる列');
  ok(new Set(r.tables.entries.map((e)=>e.id)).size===21,'F7 同じ行を 2 回読んでいない');
  // ちょうどページの倍数（6 行・ページ 3）でも止まる
  cl=fake(mkDb(6)); r=await A.fetchCloudExport(cl,CLUB,{pageSize:3});
  ok(r.ok&&r.tables.members.length===6&&cl.calls.filter((c)=>c.t==='members').length===3,'F8 行数がページのちょうど倍数でも、全部読んで止まる');
  // 既定のページは 1000
  cl=fake(mkDb(2)); r=await A.fetchCloudExport(cl,CLUB);
  ok(r.ok&&cl.calls.filter((c)=>c.t==='members')[0].limit===1000,'F9 既定のページは 1000 行');
  // 失敗
  r=await A.fetchCloudExport(fake(mkDb(2),{fail:'players'}),CLUB);
  ok(r.ok===false&&r.step==='players'&&/boom-players/.test(r.message),'F10 途中の表で失敗したら、どの表かを返す');
  r=await A.fetchCloudExport(fake(mkDb(2),{fail:'clubs'}),CLUB); ok(r.ok===false&&r.step==='clubs','F11 clubs を読めなければ失敗');
  r=await A.fetchCloudExport(fake(mkDb(2),{throwOn:'entries'}),CLUB); ok(r.ok===false&&r.step==='network','F12 通信の例外も失敗として返す（投げっぱなしにしない）');
  r=await A.fetchCloudExport(fake(mkDb(2)),''); ok(r.ok===false,'F13 クラブが分からなければ読まない');
  r=await A.fetchCloudExport(fake({clubs:[]}),CLUB); ok(r.ok===false&&r.step==='clubs','F14 クラブの行が無ければ失敗');

  // ---- P. 読んでいる途中の書き込み ----
  //   Codex 指摘 (r4940821486): 1 ページ目を読んだあとに、読み終えた範囲の行が消えると、行番号で分ける読み方は次のページで 1 行飛ばす。
  { const d=mkDb(7); let done=false;
    const c=fake(d,{onCall:(st)=>{ if(st.t==='entries'&&st.gt&&!done){ done=true; d.entries=d.entries.filter((e)=>e.id!=='e-0-0000'); } }});
    const rr=await A.fetchCloudExport(c,CLUB,{pageSize:3});
    const ids=rr.tables.entries.map((e)=>e.id), now=d.entries.filter((e)=>e.club_id===CLUB).map((e)=>e.id);
    ok(rr.ok&&now.every((id)=>ids.indexOf(id)>=0)&&new Set(ids).size===ids.length,'P1 読んでいる途中に読み終えた行が消えても、残っている行は 1 行も飛ばさない（'+ids.length+' 行）'); }
  { const d=mkDb(7); let n=0;
    const c=fake(d,{onCall:(st)=>{ if(st.t==='entries'&&st.gt===null){ n++; if(n===2)d.entries=d.entries.filter((e)=>e.id!=='e-1-0003'); } }});
    const rr=await A.fetchCloudExportStable(c,CLUB,{pageSize:3});
    ok(rr.ok===false&&rr.changed===true&&rr.step==='entries','P2 1 回目と 2 回目の読み出しのあいだに行が消えたら、失敗にする（どの表かも返す）'); }
  { const d=mkDb(4); let n=0;
    const c=fake(d,{onCall:(st)=>{ if(st.t==='members'&&st.gt===null){ n++; if(n===2)d.members[0].name='書き換えた名前'; } }});
    const rr=await A.fetchCloudExportStable(c,CLUB,{pageSize:3});
    ok(rr.ok===false&&rr.changed===true&&rr.step==='members','P3 行数が同じでも、中身が 1 か所変わっていれば失敗にする'); }
  { const d=mkDb(4); let n=0;
    const c=fake(d,{onCall:(st)=>{ if(st.t==='tournament_snapshots'&&st.gt===null){ n++; if(n===2)d.tournament_snapshots.push({tournament_id:'t-9',club_id:CLUB,snapshot:{}}); } }});
    const rr=await A.fetchCloudExportStable(c,CLUB);
    ok(rr.ok===false&&rr.changed===true,'P4 行が増えた場合も失敗にする'); }
  { const c=fake(mkDb(7)); const rr=await A.fetchCloudExportStable(c,CLUB,{pageSize:3});
    ok(rr.ok===true&&rr.tables.entries.length===21&&c.calls.filter((x)=>x.t==='clubs').length===2,'P5 途中で変わらなければ成功（全部を 2 回読んでいる）'); }
  { const rr=await A.fetchCloudExportStable(fake(mkDb(2),{fail:'players'}),CLUB); ok(rr.ok===false&&rr.step==='players'&&!rr.changed,'P6 読めなかった失敗は「変わった」とは別に返す'); }
  ok(A.diffCloudExportTables({clubs:[1]},{clubs:[1]})===''&&A.diffCloudExportTables({clubs:[1]},{clubs:[2]})==='clubs'&&A.diffCloudExportTables({},{})==='','P7 2 回の結果の比べ方');
  { const d=mkDb(3); d.members.forEach((m)=>{ if(m.club_id===CLUB)m.member_id='same'; });
    const rr=await A.fetchCloudExport(fake(d),CLUB,{pageSize:3}); ok(rr.ok===false&&rr.step==='members','P8 並び順の列が同じ値ばかりで先へ進めないときは、止めて失敗にする（同じページを読み続けない）'); }

  // ---- B. ファイルの中身 ----
  r=await A.fetchCloudExport(fake(mkDb(4)),CLUB);
  const obj=A.buildCloudExportObject(r.tables,{exportedAt:'2026-12-16T03:00:00.000Z',clubId:CLUB,clubName:'架空支部'});
  ok(obj.format==='shogi-tour-cloud-export'&&obj.schema_version===1&&obj.exported_at==='2026-12-16T03:00:00.000Z'&&obj.club_id===CLUB&&obj.club_name==='架空支部','B1 形式・版・日時・クラブ');
  ok(JSON.stringify(obj.counts)===JSON.stringify({clubs:1,organizers:1,members:4,players:4,tournaments:3,entries:12,tournament_snapshots:3}),'B2 件数');
  ok(Object.keys(obj.tables).join(',')==='clubs,organizers,members,players,tournaments,entries,tournament_snapshots','B3 表は戻す順に並ぶ');
  ok(JSON.stringify(JSON.parse(JSON.stringify(obj)))===JSON.stringify(obj),'B4 JSON にして戻しても同じ');
  ok(A.buildCloudExportObject(null,null).counts.members===0,'B5 何も無くても落ちない');

  // ---- V. つながりの確認 ----
  ok(A.verifyCloudExportObject(obj).length===0,'V1 正しい控えは問題なし');
  const brk=(f)=>{ const o=J(obj); f(o); o.counts={}; Object.keys(o.tables).forEach((k)=>{o.counts[k]=Array.isArray(o.tables[k])?o.tables[k].length:0;}); return A.verifyCloudExportObject(o); };
  ok(brk((o)=>o.tables.players.pop()).some((m)=>/成績に対応する選手/.test(m)),'V2 選手が欠けたら検出');
  ok(brk((o)=>o.tables.members.pop()).some((m)=>/選手に対応する会員/.test(m)),'V3 会員が欠けたら検出');
  ok(brk((o)=>o.tables.tournaments.pop()).length>0,'V4 大会が欠けたら検出');
  ok(brk((o)=>o.tables.entries.push(J(o.tables.entries[0]))).some((m)=>/同じ行が 2 回/.test(m)),'V5 同じ行が 2 回入っていたら検出');
  ok(brk((o)=>{o.tables.members[0].club_id='c-2';}).some((m)=>/別のクラブ/.test(m)),'V6 別のクラブの行が混ざったら検出');
  ok(brk((o)=>{o.tables.clubs=[];}).length>0,'V7 クラブの行が無ければ検出');
  let o2=J(obj); o2.counts.entries=999; ok(A.verifyCloudExportObject(o2).some((m)=>/件数/.test(m)),'V8 件数が合わなければ検出');
  o2=J(obj); delete o2.tables.entries; ok(A.verifyCloudExportObject(o2).length>0,'V9 表が無ければ検出');
  ok(A.verifyCloudExportObject(null).length>0&&A.verifyCloudExportObject({format:'x'}).length>0&&A.verifyCloudExportObject(Object.assign(J(obj),{schema_version:2})).length>0,'V10 形式・版が違えば検出');

  // ---- T. 表示 ----
  ok(A.buildCloudExportFilename('2026-12-16T03:00:00.000Z')==='shogi-cloud-backup_20261216.json'&&A.buildCloudExportFilename('')==='shogi-cloud-backup_unknown.json','T1 ファイル名');
  ok(A.buildCloudExportSummaryText(obj)==='会員 4 名・大会 3 件・成績 12 件・星取表 3 件・幹事 1 名','T2 件数の 1 行');
  ok(A.buildCloudExportLastText(null,'2026-12-16T00:00:00Z')==='この端末では、まだ書き出していません。','T3 まだのとき');
  ok(A.buildCloudExportLastText('2026-12-16T01:00:00Z','2026-12-16T09:00:00Z')==='この端末での前回の書き出し: 2026年12月16日（今日）','T4 今日');
  ok(A.buildCloudExportLastText('2026-12-01T01:00:00Z','2026-12-16T09:00:00Z')==='この端末での前回の書き出し: 2026年12月1日（15 日前）','T5 15 日前');
  ok(A.buildCloudExportLastText('こわれた値','2026-12-16T09:00:00Z')==='この端末では、まだ書き出していません。','T6 壊れた値は「まだ」');
  const ph=A.buildExportPanelHtml();
  ok(ph.indexOf('id="exportRunBtn"')>=0&&/id="exportSaveBtn"[^>]* hidden>/.test(ph)&&ph.indexOf('id="exportStatus"')>=0&&ph.indexOf('id="exportLast"')>=0&&/お名前などが入ります/.test(ph),'T7 パネルにボタン・結果・前回・取り扱いの注意がある');
  const admin=A.buildAppViewHtml({displayName:'架空',clubName:'架空支部',role:'admin',isAdmin:true},[]);
  const kanji=A.buildAppViewHtml({displayName:'架空',clubName:'架空支部',role:'organizer',isAdmin:false},[]);
  ok(admin.indexOf('id="exportPanel"')>=0&&kanji.indexOf('id="exportPanel"')<0&&kanji.indexOf('exportRunBtn')<0,'T8 オーナー/管理者の画面にだけ出る（幹事・閲覧には出ない）');

  // ---- S. SQL への変換 ----
  ok(SQL.lit(null)==='null'&&SQL.lit(true)==='true'&&SQL.lit(false)==='false'&&SQL.lit(12.5)==='12.5'&&SQL.lit(0)==='0','S1 null・論理値・数値');
  ok(SQL.lit("O'Brien")==="'O''Brien'"&&SQL.lit('a\\b')==="'a\\b'"&&SQL.lit("'; drop table x; --")==="'''; drop table x; --'",'S2 文字列は引用符を二重にする（SQL を割り込ませない）');
  ok(SQL.lit({a:"it's"})==="'{\"a\":\"it''s\"}'::jsonb",'S3 オブジェクトは jsonb');
  let threw=false; try{SQL.lit(Infinity);}catch(e){threw=true;} ok(threw,'S4 数値として扱えない値は止める');
  threw=false; try{SQL.lit('a\u0000b');}catch(e){threw=true;} ok(threw,'S5 NUL を含む文字列は止める');
  const sql=SQL.toSql(obj), lines=sql.split('\n');
  ok(lines.indexOf('begin;')>=0&&lines[lines.length-2]==='commit;'&&lines.filter((l)=>l==='begin;').length===1,'S6 全体が 1 つのトランザクション');
  const order=lines.filter((l)=>/^insert into/.test(l)).map((l)=>l.split(' ')[2]); const firstIdx=(n)=>order.indexOf('public.'+n), lastIdx=(n)=>order.lastIndexOf('public.'+n);
  ok(lastIdx('clubs')<firstIdx('organizers')&&lastIdx('members')<firstIdx('players')&&lastIdx('players')<firstIdx('entries')&&lastIdx('tournaments')<firstIdx('entries')&&lastIdx('entries')<firstIdx('tournament_snapshots'),'S7 参照される表を先に入れる順');
  ok(order.length===1+1+4+4+3+12+3&&lines.filter((l)=>/^insert into/.test(l)).every((l)=>/ on conflict \([a-z_, ]+\) do nothing;$/.test(l)),'S8 行数ぶんの insert・どれも「既にあれば触らない」');
  ok(/insert into public\.organizers .*\(select id from auth\.users where id = 'u-1'\)/.test(sql),'S9 幹事の user_id は、ログイン情報に残っていれば元の値・無ければ null');
  ok(/"class"/.test(sql),'S10 列名は引用する（class のような予約語でも通る）');
  threw=false; try{SQL.toSql(Object.assign(J(obj),{format:'x'}));}catch(e){threw=true;} ok(threw,'S11 形式の違うファイルは SQL にしない');
  threw=false; try{ const o=J(obj); o.tables.members[0]['name"; drop table x; --']='x'; SQL.toSql(o);}catch(e){threw=/使えない列名/.test(e.message);} ok(threw,'S12 列名に変な文字があれば止める');
  threw=false; try{ const o=J(obj); o.tables.players.pop(); o.counts.players--; SQL.toSql(o);}catch(e){threw=true;} ok(threw,'S13 つながりの壊れた控えは SQL にしない');

  // Codex 指摘 (r4940821493): コメントへ出す値から SQL を割り込ませない。
  { const evil=J(obj); evil.club_id='x\nselect pg_sleep(10);--'; evil.tables.clubs[0].id=evil.club_id; Object.keys(evil.tables).forEach((k)=>{ if(k!=='clubs')evil.tables[k]=[]; evil.counts[k]=evil.tables[k].length; });
    ok(A.verifyCloudExportObject(evil).length===0,'S14pre 加工した控え（クラブ ID に改行）が、つながりの確認だけなら通ることを確かめる（この先の検査が本当に効いていることの前提）');
    threw=false; try{SQL.toSql(evil);}catch(e){threw=/クラブ ID/.test(e.message);} ok(threw,'S14 クラブ ID が UUID の形でなければ SQL にしない'); }
  { const o=J(obj); o.club_name='架空\n; drop table public.members; --'; o.exported_at='2026\r\ndrop table x; select 1;'; o.counts.members='4\nselect 1'; let out=''; try{ o.counts.members=4; out=SQL.toSql(o);}catch(e){}
    const stmts=out.split('\n').filter((l)=>l&&!/^--/.test(l)&&!/^(set standard_conforming_strings = on;|begin;|commit;|insert into public\.)/.test(l));
    ok(out.length>0&&stmts.length===0&&out.split('\n').filter((l)=>/drop table/.test(l)).every((l)=>/^--/.test(l)),'S15 クラブ名・日時に改行（CR・LF・U+2028）があっても、コメントの外に SQL が出ない'); }
  ok(SQL.oneLine('a\nb\rc d e\u0085f\u0000g')==='a b c d e f g'&&SQL.oneLine(null)==='','S16 1 行に収める処理');
  { const out=SQL.toSql(obj).split('\n'); ok(out.every((l)=>l===''||/^--/.test(l)||/^(set standard_conforming_strings = on;|begin;|commit;)$/.test(l)||/^insert into public\.[a-z_]+ \(/.test(l)),'S17 出力の全部の行が、コメント・決まった 3 文・insert のどれか'); }

  // ---- N. 送信が済んだあとの案内（shogi_v4.html）----
  const fs=require('fs'); const RAW=fs.readFileSync(process.argv[2]||path.resolve(__dirname,'..','shogi_v4.html'),'utf8');
  const cut=(re)=>{ const m=RAW.match(re); if(!m)throw new Error('切り出せない: '+re); return m[0]; };
  const env=new Function(cut(/var CLOUD_EXPORT_NUDGE='[^']*';/)+cut(/function appendCloudExportNudge\([\s\S]*?\n\}/)+cut(/function classifyCloudStatusKind\([\s\S]*?\n\}/)+'return {N:CLOUD_EXPORT_NUDGE,a:appendCloudExportNudge,c:classifyCloudStatusKind};')();
  const sent='送信しました（名簿 4 名・結果 4 件）';
  ok(env.a(sent,false)===sent+env.N&&/クラウド管理.*幹事管理.*書き出せます/.test(env.N),'N1 そのまま済んだ送信には、控えの書き出しの案内が付く');
  ok(env.c(env.a(sent,false))==='ok','N2 案内が付いても結果の色は緑（成功）のまま');
  ok(env.a(sent,true)===sent&&env.a(sent+'　⚠ 未連携 1 名',false)===sent+'　⚠ 未連携 1 名','N3 ⚠ があるとき・一部失敗のときは足さない（注意のほうを読んでもらう）');
  const sendSrc=cut(/function sendTournamentToCloud\([\s\S]*?\n\}/);
  ok(/base=appendCloudExportNudge\(base,!!res\.warn\);\s*setStatus\(base\);/.test(sendSrc)&&sendSrc.indexOf("setStatus('送信に失敗しました")>sendSrc.indexOf('appendCloudExportNudge'),'N4 送信の成功の行でだけ使っている（失敗の行には付かない）');
  ok(new RegExp('<script src="auth\\.js\\?v=48"></script>').test(fs.readFileSync(path.resolve(__dirname,'..','app','index.html'),'utf8')),'N5 クラウド管理が新しい auth.js を読む（?v=48）');

  console.log('  CLOUD-EXPORT-001: PASS '+pass+'件 / FAIL '+fail+'件');
  process.exit(fail?1:0);
})().catch((e)=>{console.error(String(e&&e.stack||e));process.exit(1);});
