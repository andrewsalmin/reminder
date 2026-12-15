import test from 'node:test'
import assert from 'node:assert/strict'
import { local, tomorrow, suggestionPreview } from '../src/schedule.ts'

test('midnight uses the profile zone and the correct calendar year', () => {
  const stamp = new Date('2026-12-31T19:00:00Z')
  assert.deepEqual(local('Asia/Yekaterinburg', stamp), {date:'2027-01-01', time:'00:00'})
  assert.equal(tomorrow('2026-12-31'), '2027-01-01')
})

test('explicit apply uses the displayed time even when the form already has a time', () => {
  const hint = {date:'2026-12-15', time:'16:45'}
  assert.deepEqual(suggestionPreview(hint.date, '14:00', hint), {...hint, label:'Сегодня, 16:45'})
  const midnight = {date:'2027-01-01', time:'00:00'}
  assert.deepEqual(suggestionPreview('2026-12-31', '23:59', midnight), {...midnight, label:'Завтра, 00:00'})
})

test('date-only suggestions preserve existing time or leave it empty', () => {
  const hint = {date:'2026-12-16', time:null}
  assert.deepEqual(suggestionPreview('2026-12-15', '14:00', hint),
    {date:hint.date, time:'14:00', label:'Завтра, 14:00'})
  assert.deepEqual(suggestionPreview('2026-12-15', '', hint),
    {date:hint.date, time:'', label:'Завтра'})
})
