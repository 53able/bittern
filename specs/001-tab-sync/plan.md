# タブ同期の実装計画

## Approach / Trade-Offs
public/app.js の認証後に利用者ごとの BroadcastChannel を開き、書き込み成功後に時刻だけを渡す。既存の refresh と表示条件を再利用する。再取得の負荷を抑えるため、同期中に届いた通知をまとめる。休止や切断からの復帰でも再取得する。既存の編集フォームは生成時の値と差分を取って保存する。

## Feature flag
localStorage の bittern-tab-sync を off にして各タブを再読み込みすると同期が止まる。

## Sequencing / Files Affected
1. tests/sync-browser.mjs で独立したログインと一覧を用意する。
2. public/app.js に同期処理を組み込み、別タブの編集と通信失敗を検証する。
3. 既存テストと新規テストを実行し、両タブの録画を並べる。

## Stop conditions
他ユーザーの内容が見える場合や入力が失われる場合は公開を止め、再現条件を依頼者に報告する。テストは一時データで行う。
