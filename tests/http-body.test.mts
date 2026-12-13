import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { createApp } from '../server.mts'

const uploadLimit = 20 * 1024 * 1024
const boundary = 'bittern-multipart-test'
const multipartType = 'multipart/form-data; boundary=' + boundary
const endPart = Buffer.from('--' + boundary + '--\r\n')

function fileHeader(filename: string) {
  return Buffer.from(
    '--' + boundary + '\r\n' +
    'Content-Disposition: form-data; name="files"; filename="' + filename + '"\r\n' +
    'Content-Type: application/octet-stream\r\n\r\n',
  )
}

function multipart(files: readonly (readonly [string, string | Buffer])[]) {
  return Buffer.concat([
    ...files.flatMap(([filename, data]) => [fileHeader(filename), Buffer.from(data), Buffer.from('\r\n')]),
    endPart,
  ])
}

async function fixture(t: TestContext, dbPath = ':memory:') {
  const server = createApp({ dbPath })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v2'

  async function call(path: string, method: string, status: number, body?: unknown, token?: string) {
    const headers: Record<string, string> = {}
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch(base + path, { method, body: JSON.stringify(body), headers })
    assert.equal(response.status, status, method + ' ' + path)
    return response
  }

  async function account(username: string) {
    const password = 'test fixture password'
    await call('/register', 'POST', 201, { username, email: username + '@example.org', password })
    return (await (await call('/login', 'POST', 200, { username, password })).json()).token
  }

  const token = await account('uploader')
  const project = await (await call('/projects', 'POST', 201, { title: 'Uploads' }, token)).json()
  const task = await (await call('/projects/' + project.id + '/tasks', 'POST', 201, { title: 'Upload test' }, token)).json()
  const path = '/tasks/' + task.id + '/attachments'
  return { account, token, path, base, call }
}

// Use an actual HTTP socket to exercise both declared and streamed lengths.
interface UploadResult {
  status: number | undefined
  body: { message?: string; success: { id: number; file: { name: string; size: number } }[] }
}

function upload(url: string, token: string | undefined, body: Buffer, { chunked = false, type = multipartType }: { chunked?: boolean; type?: string } = {}) {
  return new Promise<UploadResult>((resolve, reject) => {
    const headers: Record<string, string | number> = { 'Content-Type': type }
    if (token) headers.Authorization = 'Bearer ' + token
    if (chunked) headers['Transfer-Encoding'] = 'chunked'
    else headers['Content-Length'] = body.length
    const uploadRequest = request(url, { method: 'POST', headers }, response => {
      const chunks: Buffer[] = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => {
        try {
          resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) })
        } catch (error) {
          reject(error)
        }
      })
      response.on('error', reject)
    })
    uploadRequest.setTimeout(5000, () => uploadRequest.destroy(new Error('Multipart upload timed out')))
    uploadRequest.on('error', reject)
    if (chunked) {
      const middle = Math.floor(body.length / 2)
      uploadRequest.write(body.subarray(0, middle))
      uploadRequest.end(body.subarray(middle))
    } else {
      uploadRequest.end(body)
    }
  })
}

test('multipart size limit includes framing and applies to declared and streamed lengths', async t => {
  const { base, path, token } = await fixture(t)
  const exact = multipart([['limit.bin', Buffer.alloc(uploadLimit - multipart([['limit.bin', '']]).length)]])
  assert.equal(exact.length, uploadLimit)
  const fileLength = exact.length - multipart([['limit.bin', '']]).length
  for (const chunked of [false, true]) {
    const accepted = await upload(base + path, token, exact, { chunked })
    assert.equal(accepted.status, 201)
    assert.equal(accepted.body.success[0].file.size, fileLength)
  }

  const oversized = Buffer.concat([exact, Buffer.from('x')])
  const rejection = { status: 413, body: { message: 'Upload exceeds 20 MiB' } }
  assert.deepEqual(await upload(base + path, token, oversized), rejection)
  assert.deepEqual(await upload(base + path, token, oversized, { chunked: true }), rejection)
})

test('multipart upload preserves ownership checks, file order, and download responses', async t => {
  const { account, base, path, token, call } = await fixture(t)
  const otherToken = await account('other-owner')
  const malformed = Buffer.from('malformed upload')

  assert.deepEqual(await upload(base + path, undefined, malformed), {
    status: 401, body: { message: 'Authentication required' },
  })
  assert.equal((await upload(base + path, otherToken, malformed)).status, 404)
  assert.deepEqual(await upload(base + path, token, malformed, { type: 'text/plain' }), {
    status: 400, body: { message: 'Expected multipart form data' },
  })
  assert.deepEqual(await upload(base + path, token, malformed), {
    status: 400, body: { message: 'Malformed upload' },
  })
  const wrongField = multipart([['no-files.bin', 'upload']]).toString().replace('name="files"', 'name="other"')
  assert.deepEqual(await upload(base + path, token, Buffer.from(wrongField)), {
    status: 422, body: { message: 'Select files to upload' },
  })

  const bytes = Buffer.from([0, 127, 128, 255])
  const files: [[string, Buffer], [string, string]] = [['計画.bin', bytes], ['second.txt', 'second file']]
  const uploaded = await upload(base + path, token, multipart(files), { chunked: true })
  assert.equal(uploaded.status, 201)
  assert.deepEqual(uploaded.body.success.map(item => item.file.name), files.map(([name]) => name))

  const downloadPath = path + '/' + uploaded.body.success[0].id
  const download = await call(downloadPath, 'GET', 200, undefined, token)
  assert.equal(download.headers.get('Content-Type'), 'application/octet-stream')
  assert.equal(download.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(download.headers.get('Content-Disposition'), "attachment; filename*=UTF-8''" + encodeURIComponent(files[0][0]))
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes)
  assert.equal(await (await call(downloadPath, 'HEAD', 405, undefined, token)).text(), '')
  await call(downloadPath, 'HEAD', 404, undefined, otherToken)
  await call(path + '/999999', 'HEAD', 404, undefined, token)
  await call(downloadPath, 'DELETE', 204, undefined, token)
})

test('multipart upload rolls back earlier files if a later file fails to save', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'bittern-upload-'))
  const dbPath = join(directory, 'upload.sqlite')
  const { base, path, token, call } = await fixture(t, dbPath).finally(() => {
    t.after(() => rm(directory, { recursive: true, force: true }))
  })
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TRIGGER reject_second_file BEFORE INSERT ON attachments
      WHEN NEW.name = 'fail.bin'
      BEGIN SELECT RAISE(ABORT, 'fixture rejected second file'); END;
    `)
  } finally {
    db.close()
  }

  const errors = t.mock.method(console, 'error', () => {})
  const result = await upload(base + path, token, multipart([['first.bin', 'one'], ['fail.bin', 'two']]))
  assert.match(errors.mock.calls[0].arguments[0].message, /fixture rejected second file/)
  assert.deepEqual(result, { status: 500, body: { message: 'Internal server error' } })
  const list = await call(path, 'GET', 200, undefined, token)
  assert.equal((await list.json()).total, 0)
})
