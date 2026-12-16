#!/usr/bin/env node
// @suite: RELEASE-NOTES-001 版番号・更新のお知らせ・1 回だけのお知らせ・断片の「利用者向け:」
//   N = RELEASE_NOTES の形 ／ F = 表示の文字列 ／ D = お知らせを出すかの判断 ／ S = 「見た版」の読み書き
//   H = HTML（エスケープ・行数の上限）／ C = docs/changelog.d の断片との突き合わせ ／ K = 本番前の番号合わせの道具
const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process');
const H=require('./lib/app_harness');
const target=process.argv[2]||'shogi_v4.html';
const ROOT=path.resolve(__dirname,'..');
const store={};
const ls={getItem:(k)=>Object.prototype.hasOwnProperty.call(store,k)?store[k]:null,setItem:(k,v)=>{store[k]=String(v);},removeItem:(k)=>{delete store[k];}};
const app=H.loadApp(target,{overrides:{localStorage:ls}});
const C=app.ctx;
let pass=0,fail=0; function ok(c,m){if(c)pass++;else{fail++;console.log('  FAIL: '+m);}}
const NOTES=C.RELEASE_NOTES;

// ---- N. 形 ----
ok(Array.isArray(NOTES)&&NOTES.length>=2,'N1 RELEASE_NOTES がある（2 版以上）');
let desc=true,shape=true,dated=true,plain=true;
NOTES.forEach((r,i)=>{
  if(!(Number.isInteger(r.v)&&r.v>0&&Array.isArray(r.items)&&r.items.length>=1&&r.items.every((t)=>typeof t==='string'&&t.trim()===t&&t.length>=8&&t.length<=120)))shape=false;
  if(i>0&&!(NOTES[i-1].v>r.v))desc=false;
  if(i>0&&!(/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&!isNaN(Date.parse(r.date))))dated=false;
  if(i>0&&i<NOTES.length&&NOTES[i-1].date&&r.date&&!(NOTES[i-1].date>=r.date))dated=false;
  r.items.forEach((t)=>{ if(/#\d{2,}|[A-Z]{3,}-[A-Z0-9-]{3,}|function |\(\)|localStorage|state\./.test(t))plain=false; });
});
ok(shape,'N2 どの版も、番号は正の整数・説明は 1 行以上で、各行は 8〜120 字');
ok(desc,'N3 版は新しい順（番号が必ず下がる）');
ok(dated,'N4 先頭以外の版には日付があり、日付も新しい順');
ok(NOTES[0].date===''||/^\d{4}-\d{2}-\d{2}$/.test(NOTES[0].date),'N5 先頭の版の日付は、空（まだ本番に出していない）か YYYY-MM-DD');
ok(plain,'N6 説明に Issue 番号・スライス ID・関数名などの内部の言葉が無い');
ok(C.getCurrentRelease()===NOTES[0],'N7 いまの版 = 先頭');

// ---- F. 表示 ----
ok(C.formatReleaseDate('2026-12-16')==='2026年12月16日'&&C.formatReleaseDate('2026-01-05')==='2026年1月5日','F1 日付の表示');
ok(C.formatReleaseDate('')===''&&C.formatReleaseDate(null)===''&&C.formatReleaseDate('2026/12/16')==='','F2 形が違う日付は空');
ok(C.formatReleaseLabel({v:163,date:'2026-12-16',items:['x']})==='版 163（2026年12月16日）','F3 版の表示（日付あり）');
ok(C.formatReleaseLabel({v:164,date:'',items:['x']})==='版 164'&&C.formatReleaseLabel(null)==='','F4 版の表示（日付なし・無し）');

// ---- D. 出すかの判断 ----
const D=(s,h,c)=>JSON.stringify(C.decideReleaseNotice(s,h,c));
ok(D(null,false,164)==='{"show":false,"mark":true}','D1 はじめての端末: 出さずに「見た」と記録する');
ok(D(null,true,164)==='{"show":true,"mark":false}','D2 前から使っていた端末（記録なし）: 出す');
ok(D(163,true,164)==='{"show":true,"mark":false}'&&D(163,false,164)==='{"show":true,"mark":false}','D3 版が上がった: 出す');
ok(D(164,true,164)==='{"show":false,"mark":false}'&&D(165,true,164)==='{"show":false,"mark":false}','D4 同じ版・先の版を見ている: 出さない');
ok(D(null,true,0)==='{"show":false,"mark":false}'&&D(null,true,undefined)==='{"show":false,"mark":false}','D5 いまの版が分からないときは何もしない');

// ---- S. 「見た版」----
ok(C.readReleaseSeen()===null,'S1 記録が無ければ null');
ok(C.writeReleaseSeen(163)===true&&store.shogi_release_seen_v1==='163'&&C.readReleaseSeen()===163,'S2 書いて読める（専用キーに数字だけ）');
['abc','','-1','0','1e3','163x',' 163'].forEach((v)=>{ store.shogi_release_seen_v1=v; ok(C.readReleaseSeen()===null,'S3 壊れた値（'+JSON.stringify(v)+'）は null'); });
delete store.shogi_release_seen_v1;
ok(C.releaseHadExistingData()===false,'S4 何も無ければ「前から使っていた形跡なし」');
store.shogi_branch_master='{}'; ok(C.releaseHadExistingData()===true,'S5 名簿があれば形跡あり'); delete store.shogi_branch_master;
store.shogi_v4='{}'; ok(C.releaseHadExistingData()===true,'S6 大会データがあれば形跡あり'); delete store.shogi_v4;
store.shogi_release_seen_v1='163'; ok(C.releaseHadExistingData()===false,'S7 「見た版」の記録だけでは形跡ありにしない'); delete store.shogi_release_seen_v1;

// ---- H. HTML ----
const foot=C.buildAppFooterHtml();
ok(foot.indexOf(C.formatReleaseLabel(NOTES[0]))>=0&&foot.indexOf('id="app-footer-notes"')>=0,'H1 最下部に版の表示と「更新のお知らせ」');
ok(/href="docs\/privacy\.html"/.test(foot)&&/href="docs\/terms\.html"/.test(foot)&&(foot.match(/rel="noopener"/g)||[]).length===2,'H2 個人情報の取り扱い・利用規約へのリンク（別タブ・noopener）');
const modal=C.buildReleaseNotesModalHtml();
ok(NOTES.every((r)=>modal.indexOf(C.formatReleaseLabel(r))>=0&&r.items.every((t)=>modal.indexOf(C.escapeHtml(t))>=0)),'H3 モーダルに全部の版と全部の説明が出る');
ok(modal.indexOf('← いまの版')>=0&&modal.split('← いまの版').length===2,'H4 「いまの版」の印は先頭の 1 つだけ');
const evil={v:999,date:'2026-01-01',items:['<img src=x onerror=alert(1)>','b','c','d','e']};
const nh=C.buildReleaseNoticeHtml(evil);
ok(nh.indexOf('<img')<0&&nh.indexOf('&lt;img')>=0,'H5 説明は必ずエスケープして出す');
ok((nh.match(/<li>/g)||[]).length===4&&nh.indexOf('ほか 2 件')>=0,'H6 お知らせの帯は 3 行まで＋「ほか N 件」');
ok((C.buildReleaseNoticeHtml({v:1,date:'',items:['a','b','c']}).match(/<li>/g)||[]).length===3,'H7 ちょうど 3 行なら「ほか」は出ない');
ok(nh.indexOf('id="release-notice-more"')>=0&&nh.indexOf('id="release-notice-close"')>=0&&nh.indexOf('新しい版になりました')>=0,'H8 帯に見出し・「くわしく見る」「閉じる」');
ok(C.buildReleaseNoticeHtml(null)==='','H9 版が無ければ空');
ok(modal.indexOf('style=')<0&&nh.indexOf('style=')<0&&foot.indexOf('style=')<0,'H10 モーダル・帯・最下部の HTML にインラインの style を置かない（色・文字・枠は CSS のクラスに集約）');
const RAWH=require('fs').readFileSync(require('path').resolve(ROOT,target),'utf8');
ok(/#release-notes-modal \.rnm-card\{/.test(RAWH)&&/#release-notes-modal \.rnm-list\{/.test(RAWH),'H11 モーダルの見た目のクラスが CSS に定義されている');

// ---- C. 断片との突き合わせ（2026-12-16 以降の断片）----
function checkFragments(dir,notes){
  const out=[]; const all=[]; notes.forEach((r)=>r.items.forEach((t)=>all.push(t)));
  fs.readdirSync(dir).filter((f)=>/^\d{8}_.+\.md$/.test(f)&&f.slice(0,8)>='20261216').sort().forEach((f)=>{
    const lines=fs.readFileSync(path.join(dir,f),'utf8').split(/\r?\n/).filter((l)=>/^利用者向け:/.test(l)).map((l)=>l.replace(/^利用者向け:\s*/,'').trim());
    if(!lines.length){ out.push(f+': 「利用者向け:」の行が無い'); return; }
    const none=lines.filter((l)=>/^なし/.test(l));
    if(none.length&&lines.length>none.length){ out.push(f+': 「なし」と説明の両方が書いてある'); return; }
    lines.forEach((l)=>{ if(/^なし/.test(l))return; if(!l)out.push(f+': 「利用者向け:」が空'); else if(all.indexOf(l)<0)out.push(f+': 「'+l+'」が RELEASE_NOTES に無い'); });
  });
  return out;
}
const real=checkFragments(path.join(ROOT,'docs','changelog.d'),NOTES);
ok(real.length===0,'C1 断片の「利用者向け:」の文が、すべて RELEASE_NOTES に入っている'+(real.length?'（'+real.join(' / ')+'）':''));
// 検査そのものが赤くなることを確かめる（空回り防止）
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'rn-'));
fs.writeFileSync(path.join(tmp,'20261216_a.md'),'## A\n- x\n');
fs.writeFileSync(path.join(tmp,'20261217_b.md'),'## B\n利用者向け: RELEASE_NOTES に無い文です。\n');
fs.writeFileSync(path.join(tmp,'20261218_c.md'),'## C\n利用者向け: なし\n');
fs.writeFileSync(path.join(tmp,'20261219_d.md'),'## D\n利用者向け: '+NOTES[0].items[0]+'\n');
fs.writeFileSync(path.join(tmp,'20261220_e.md'),'## E\n利用者向け: なし\n利用者向け: '+NOTES[0].items[0]+'\n');
fs.writeFileSync(path.join(tmp,'20261215_old.md'),'## 古い断片（対象外）\n');
fs.writeFileSync(path.join(tmp,'README.md'),'x');
const fx=checkFragments(tmp,NOTES).map((m)=>m.slice(0,10)).join(',');
ok(fx==='20261216_a,20261217_b,20261220_e','C2 行が無い・文が無い・「なし」と説明の併記を検出し、正しい断片と古い断片は通す (got '+fx+')');

// ---- K. 本番前の番号合わせの道具 ----
function mkRel(v,opt){
  opt=opt||{}; const d=fs.mkdtempSync(path.join(os.tmpdir(),'rel-')); fs.mkdirSync(path.join(d,'docs'));
  const raw=fs.readFileSync(path.resolve(ROOT,target),'utf8');
  const top=NOTES[0].v;
  let html=raw; if(opt.date!==undefined)html=html.replace("{ v:"+top+", date:'"+NOTES[0].date+"'","{ v:"+top+", date:'"+opt.date+"'");
  fs.writeFileSync(path.join(d,'shogi_v4.html'),html);
  fs.writeFileSync(path.join(d,'index.html'),'<a href="shogi_v4.html?v='+(opt.indexV||v)+'">x</a>');
  fs.writeFileSync(path.join(d,'sw.js'),"var CACHE = 'shogi-tour-v"+(opt.swV||v)+"';");
  fs.writeFileSync(path.join(d,'docs','privacy.html'),opt.todo?'【要確認: 連絡先】':'ok');
  fs.writeFileSync(path.join(d,'docs','terms.html'),'ok');
  return d;
}
function run(d,v){ const r=cp.spawnSync('node',[path.join(ROOT,'scripts','release_notes_check.js'),d,String(v)],{encoding:'utf8'}); return {code:r.status,out:r.stdout}; }
const T=NOTES[0].v;
let r=run(mkRel(T,{date:'2026-12-31'}),T); ok(r.code===0&&/OK/.test(r.out),'K1 番号・日付・規約がそろっていれば OK ('+r.out.trim().slice(0,80)+')');
r=run(mkRel(T,{date:''}),T); ok(r.code===1&&/日付/.test(r.out),'K2 日付が空なら NG');
r=run(mkRel(T,{date:'2026-12-31'}),T+1); ok(r.code===1&&/先頭の版/.test(r.out),'K3 出す番号と先頭の版が違えば NG');
r=run(mkRel(T,{date:'2026-12-31',indexV:T-1}),T); ok(r.code===1&&/index\.html/.test(r.out),'K4 index.html の番号が違えば NG');
r=run(mkRel(T,{date:'2026-12-31',swV:T-1}),T); ok(r.code===1&&/sw\.js/.test(r.out),'K5 sw.js の番号が違えば NG');
r=run(mkRel(T,{date:'2026-12-31',todo:true}),T); ok(r.code===1&&/要確認/.test(r.out),'K6 規約に【要確認】が残っていれば NG');

console.log('  RELEASE-NOTES-001: PASS '+pass+'件 / FAIL '+fail+'件');
process.exit(fail?1:0);
