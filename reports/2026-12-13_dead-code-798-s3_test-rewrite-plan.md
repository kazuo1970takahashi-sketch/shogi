# 使われていないコードの削除・第3便の計画（残り3関数のテスト書き直し案）

作成: 2026-12-13（cowork）／対象: Issue #798 の残り。**この文書は案であり、コードもテストもまだ変えていない。**

第1便（#991）と第2便（#992）で 32 関数を削除した。残る「画面から呼ばれない関数」は次の 3 本。

| 関数 | 何だったか | なぜ第2便で消さなかったか |
|---|---|---|
| `onClickAddOneTable` | 1局目の「1卓追加」ボタンの処理。ボタンは撤去済み | ペアリング系のテスト 5 ファイルが、この関数を「卓を1つ作る手段」として使っている |
| `openLoadModal` | 旧「読み込み」画面を開く処理。ヘッダの「読み込み」ボタンは撤去済み | 下の `loadData` と一緒に扱う必要がある |
| `loadData` | 旧「読み込み」でファイルを選んだときの処理。隠し入力欄 `#loadFile` に結線されているが、その入力欄を開く手段が画面に無い | 起動時の結線に null ガードが無い・復元の経路に隣接・検査道具が名前を参照している |

テスト専用フック 4 本（`__setAppModalTestResolver` ほか）は用途があるので消さない。

---

## A. `onClickAddOneTable`（1卓追加）

### 方針

この関数が中でやっていることは 2 つだけ。

1. 未手合いの先頭 2 名を取り出して 1 卓にする（`getUnassignedFirstRoundPlayers` → `buildFirstRoundPartialPairs`）
2. 確認を出して、OK なら追加する（`appConfirm` → `appendFirstRoundPairs`）。二重実行は共有フラグ `firstRoundAppendInFlight` で止める

1 も 2 も、生きている 2 つの処理（「まとめて作成」`onClickAddAllTables`、「選んで追加」`onClickAppendFirstRound`）が同じ部品を使っている。したがって、テストは次の 3 通りに仕分けられる。

- **消す**: 「1卓追加」という導線そのものの検査（ボタンが無いので意味が無い）
- **付け替える**: 「卓を1つ作っておく」ための準備として呼んでいるだけの箇所。生きている部品 `appendFirstRoundPairs(cls, buildFirstRoundPartialPairs(先頭2名).pairs)` を直接呼ぶ形に替える（確認ダイアログを通らないだけで、できあがる状態は同じ）
- **残す（相手を替える）**: 二重実行の防止の検査。「1卓追加」と他の導線の組み合わせを、生きている 2 導線どうしの組み合わせに替える

### 1件ずつの仕分け

#### `test/test_progressive_pairing_p1.js`（全 52 命題）

| 命題 | 見ているもの | 扱い | 理由 |
|---|---|---|---|
| AC1-1〜AC1-6 | 先頭2名で1卓・受付順（entry_no 順） | **付け替える** | 受付順で先頭2名を取る性質は `getUnassignedFirstRoundPlayers`（生きている）のもの。部品の直接呼び出しで同じ性質を見る |
| AC1-7・AC1-8 | 確認でキャンセルすると作らない | **消す** | 「1卓追加」の確認ダイアログそのもの。同じ性質は「まとめて作成」側（p2 の CONF5「キャンセルで卓を作成しない」）が見ている |
| AC2-1〜AC2-3 | 同じクラスの2人・クラスをまたがない | **付け替える** | 部品の性質 |
| AC3-1〜AC3-6 | 奇数のとき末尾1人は待機 | **付け替える** | 待機の扱いは `getUnassignedFirstRoundPlayers` の性質。AC3-6（残り1名では作れない）は「部品に1名を渡すと卓が 0」で見る |
| AC4-1〜AC4-3 | 作成済みの人は未手合いから外れる | **付け替える** | 同上 |
| AC5-1 | 割当済みの人の再追加は拒否 | **そのまま** | もともと `appendFirstRoundPairs` を直接呼んでいる（準備の1卓だけ付け替え） |
| AC5-2〜AC5-4 | 部分手合い中は「再生成」ボタンを隠す | **付け替える** | `shouldShowRegenerateButton`（生きている）の性質。準備の卓作りだけ付け替え |
| AC6-1・AC6-2 | `generatePairing` は全員を一括で組む | **そのまま** | `onClickAddOneTable` を使っていない |
| AC6-3〜AC6-5 | `onClickAddOneTable` の本文が旧開始関数を呼ばない | **消す** | 消す関数の本文の検査 |
| AC6-6 | `generatePairing` の本文に逐次手合いの語が無い | **直す** | 検査文字列から `onClickAddOneTable` を外し、`appendFirstRoundPairs` だけを見る |
| AC7-1〜AC7-6 | 保存→読み直しで卓が復元・待機は再計算 | **付け替える** | 保存は `appendFirstRoundPairs` の中で行われる |
| ISO1〜ISO3 | A の追加が B に波及しない | **付け替える** | 部品の性質 |
| BIND1〜BIND4・BIND6 | 「1卓追加」ボタンが出ていない・他のボタンは健在 | **そのまま** | 画面の HTML を見ている。`onClickAddOneTable` を使っていない |
| BIND5 | 未手合い1名のとき「まとめて」は押せない | **付け替える** | 準備の卓作りだけ |
| CONF1〜CONF3 | 「1卓追加」の確認文 | **消す** | 確認文の作り（`buildFrpAppendConfirmMessage`）は `test_scale_modal_001.js` の SUM-E が 1 組の場合を見ている |
| RE1 | 2回押すと2卓（同じ2名を二重に組まない） | **付け替える** | 部品を2回呼んで同じ性質を見る |
| RE2・RE2b | 確認中の再入を止める | **消す** | 同じ共有フラグの検査は `test_cross_reentry_274.js` に残す（下記） |

消す命題は 10（AC1-7・8、AC6-3〜5、CONF1〜3、RE2・2b）。残り 42 は残る。

#### `test/test_cross_reentry_274.js`（全 24 命題）

共有フラグ 1 本で 3 導線の二重実行を止める、という修正（#274）の番人。導線が 2 本になるので、組み合わせを作り直す。

| 命題 | 今 | 書き直し後 |
|---|---|---|
| X1-1〜X1-7 | 「1卓追加」の確認中に「まとめて」を発火 → 止まる | **「選んで追加」の確認中に「まとめて」を発火 → 止まる**（「選んで追加」は 2 名にチェックを付けた状態を DOM モックで作る。`test_frp_impl_003.js` の `_frpBoxes` に同型の準備があることを確認済み） |
| X2-1〜X2-6 | 「まとめて」の確認中に「1卓追加」を発火 → 止まる | **「まとめて」の確認中に「選んで追加」を発火 → 止まる** |
| X3-1〜X3-4 | 「1卓追加」の確認中に「選んで追加」を発火 → 止まる | X1 の書き直しと同じ組み合わせになるので **X1 に統合して消す** |
| G1-1〜G1-4 | 割当済みの人を含む追加は正規のエラー | **付け替える**（準備の1卓だけ） |
| N1 | 単独の「1卓追加」は正常 | **消す** |
| N2 | 単独の「まとめて」は正常 | **そのまま** |

**ここが一番注意の要るところ。** X1・X2 の書き直しは「未修正のコード（フラグが導線ごとに別）では落ちる」ことを、実際にフラグを別々にした版を作って確かめてから採用する（検査が番人として働くことの確認）。

#### `test/test_progressive_pairing_p2.js`（全 55 命題）

| 命題 | 扱い | 理由 |
|---|---|---|
| P2-3-1 | **付け替える** | 「先に1卓ある状態から、まとめてで残りを組む」の準備。命題の文言から「P1」を外す |
| P2-6-6 | **消す** | 「`onClickAddOneTable` は無改変で健在」の確認 |
| BIND6 の準備（350行目） | **付け替える** | 準備の卓作りだけ |

#### `test/test_in_app_modal_frp_append_606.js`

| 命題 | 扱い |
|---|---|
| F2「`onClickAddOneTable` 単一定義」 | **反転**（定義が無いこと） |
| A1・D1〜D5・G1・G2（同じ書き方が「3 関数ぶん＝3 回」出ることを数えている 8 命題） | **3 → 2 に直す**（実測: `=== 3` で数えている命題が 8 本ある） |

#### `test/test_scale_modal_001.js`

SUM-E は `buildFrpAppendConfirmMessage` を直接呼んでいるので変更なし。PIN1（確認文の呼び出しが 3 箇所）は 2 箇所に直す。

#### 本体側

- `onClickAddOneTable` と直前のコメント塊を削除
- 名前に触れているコメント 4 箇所を書き換え
- `docs/REFERENCE.md` の 1 行

---

## B. `openLoadModal` / `loadData` / `#loadFile`

### 方針

3 つを **同時に** 消す（どれか 1 つだけ残すと壊れる）。

- `<input type="file" id="loadFile">`（隠し入力欄）
- 起動時の `document.getElementById('loadFile').addEventListener('change',loadData)`（**null ガードが無い**。入力欄だけ消すと、起動時に例外が出て、その行より後ろの初期化が全部止まる）
- `loadData` と `openLoadModal`

残すもの: `loadFromPaste`（バックアップ画面の「貼り付けから復元」が使っている）・`classifyImportJson`・`applyLoadedJson`・`importTournamentBackupFromText`。

`loadFromPaste` と `_closeRestoreModals`、リセット系の後始末に `load-modal`（旧「読み込み」画面の id）への言及が残る。画面が存在しなくなるので実害は無いが、**この便では触らない**（復元の経路に手を入れる変更は別便にする）。

### 1件ずつの仕分け

| ファイル | 命題 | 扱い |
|---|---|---|
| `test/run_tests.sh` | 必須関数の一覧の `loadData` | 外す |
| `test/run_tests.sh` | 必須 id の一覧の `loadFile` | 外す |
| `test/run_tests.sh` | 2-13「loadData: キャンセル時の再選択対応」 | **消す**（ファイル入力の再選択の話で、入力欄ごと無くなる） |
| `test/test_restore_consolidation.js` | C3「loadFile input は温存」 | **反転**（無いこと） |
| `test/test_restore_consolidation.js` | C4「loadFromPaste / loadData は温存」 | `loadFromPaste` は残る・`loadData` は無い、に分ける |
| `test/test_restore_consolidation.js` | C7・C8（バックアップ画面の貼り付け欄） | そのまま |
| `test/test_import_routing.js` | R1・R2・R3・R5 | **要確認**。正規表現が `loadData` 側と `loadFromPaste` 側のどちらに当たっているかを着手時に 1 本ずつ確かめる。`loadFromPaste` 側に当たるならそのまま |
| `test/test_import_routing.js` | R4（上書き確認＋`e.target.value=''` の後始末） | 上書き確認は `loadFromPaste` 側にもあるかを確かめ、`e.target.value=''` の部分は外す |
| `test/test_notify_n2_save.js` | S4「読込成功の通知が 2 箇所」 | 1 箇所（貼り付け側）に直す |
| `test/lib/mutation_runner.js` | A11 の説明文「loadData / loadFromPaste 両経路」 | 説明文を直す。**変異 A11 が書き直し後の R2 を今も赤にできるか**を実際に走らせて確かめる |
| `test/tools/reach_mutation_battery.js` | コメントで `loadData` を例に出している | 例の名前を、残る関数に差し替える（検査の動きは変えない） |
| `test/reachability_allowlist.json` | `openLoadModal`（静的）・`loadData`（実行時）・`#loadFile`（結線） | エントリを外し、台帳に改訂を積む |

### 先に確かめること（着手の最初にやる）

1. ~~`loadFromPaste` が、ファイルから読む場合と同じ 4 分岐を持っているか~~ → **確認済み（2026-12-13）**。`loadFromPaste` は バックアップ→専用復元／名簿→案内／不正→エラー／生データ→上書き確認→読み込み→通知 の 4 分岐をすべて持つ。`loadData` を消しても、貼り付け側に足りない分岐は無い
2. バックアップ画面の「ファイルから復元」は `importTournamentBackupFile` を使っており、`#loadFile` とは別の入力欄であること（実ブラウザで復元を 1 回通す）

---

## 進め方の提案

1. **A と B は別の PR にする。** A はペアリングの検査、B は復元の検査で、見る人も危なさの種類も違う
2. どちらも、削除の前後で `test/tools/equivalence_monkey.js`（今回作った比較試験）を流し、違いが 0 件であることを確かめる
3. A の X1・X2 の書き直しは、わざと壊した版で赤になることを確かめてから入れる
4. 3 本を消し終えたら、Issue #798 を閉じる

## 作者に決めてほしいこと

- この仕分け（消す命題・付け替える命題）でよいか。特に A の **X3 を X1 に統合して消す** 点
- B で、`load-modal` への言及の後始末を「今回は触らない」でよいか
