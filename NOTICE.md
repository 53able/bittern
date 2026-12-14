# NOTICE — 出自と第三者の権利

## Bittern と Vikunja の関係

Bittern は Vikunja の互換を目指して独立に作ったタスク管理アプリです。Vikunja プロジェクトおよびその開発者とは提携・承認・後援の関係にありません。

「Vikunja」はその権利者の名称です。本リポジトリでは、互換性の比較対象を示す目的に限って名称を記載しています。製品名・アイコン・画面表示には使用しません。

Vikunja 本体は AGPL-3.0 で配布されています。

## 作成時の方針（作成者の自己申告）

以下は作成者による申告です。リポジトリの内容だけでは、参照しなかったことを証明できません。

- Vikunja のソースコードは参照しない。
- Vikunja のコード、画面のマークアップ・スタイル・画像、翻訳ファイル、ドキュメント本文を複製しない。
- 比較用の公式コンテナイメージは改変せず、作業者の端末内でだけ一時的に起動する。再配布や外部公開はしない。

## 実装時に参照した情報

| 種類 | 内容 | リポジトリへの取り込み |
| --- | --- | --- |
| 公開ドキュメント | vikunja.io の Projects、Tasks、Views、API v2 のページ | リンクのみ。本文は転載していない |
| 動作観測 | 公式コンテナイメージに、テスト用の入力を送って得た HTTP 応答 | ステータスコードと、テストが送った値・既定のビュー名や列名などの射影だけを `docs/*.json` に保存 |

`docs/oracle.json`、`docs/compat-v2.json`、`docs/schedule-v2.json` には、上流の応答本文やエラーメッセージの全文を保存していません。API の経路名と項目名は、相互運用のための機能的な情報として扱っています。

## 再現時の注意

- 上流のソースコードを読んだ人は、Bittern の実装を書かないでください。仕様の疑問は、公開ドキュメントか動作観測で確認します。
- 上流のファイル（コード、CSS、SVG、翻訳文、ドキュメント本文）をコピーしないでください。
- `tests/provenance.test.mts` が検出するのは、上流のライセンスヘッダーと著作権表示、配布物での名称「Vikunja」、未確認のファイル形式、生成手順のないテスト用バイナリ、許可リスト外の依存ライセンス、ビルドに含まれないライセンス全文です。ヘッダーを外したコピーや、似た構造の実装は検出できません。

## 第三者ソフトウェア

| 区分 | パッケージ | ライセンス |
| --- | --- | --- |
| ブラウザ用の `dist/web/app.js` に同梱 | react, react-dom, scheduler, zustand, hono（クライアント部分） | MIT |
| サーバーの実行時依存 | hono, @hono/node-server, zod | MIT |
| サーバーの実行時依存 | dotenv | BSD-2-Clause |
| 開発時のみ | typescript | Apache-2.0 |
| 開発時のみ | esbuild, @types/* | MIT |
| ブラウザ用の操作部品 | @ui-sdk/core, @ui-sdk/react | Apache-2.0 |
| スタイルの生成 | tailwindcss | MIT |

`src/web/liquid-glass/` の `glass-button.tsx`、`glass-tabs.tsx`、`glass-lens.tsx`、`glass-layer.tsx`、`engine.ts`、`dom-snapshot.ts` は、リビジョン `ce60ac1563d41a28db965233eeb793e6608b7774` から取り込んだ Liquid Glass UI のファイルです。ボタンと表示切り替えには、一覧の初回描画後に装飾を始めるための `animate` オプションを追加しています。ディレクトリ内の `LICENSE.md` は同じリビジョンの MIT ライセンス全文です。[取り込み元のファイル](https://github.com/bilalgursen/liquid-glass/tree/ce60ac1563d41a28db965233eeb793e6608b7774/src/components/liquid-glass)

縮小後の `dist/web/app.js` には、一部の著作権表示しか残りません。`npm run build` を実行すると、同梱物と実行時依存のライセンス全文が `dist/THIRD-PARTY-LICENSES.txt` に出力されます。`dist/` を配布する場合は、このファイルも一緒に配布してください。サーバーの実行時依存を `node_modules` ごと配布する場合は、各パッケージに含まれるライセンスファイルを削除しないでください。

## テスト用メディア

`tests/fixtures/` の PNG・WebM・MP4 は、FFmpeg 内蔵のテスト信号（testsrc2、sine）から作った合成データです。`node tests/fixtures/generate.mts <出力先>` で、同じ形式・同じ寸法のファイルを再生成できます。FFmpeg のバージョンによってバイト列は一致しません。

## 公開前の確認（2026-12-13）

| 確認 | 結果 | 記録 |
| --- | --- | --- |
| 上流 v2.8.0 の画面側（TS・Vue・CSS・英語と日本語の文言）との類似度。Bittern の実装に関与していない、隔離したエージェントが実施 | コードと CSS の一致は0件。文字列の一致11件は、互換に必要な機能上の値（日付なしを表す値、API の項目名、標準の MIME タイプ、一般的なエラー文） | [similarity.md](specs/012-legal-residual/similarity.md) |
| 製品名の調査（Web 検索、J-PlatPat、USPTO） | 旧名 Haru には同名のタスク管理アプリと第9類の登録商標が、次の名前 Kotoi には日本で第9類・第42類（電子計算機用プログラム、その提供）の先の出願があったため、Hitotoi に変更した。その後、作成者の判断で動物の名前に改め、J-PlatPat と USPTO で確認した5候補から Bittern を採用した。Bittern は USPTO に有効な商標がなく、J-PlatPat ではソフトウェアの区分（第9類・第42類）に同一の称呼の商標がなかった。同名のアプリも見つからなかった | [trademark.md](specs/012-legal-residual/trademark.md) |

残るリスク:

- 類似度チェックは完全一致しか検出できない。上流のサーバー側（Go）とは機械比較していない。
- 名前の調査は、作成者が J-PlatPat と USPTO の検索画面をブラウザで操作して行ったもので、弁理士などの専門家による調査ではない。J-PlatPat の称呼の類似検索（第9類・第42類）では、「ＢｉｔＵＮ」（ビタン）と「ＰＩＴＴＡＮ」（ピッタン）が出た。同一ではないが読みが近い。EUIPO など、その他の国・地域は調べていない。

## Bittern 自身のライセンス

MIT ライセンスです（[LICENSE](LICENSE)）。著作権者の表記は「Bittern contributors」です。
