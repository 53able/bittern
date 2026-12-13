import type { AddressInfo } from 'node:net'
import { createApp } from '#dist/server/app.js'

export { createApp }

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4198)
  createApp().listen(port, '127.0.0.1', function (this: ReturnType<typeof createApp>) {
    console.log(`Bittern running at http://127.0.0.1:${(this.address() as AddressInfo).port}`)
  })
}
