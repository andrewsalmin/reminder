import test from 'node:test'
import assert from 'node:assert/strict'

const manager = {isInited: false, isLocationAvailable: true}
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

test('desktop uses browser coordinates when Telegram reports no location service', async t => {
  manager.isInited = false
  manager.init = ready => {
    manager.isLocationAvailable = false
    ready()
  }
  const native = t.mock.method(manager, 'getLocation', () => {})
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json('UTC'))
  const browser = t.mock.fn(done => done({coords: {latitude: 51, longitude: 0}}))
  Object.defineProperty(navigator, 'geolocation', {configurable: true, value: {getCurrentPosition: browser}})
  t.after(() => { delete navigator.geolocation })
  assert.equal(await locate(), 'UTC')
  assert.equal(native.mock.callCount(), 0)
  assert.deepEqual(JSON.parse(fetch.mock.calls[0].arguments[1].body), {lat:51, lng:0})

  Object.assign(manager, {isInited:true, isLocationAvailable:true, isAccessRequested:true, isAccessGranted:false})
  native.mock.mockImplementation(done => done(null))
  await assert.rejects(locate(), /Нет доступа/)
  assert.equal(browser.mock.callCount(), 1)
})
