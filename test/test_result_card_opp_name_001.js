#!/usr/bin/env node
// @suite: RESULT-CARD-OPP-NAME-001 スマホ用の最終結果カード: 対戦相手のマスは、ふりがなを出さず姓と名の間でだけ改行する
//   作者裁定 2026-12-16。背景は shogi_v4.html の buildResultsOppNameMobileHtml のコメント。
const fs=require('fs'),path=require('path');
const RAW=fs.readFileSync(process.argv[2]||path.resolve(__dirname,'..','shogi_v4.html'),'utf8');
let pass=0,fail=0; const ok=(c,m)=>{ if(c)pass++; else{fail++;console.log('  FAIL: '+m);} };
const cut=(re)=>{ const m=RAW.match(re); if(!m)throw new Error('切り出せない: '+re); return m[0]; };
function env(players){
  const src=cut(/function escapeHtml\([\s\S]*?\n\}/)+cut(/function buildResultsOppNameMobileHtml\([\s\S]*?\n\}/)
    +'var P='+JSON.stringify(players)+';function _resolvePlayerDisplay(id,cls){var p=P[id];return {entryNo:p.no,name:p.name,yomi:p.yomi};}'
    +'return buildResultsOppNameMobileHtml;';
  return new Function(src)();
}
const P={ a:{no:'04',name:'長谷川 勇気',yomi:'はせがわゆうき'}, b:{no:'02',name:'伊藤　さくら',yomi:'いとうさくら'}, c:{no:'07',name:'山田',yomi:'やまだ'}, d:{no:'11',name:' 佐藤  花子 ',yomi:''},
  e:{no:'03',name:'<b>x</b> "y"&z',yomi:''}, f:{no:'09',name:'ジョン フォン ノイマン',yomi:''}, g:{no:'01',name:'',yomi:''}, h:{no:'05',name:null,yomi:null} };
const f=env(P);
const lines=(h)=>h.split('</span>').filter(Boolean).map((x)=>x.replace(/<span[^>]*>/,''));
ok(JSON.stringify(lines(f('a','A',0)))===JSON.stringify(['04','長谷川','勇気(0)']),'N1 番号・姓・名（＋相手の勝数）が 1 行ずつ: '+JSON.stringify(lines(f('a','A',0))));
ok(JSON.stringify(lines(f('b','A',2)))===JSON.stringify(['02','伊藤','さくら(2)']),'N2 全角の空白でも分かれる');
ok(JSON.stringify(lines(f('c','A',1)))===JSON.stringify(['07','山田(1)']),'N3 空白の無い氏名は、番号の行と氏名の行');
ok(JSON.stringify(lines(f('d','A',3)))===JSON.stringify(['11','佐藤','花子(3)']),'N4 前後・連続の空白で空の行を作らない');
ok(JSON.stringify(lines(f('f','A',0)))===JSON.stringify(['09','ジョン','フォン','ノイマン(0)']),'N5 3 つに分かれる氏名は 3 行');
ok(f('a','A',0).indexOf('<ruby')<0&&f('a','A',0).indexOf('<rt')<0&&f('a','A',0).indexOf('はせがわ')<0,'N6 ふりがなを出さない（<ruby> も読みの文字も無い）');
ok(f('e','A',0).indexOf('<b>')<0&&/&lt;b&gt;x&lt;\/b&gt;/.test(f('e','A',0))&&/&quot;y&quot;&amp;z\(0\)/.test(f('e','A',0)),'N7 氏名は必ずエスケープする');
ok((f('a','A',0).match(/display:block/g)||[]).length===3&&f('a','A',0).indexOf('nowrap')<0,'N8 行は display:block で分ける。nowrap にしない（長い部分はマスの中で折り返す＝切れない）');
ok(JSON.stringify(lines(f('g','A',0)))===JSON.stringify(['01','(0)'])&&JSON.stringify(lines(f('h','A',0)))===JSON.stringify(['05','(0)']),'N9 氏名が空・null でも落ちない');
// 使われ方
const mob=cut(/function buildResultsRoundCellMobileHtml\([\s\S]*?\n\}/), desk=cut(/function buildResultsRoundCellDesktopHtml\([\s\S]*?\n\}/);
ok(/buildResultsOppNameMobileHtml\(core\.oppId,cls,core\.oppWins\)/.test(mob)&&mob.indexOf('nameWithNoRubyHtml')<0,'U1 スマホ用のマスが、この出し方を使っている');
ok(/buildResultsOppNameMobileHtml\(core\.oppId,cls,core\.oppWins\)/.test(desk)&&desk.indexOf('nameWithNoRubyHtml')<0,'U2 パソコン用の表の対戦相手のマスも、同じ出し方を使っている');
ok(/\nruby\{white-space:nowrap\}/.test(RAW),'U3 アプリ全体で、ふりがな付きの氏名は途中で折り返さない指定になっている');
ok((RAW.match(/@page\{size:A4;margin:10mm\}ruby\{white-space:nowrap\}/g)||[]).length===3,'U4 印刷用の文書 3 種にも同じ指定がある');
console.log('  RESULT-CARD-OPP-NAME-001: PASS '+pass+'件 / FAIL '+fail+'件');
process.exit(fail?1:0);
