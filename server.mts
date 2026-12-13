import type { AddressInfo } from 'node:net'
import { createApp } from '#dist/server/app.js'
import { AuthSecretError, requireAuthSecret } from '#dist/server/auth-secret.js'

export { createApp }

if (import.meta.main) {
  let authSecret: string
  try {
    authSecret = requireAuthSecret(process.env)
  } catch (error) {
    if (!(error instanceof AuthSecretError)) throw error
    console.error(error.message)
    process.exit(1)
  }
  const port = Number(process.env.PORT ?? 4198)
  createApp({authSecret}).listen(port, '127.0.0.1', function (this: ReturnType<typeof createApp>) {
    console.log(`Bittern running at http://127.0.0.1:${(this.address() as AddressInfo).port}`)
  })
}
