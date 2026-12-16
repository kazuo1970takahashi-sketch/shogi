#!/usr/bin/env node
// Playwright E2E: TEXT-ROW-ALIGN-001 同じ行に並ぶ文字の高さがそろっている
//   作者指摘 2026-12-16: 画面最下部の行で「更新のお知らせ」だけ文字が少し下にずれていた（ボタンとリンクで行の高さが違った）。
//   同じ種類のずれを機械的に探す: 同じ親の中で同じ行に並び、文字の大きさと書体が同じ要素どうしで、文字の上端が 0.3〜5px ずれているもの。
//   見る画面: 受付（空・全部開く・9 名）／対局（開始前・確認画面・1 回戦・入力済み・3 回戦・終了）／最終結果／会員名簿／大会履歴／
//     ☰ メニュー／バックアップ／更新のお知らせ／ヘルプ、および 運営サイト・クラウド管理（ログイン前）・規約 2 ページ・マニュアル 3 本。幅 1000px と 375px。
//   保証しないこと: 親が違う要素どうしのずれ・文字の大きさが違う要素どうしの見た目・ログイン後のクラウド管理画面（別のテストの偽クラウドが要る）。
const path=require('path');const {chromium}=require('playwright');
const SCAN=()=>{ // 同じ親の中で、同じ行に並ぶ「文字を直接持つ要素」どうしの、文字の上端のずれを探す
  const out=[];const vis=(e)=>{const r=e.getBoundingClientRect();const cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&cs.opacity!=='0';};
  const textRect=(e)=>{for(const n of e.childNodes){if(n.nodeType===3&&n.textContent.trim()){const g=document.createRange();g.selectNodeContents(n);const rs=g.getClientRects();if(rs.length)return rs[0];}}return null;};
  document.querySelectorAll('body *').forEach((p)=>{ if(!vis(p))return; const kids=[...p.children].filter((c)=>vis(c)&&/^(BUTTON|A|SPAN|LABEL|STRONG|B|SUMMARY|DIV)$/.test(c.tagName)).map((c)=>({c,t:textRect(c),cs:getComputedStyle(c)})).filter((k)=>k.t);
    for(let i=0;i<kids.length;i++)for(let j=i+1;j<kids.length;j++){const a=kids[i],b=kids[j]; if(a.cs.fontSize!==b.cs.fontSize||a.cs.fontFamily!==b.cs.fontFamily)continue; if(a.c.tagName===b.c.tagName&&a.c.className===b.c.className)continue;
      const ov=Math.min(a.t.bottom,b.t.bottom)-Math.max(a.t.top,b.t.top); if(ov<Math.min(a.t.height,b.t.height)*0.6)continue; const d=Math.abs(a.t.top-b.t.top); if(d>=0.3&&d<=5)out.push({d:+d.toFixed(2),a:a.c.tagName+'#'+a.c.id+'.'+String(a.c.className).slice(0,24)+':'+a.c.textContent.trim().slice(0,14),b:b.c.tagName+'#'+b.c.id+'.'+String(b.c.className).slice(0,24)+':'+b.c.textContent.trim().slice(0,14),lh:a.cs.lineHeight+'/'+b.cs.lineHeight});}});
  return out;};
(async()=>{const br=await chromium.launch({executablePath:process.env.PW_CHROME||undefined,args:['--lang=ja-JP']});const seen={};
 const rep=async(pg,label)=>{const r=await pg.evaluate(SCAN);r.forEach((x)=>{const k=x.a+'|'+x.b;if(!seen[k]){seen[k]=1;console.log(label.padEnd(22),x.d,'|',x.a,'|',x.b,'|',x.lh);}});};
 for(const W of [1000,375]){
  const ctx=await br.newContext({viewport:{width:W,height:900},timezoneId:'Asia/Tokyo',locale:'ja-JP'});const pg=await ctx.newPage();
  await pg.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());
  await pg.goto('file://'+path.resolve(__dirname,'..','..','shogi_v4.html'));await pg.waitForFunction(()=>typeof addPlayer==='function');
  const sl=(ms)=>pg.waitForTimeout(ms);const L=(s)=>W+' '+s;
  await rep(pg,L('受付 空'));
  await pg.evaluate(()=>{document.getElementById('reg-setup-details').open=true;document.getElementById('reg-manual-details').open=true;[...document.querySelectorAll('details')].forEach(d=>d.open=true);});await rep(pg,L('受付 全部開く'));
  const names=[['山田 太郎','やまだ','A'],['鈴木 一郎','すずき','A'],['佐藤 花子','さとう','A'],['田中 次郎','たなか','A'],['高橋 三郎','たかはし','B'],['伊藤 さくら','いとう','B'],['渡辺 健','わたなべ','B'],['中村 勇気','なかむら','B'],['小林 誠','こばやし','B']];
  for(const n of names){await pg.fill('#inp-name',n[0]);await pg.fill('#inp-yomi',n[1]);await pg.selectOption('#inp-class',n[2]);await pg.click('#addBtn');await sl(40);}
  await rep(pg,L('受付 9名'));
  await pg.click('#tab-tournament');await sl(150);await rep(pg,L('対局 開始前'));
  const yes=async()=>{for(let k=0;k<3;k++){const b=pg.locator('#app-modal button',{hasText:/^(はい|OK|今日の日付に直す)$/}).first();if(await b.isVisible().catch(()=>false)){await rep(pg,L('確認画面'));await b.click();await sl(150);}else break;}};
  await pg.click('#startBtnClass_A');await sl(200);await yes();
  await pg.click('#startBtnPartial_B');await sl(200);await yes();await pg.locator('button',{hasText:'未手合いをまとめて1局目作成'}).first().click();await sl(200);await yes();
  await rep(pg,L('対局 1回戦'));
  const pick=async(c)=>{await pg.evaluate((c)=>{const btn=document.getElementById('submitBtn_'+c);let box=btn.parentNode;while(box&&box.querySelectorAll('.winner-btn').length<2)box=box.parentNode;const bs=[...box.querySelectorAll('.winner-btn')];for(let i=0;i+1<bs.length;i+=2){if(!bs[i].classList.contains('selected')&&!bs[i+1].classList.contains('selected'))bs[i].click();}},c);await sl(150);};
  await pick('A');await rep(pg,L('対局 入力済み'));
  for(const c of ['A','B'])for(let r=0;r<4;r++){await pick(c);await pg.click('#submitBtn_'+c).catch(()=>{});await sl(200);await yes();if(r===1)await rep(pg,L('対局 '+c+' 3回戦'));}
  await rep(pg,L('対局 終了'));
  for(const t of ['result','master','history','reg']){await pg.click('#tab-'+t);await sl(200);await rep(pg,L('タブ '+t));}
  await pg.click('#headerMenuBtn');await sl(250);await rep(pg,L('メニュー'));await pg.click('#backupBtn');await sl(300);await rep(pg,L('バックアップ'));
  await pg.locator('#backup-modal button',{hasText:'閉じる'}).first().click();await sl(150);
  await pg.locator('#app-footer button').first().click();await sl(250);await rep(pg,L('更新のお知らせ'));
  await pg.keyboard.press('Escape');await sl(150);
  const hb=pg.locator('button',{hasText:'？ ヘルプ'}).first();if(await hb.isVisible().catch(()=>false)){await hb.click();await sl(250);await rep(pg,L('ヘルプ'));}
  await ctx.close();
  for(const f of ['index.html','app/index.html','docs/privacy.html','docs/terms.html','docs/manual_first_time.html','docs/manual_print.html','docs/manual_sp.html']){const c2=await br.newContext({viewport:{width:W,height:900}});const p2=await c2.newPage();await p2.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());await p2.goto('file://'+path.resolve(__dirname,'..','..',f)).catch(()=>{});await p2.waitForTimeout(400);await rep(p2,L(f));await c2.close();}
 }
 await br.close();const n=Object.keys(seen).length;console.log(n===0?'  ✓ 同じ行の文字の高さのずれ 0 件':'  ✗ FAIL: 同じ行の文字の高さのずれ '+n+' 件（上の一覧）');console.log('  TEXT-ROW-ALIGN-001 e2e: '+(n===0?'1 PASS / 0 FAIL':'0 PASS / 1 FAIL'));process.exit(n?1:0);})().catch(e=>{console.error(String(e&&e.stack||e));process.exit(1);});
