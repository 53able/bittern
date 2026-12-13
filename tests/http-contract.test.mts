import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { TestContext } from 'node:test'
import { createApp } from '../server.mts'

async function start(t: TestContext) {
  const server = createApp({dbPath: ':memory:'})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
  return (path: string, options?: RequestInit & { duplex?: 'half' }) => fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + path, options)
}

test('static allowlist, HEAD, ranges, headers and exact API prefix', async t => {
  const request = await start(t)
  const cases: [string, string, number][] = [
    ['/', 'GET', 200], ['/app.js', 'HEAD', 200], ['/app.js', 'POST', 404],
    ['/index.html','GET',404], ['/APP.js','GET',404], ['/%61pp.js','GET',404],
    ['/server/app.js','GET',404], ['/api/v2','GET',404], ['/api/v2/','GET',401],
    ['/api/v2/login','GET',401], ['/api/v2/unknown','GET',401],
  ]
  for (const [path, method, status] of cases) {
    const r = await request(path,{method,headers:{Range:'bytes=0-10'}})
    assert.equal(r.status,status,path)
    for (const [key, value] of Object.entries({
      'x-frame-options':'DENY', 'x-content-type-options':'nosniff','referrer-policy':'no-referrer',
      'cache-control':status === 200 ? 'no-cache' : 'no-store',
    })) assert.equal(r.headers.get(key),value,path+' '+key)
    const body = await r.text()
    if (method === 'HEAD') assert.equal(body,'')
    else if (status === 200) assert.ok(body.length > 11)
    else assert.equal(JSON.parse(body).message,status === 401 ? 'Authentication required' : 'Route not found')
  }
})

test('JSON accepts headerless input and limits bytes for fixed and streamed bodies', async t => {
  const request = await start(t)
  const cases: [string, number, string][] = [
    ['{',400,'Request body must be valid JSON'],['[]',400,'Expected a JSON object'],
    ['{}'.padEnd(65536),401,'Invalid username or password'],
    ['{}'.padEnd(65537),413,'Request body is too large'],
  ]
  for (const [input,status,message] of cases) {
    for (const chunked of [false,true]) {
      const bytes = Buffer.from(input)
      const body = chunked ? new ReadableStream({start(s){s.enqueue(bytes);s.close()}}) : bytes
      const r = await request('/api/v2/login',{method:'POST',body,duplex:'half'})
      assert.equal(r.status,status)
      assert.deepEqual(await r.json(),{message})
    }
  }
})
