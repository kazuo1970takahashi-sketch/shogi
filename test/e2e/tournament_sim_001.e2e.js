#!/usr/bin/env node
// Playwright E2E: TOURNAMENT-SIM-001（大会を最初から最後まで自動で回して「起きてはいけないこと」を確かめる）
//
//   なぜ要るか（2026-12-14 の実例）:
//     ・暫定成績に「1勝-1敗」が出た（#1001 の Codex 2巡目）
//     ・同じ人が 2 回続けて不戦勝になった（#1003・作者が画面で発見）
//     どちらも、機能 1 つだけを見るテストでは通り、大会を通しで回して初めて出た。
//
//   何をするか:
//     seed ごとに「人数（奇数・偶数）・クラス数・回戦数・棄権・途中参加・過去結果の修正・勝敗」と、運営が手で行う操作
//     （対戦相手の変更・組み合わせの再生成・不戦勝の取り消し・棄権からの復帰・参加者の削除・クラスの移動・
//       リセット 3 種と「元に戻す」・クラスの追加/改名/削除・クラスごとの回戦数・ゲスト大会・
//       バックアップの書き出しと読み込み）を乱数で決め、
//     実ブラウザの本物のアプリで、受付 → 開始 → 勝敗入力 → 確定 … → 最終結果 まで進める。
//     進めるたびに、下の「起きてはいけないこと」を、アプリの計算とは別に数え直して照合する。
//     乱数は seed で固定（アプリ側の Math.random も差し替える）＝ 同じ seed は同じ大会になる（再現できる）。
//
//   起きてはいけないこと（I1〜I14）:
//     I1  画面のどこかに負の勝ち数・負け数が出る
//     I2  勝ち数が「別に数え直した値」と食い違う（getWins / 最終結果 / 対局数）
//     I3  B（対戦相手の勝数合計）・C（勝った相手の勝数合計）が数え直した値と食い違う
//     I4  暫定成績の「◯勝◯敗」が最終結果と食い違う
//     I5  順位が 1 から始まらない・飛ぶ・戻る
//     I6  新しい回戦の組み合わせに、同じ人が 2 回出る／棄権した人が入る／卓の数が足りない
//     I7  まだ抜けていない人が居るのに、抜けたことのある人が抜け番になる
//     I8  不戦勝の記録が実態と合わない（対局した人に付く・居ない人に付く・回戦数とずれる・抜け番 1 人なのに付かない）
//     I9  クラウドへ送る成績が最終結果と食い違う
//     I10 クラウドの過去大会の星取表（送ったデータから組み立て）が、この端末の星取表と違う
//     I11 保存した内容を読み直すと、結果や不戦勝が変わる
//     I12 再読み込みすると順位表が変わる
//     I13 回戦を確定できない（確定を押しても進まない）・予定にない警告が出る・できるはずの操作ができない
//     I14 例外（pageerror）が出る
//     I15 居ない人が結果や組み合わせに残る（対局に関わった人を削除・クラス移動できてしまう）・受付番号が重なる・
//         同じ会員が 2 か所に登録される
//     I16 同じ結果なのに、参加者の登録順（並び順）で順位が変わる
//   2 台で分担（S1〜S4）: 2 台とも送信できる／同じ運営共通キーで大会が 1 つにまとまる／読み出した成績が
//   2 台それぞれの最終結果と一致する／統合レポートに全員が 1 回ずつ出る。
//   リセットについては: 消えるべきものが消える／残るべきもの（参加者・他のクラス）が残る／「元に戻す」で
//   リセット前と同じ状態に戻る、を見る。
//
//   このテストが保証しないこと:
//     ・Safari / 実機での表示。Chromium だけで回す。
//     ・クラウドとの本物の通信（ネットワーク・ログイン・データベース側の権限や制約）。2 台分担と送信は、
//       クラウドの代わりに同じ形で受け答えする「入れ物」を相手にして、アプリ側の送信・読み出しの処理を通している。
//     ・2 台で同じ級を同時に入力する使い方（分担は「1 台 1 級」で回す）。
//     ・不戦勝だけがあって、いまの卓にも過去の対局にも居ない人の移動・削除（めったに起きず、乱数では踏みにくい）。
//     ・手で対戦相手を替えた回戦の「抜け番の公平」（運営の判断なので I7 は見ない。重複や卓数は見る）。
//     ・クラウドとの実際の通信（送る内容を組み立てるところまで）。
//     ・再戦が「避けられたのに出た」かどうか（件数を参考に出すだけ）。
//
// 使い方:
//   node test/e2e/tournament_sim_001.e2e.js [html-or-url]
//   SIM_SEEDS=1-300 node test/e2e/tournament_sim_001.e2e.js     # 本番前などに多めに回す（既定は 1-40）
//   SIM_VERBOSE=1 … で seed ごとの大会の形を出す
// 終了コード 0=違反なし / 1=違反あり。fixture は完全架空・ネットワークは遮断。

const path = require('path');
const { chromium } = require('playwright');

const arg = process.argv[2];
const TARGET = arg
  ? (arg.startsWith('http') ? arg : 'file://' + path.resolve(arg))
  : 'file://' + path.resolve(__dirname, '..', '..', 'shogi_v4.html');
const EXEC = process.env.PW_CHROME || undefined;
const VERBOSE = !!process.env.SIM_VERBOSE;

function parseSeeds(s) {
  const m = /^(\d+)-(\d+)$/.exec(String(s || '').trim());
  if (m) { const a = Number(m[1]), b = Number(m[2]); const out = []; for (let i = a; i <= b; i++) out.push(i); return out; }
  if (/^\d+$/.test(String(s || '').trim())) return [Number(s)];
  return null;
}
const SEEDS = parseSeeds(process.env.SIM_SEEDS) || parseSeeds('1-40');

// 大会の形・ページの中で回す本体・2 台分担・判定は、ブラウザ用のページ（test/tools/sim_page/）と共有する。
const Core = require(path.join(__dirname, '..', 'lib', 'tournament_sim_core.js'));
const makeScenario = Core.makeScenario, runInPage = Core.runInPage, splitInPage = Core.splitInPage;

// ============================================================================ 本体
(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });
  const t0 = Date.now();
  let bad = 0; const total = {}; Core.STAT_KEYS.forEach((k) => { total[k] = 0; });
  const failed = [];
  for (const seed of SEEDS) {
    const sc = makeScenario(seed);
    const ctx = await browser.newContext({ viewport: { width: 414, height: 896 }, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' });
    // アプリ側の乱数も seed で固定する（組み合わせのシャッフルなど）＝ 同じ seed は同じ大会
    await ctx.addInitScript(Core.seedRandomInPage, seed * 31 + 5);
    const pg = await ctx.newPage();
    const errs = [], dialogs = [];
    pg.on('pageerror', (e) => errs.push(String(e.message)));
    pg.on('dialog', (d) => { dialogs.push(d.message()); d.accept().catch(() => {}); });
    await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url() === TARGET) ? r.continue() : r.abort());
    await pg.goto(TARGET);
    await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
    let res, V;
    try {
      res = await pg.evaluate(runInPage, sc);
      V = res.V.slice();
    } catch (e) {
      res = null; V = [{ id: 'I14', cls: '-', round: -1, msg: '途中で止まった: ' + String(e.message).split('\n')[0].slice(0, 200) }];
    }
    errs.forEach((m) => V.push({ id: 'I14', cls: '-', round: -1, msg: '例外: ' + m.slice(0, 200) }));
    dialogs.forEach((m) => V.push({ id: 'I13', cls: '-', round: -1, msg: '警告ダイアログ: ' + m.slice(0, 120) }));
    // I12: 再読み込みしても順位表が変わらない
    if (res) {
      await pg.reload();
      await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
      const after = await pg.evaluate(Core.finalTableInPage, res.classes);
      const d12 = Core.diffFinalTables(res.finalTable, after, res.classes);
      if (d12) V.push({ id: 'I12', cls: '-', round: -1, msg: d12 });
      Object.keys(total).forEach((k) => { total[k] += res.stat[k]; });
    }
    const shape = Core.shapeOf(sc);
    if (V.length) {
      bad++; failed.push(seed);
      console.log('  ✗ seed ' + seed + '（' + shape + '）: 違反 ' + V.length + ' 件');
      const seen = {};
      V.forEach((v) => { const k = v.id + '|' + v.msg; if (seen[k]) return; seen[k] = 1; if (Object.keys(seen).length <= 8) console.log('      [' + v.id + '] ' + (v.cls !== '-' ? v.cls + 'クラス ' : '') + v.msg); });
    } else if (VERBOSE) {
      console.log('  ✓ seed ' + seed + '（' + shape + '）');
    }
    await ctx.close();
  }
  // ---------------------------------------------------------------- 2 台で分担（A級と B級を別の端末で入力して、同じ大会として送る）
  const split = { runs: 0, bad: 0, boardOneClassOnly: 0 };
  for (const seed of SEEDS) {
    const base = makeScenario(seed);
    if (!Core.wantsSplit(base)) continue;
    split.runs++;
    const V = [];
    const devs = [];
    let db = {}, key = null;
    for (const d of Core.splitScenarios(base)) {
      const ctx = await browser.newContext({ viewport: { width: 414, height: 896 }, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' });
      await ctx.addInitScript(Core.seedRandomInPage, d.appSeed);
      const pg = await ctx.newPage();
      pg.on('pageerror', (e) => V.push('[I14] ' + d.cls + '級の端末で例外: ' + String(e.message).slice(0, 150)));
      await pg.route('**/*', (r) => (r.request().url().startsWith('file:') || r.request().url() === TARGET) ? r.continue() : r.abort());
      await pg.goto(TARGET);
      await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
      try {
        const res = await pg.evaluate(runInPage, d.sc);
        res.V.forEach((v) => V.push('[' + v.id + '] ' + d.cls + '級の端末: ' + v.msg));
        const o = await pg.evaluate(splitInPage, { db: db, key: key, clubId: 'club-sim', read: d.cls === 'B' });
        o.errs.forEach((m) => V.push('[S1] ' + d.cls + '級の端末: ' + m));
        db = o.db; key = o.key; devs.push(o);
      } catch (e) { V.push('[I14] ' + d.cls + '級の端末で止まった: ' + String(e.message).split('\n')[0].slice(0, 200)); }
      await ctx.close();
    }
    if (devs.length === 2) {
      // S1〜S4 の判定。星取表は「あとから送った端末」の内容で置き換わる（既知の制約）ので、両方の級が出たかは数えるだけ。
      const j = Core.judgeSplit(devs[0], devs[1]);
      j.V.forEach((m) => V.push(m));
      if (!j.boardBoth) split.boardOneClassOnly++;
    }
    if (V.length) {
      split.bad++; bad++; failed.push(seed);
      console.log('  ✗ 分担 seed ' + seed + '（A' + base.nA + ' と B' + base.nB + ' を別の端末で）: 違反 ' + V.length + ' 件');
      V.slice(0, 8).forEach((m) => console.log('      ' + m));
    } else if (VERBOSE) console.log('  ✓ 分担 seed ' + seed + '（A' + base.nA + ' と B' + base.nB + '）');
  }
  await browser.close();
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log('');
  console.log('  回した大会 ' + SEEDS.length + '（seed ' + SEEDS[0] + '〜' + SEEDS[SEEDS.length - 1] + '）・確定した回戦 ' + total.roundsDone + '・卓 ' + total.tables + '・不戦勝 ' + total.byes + '・再戦 ' + total.rematch + '（参考）・' + sec + ' 秒');
  console.log('  途中の出来事: 棄権 ' + total.withdraw + '・途中参加 ' + total.join + '（うち再生成 ' + total.regen + '）・過去の結果の修正 ' + total.edit);
  console.log('  手で行う操作: 対戦相手の変更 ' + total.swap + '・組み合わせの再生成 ' + total.regenOnly + '・不戦勝の取り消し ' + total.cancelbye + '・棄権からの復帰 ' + total.ret);
  console.log('  削除: できた ' + total.removed + '／止めた ' + total.removeBlocked + '・クラスの移動: できた ' + total.moved + '／止めた ' + total.moveBlocked);
  console.log('  リセット: 進行→元に戻す ' + total.resetUndo + '・進行→やり直し ' + total.resetRestart + '・クラスだけ ' + total.resetClass + '・すべて→元に戻す ' + total.resetAll);
  console.log('  クラス: 追加 ' + total.classAdd + '・改名 ' + total.classRename + '・削除 ' + total.classDel + '（止めた ' + total.classDelBlocked + '）・クラスごとの回戦数 ' + total.classRounds + '／ゲスト大会 ' + total.guest + '／バックアップから戻す ' + total.backup);
  console.log('  2 台で分担: ' + split.runs + ' 回（違反 ' + split.bad + '）' + (split.boardOneClassOnly ? '・参考: クラウドの星取表に片方の級しか残らなかった ' + split.boardOneClassOnly + ' 回（既知の制約）' : ''));
  // 「何も回っていないのに緑」を防ぐ下限
  let vacuous = false;
  if (total.roundsDone < SEEDS.length * 3 || total.tables < SEEDS.length * 3 || (SEEDS.length >= 20 && total.byes < 5) || (SEEDS.length >= 40 && (total.withdraw < 2 || total.join < 2 || total.edit < 2 || total.swap < 2 || total.regenOnly < 1 || total.cancelbye < 1 || total.removeBlocked < 1 || total.moveBlocked < 1 || total.removed + total.moved < 1 || total.resetUndo + total.resetRestart + total.resetClass + total.resetAll < 2 || total.classAdd < 2 || total.classDel < 2 || total.classRounds < 1 || total.guest < 1 || total.backup < 1 || split.runs < 3))) {
    vacuous = true;
    console.log('  ✗ FAIL: 回した量が少なすぎる（検査が空回りしている疑い）');
  }
  console.log('TOURNAMENT-SIM-001 e2e: ' + (SEEDS.length - bad) + ' PASS / ' + (bad + (vacuous ? 1 : 0)) + ' FAIL' + (failed.length ? '（再現: SIM_SEEDS=' + failed[0] + ' SIM_VERBOSE=1）' : ''));
  process.exit(bad || vacuous ? 1 : 0);
})().catch((e) => { console.error(String(e.stack || e).slice(0, 1500)); process.exit(1); });
