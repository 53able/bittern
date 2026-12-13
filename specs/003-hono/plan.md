# 003　Hono 移行計画

[仕様](spec.md) ・ [設計診断](diagnosis.md) ・ [作業一覧](tasks.md)　実装前レビュー待ち

## Approach

HTTP 処理を Hono の API に統一し、業務規則と SQLite はそのまま使う。指定された [公式索引](https://hono.dev/llms.txt) を起点に調査した。npm で確認した [hono 5.0.2](https://github.com/honojs/hono/releases/tag/v5.0.2) と [@hono/node-server 2.1.11](https://github.com/honojs/node-server/releases/tag/v2.1.11) を本番依存として固定する。Node 24.2 以上を維持する。

1. **起動**　DB とサービスを生成する箇所を一つにする。Hono アプリと破棄処理を生成し、[createAdaptorServer](https://github.com/honojs/node-server#listen-to-a-unix-domain-socket) で未 listen のサーバーを返す。グローバルの Request/Response 置換を無効にする。server.mjs と既存のテストは createApp の戻り値に対して listen(0)、address、close を使い続ける。
2. **ルート**　[app.route](https://hono.dev/docs/api/routing) で /api/v2 に完成済みの子ルーターを登録する。メソッドと数字制約付きの名前付きパラメーターを使い、bulk、buckets/tasks などの固定パスを優先する。末尾スラッシュ、エンコード済みパス、API 接頭辞だけの URL をテストする。反復する sort_by と order_by は [queries](https://hono.dev/docs/api/request) で順序を保持する。
3. **認証**　公開 POST を先に登録し、未知の API 経路を含む残りに [createMiddleware と型付き Variables](https://hono.dev/docs/helpers/factory) を適用する。既存のセッション照合が成功した場合だけ ownerId と hash を設定する。リソースの所有権確認は各操作に残す。
4. **入力**　本文を読む経路だけに [bodyLimit](https://hono.dev/docs/middleware/builtin/body-limit) と個別の413応答を設定する。JSON は c.req.json() の unknown をオブジェクトとして検査する。既存の型検証関数を再利用し、[validator と req.valid](https://hono.dev/docs/guides/validation) はパラメーターやクエリで順序・重複値が保てる箇所に使用する。添付は所有者確認後に c.req.formData() と getAll('files') で複数件を保持する。
5. **出力**　c.json、c.body、c.header を使い、204/304 は空本文。onError で RequestError、ConflictingStatus、ScheduleError と想定外の500を変換する。notFound と経路別のメソッド不一致処理を分ける。存在確認が先の経路を一律405に変えない。[secureHeaders](https://hono.dev/docs/middleware/builtin/secure-headers) は nosniff、no-referrer、DENY に合わせ、余分な既定値を無効化する。JSON は no-store、添付は private, no-store、画面は no-cache を保つ。
6. **検証**　[app.request](https://hono.dev/docs/guides/testing) で認証・例外・ルートを個別検査し、実際の Node ソケットでストリーム、HEAD、終了、静的配信を確認する。既存の比較データを変更しない。

## Trade-Offs

| 選択 | 理由と不採用案 | 見直す条件 |
|---|---|---|
| 型付き認証ミドルウェア | [bearerAuth](https://hono.dev/docs/middleware/builtin/bearer-auth) のヘッダー不正時の応答と既存の401が異なる。JWT 化はセッションを壊す | 既存の書式、失効、応答をすべて再現できた場合 |
| 経路別の入力検査 | JSON validator の一律適用は Content-Type 未指定の既存入力を変える。所有者確認前の項目検査も避ける | 旧版との検証で同値なら標準機能に寄せる |
| 静的ファイルは許可リストと c.body | [serveStatic](https://github.com/honojs/node-server/blob/3c196345fe048ee219a4ff05ea616488858fbdfb/src/serve-static.ts#L157-L222) の Range 応答や公開範囲の変化を避ける | Range・条件付き取得の仕様を変更する場合 |
| API は実メソッドを確認 | [Hono の HEAD 処理](https://github.com/honojs/hono/blob/f6e5ce1473781ffa1fa245c78c4767a78988515c/src/hono-base.ts#L322-L342) で GET 成功に変わる経路を防ぐ。通知の副作用も比較する | HEAD 対応を API 仕様に追加した場合 |
| サーバー内部だけに導入 | RPC クライアント、CORS、圧縮、ETag、認証情報を含み得るログは今回有効にしない | 別オリジンやクライアント刷新など具体的な要件がある場合 |

## Files Affected

- package.json、package-lock.json、README.md で実行時依存と起動手順を管理する。
- src/server の app、context、http、accounts、projects、tasks と新規 middleware、assets で配線、認証、HTTP 変換を扱う。
- src/boards/views と src/details の comments、labels、attachments、notifications のルートを置換する。タスクへの詳細付加関数を維持する。
- tests の http-contract、hono、architecture と .replacement/evidence/harness.json、docs/boundaries.md を更新する。詳細な所有範囲は作業一覧に示す。

## Feature flag

フラグなし。検証用プロセスで全経路を揃えるまで現行版の常用サーバーを切り替えない。未追跡ソースも含む旧版のコード・ロックファイル・配布物を事前退避し、問題時は一式を同時に戻す。DB に手を加えない。

## Sequencing

最初の対象は認証済み GET /api/v2/user。Bearer を照合し SQLite から本人の公開情報を返す。旧版の成功・失効・未認証を固定後、独立したテスト用の Hono アプリで検証する。既存の accounts と ownerUser を再利用し、HTTP 型は境界で止める。続いて機能単位で子ルーターを移し、完成したものを結線する。途中の旧入口は検証用コピーで保持し、混在版を配布しない。共有型の最終撤去は最後の利用側を移した後に行う。

## Stop conditions / Escalation

所有者分離、失効済みセッション、静的公開範囲、部分保存に差があれば切替を止める。型境界が外部 API の写しになる場合は設計を再診断する。同等案で決められない場合、同一原因で3回連続失敗、修正が合計5回、仕様と現行挙動の矛盾、検証外データの削除・移行が必要な場合は、依頼者に再現条件・差分・選択肢を報告し該当作業を停止する。回答待ちに本番用の変更やデータ操作を進めない。
