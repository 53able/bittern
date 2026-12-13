# React導入の実装前レビュー

レビューで決める点は、配信量の増加とビルド工程の追加を許容してリスト限定の比較を行うか。全面採用は実測後に判断する。受け入れ条件5件を tasks.md に対応付け済み。現行版では型検査、39テスト、Vikunja v2.8.0の固定応答比較76件、ブラウザ試験が成功した。React版は未実装。

## Approach
1. strict TypeScript とHonoの単一アプリを維持する。react と react-dom、開発用に両方の型定義と esbuild を追加する案。tsc でTSXも検査し、ステージング内の react-list.js を本番用ESMバンドルで置き換えてから一括切り替えする。既存のテスト用モジュール出力は残す。Honoの許可リストに /react-list.js だけを加える。
2. リストの絞り込み、表示条件、操作先は共通化する。Reactは #results 配下の専用要素だけを所有する。リスト滞在中は同じルートを使い、行のキーに task.id を使う。画面遷移やログアウトでは既存コードが子要素を書き換える前に unmount する。集中画面で一覧を隠すだけなら維持する。
3. 更新世代の確認、書き込み、タブ通知は app 側に残す。Reactは渡された値を表示し、同じ操作に二重にハンドラーを登録しない。チェックボックスは既存の change 処理と保存失敗後の表示を検証する。描画直後に子要素があると仮定しない。既存の dialog と showModal() を維持する。

## Trade-Offs
|案|利点と負担|選ぶ条件|
|---|---|---|
|現行TypeScriptで行を差分更新|追加配信なし。要素の照合と更新規則を自前で保守する|操作位置の改善だけが目的で小さな変更で済む場合|
|Reactでリストを試行|安定したキーで行を再利用できる。ビルドと一時的な二重保守が増える|複雑な行の変更を見込み、実測で利点が確認できる場合|
|hono/jsx/dom|HonoのJSX実装を使える。Hooksには部分互換がある|軽量化を優先し、必要なライブラリの互換性を確認できる場合|
|全画面をReact化|描画方式を統一できる。下書きや同期の回帰範囲が広い|比較結果と次の移行対象を別途レビューした後|

## Files Affected / Sequencing
対象は tasks.md の各行に記載。現行動作の固定 → ビルドと依存検査 → 共通の表示データと描画 → 結合 → 両設定での計測。APIの変更やデータ移行はない。

## Feature flag / rollback
試行用にタブ単位の sessionStorage の bittern-react-list が on の場合だけ、起動時に動的importを完了してから初期描画する。読み込み失敗時は既存表示を使う。キーを消して再読み込みすれば戻る。比較終了時に採否を判断し、不採用なら試行一式、採用なら旧リスト分岐とフラグを撤去する。

## Verification / Stop conditions
同じブラウザ・同じ100件・キャッシュなしで各5回、ナビゲーション開始から100行目の表示までの中央値と、取得したJSの圧縮前合計を記録する。フォーカス保持と同期遅延を両設定で比較する。効果が確認できない場合は拡大しない。仕様矛盾、データ形式の変更が必要な場合、同一原因で3回失敗、または修正5回で解決しない場合は作業を止め、再現手順と選択肢をユーザーへ提示する。

## 参照
[Hono公式資料](https://hono.dev/llms-full.txt)・[Hono Client Components](https://hono.dev/docs/guides/jsx-dom)・[Reactの部分導入](https://react.dev/learn/add-react-to-an-existing-project)・[createRootと破棄](https://react.dev/reference/react-dom/client/createRoot)
