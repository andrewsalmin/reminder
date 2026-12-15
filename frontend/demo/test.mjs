import test from 'node:test'
import assert from 'node:assert/strict'
import {createDemo} from './store.mjs'
import {examples} from '../src/examples.ts'

test('clearing the visible history preserves new deliveries and upcoming reminders', async () => {
  const storage = new Map()
  let now = Date.parse('2026-12-15T10:00:00Z')
  const {request} = createDemo({getItem:k => storage.get(k), setItem:(k,v) => storage.set(k,v)}, 'UTC', () => now)
  const visible = await request('history')
  assert.ok(visible.some(i => i.failed_at))
  const [first] = (await request('reminders')).items
  now += 31 * 60000
  await request('history/delete', visible.map(i => i.id))
  assert.deepEqual((await request('history')).map(i => i.id), [first.id])
  assert.equal((await request('reminders')).items.length, 4)
  await request('history/delete', [first.id])
  assert.deepEqual(await request('history'), [])
})

test('each placeholder yields a time and a reminder body', async () => {
  const {request} = preview()()
  const times = ['00:14', '00:59', '20:00', '09:00', '18:30', '00:29', '12:00', '08:00']
  assert.equal(examples.length, times.length)
  for (const [i, text] of examples.entries()) {
    const hint = await request('suggest', {text})
    assert.equal(hint.time, times[i])
    assert.ok(hint.text && text.endsWith(hint.text) && text !== hint.text)
    if (text.startsWith('послезавтра')) assert.equal(hint.date, '2026-12-17')
  }
})

function preview() {
  const data = new Map()
  const storage = {getItem: k => data.get(k), setItem: (k,v) => data.set(k,v)}
  return () => createDemo(storage, 'Asia/Yekaterinburg', () => Date.parse('2026-12-15T18:59:00Z'))
}

test('demo data survives reload, can be deleted and reset', async () => {
  const open = preview()
  const {request, reset} = open()
  const {items} = await request('reminders')
  assert.equal(items.length, 5)
  await request('reminders/delete', items)
  assert.deepEqual((await open().request('reminders')).items, [])
  const {id} = await request('reminders', {text:'Тест', local:'2026-12-16T00:00'})
  const [item] = (await open().request('reminders')).items
  assert.equal(item.remind_at, '2026-12-15T19:00:00.000Z')
  await request('reminders/' + id, {...item, text:'Новое', local:'2026-12-16T00:15'}, 'PATCH')
  await assert.rejects(request('reminders/delete', [item]))
  assert.equal((await request('reminders')).items[0].text, 'Новое')
  reset()
  assert.deepEqual((await request('reminders')).items, items)
})

test('timezone change preserves local time or the instant and rejects past times', async () => {
  const {request} = preview()()
  const list = () => request('reminders')
  const change = (zone, mode) => request('timezone?zone=' + zone + '&mode=' + mode, undefined, 'PUT')
  const original = await list()
  await assert.rejects(change('Asia/Tokyo', 'local'))
  assert.deepEqual(await list(), original)
  await change('Europe/Moscow', 'local')
  const shifted = await list()
  for (const [i, item] of shifted.items.entries()) {
    assert.equal(Date.parse(item.remind_at) - Date.parse(original.items[i].remind_at), 7200000)
  }
  await change('UTC', 'instant')
  assert.deepEqual((await list()).items, shifted.items)
  await request('reminders/delete', shifted.items)
  await change('Asia/Tokyo', 'empty')
  assert.equal((await list()).timezone, 'Asia/Tokyo')
})

test('preview supports time hints, timezone selection and validation', async () => {
  const {request} = preview()()
  assert.deepEqual(await request('suggest', {text:'Через 1 минуту проверить почту'}),
    {date:'2026-12-16', time:'00:00', text:'проверить почту'})
  await request('timezone?zone=UTC', undefined, 'PUT')
  assert.equal((await request('reminders')).timezone, 'UTC')
  assert.deepEqual(await request('suggest', {text:'Завтра в 9:30 купить хлеб'}),
    {date:'2026-12-16', time:'09:30', text:'купить хлеб'})
  await assert.rejects(request('reminders', {text:'Тест', local:'2026-12-15T18:58'}))
  await assert.rejects(request('auth/telegram', {}))
})
