# 018 Glass Controls の実装タスク

実行モードはタスクごとのセッション。配布元とビルド、先行部品、全画面の検証で差分を分けてレビューする。次の担当者は [spec.md](spec.md)、[plan.md](plan.md)、このファイルで再開できる。

## T1 — 配布元と依存を確定する

- [x] 完了
- Done when: 配布元の固定リビジョン、取り込むファイル、直接・推移依存のバージョンと許可ライセンスを記録し、`53able` の承認が得られている。
- Depends on: none
- Files: `specs/018-glass-controls/plan.md` に採用結果を追記。
- Verify: 部品ごとの registry と同じリビジョンの `LICENSE` を確認し、候補パッケージの正確なバージョンを npm メタデータと照合する。推移依存は作業ツリー外の候補 lockfile で `tests/provenance.test.mts` の許可リストと比較する。

## T2 — 現行 UI の比較基準を取る

- [x] 完了
- Done when: 同じテストデータで再実行できる検証条件と基準の結果を記録できている。
- Depends on: none
- Files: `specs/018-glass-controls/tasks.md` に検証結果の参照を追記。
- Verify: `npm run check`、`npm run test:browser`。テスト DB を使用し、ログイン・一覧・詳細・集中の幅320px、390px、1280pxを確認する。既存の100件リストの計測値・フォーカス復帰・スクロール位置を基準として控える。

## T3a — 承認した部品を取り込む

- [x] 完了
- Done when: 承認したバージョンで対象部品の TypeScript の検査が通る。
- Depends on: T1, T2
- Files: `src/web/liquid-glass/`、`package.json`、`package-lock.json`、`tsconfig.web.json`。
- Verify: `npm run typecheck`。取り込んだファイルの一覧を T1 の記録と照合する。

## T3b — ユーティリティ CSS を配信する

- [x] 完了
- Done when: 既存 URL の `/style.css` から対象部品のスタイルを取得できる。
- Depends on: T3a
- Files: `scripts/build.mts`、`public/glass-utilities.css`。
- Verify: `npm run build && node --test tests/http-contract.test.mts`。テスト DB を使うローカル起動で `GET /style.css` が `200` と `text/css` を返し、その本文に対象部品のユーティリティが含まれることを確認する。本文に Preflight が含まれないことも確認する。

## T3c — 配布ライセンスの出力を検証する

- [x] 完了
- Done when: 配布コードの来歴とライセンス全文の検査が通る（AC6 の配布部分）。
- Depends on: T3b
- Files: `scripts/build.mts`、`NOTICE.md`、`tests/provenance.test.mts`。コピーしたライセンス全文は `src/web/liquid-glass/` に収録する。
- Verify: `npm run check`。ビルドした `dist/THIRD-PARTY-LICENSES.txt` を取り込み元の `LICENSE` と照合する。

## T4a — 一覧に追加ボタンと表示形式の部品を載せる

- [x] 完了
- Done when: 追加ボタンと表示形式切り替えが指定の部品で動く（AC1）。
- Depends on: T3c
- Files: `src/web/task-list.tsx`、`public/style.css`。
- Verify: `npm run build`。通常の WebGL2 で追加ボタンの押下反応と、4表示形式を切り替えたときのレンズの屈折を目視確認する。320px で部品が欠ける場合は展開前に解消する。

## T4b — 先行部品の選択と代替表示を検証する

- [x] 完了
- Done when: 3つの描画条件で同じ操作の回帰テストが通る（AC3 の表示形式、AC4）。
- Depends on: T4a
- Files: `tests/react-list-browser.mts`。既存ロケーターの置き換えが必要な場合は `tests/browser.mts`、`tests/focus-browser.mts`、`tests/question-browser.mts`。
- Verify: `npm run build && node tests/react-list-browser.mts`。通常の WebGL2、有効な軽減設定、ページ起動前から WebGL2 の取得が失敗するテストの3条件で、作成ボタンの Enter・クリックと4択の矢印キー・ポインター操作を通す。読まれる名前と選択状態、フォーカスを確認する。軽減時にはボタンとレンズが移動しないことを目視で判定する。

## T5 — ログイン・ワークスペース・集中の操作スタイルを揃える

- [x] 完了
- Done when: 対象の操作部品と本文の面が AC2 の外観に揃っている。
- Depends on: T4b
- Files: `public/style.css`。
- Verify: 3画面で主要・通常・選択中・フォーカス・無効状態を並べて目視確認する。ログイン、通知、タスクのクイック追加と集中を1回ずつ操作する。

## T6 — 編集・詳細・日程の局所スタイルを揃える

- [x] 完了
- Done when: 詳細・日程の部品が AC2 の外観に揃い、既存ブラウザテストの詳細操作が通る。
- Depends on: T5
- Files: `public/details.css`、`public/schedule.css`。
- Verify: `npm run build && node tests/details-browser.mts`。編集・詳細の入力枠、選択タブ、フォーカスを T5 と同じ見た目で確認する。

## T7 — ブラウザと配布の受け入れ確認を行う

- [x] 完了
- Done when: AC1〜AC6 の結果が全て合格と記録されている。
- Depends on: T6
- Files: `specs/018-glass-controls/tasks.md` に検証結果を追記。
- Verify: `npm run check` と `npm run test:browser` で型、HTTP・保存契約、来歴、作成・編集・完了・通知・同期を検証する。Chromium と Safari または WebKit で AC4・AC5 の幅と各表示状態を確認し、実際に合成された背景色とのコントラストを測る。外部宛てネットワークリクエストが0件であることを初回読み込みから確認し、100件リストとカンバンのスクロールを T2 の条件で再計測する。差が再現する場合は計測条件と原因を記録して判定する。

## 実行時に止まる箇所

- 先行導入（T1〜T4b）は計画承認前と T4b の確認後に止まる。T4b の結果を `53able` と確認する。
- 全画面への展開（T5〜T7）は先行導入の確認後に始める。T7 で受け入れ判定を行う。
- T1 の来歴調査と T2 の比較計測は並行できる。以降は共通 CSS と検証の依存順に進める。

## 受け入れ条件の対応

| 受け入れ条件 | 判定するタスク |
| --- | --- |
| AC1 屈折する主要操作 | T4a、T7 |
| AC2 全画面の共通外観 | T5、T6、T7 |
| AC3 既存操作と同期 | T4b、T7 |
| AC4 WebGL2 なし・動きの軽減 | T4b、T7 |
| AC5 画面幅とコントラスト | T7 |
| AC6 配信、ライセンス、通常の検証 | T3b、T3c、T7 |

全条件の検証結果は [実装と検証の記録](implementation_notes.md) を参照。
