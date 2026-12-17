#!/usr/bin/env node
// @suite: LIVE-NUMBER-ONLY-001 — ライブ配信の既定は「番号のみ」。名前の文字を一切載せない。お知らせの文はアプリが持つ
//   作者裁定 2026-12-17: 幹事がリスクを説明して了解を集める運用はできない。名前を出さない配信を標準にし、
//   幹事は「掲示用の紙」を貼るだけにする。名前（姓＋番号／フルネーム）を出すのは、了解を得たときだけ。
//   すべて架空 fixture・実データ不使用。
const fs=require('fs');
const target=process.argv[2]||'shogi_v4.html';
const RAW=fs.readFileSync(target,'utf8');
function scripts(){const re=/<script[^>]*>([\s\S]*?)<\/script>/g;let m,o='';while((m=re.exec(RAW))!==null)o+=m[1]+'\n';return o;}
function node(){return {nodeType:1,id:'',className:'',value:'',innerHTML:'',textContent:'',disabled:false,style:{},childNodes:[],
  appendChild(c){this.childNodes.push(c);return c;},setAttribute(){},getAttribute(){return null;},
  addEventListener(){},removeEventListener(){},querySelector(){return null;},querySelectorAll(){return[];},
  focus(){},remove(){},insertBefore(){},removeChild(){}};}
function load(){
  const store={};
  const ls={getItem:k=>(k in store?store[k]:null),setItem:(k,v)=>{store[k]=String(v);},removeItem:k=>{delete store[k];}};
  const els={};
  const doc={getElementById(id){if(!els[id]){const x=node();x.id=id;els[id]=x;}return els[id];},
    createElement(){return node();},createTextNode(t){return{nodeType:3,textContent:String(t==null?'':t)};},
    addEventListener(){},body:node(),head:node(),querySelector(){return null;},querySelectorAll(){return[];}};
  const win={innerWidth:1024,addEventListener(){},scrollTo(){},matchMedia(){return{matches:false,addEventListener(){}};},isSecureContext:true};
  const nav={onLine:true};
  const fn=new Function('document','window','localStorage','crypto','alert','confirm','prompt','console','Promise','setTimeout','clearTimeout','setInterval','clearInterval','navigator','location',
    scripts()+';return {buildPublicLiveSnapshot:buildPublicLiveSnapshot,normalizeState:normalizeState,liveNoticeText:liveNoticeText,liveModeLabel:liveModeLabel,'
    +'liveNormalizeMode:liveNormalizeMode,buildLiveNoticeSheetHtml:buildLiveNoticeSheetHtml,_defaultMode:function(){return _liveDisplayMode;}};');
  return fn(doc,win,ls,{randomUUID:()=>'u'},()=>{},()=>true,()=>'',{log(){},warn(){},error(){}},Promise,()=>0,()=>{},()=>0,()=>{},nav,{hash:'',search:'',pathname:'/',href:'http://localhost/'});
}
let pass=0,fail=0;
const ok=(c,m)=>{ if(c){pass++;console.log('  PASS: '+m);} else {fail++;console.log('  FAIL: '+m);} };
const E=load();
const src=()=>({rounds:4,report:{title:'テスト大会'},classes:[{id:'A',name:'Aクラス',started:true}],
  players:{A:[
    {id:'p1',name:'架空 太郎',yomi:'かくう たろう',cls:'A',member:'member',grade:'ippan',entry_no:1,member_id:'m-1',city:'架空市'},
    {id:'p2',name:'試験次郎',yomi:'しけんじろう',cls:'A',member:'other',grade:'chu',entry_no:2},
    {id:'p3',name:'',cls:'A',entry_no:5},
    {id:'p4',name:'見本 四郎',yomi:'みほん しろう',cls:'A'}]},
  pairings:{A:[{p1:'p1',p2:'p2',winner:'p1',lastModifiedBy:'x'}]},results:{A:[[{p1:'p1',p2:'p2',winner:'p1'}]]}});

console.log('【N. 「番号のみ」は、名前の文字を一切載せない】');
{
  const snap=E.buildPublicLiveSnapshot(src(),{display_mode:'no'});
  const A=snap.state.players.A, wire=JSON.stringify(snap);
  ok(A[0].name==='1番'&&A[1].name==='2番'&&A[2].name==='5番','N1 表示名は「N番」（クラス内の受付番号）');
  ok(A[3].name==='番号なし','N2 番号の無い人は「番号なし」（名前で代用しない）');
  ok(['架空','太郎','試験','次郎','見本','四郎','架','試','見'].every((w)=>wire.indexOf(w)===-1),'N3 氏名のどの文字も（姓の1文字も）配信の中身に出ない');
  ok(['かくう','しけん','みほん','たろう'].every((w)=>wire.indexOf(w)===-1)&&A.every((p)=>!('yomi' in p)),'N4 ふりがなも出ない（yomi の欄ごと無い）');
  ok(['member','grade','city','member_id','lastModifiedBy','架空市'].every((w)=>wire.indexOf(w)===-1),'N5 会員区分・会費区分・市町村・会員の番号も出ない');
  ok(A[0].id==='p1'&&A[0].entry_no===1&&snap.state.pairings.A[0].winner==='p1'&&snap.state.results.A[0][0].p2==='p2','N6 番号・組み合わせ・勝敗は載る（星取表と番号検索が成り立つ）');
  const vs=E.normalizeState(snap.state);
  ok(vs&&vs.players&&vs.players.A.length===4,'N7 参加者側の画面がそのまま読める形');
  ok(snap.meta.title==='テスト大会','N8 大会名は載る');
}
console.log('【M. ほかの2つの表示名は今までどおり】');
{
  const g=E.buildPublicLiveSnapshot(src(),{display_mode:'given+no'}).state.players.A;
  const f=E.buildPublicLiveSnapshot(src(),{display_mode:'full'}).state.players.A;
  const d=E.buildPublicLiveSnapshot(src()).state.players.A;
  ok(g[0].name==='架空（1）'&&g[1].name==='試（2）'&&!('yomi' in g[0]),'M1 姓＋番号は今までどおり');
  ok(f[0].name==='架空 太郎'&&f[0].yomi==='かくう たろう','M2 フルネームは今までどおり');
  ok(d[0].name==='架空 太郎','M3 表示名の指定を省いた呼び出し（クラウドの過去大会の星取表）は今までどおりフルネーム');
  ok(E.buildPublicLiveSnapshot(src(),{display_mode:'unknown'}).state.players.A[0].name==='架空 太郎','M4 知らない指定は今までどおりの扱い');
}
console.log('【U. 画面と既定】');
{
  ok(E._defaultMode()==='no','U1 アプリの既定は「番号のみ」');
  ok(/<option value="no" selected>番号のみ（おすすめ・名前は出ません）<\/option>/.test(RAW),'U2 選択欄の最初・既定が「番号のみ」');
  ok(/<option value="given\+no">姓＋番号（参加する方の了解を得た場合）<\/option>/.test(RAW)&&/<option value="full">フルネーム（参加する方の了解を得た場合）<\/option>/.test(RAW),'U3 名前を出す2つは「了解を得た場合」と書いてある');
  ok(E.liveNormalizeMode('full')==='full'&&E.liveNormalizeMode('given+no')==='given+no'&&E.liveNormalizeMode('no')==='no'&&E.liveNormalizeMode('')==='no'&&E.liveNormalizeMode(undefined)==='no'&&E.liveNormalizeMode('x')==='no','U4 選択欄の値が読めないときは「番号のみ」に倒す（名前を出す側に倒さない）');
  ok(/var mode=liveNormalizeMode\(modeSel\?modeSel\.value:'no'\);/.test(RAW)&&!/modeSel\.value==='full'\)\?'full':'given\+no'/.test(RAW),'U5 配信開始は liveNormalizeMode を通す');
  ok(E.liveModeLabel('no')==='番号のみ'&&E.liveModeLabel('given+no')==='姓＋番号'&&E.liveModeLabel('full')==='フルネーム','U6 表示名の呼び名');
}
console.log('【T. お知らせの文（幹事が自分で説明を考えなくて済む）】');
{
  const n=E.liveNoticeText('no'), g=E.liveNoticeText('given+no'), f=E.liveNoticeText('full');
  ok(/番号だけでインターネットに配信しています。お名前は出ません。/.test(n)&&/ご自分の番号は、受付でおたずねください。/.test(n),'T1 番号のみ: 名前は出ないこと・番号の聞き先が書いてある');
  ok(/姓と番号を付けて/.test(g)&&/お名前を付けて/.test(f)&&[g,f].every((t)=>/配信を希望しない方は、受付にお申し出ください。/.test(t)),'T2 名前を出すとき: 何が出るか・申し出先が書いてある');
  ok(E.liveNoticeText('x')===n&&E.liveNoticeText()===n,'T3 知らない指定は番号のみの文');
  const sheet=E.buildLiveNoticeSheetHtml('架空<大会>','no','<svg id="q"></svg>','https://example.test/?live=live-abc');
  ok(sheet.indexOf('架空&lt;大会&gt;')>=0&&sheet.indexOf('架空<大会>')<0,'T4 掲示用の紙: 大会名は無害化して出す');
  ok(sheet.indexOf('<svg id="q"></svg>')>=0&&sheet.indexOf(n)>=0&&sheet.indexOf('https://example.test/?live=live-abc')>=0,'T5 掲示用の紙: QR・お知らせの文・アドレスが1枚に入る');
  ok(/id="liveQrNotice"/.test(RAW)&&/id="liveQrPrintBtn"[^>]*>🖨 掲示用の紙を印刷<\/button>/.test(RAW)&&/noticeEl\.textContent=liveNoticeText\(_liveDisplayMode\)/.test(RAW),'T6 QR の下にお知らせの文と「🖨 掲示用の紙を印刷」がある');
  ok(/if\(!liveIsActive\(\)\)\{ applyCloudStatus\(st,'配信を開始してから印刷してください'\); return false; \}/.test(RAW),'T7 配信していないときは印刷しない（古いQRを貼らせない）');
}
console.log('【C. 配信開始の確認文】');
{
  ok(/参加者の番号と成績を、インターネットで配信します。お名前は出ません。/.test(RAW),'C1 番号のみ: 名前は出ないと書いてある');
  ok(/お名前を出すときは、参加する方（中学生以下の方は保護者の方）の了解が要ります。了解が得られない方がいるときは、「番号のみ」を選んでください。/.test(RAW),'C2 名前を出すとき: 了解が要ること・得られなければ番号のみ、と書いてある');
}
console.log('  LIVE-NUMBER-ONLY-001: PASS '+pass+'件 / FAIL '+fail+'件');
process.exit(fail?1:0);
