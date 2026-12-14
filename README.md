<img src="assets/icon.svg" width="64" height="64" alt="">

# Bittern

個人向けタスク管理アプリです。Vikunja の公開仕様と公開 API の観測結果をもとにしたクリーンルーム実装で、Vikunja プロジェクトとは無関係です。出自と第三者の権利については [NOTICE.md](NOTICE.md) を参照してください。ライセンスは [MIT](LICENSE) です。

Created in [T3 Code](https://t3.codes).

Node.js 24.2 以上が必要です。26.13.1 で検証しました。初回と依存変更時に npm ci で Hono、@hono/node-server、better-auth、dotenv、Zod、React、React DOM、Zustand、開発用の TypeScript、型定義、esbuildを入れます。

```sh
npm ci
# 初回だけ生成し、.data/ の外（パスワード管理ツールなど）にも控えます
echo "BETTER_AUTH_SECRET=$(node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))")" > .env
chmod 600 .env
npm start
```

`npm start` は作業ディレクトリの `.env` を読みます（dotenv）。シェルで設定済みの変数が優先され、`.env` はその不足分だけを補います。`.env` は Git の管理外です。`export BETTER_AUTH_SECRET=...` で渡す方法も引き続き使えます。`.env` を消すと値も失われるため、別の場所にも控えてください。

起動には環境変数 `BETTER_AUTH_SECRET`（32文字以上）が必要です。未設定か短い場合は、DB を開かずに終了コード1で止まります。トークンの署名と、二要素認証の秘密鍵・バックアップコードの暗号化に使うため、毎回同じ値で起動してください。値を変えると全員がログアウトされ、二要素認証を有効にしたアカウントは確認コードでもバックアップコードでもログインできなくなります。その場合は Bittern を止めて `node scripts/reset-two-factor.mts <ユーザー名>` を実行すると、そのアカウントの二要素認証が外れ、パスワードだけでログインできるようになります（`DB_PATH` で DB を指定できます）。値はファイルには保存しません。

値を作り直すときは Bittern を止めて `npm run rotate-secret` を実行し、もう一度 `npm start` で起動します。`.env` の `BETTER_AUTH_SECRET` の行だけを新しい乱数に置き換え（ファイルがなければ作成）、値は表示しません。二要素認証を有効にしているアカウントがあれば、`reset-two-factor.mts` の実行コマンドを表示します。新しい値は `.data/` の外にも控えてください（`ENV_PATH` で `.env` の場所を指定できます）。

[ローカル画面](http://127.0.0.1:4198/) で「アカウントを作成」から登録します。メールは送信されません。ユーザー名は前後の空白を除いて1〜64文字、パスワードは8〜128文字です。パスワード変更、ログイン中の端末の確認とログアウト、二要素認証は、サイドバーの「アカウント設定」から行います。SQLite の保存先は `.data/db.sqlite` です。変更する場合は環境変数 `DB_PATH` と `PORT` を指定できます。バックアップは停止後に .data ディレクトリ全体をコピーします。

プロジェクトの階層化、保管、タスクの作成・移動・編集・削除、期限、優先度、タグ、お気に入り、検索に対応します。リストでは完了を既定で隠します。プロジェクトのカンバンにはボードと列を追加でき、ドラッグまたは選択欄で移動します。全プロジェクトを集約した画面は3列です。ガントは日付単位の閲覧用で、日付がない項目は今日に表示します。

保存済みタスクを開き、フォーム下部からコメント、共有しない個人用ラベル、関連タスク、添付ファイルを操作できます。これらは個別に即時保存されます。タイトルなどの編集は「保存」で確定します。添付は1リクエストあたり通信分込みで20 MiBまでです。ファイル本体もSQLiteに入ります。

対応する画像・動画はファイル名を押すとタスク詳細内でプレビューできます。動画は再生ボタンで開始します。元のファイルを保存するには「ダウンロード」を押します。表示対象外の添付はファイル名から保存できます。URLに `?attachment-preview=off` を付けて開くと、ファイル名を押してダウンロードする動作に切り替わります。

動画の「スクリーンショットを撮る」で、その時点の映像を元の解像度のPNGとして端末に保存できます。ファイル名には元の動画名と再生位置が入ります。URLに `?attachment-screenshot=off` を付けると撮影ボタンを無効にできます。

### 認証

認証は [better-auth](https://www.better-auth.com/) 1.7.30 が `/api/auth` 以下で扱います。

- ログインは `POST /api/auth/sign-in/username`、登録は `POST /api/auth/sign-up/email`、ログアウトは `POST /api/auth/sign-out` です。応答ヘッダー `set-auth-token` のトークンを、`/api/v2` に `Authorization: Bearer <トークン>` で送ります。`/api/auth` への要求には、同じオリジンの `Origin` ヘッダーが必要です（ブラウザの画面は自動で付けます）。session の cookie は発行しません。
- トークンは署名付きです。DB の `session` 表には署名前の値が平文で入りますが、`BETTER_AUTH_SECRET` が無ければ署名を作れないため、DB だけが漏れても使えません。
- セッションは最後に使ってから7日で切れます。使うと、1日に1回まで期限が延びます。「アカウント設定」では、ほかの端末を1台ずつ、またはまとめてログアウトできます。画面はトークンを表示しません。
- 公開するのは登録・ログイン・ログアウト・セッション・パスワード変更・二要素認証の経路だけで、better-auth のそれ以外の経路（メールでのログインなど）は 404 を返します。本文は 64 KiB までです（超えると 413）。
- `Host` ヘッダーが `127.0.0.1:<ポート>`・`localhost:<ポート>`・`[::1]:<ポート>` 以外の要求は 403 にします（DNS リバインディング対策）。SSH の転送などで別のポート番号から開くと、ログインできません。better-auth は自分のオリジンを `Host` から決めるため、起動時に「Base URL is not set」と警告しますが、この検査で代えています。
- ログインと登録は、同じ接続元から10秒に3回までです（超えると 429）。接続元はソケットのアドレスで数え、`X-Forwarded-For` などのヘッダーは無視します。リバースプロキシの後ろに置くと全員が同じ接続元として数えられるため、その構成には対応していません。制限の回数はプロセスのメモリにあり、再起動で消えます。
- 二要素認証（TOTP、バックアップコード10個）は任意です。有効にすると、パスワードの後に確認コードを求めます。この2段目だけは、better-auth の HttpOnly cookie `better-auth.two_factor`（10分）と `Origin` を使います。API を直接使うクライアントは、この cookie を扱う必要があります。登録用の QR コードは表示せず、otpauth URI と秘密鍵を文字で表示します。
- 既知の制約: 同じ TOTP コードを、有効な時間（最大約90秒）のうちなら何度でも使えます。better-auth 1.7.30 が使用済みのコードを記録しないためです。パスワードと、確認コードを1つ知られると、その時間内はログインできます。
- 既知の制約: 登録と Inbox の作成は1つのトランザクションではありません。Inbox を作れなかった場合はアカウントを消して登録を失敗にしますが、その間にプロセスが止まるか、消すこと自体に失敗すると、Inbox のないアカウントが残ります（後者は標準エラーにユーザー id を出します）。そのアカウントはログインでき、プロジェクトを作れば使えます。

#### 0.2.x からの移行とロールバック

この版で初めて起動すると、既存の `.data/db.sqlite` の `users` 表に列を足し、better-auth の表を作ります。既存のユーザーは同じパスワードでログインでき、プロジェクトとタスクは同じ id のままです。旧版のトークンは使えなくなるため、全員がログインし直します。移行の前に、同じ場所へ `db.sqlite.pre-019-<日時>-<プロセスID>` という写しを作ります。写しには全員のパスワードハッシュが入るため、所有者だけが読める権限（0600）で作ります。同時に2つ起動しても、移行は1回だけ行われ、移行後の内容が写しとして残ることはありません。移行に失敗した場合は変更を戻し、写しの場所をエラーに表示して終了します。

旧版に戻す手順:

1. Bittern を停止します。
2. `.data/db.sqlite` を別名で退避し、`.data/db.sqlite-wal` と `.data/db.sqlite-shm` があれば削除します。
3. `.data/db.sqlite.pre-019-<日時>-<プロセスID>` を `.data/db.sqlite` という名前でコピーします。
4. 0.2.x で起動します。

移行の後に作ったユーザーとデータは、この手順で失われます。写しには全員のパスワードのハッシュが入っているため、新しい版で問題がないことを確かめたら削除してください。

### React フロントエンド

ログインから一覧、カンバン、テーブル、ガント、編集、通知、集中モードまで、全画面を React で描画します。設定の切り替えは不要です。旧版を開いたままの場合は、編集中の内容を保存してからタブを再読み込みしてください。[移行の検証記録](specs/006-react/results.md)

### Zustand による状態管理

ログイン中のタブごとに `src/web/workspace-store.ts` でストアを作ります。プロジェクトとタスクは一緒に更新し、通知はヘッダーが個別に購読します。通知を既読にしただけでは、同じタブでカンバンの列を再取得しません。ログアウト時にストアは破棄されます。

下書きや検索条件は各画面に残し、認証トークンと集中モードの選択は従来の保存先を使います。ストアの内容はブラウザのストレージに書き込みません。[導入時の検証記録](specs/007-zustand/results.md)

### 集中モード

「すべてのタスク」またはプロジェクトのリストで、未完了の一件の「集中する」を押します。通知はそのまま使えます。「一覧に戻る」は選択を残し、「集中に戻る」は検索結果にない一件も再び開きます。「集中を解除」はタスクを未完了のまま残します。

「問いを追加」で、今回明らかにしたいことを一行（200文字まで）にまとめ、Enterまたは「保存」で確定します。入力は任意です。保存した問いは集中を解除した後や別の一件に切り替えた後も残ります。プロジェクトをアーカイブすると非表示になり、復元すると再び読めます。手動で消去したとき、タスクを削除したとき、繰り返しを含む今回分を完了したときに消えます。

問いはこのブラウザのサイトデータにアカウントごとに保存されます。別端末には同期されません。同じ一件を別タブでも編集していた場合、保存時に自分の文と最新版を見比べて選べます。保存前に画面を離れると下書きは残りません。サイトデータを削除すると保存済みの問いも消えます。URLに `?questions=off` を付けて開くと、問いの入力・表示を無効にできます。

別の一件を選ぶと、現在の一件と候補が表示されます。切り替えは確認後に確定します。同じブラウザ・同じアカウントの別タブは一覧のままです。すでに集中画面を開いている別タブは、切り替えを知らせて一覧へ戻ります。通常の完了、繰り返しの今回分の完了、削除、プロジェクトのアーカイブで選択を解除します。

選択はこのブラウザのサイトデータに利用者ごとに保存します。タスク名や説明は含みません。ログアウトしても選択は残り、再ログイン後の一覧から再開できます。サイトデータの削除で選択は消えます。Web Locks とブラウザ保存領域が必要です。機能を無効にするには開発者ツールで `localStorage.setItem('bittern-focus','off')` を実行し、開いているタブを再読み込みします。`localStorage.removeItem('bittern-focus')` と再読み込みで戻せます。

### 繰り返しとリマインダー

タスクの編集画面で毎日、毎週、毎月、指定間隔を選べます。固定間隔は前回の予定を基準に次の未来の日時に進みます。完了日時を基準にしたい場合は「次回の基準」を変更します。月末は翌月の最終日に合わせます。繰り返しタスクを完了すると同じタスクが未完了に戻ります。次の回まで進めてしまうため、完了要求の応答が失われた場合は再取得してから再試行してください。

通知日時はブラウザの現地時刻で指定するか、期限・開始日・終了日からの差を設定します。日付だけを入力した場合の基準は UTC 午前0時（日本時間午前9時）です。基準日が未設定なら、その日を設定するまで相対通知は発生しません。

右上の「通知」から既読と未読を切り替えられます。通知一覧の取得時に、時刻が来た未完了タスクのリマインダーを登録します。画面を表示中は一覧を閉じているときに30秒ごとに確認します。オフライン中に完了、保管、削除、再設定されたリマインダーの過去分は配信されません。アプリ内の通知に限定し、メールやOSへの配信は行いません。

### 根拠と互換範囲

[Projects](https://vikunja.io/help/projects/)、[Tasks](https://vikunja.io/help/tasks/)、[Views](https://vikunja.io/help/views/)、[公開 API v2](https://vikunja.io/docs/api-v2/) と、隔離した公式配布版の HTTP 応答を使いました。上流の実装ソースは参照していません。[境界台帳](docs/boundaries.md) と [基本操作15件](docs/oracle.json)、[追加操作36件](docs/compat-v2.json)、[繰り返しとリマインダー25件](docs/schedule-v2.json) に対象を記載しています。

API は /api/v2 以下の user、projects、projects/{id}/tasks、tasks に加え、views、buckets、comments、labels、relations、attachments、notifications の一部に対応します。アカウントの登録・ログイン・ログアウトは /api/auth に移しました（認証の節）。トークンはタブの sessionStorage に保存し、最後にログインしたトークンを localStorage にも保存します。新しく開いたタブはそのトークンでログイン済みになり、開いているタブはそれぞれのアカウントを保ちます。ログアウトしたタブは、再読み込みしてもログイン画面のままです。保存領域を更新できず前のトークンが残った場合は、閉じるまで残る警告を表示します。ブラウザを閉じてもトークンは残るため、共用の端末ではログアウトしてください。公式クライアントとの接続互換性は未検証です。status と tags は独自項目です。共有・チーム権限、外部通知、別端末同期、公式の JWT 更新手順は未実装です。フィルターは一部の比較、論理式、日付に対応し、関連データの条件やタイムゾーン指定には未対応です。JSON Patch、エラー本文、日時の未設定値にも差があります。ローカル専用で、Vikunja の既存環境からの移行や外部公開を想定していません。

### タブ間の同期

同じブラウザで同じアカウントにログインしたタブには、保存後に変更を通知します。編集中の内容を維持し、変更した項目だけを送ります。同じ項目は後から保存した値を使います。再取得に失敗すると自動で再試行し、休止タブは復帰時に読み直します。保存自体が失敗した場合は下書きが残ります。

### 構成とビルド

単一の Node.js アプリです。起動時にサーバーと画面を strict TypeScript でビルドします。`npm run typecheck` は検査のみ、`npm run build` は HTML・CSS を含めて dist に出力します。ビルド済みで実行時依存をインストールしていれば `node server.mts` でも起動できます。ソース変更後は再ビルドして再起動してください。

- `src/server/app.ts` で Hono の機能別ルーターと SQLite を結びます。認証は auth.ts（better-auth の設定）と middleware.ts（Bearer の確認）、0.2.x の DB からの移行は migrate-auth.ts、静的ファイルの許可リストは assets.ts にあります。`server.mts` は起動と createApp の入口です。
- `src/tasks` が更新と繰り返しの規則を、`src/boards` が列・配置・絞り込みを、`src/details` がコメント・ラベル・関連・添付・通知を扱います。
- `src/web/app.tsx` から React を起動し、esbuild で配信用の `/app.js` にまとめます。通信と購読は workspace.ts、画面は機能別の TSX に分けています。再試行の規則は tab-sync.ts、ブラウザのイベント処理は browser-sync.ts にあります。
- [移行の検証記録](specs/002-typescript/tasks.md) に確認範囲を記載しています。

### Hono RPC

ReactのAPI呼び出しは `src/web/rpc.ts` の `hc<ApiType>` を通ります。`src/server/app.ts` で実際にマウントしているAPIルーターから型を取得し、`src/web/api.ts` と `src/web/board-api.ts` に繰り返し使う操作をまとめています。認証ヘッダー、401、204・304、保存後のタブ通知は共通処理です。

経路を追加するときは、Honoの登録メソッドの戻り値を保持し、対応する入力の型と応答ステータスを明示してください。JSON入力のある経路は `rpcInput(schema)` でZodスキーマから送信型を導出します。本文は `readJson` で一度だけ読み、各経路の権限確認との順序を保って `checked` に同じスキーマまたは項目定義を渡します。Zodはサーバーでのみ実行し、検証失敗時は既存のステータスと公開メッセージを返します。[Zodの検証記録](specs/009-zod/results.md)

型の正常例と失敗例を `tests/rpc-types.ts` に追加します。`npm run typecheck` でサーバーと画面を検査できます。[RPCの検証記録](specs/008-hono-rpc/results.md)

### Hono の HTTP 契約

`createApp({dbPath, authSecret})` は未起動の Node サーバーを返します。`authSecret` は32文字以上の署名用の値で、DB を開く前に検査します（短い場合は DB を作らずに例外になります）。直接リクエストを検証する場合はビルド後の `dist/server/app.js` から `createHonoApp({dbPath: ':memory:', authSecret})` を呼び、返された app.request で確認し、最後に close() を呼びます。ルーターの変更時は [Hono 移行の検証記録](specs/003-hono/tasks.md) も参照してください。

### 検証

- `npm test` は一時 DB での統合テストと記録済み応答との比較を行います。HTTP ステータス、タイトル、優先度、所属先、完了状態、削除後の一覧を検証します。繰り返しでは UTC 日時または完了時点からの秒差を比較します。ID の値、作成日時、トークン、エラー本文や全レスポンスの一致は判定しません。記録済みの比較データの先頭にある登録とログインは、Bittern では /api/auth で行うため比較から外します（再取得の `--record` では従来どおり記録します）。認証の統合テストは本番と同じレート制限で動くため、登録の応答のトークンを使い、サインインの回数を抑えています。
- `npm run test:browser` は agent-browser が必要です。保存時の時刻・タグ・別セッションでの更新の保持と、保管済み Inbox の除外、52件を含むボードの操作、添付、コメント、ラベル、関連タスク、モバイル幅、タブ間の反映時間・競合・通信失敗・アカウント分離、集中モードの切り替えと失敗からの復帰、100件の表示での操作位置、アカウント登録とプロジェクトの作成・編集、二要素認証のログイン、アカウント設定（パスワード変更、他端末の個別・一括ログアウト、二要素認証の有効化と無効化）を検証します。
- 比較データを再取得する場合のみ、以下の使い捨て環境を使います。2回の一致を確認してから docs/oracle.json を更新します。

```sh
docker run -d --rm --name bittern-oracle -p 127.0.0.1:34756:3456 \
  -e VIKUNJA_FILES_BASEPATH=/tmp/files -e VIKUNJA_DATABASE_PATH=/tmp/oracle.db \
  -e VIKUNJA_SERVICE_PUBLICURL=http://127.0.0.1:34756/ \
  vikunja/vikunja@sha256:35d937baf3b5d5803bed6b9e11d007448b7b536df9e4346dc35551e1072636c3
# /api/v1/info が v2.8.0 を返したら実行
node tests/parity.mts --record
docker stop bittern-oracle

# 追加操作用の別環境
docker run -d --rm --name bittern-details -p 127.0.0.1:34757:3456 \
  -e VIKUNJA_FILES_BASEPATH=/tmp/files -e VIKUNJA_DATABASE_PATH=/tmp/oracle.db \
  -e VIKUNJA_SERVICE_PUBLICURL=http://127.0.0.1:34757/ \
  vikunja/vikunja@sha256:35d937baf3b5d5803bed6b9e11d007448b7b536df9e4346dc35551e1072636c3
# 起動後
node tests/compat.mts --record
docker stop bittern-details

docker run -d --rm --name bittern-schedule -p 127.0.0.1:34758:3456 \
  -e VIKUNJA_FILES_BASEPATH=/tmp/files -e VIKUNJA_DATABASE_PATH=/tmp/oracle.db \
  -e VIKUNJA_SERVICE_PUBLICURL=http://127.0.0.1:34758/ \
  vikunja/vikunja@sha256:35d937baf3b5d5803bed6b9e11d007448b7b536df9e4346dc35551e1072636c3
# 起動後
node tests/schedule-parity.mts --record
docker stop bittern-schedule
```

### コントリビュート

main への変更は PR で行い、squash merge で取り込みます。PR タイトルが main のコミットタイトルになり、版番号と release notes はこのタイトルから自動で決まります。タイトルは `<type>[(scope)][!]: <要約>` の形で、要約は日本語で書きます（例：`feat(focus): 集中モードに問いを追加する`）。stacked PR の識別子はタイトルに入れず、scope か本文に書きます。

| type | 使う場面 | 版 |
| --- | --- | --- |
| `feat` | 機能の追加、挙動の変更 | minor |
| `fix` | 不具合の修正、revert | patch |
| `feat!` / `fix!`、または本文に `BREAKING CHANGE:` | `/api/v2` の契約変更、既存データ（`.data/`）を読めなくなる変更、起動方法・設定の変更 | 0.x の間は minor、1.0.0 以降は major |
| `docs` `test` `chore` `ci` `refactor` | 文書・テスト・CI・内部整理だけの変更 | リリースしない |

merge には `pr-title`（上の規約）、`typecheck`、`test` の成功が必要です。手元では `npm run check` と `node scripts/check-pr-title.mts "<タイトル>"` で同じ検査ができます。

`feat` か `fix` を merge すると、リリースPR（`chore(main): release X.Y.Z`）が作成または更新されます。リリースPRを merge すると、tag `vX.Y.Z`、GitHub Release、CHANGELOG.md、`package.json` の `version` が揃います。版を指定して取得するには次を実行します。

```sh
git clone --branch vX.Y.Z https://github.com/53able/bittern
```

誤った内容をリリースした場合は、原因の PR を revert する `fix:` の PR とリリースPRを merge して、次の patch 版を出します。既存の tag と Release は削除せず、誤った版の Release 本文の先頭に修正版へのリンクを追記します。

リリース自動化を止めるときは `gh workflow disable release-please.yml --repo 53able/bittern`、再開するときは `gh workflow enable release-please.yml --repo 53able/bittern` を実行します。止めている間も main への merge と必須チェックは動きます。設定手順は [docs/release-setup.md](docs/release-setup.md) にあります。

実装の様子を記録した動画と、その収録・編集用のファイル（out/、scenarios/、docs/撮影計画.md）は Git 管理外です。
