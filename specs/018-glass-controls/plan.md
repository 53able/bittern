# 018 Glass Controls の実装計画

仕様は [spec.md](spec.md)、作業順と完了条件は [tasks.md](tasks.md)。対象はブラウザ UI の一連の変更。ワークスペースへの先行導入と全画面の外観調整に分ける。

## Approach

1. **取り込みと配信**。React 19 と esbuild は既存のものを使う。`GlassButton` と `GlassTabs` の配布元リビジョン、配布ファイル、必要な依存とバージョンを特定し、`53able` の依存追加承認を得る。承認済みの部品と共通レンダラーを `src/web/` 内へ取り込む。ビルド用の `@/` alias と Tailwind v4 のユーティリティ生成を追加し、走査対象を使用箇所に絞って Preflight を省く。生成 CSS は既存の `/style.css` 配信にまとめる案を優先し、`public/style.css` のネイティブ操作に対する全体セレクターと配布部品の指定が競合しないようにする。ロック全体を許可ライセンスで検査し、コピーしたコードの出典・固定リビジョン・ライセンス全文を `NOTICE.md` と `dist/THIRD-PARTY-LICENSES.txt` の生成に反映する。[Liquid Glass UI の導入要件](https://liquidglass.onemorethink.dev/docs/installation)・[Tailwind の Preflight 設定](https://tailwindcss.com/docs/preflight#disabling-preflight)
2. **ワークスペースで先行導入**。`TaskList` の `#create` は `GlassButton` の深緑の着色材で表現し、既存の `onCreate` と表示条件を使う。`#views` 内では `GlassTabs` を既存の `view` / `onView` に接続する。追加の状態を持たず、`Workspace` のカンバンデータ取得条件と `TaskList` の表示分岐を共有する。テストの `data-view` が部品の公開 API で維持できない場合は、参照箇所を名前付きの選択グループと項目名で検証するよう更新する。押下時の引っ張りは `pull={false}` で切り、レンズが使えない環境で部品の CSS 表示を実機確認する。軽減設定に追従できない場合は、同じ状態とイベントにつながる静的な操作部品を表示する。[GlassButton](https://liquidglass.onemorethink.dev/docs/button)・[GlassTabs](https://liquidglass.onemorethink.dev/docs/tabs)
3. **既存の CSS で全画面を揃える**。`public/style.css` の深緑、淡い面色、枠、フォーカスリングを共通の操作スタイルに使う。ログイン、検索と通知、クイック追加、編集・保存、詳細、集中の操作が対象。パネル、タスク行、カードは不透明な面とし、各行の完了・お気に入りにはレンダラーを増やさない。エディターの `FormData`、日付・ファイル入力、`showModal()` と Escape、詳細の矢印キー操作、通知の `aria-expanded` と外側クリック、集中パネルのフォーカス復帰をそのまま利用する。320px で4項目が収まらなければ、ツールバー内で表示形式グループを独立した行にする。既存の小画面用ボード・表・タイムラインのスクロール領域を使う。[Liquid Glass UI の画面設計](https://liquidglass.onemorethink.dev/docs/layout)

調査時点の取り込み候補は `ce60ac1563d41a28db965233eeb793e6608b7774`。そのリビジョンでは UI SDK の2パッケージを `0.1.0-beta.13` に固定している。両方の npm メタデータで Apache-2.0 を確認した。Tailwind v4 のビルド用パッケージは `4.3.3` を候補にし、取り込むファイルと推移依存は T1 で確定する。[固定リビジョンの package.json](https://github.com/bilalgursen/liquid-glass/blob/ce60ac1563d41a28db965233eeb793e6608b7774/package.json)・[UI SDK Core](https://www.npmjs.com/package/@ui-sdk/core/v/0.1.0-beta.13)・[UI SDK React](https://www.npmjs.com/package/@ui-sdk/react/v/0.1.0-beta.13)

## Trade-Offs

| 選択 | 採用理由 | 比較した案 | 切り替える条件 |
| --- | --- | --- | --- |
| `GlassButton` と `GlassTabs` の実物を限定導入 | 参照先の押下・選択時の屈折を体験でき、WebGL2 の影響を少数の操作に絞れる | 全てを CSS で仕上げる | 依存の承認・ライセンス条件を満たせない、または先行導入が AC3〜AC5 を満たせない場合。CSS のみでは AC1 が変わるため、`53able` の仕様判断を待つ。 |
| Tailwind の利用を取り込んだ部品とその呼び出しに絞る | 現在の CSS と静的配信を活かし、画面全体へのリセットの影響を抑える | 全面 Tailwind 化または vendored 部品ごとのユーティリティ手書き | CSS の優先順位を既存スタイルとの境界で解決できない場合は、個々の画面へ例外を足す前に `53able` に報告する。 |
| `GlassTabs` を制御コンポーネントとして使う | 4 択の選択状態とキーボード操作が部品の公開 API に合う | 既存のマークアップに `GlassLens` を載せる | 実物のレイアウトや操作が受け入れ条件を満たさず、既存マークアップでレンズを付ける方が確実な場合。AC1 の対象部品名も合わせて再確認する。 |

## Files Affected

| ファイル | 変更予定 |
| --- | --- |
| `package.json`、`package-lock.json`、`tsconfig.web.json` | 承認した依存の固定、取り込む部品が使う alias の設定。 |
| `scripts/build.mts`、`src/web/liquid-glass/`、`public/glass-utilities.css`（新規） | 選定部品の取り込み、CSS 生成、配布ライセンス全文の出力。 |
| `NOTICE.md`、`tests/provenance.test.mts` | 取り込んだファイルの出典と、生成した配布物にライセンスが含まれることの検証。 |
| `src/web/task-list.tsx`、`public/style.css` | 先行導入、フォールバック、共通操作スタイルと画面幅の調整。 |
| `public/details.css`、`public/schedule.css` | 詳細と繰り返し・リマインダーの操作スタイルを共通値に合わせる。 |
| `tests/react-list-browser.mts`、必要な場合は `tests/{browser,focus-browser,question-browser}.mts` | 表示形式のロケーターと、先行部品の選択・代替表示の回帰検査。 |

## Feature flag

常設の切り替えは不要。通常のブラウザ能力と動きの設定に合わせた代替表示を提供する。配布後の差し戻しは UI 差分をまとめて戻せる。

## Sequencing

1. T1 で依存と来歴を確定する。同時に T2 で現行 UI の画面・操作・100件リストの基準を取れる。
2. T3a で部品を取り込み、T3b と T3c で CSS 配信とライセンス出力を検証する。T4a でワークスペースに2部品を載せ、T4b で屈折、選択とフォーカス、代替表示を確認する。
3. T5 で共通操作のスタイルを整え、T6 で詳細・日程の局所スタイルを合わせる。T7 で画面確認、既存ブラウザテスト、通常のチェックを統合して判定する。

## Stop conditions / Escalation

判断者は `53able`。このスレッドで該当する条件、再現手順、期待値と実測値、判断が必要な箇所を伝え、該当作業は回答まで保留する。独立した検証は進められる。

- 計画レビューと依存追加の承認前。依存のライセンスが許可外、第三者コードの特定のバージョンや出典が確認できない場合も、取り込み前に止まる。
- 既存アーキテクチャに合う案を選べない、先行導入が AC3〜AC5 を満たせない、または既存挙動と仕様が矛盾する場合。
- 同じ原因で3回連続で検証が失敗するか、同じタスクで修正試行が5回に達した場合。
- 認証処理や保存形式の変更、またはテスト環境外のデータ削除・移行が必要になった場合。
