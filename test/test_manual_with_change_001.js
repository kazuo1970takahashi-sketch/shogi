#!/usr/bin/env node
// @suite: MANUAL-WITH-CHANGE-001 アプリを変えたら、マニュアルも同じ変更で直す
//   背景（作者指摘 2026-12-16）: 開催日・不戦勝・順位などを変えたのに、マニュアルは古い説明と古い画面写真のままだった
//     （「はじめての運営マニュアル」は v134 の写真のまま 30 版ぶん放置。「待機は不戦勝ではない」と逆の説明が残っていた）。
//   確かめること:
//     W = 断片に「マニュアル:」の行がある（どのマニュアルを直したか／直す必要が無い理由）
//     V = 「はじめての運営マニュアル」の画面写真が、いまの版（RELEASE_NOTES の先頭）で撮ったものである
//         ＝マニュアルの写真・撮影の控え（docs/manual_shots.lock.json）・アプリの版の 3 つが合っている。
//           版を上げたのに撮り直しの道具を回していないと赤になる（控えを手で書き換えた場合は防げない）
//     P = 画面写真はすべて撮影の道具で入れたもの（手で貼った写真は古くなる）
//     S = 一度直した古い説明が、戻ってきていない
//   保証しないこと: 「マニュアル:」に書いた内容が本当に十分かどうか（それは人とレビューが見る）。
const fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'..');
const RAW=fs.readFileSync(process.argv[2]||path.join(root,'shogi_v4.html'),'utf8');
let pass=0,fail=0; const ok=(c,m)=>{ if(c)pass++; else{fail++;console.log('  FAIL: '+m);} };
const strip=(h)=>h.replace(/src="data:[^"]*"/g,'').replace(/<style[\s\S]*?<\/style>/g,'').replace(/<[^>]+>/g,'');
const FT_RAW=fs.readFileSync(path.join(root,'docs','manual_first_time.html'),'utf8');
const DOCS={ first_time:strip(FT_RAW), print:strip(fs.readFileSync(path.join(root,'docs','manual_print.html'),'utf8')), sp:strip(fs.readFileSync(path.join(root,'docs','manual_sp.html'),'utf8')) };

// ---- W. 断片の「マニュアル:」（2026-12-16 以降の断片）----
const dir=path.join(root,'docs','changelog.d');
const KNOWN=['manual_first_time','manual_print','manual_sp','install_guide','ヘルプ','運営サイト','privacy','terms'];
function checkFragment(name,text){   // 問題の一覧（空なら問題なし）
  const lines=text.split(/\r?\n/).filter((l)=>/^マニュアル:/.test(l)).map((l)=>l.replace(/^マニュアル:\s*/,'').trim());
  if(!lines.length)return [name+': 「マニュアル:」の行が無い'];
  const out=[];
  lines.forEach((l)=>{
    if(!l)out.push(name+': 「マニュアル:」が空');
    else if(/^(変更なし|なし)/.test(l)){ if(!/[（(].{4,}[）)]/.test(l))out.push(name+': 「変更なし」には理由を（ ）で書く'); }
    else if(!KNOWN.some((k)=>l.indexOf(k)>=0))out.push(name+': 直したマニュアルの名前が無い（'+KNOWN.join('・')+' のどれか）');
  });
  return out;
}
const frags=fs.readdirSync(dir).filter((f)=>/^\d{8}_.+\.md$/.test(f)&&f.slice(0,8)>='20261216');
let bad=[]; frags.forEach((f)=>{ bad=bad.concat(checkFragment(f,fs.readFileSync(path.join(dir,f),'utf8'))); });
ok(fs.existsSync(path.join(root,'docs','changelog.d','README.md')),'W0 断片の置き場を読めた（対象 '+frags.length+' 本。変更履歴をまとめた直後は 0 本でよい）');
ok(bad.length===0,'W1 2026-12-16 以降の断片すべてに「マニュアル:」の行がある'+(bad.length?'（'+bad.join(' / ')+'）':''));
ok(checkFragment('x','利用者向け: なし\n').length===1,'W2 行が無い断片は検出する');
ok(checkFragment('x','マニュアル: 変更なし\n').length===1&&checkFragment('x','マニュアル: 変更なし（テストだけの変更）\n').length===0,'W3 「変更なし」は理由つきでだけ通る');
ok(checkFragment('x','マニュアル: 直した\n').length===1&&checkFragment('x','マニュアル: manual_first_time 第4章・manual_print §6\n').length===0,'W4 直したときは、どのマニュアルかを書く');
ok(checkFragment('x','マニュアル:\n').length===1,'W5 空は通らない');

// ---- V. 画面写真の版 ----
//   写真を撮って埋め込む道具（scripts/manual_shots_embed.py）が、撮った版と写真 1 枚ずつの指紋を docs/manual_shots.lock.json に書く。
//   ここでは「マニュアルに入っている写真＝控えの指紋」「控えの版＝マニュアルに書いてある版＝アプリの版」を見る。
//   これで、写真を撮り直さずに版の番号だけ書き換えても赤になる（Codex 指摘 2026-12-16: 以前は本文の版の番号しか見ていなかった）。
//   保証しないこと: 控え（lock）まで手で書き換えた場合。控えは道具だけが書く決まり（CLAUDE.md）。
const crypto=require('crypto');
function appVersion(raw){ const m=raw.match(/var RELEASE_NOTES=\[\s*\{\s*v:(\d+)/); return m?parseInt(m[1],10):null; }
function checkShots(ft,lock,ver){   // 問題の一覧（空なら問題なし）
  const out=[]; if(!lock||typeof lock.version!=='number'||!lock.shots)return ['控え（docs/manual_shots.lock.json）が読めない'];
  if(lock.version!==ver)out.push('控えの版（'+lock.version+'）がアプリの版（'+ver+'）と違う');
  const spans=[]; ft.replace(/<span data-shot-version>([^<]*)<\/span>/g,(_,v)=>{ spans.push(v.trim()); return ''; });
  if(spans.length<2||!spans.every((v)=>v===String(lock.version)))out.push('マニュアルに書いてある版（'+spans.join(',')+'）が控えの版（'+lock.version+'）と違う');
  const seen={}; (ft.match(/<img[^>]*>/g)||[]).forEach((t)=>{
    const n=(t.match(/\sdata-shot="([^"]+)"/)||[])[1], b=(t.match(/\ssrc="data:image\/webp;base64,([^"]+)"/)||[])[1];
    if(!n||!b){ out.push('写真の形が違う'); return; }
    seen[n]=1; const h=crypto.createHash('sha256').update(Buffer.from(b,'base64')).digest('hex');
    if(lock.shots[n]!==h)out.push('写真 '+n+' が控えと違う');
  });
  Object.keys(lock.shots).forEach((n)=>{ if(!seen[n])out.push('控えにある写真 '+n+' がマニュアルに無い'); });
  return out;
}
const cur=appVersion(RAW);
let LOCK=null; try{ LOCK=JSON.parse(fs.readFileSync(path.join(root,'docs','manual_shots.lock.json'),'utf8')); }catch(e){}
ok(cur!==null,'V0 アプリのいまの版を読める（'+cur+'）');
const vp=checkShots(FT_RAW,LOCK,cur);
ok(vp.length===0,'V1 「はじめての運営マニュアル」の画面写真は、いまの版（'+cur+'）で撮ったもの。違うときは node scripts/manual_shots.js && python3 scripts/manual_shots_embed.py で撮り直す'+(vp.length?'（'+vp.slice(0,4).join(' / ')+'）':''));
// 検査そのものの確かめ（破った入力を渡して、見つけることを確かめる）
if(LOCK&&cur!==null){
  const bumpDoc=FT_RAW.replace(/(<span data-shot-version>)[^<]*(<\/span>)/g,'$1'+(cur+1)+'$2');
  ok(checkShots(bumpDoc,LOCK,cur+1).length>0,'V2 写真を撮り直さずに、アプリと本文の版の番号だけ上げると見つける');
  ok(checkShots(FT_RAW,LOCK,cur+1).length>0,'V3 アプリの版だけ上がって、マニュアルがそのままなら見つける');
  const first=(FT_RAW.match(/\ssrc="data:image\/webp;base64,([^"]{200})/)||[])[1];
  ok(!!first&&checkShots(FT_RAW.replace(first,first.slice(0,100)+(first[100]==='A'?'B':'A')+first.slice(101)),LOCK,cur).length>0,'V4 写真を 1 枚でも差し替えると見つける（控えの指紋と違う）');
  const less=JSON.parse(JSON.stringify(LOCK)); delete less.shots[Object.keys(less.shots)[0]];
  ok(checkShots(FT_RAW,less,cur).length>0&&checkShots(FT_RAW,null,cur).length>0,'V5 控えに無い写真・控えが無い場合も見つける');
}

// ---- P. 写真は道具で入れたものだけ ----
const imgs=FT_RAW.match(/<img[^>]*>/g)||[];
ok(imgs.length>=20&&imgs.every((t)=>/\sdata-shot="[a-z_0-9]+"/.test(t)&&/\ssrc="data:image\/webp;base64,/.test(t)),'P1 画面写真（'+imgs.length+' 枚）はすべて data-shot つき・中身入り');
const names=imgs.map((t)=>t.match(/data-shot="([^"]+)"/)[1]);
ok(new Set(names).size===names.length,'P2 同じ写真を 2 か所に使っていない');
const shotsSrc=fs.readFileSync(path.join(root,'scripts','manual_shots.js'),'utf8');
const taken=[]; shotsSrc.replace(/await shot\('([a-z_0-9]+)'/g,(_,n)=>{ taken.push(n); return ''; });
ok(names.every((n)=>taken.indexOf(n)>=0)&&taken.every((n)=>names.indexOf(n)>=0),'P3 マニュアルが使う写真と、道具が撮る写真が一致（余り: '+taken.filter((n)=>names.indexOf(n)<0).concat(names.filter((n)=>taken.indexOf(n)<0)).join(',')+'）');
['docs/manual_print.html','docs/manual_sp.html'].forEach((f)=>{ ok(!/<img/.test(fs.readFileSync(path.join(root,f),'utf8')),'P4 '+f+' に写真は無い（置くなら撮影の道具に足す）'); });

// ---- S. 古い説明が戻っていない／いまの動きが書いてある ----
const ALL=Object.keys(DOCS).map((k)=>DOCS[k]).join('\n');
[['待機は不戦勝ではなく','v163 から待機 1 名は不戦勝（1勝）'],['「アプリを開いた日」が自動で入ります','v163 から開催日は「大会の設定」で入れる'],['FAX','v162 で FAX 番号の欄は無くなった'],['v134','写真の版は data-shot-version に入れる']]
  .forEach((x,i)=>ok(ALL.indexOf(x[0])<0,'S'+(i+1)+' 古い説明「'+x[0]+'」が無い（'+x[1]+'）'));
// 回戦数の説明（実ブラウザで確認した動き 2026-12-16: 全体の欄は state.started でロック・クラスごとの欄はそのクラスの開始でロック）
function roundsOk(d){
  // 文末は「です・ます」（運営マニュアル・印刷版）と短い言い切り（スマホ版）のどちらか。意味（できる／できない）は同じ。
  return /3〜7回戦から選べ/.test(d)&&/クラスを管理する/.test(d)
    &&/全クラス共通の回戦数は、どれか1つのクラスを始めたあとは変えられ(ません|ない)。/.test(d)
    &&/クラスごとの欄は、そのクラスを始める前までなら変えられ(ます|る)[）。<]/.test(d)
    &&!/回戦数は、大会を始めたあとは変えられ|4回戦・開始後は変更不可/.test(d);
}
Object.keys(DOCS).forEach((k)=>{
  const d=DOCS[k];
  ok(/不戦勝（1勝）/.test(d),'S5 '+k+': 待機が不戦勝（1勝）になることが書いてある');
  ok(/開催日/.test(d)&&/大会の設定/.test(d),'S6 '+k+': 開催日を「大会の設定」で確かめることが書いてある');
  ok(/クラウドのデータを書き出す/.test(d)&&/ファイルを保存する/.test(d),'S7 '+k+': クラウドの控えの取りかた（2 段）が書いてある');
  ok(/更新のお知らせ/.test(d)&&/版/.test(d),'S8 '+k+': 版の番号と更新のお知らせが書いてある');
  ok(/3人以上/.test(d),'S9 '+k+': 同点が 3 人以上のときの順位の決まりが書いてある');
  ok(/組み合わせを作る時点で、まだ不戦勝をもらっていない人/.test(d)&&/途中から参加した人も同じ数え方/.test(d)&&!/抜け番になった回数がいちばん少ない/.test(d)&&!/対局しなかった回戦/.test(d),'S12 '+k+': 抜け番の選ばれ方（まだ不戦勝をもらっていない人から・途中参加の人も同じ）が書いてある');
  ok(roundsOk(d),'S13 '+k+': 回戦数は 3〜7 から選べる・クラスごとに変えられる・全クラス共通はどれか 1 クラスを始めたら変えられない・クラスごとの欄はそのクラスを始める前まで変えられる、が書いてある');
  ok(!roundsOk(d.replace(/クラスを始めたあとは変えられ(ません|ない)。/,'クラスを始めたあとでも変えられる。'))&&!roundsOk(d.replace(/始める前までなら変えられ(ます|る)/,'始める前でも変えられない'))&&!roundsOk(d.replace('全クラス共通の回戦数は、','回戦数は、大会を始めたあとは変えられない。')),'S14 '+k+': 回戦数の説明を逆にしたり、古い言い切りに戻したりすると見つける');
});
// アプリ側の文言が変わったら、ここで気づく（マニュアルが引用している文）
ok(RAW.indexOf('不戦勝（1勝）')>=0&&RAW.indexOf("okText:'今日の日付に直す',cancelText:'直さない'")>=0,'S10 マニュアルが引用しているアプリの文言（不戦勝（1勝）／今日の日付に直す・直さない）がアプリにある');
ok(/今日の日付に直す/.test(DOCS.first_time)&&/直さない/.test(DOCS.first_time)&&/今日の日付に直す/.test(DOCS.print),'S11 開催日のお知らせの選び方が書いてある');

console.log('  MANUAL-WITH-CHANGE-001: PASS '+pass+'件 / FAIL '+fail+'件');
process.exit(fail?1:0);
