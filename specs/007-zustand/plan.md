# 007　Zustand導入計画

[仕様案](spec.md) · [実装タスク](tasks.md) · 承認済み · [実装結果](results.md)

**レビューの判断点**　ログイン中のタブごとにストアを作り、一覧データと通知を管理する案。代償は依存の追加と通知の購読箇所を分ける変更。5件の受け入れ条件をタスクに割り当て、対象外のデータ変更がないことを確認した。

## Approach

- npmの公開情報で確認した zustand 5.1.0 を候補とする。現行 React 19.3.1 と型定義は宣言された対応範囲内。実装時にロックファイルとクリーンインストールで確認する。追加のミドルウェアは使わない。
- src/web/workspace-store.ts に zustand/vanilla の createStore を使うファクトリを置く。Workspace がマウントされるたびに遅延初期化し、そのインスタンスを useWorkspace と通知コンポーネントで使う。現在は親子間で直接渡せるのでContextは不要。モジュール全体で共有するインスタンスを作らない。
- 確定済みの data は projects と tasks の組、notices は別の配列とする。更新は一度に対象部分だけを置換する。Reactの useStore は既存の参照を選択し、読み出しごとに配列やオブジェクトを生成しない。ストアはネットワークやブラウザのイベントを扱わない。
- app.tsx の Workspace は data を購読する。現在の useInbox は Workspace 内で実行されるため、通知を購読するヘッダーと通知欄を inbox.tsx の子コンポーネントにまとめる。既存の header と #inbox の配置、Escape、外側クリック、可視時のポーリングを維持する。通知だけの変更で親が一覧データを作り直す経路をなくす。
- 画面、検索、選択ボード、ダイアログ、編集中の値と集中画面の開閉はReact側に残す。ログイントークンをストアに入れない。タブ間では引き続き保存通知を送り、各タブが自分の認証情報で再取得する。

### 既存の呼び出し元と更新順

1. useWorkspace.refresh はタブ同期、編集保存、集中モードから呼ばれる。現在の latest.current は reconcile が画面への公開前に新しい一覧を読むためにも使われる。単純に削除すると選択解除の判断が遅れる。取得世代を確認後、照合中だけその世代の候補を参照できるようにする。照合後にも世代を確認し、最新の組だけを公開する。古い処理の終了で新しい候補を消さない。失敗時と破棄時は候補を無効化する。
2. startFocus の読み出しは照合中の候補があればそれを、平常時はストアの確定値を使う。通知からの openTask は refresh 後にストアの getState で確定値を検索する。削除済みなら開かない。従来の latest を画面に返す経路と data の二重保持を撤去する。
3. useBuckets は data の参照変更で再取得する。通知更新時はこの参照を保つ。通知の取得世代は一覧と独立させる。アンマウント時に両世代を無効化し、従来どおり同期購読と集中モードを停止する。

## Trade-Offs

|案|利点と負担|選択条件|
|---|---|---|
|ワークスペース単位のZustandを採用|Reactと非同期処理の読み出し先を統一できる。ストアの生成と破棄のテストが必要|共有データと通知の更新を分ける今回の範囲に適する|
|既存フックとuseReducerを維持|依存追加がない。React外からの最新値参照を別に管理する必要がある|依存追加が許容できない場合に再検討|
|アプリ全体で単一ストアを共有|渡す引数は減る。アカウント切り替えと古い応答の扱いが複雑になる|ログインをまたぐ共有要件が生じたら保管対象と破棄条件から再設計|
|画面の操作状態も移す|複数の離れた画面から操作できる。下書きの寿命が長くなりやすい|複数画面で同じ入力を扱う要件が確定した時だけ個別に検討|

## Files Affected

- package.json、package-lock.json で依存を追加する。
- src/web/workspace-store.ts を新設。src/web/workspace.ts、src/web/app.tsx、src/web/inbox.tsx で購読と更新を接続する。
- tests/workspace-store.test.mjs を新設。tests/sync-browser.mjs と tests/browser.mjs に回帰試験を追加する。README.md と specs/007-zustand/results.md に結果を残す。

## Feature flag

不要。永続形式や公開APIは変わらず、同じデータを更新する二系統を並行保守する負担が大きい。不具合時は導入分のコードと依存定義をまとめて戻し、再ビルドする。保存済みデータの操作は不要。

## Sequencing

既存の動作を固定し、依存を導入する。単体試験でストアの独立性を確認してから一覧と集中照合を接続し、通知購読を移す。最後に回帰試験と配信サイズの記録を行う。導入前の dist/web/app.js は圧縮前282,553バイト。新しい依存の影響は実装後に同じビルド条件で測る。

## Stop conditions / Escalation

同程度の設計案で判断できない場合、同じ原因のテスト失敗が3回続いた場合、修正試行が通算5回に達した場合、既存動作が仕様と矛盾する場合は停止する。アカウント間のデータ混入、認証方式の変更が必要になった場合、テスト外のデータ削除・移行前も停止する。ユーザーに再現手順、影響、判断が必要な選択肢を報告し、回答まで変更を保留する。

## 公式資料

[Zustand](https://github.com/pmndrs/zustand)・[createStore](https://zustand.docs.pmnd.rs/reference/apis/create-store)・[useStore とスコープ別ストア](https://zustand.docs.pmnd.rs/reference/hooks/use-store)・[v5のセレクター](https://zustand.docs.pmnd.rs/reference/migrations/migrating-to-v5.html)
