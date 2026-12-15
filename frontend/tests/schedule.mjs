import test from 'node:test'
import assert from 'node:assert/strict'
import { local, tomorrow, applySuggestion } from '../src/schedule.ts'

test('midnight uses the profile zone and the correct calendar year', () => {
  const stamp = new Date('2026-12-31T19:00:00Z')
  assert.deepEqual(local('Asia/Yekaterinburg', stamp), {date:'2027-01-01', time:'00:00'})
  assert.equal(tomorrow('2026-12-31'), '2027-01-01')
})

test('manual input takes precedence field by field', () => {
  const hint = {date:'2027-02-01', time:'12:00'}
  assert.deepEqual(applySuggestion({date:'', time:'14:00'}, hint), {...hint, time:'14:00'})
  assert.deepEqual(applySuggestion({date:'2027-01-05', time:''}, hint), {...hint, date:'2027-01-05'})
  assert.equal(applySuggestion({date:'', time:''}, {...hint, time:null}).time, '')
})
