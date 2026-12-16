import test from 'node:test'
import assert from 'node:assert/strict'

const manager = {isInited: false}
globalThis.window = {
  Telegram: {WebApp: {LocationManager: manager, isVersionAtLeast: () => true}},
  setTimeout, clearTimeout
}
const {locate} = await import('../src/client.ts')

test('three location requests initialize Telegram once and request fresh coordinates each time', async t => {
  let requests = 0
  manager.init = ready => {
    assert.equal(manager.isInited, false)
    manager.isInited = true
    ready()
  }
  manager.getLocation = done => done({latitude: ++requests, longitude: 60})
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json('Asia/Yekaterinburg'))
  for (let i = 1; i <= 3; i++) {
    assert.equal(await locate(), 'Asia/Yekaterinburg')
    assert.deepEqual(JSON.parse(fetch.mock.calls[i - 1].arguments[1].body), {lat:i, lng:60})
  }
})

test('a timeout allows retry and late coordinates are ignored', async t => {
  manager.isInited = true
  let timeout, late
  t.mock.method(window, 'setTimeout', fn => { timeout = fn; return 1 })
  t.mock.method(window, 'clearTimeout', () => {})
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json('UTC'))
  manager.getLocation = done => { late = done }
  const first = locate()
  timeout()
  await assert.rejects(first)
  manager.getLocation = done => done({latitude: 0, longitude: 0})
  assert.equal(await locate(), 'UTC')
  late({latitude: 1, longitude: 1})
  assert.equal(fetch.mock.callCount(), 1)
})
