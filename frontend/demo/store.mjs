import { local, tomorrow } from '../src/schedule.ts'

const key = 'reminder.demo.v1'

function seed(zone, now) {
  const labels = ['Проверить почту', 'Купить продукты', 'Позвонить маме', 'Забрать заказ', 'Оплатить интернет']
  const items = [30, 150, 1440, 1620, 4320].map((minutes, i) => ({
    id: i + 1, version: 1, text: labels[i], retry_at: null,
    remind_at: new Date(now + minutes * 60000).toISOString()
  }))
  return {timezone: zone, nextId: items.length + 1, items}
}

// The browser preview supports the most common prefixes. Production uses Python.
function suggest(value, zone, now) {
  const text = value.trim().replace(/^через\s+час\s+/i, 'через 1 час ')
  const delay = /^(?:через|in)\s+(\d{1,5})\s*(минут[уы]?|мин|час(?:а|ов)?|minutes?|hours?)\s+(.+)$/is.exec(text)
  if (delay) {
    const minutes = Number(delay[1]) * (/^(час|hour)/i.test(delay[2]) ? 60 : 1)
    return {...local(zone, new Date(now + minutes * 60000)), text: delay[3]}
  }
  const match = /^(?:(сегодня|завтра|послезавтра|today|tomorrow)\s+)?(?:(?:в |at )?((?:[01]?\d|2[0-3]):[0-5]\d)\s+)?(.+)$/is.exec(text)
  if (!match || (!match[1] && !match[2])) return null
  const today = local(zone, new Date(now))
  const time = match[2]?.padStart(5, '0') ?? null
  const next = /^(завтра|tomorrow)$/i.test(match[1]) || (!match[1] && time <= today.time)
  const date = /^послезавтра$/i.test(match[1]) ? tomorrow(tomorrow(today.date)) :
    next ? tomorrow(today.date) : today.date
  return {date, time, text: match[3]}
}

function instant(value, zone) {
  // Check both offsets around a DST transition before committing the change.
  const target = Date.parse(value + ':00Z')
  const matches = new Set()
  for (const delta of [-86400000, 0, 86400000]) {
    const probe = target + delta
    const {date, time} = local(zone, new Date(probe))
    const candidate = target + probe - Date.parse(date + 'T' + time + ':00Z')
    const check = local(zone, new Date(candidate))
    if (check.date + 'T' + check.time === value) matches.add(candidate)
  }
  if (matches.size !== 1) throw new Error('Из-за перевода часов это время пропущено или повторяется')
  return [...matches][0]
}

export function createDemo(storage, zone, clock = Date.now) {
  const write = state => storage.setItem(key, JSON.stringify(state))
  const reset = () => write(seed(zone, clock()))
  if (!storage.getItem(key)) reset()

  async function request(path, body, method = body ? 'POST' : 'GET') {
    const state = JSON.parse(storage.getItem(key))
    const now = clock()
    const items = state.items.filter(item => Date.parse(item.remind_at) > now)
    const changed = !state.history || items.length !== state.items.length
    if (!state.history) {
      state.history = ['Забрать посылку', 'Записаться к врачу', 'Оплатить парковку'].map((text, i) => {
        const at = new Date(now - [60, 1500, 2940][i] * 60000).toISOString()
        return {id:state.nextId++, text, remind_at:at, sent_at:i === 0 ? at : null, failed_at:i === 1 ? at : null}
      })
    }
    if (items.length !== state.items.length) {
      for (const item of state.items) {
        if (Date.parse(item.remind_at) <= now) state.history.push({...item, sent_at:item.remind_at, failed_at:null})
      }
      state.items = items
    }
    if (changed) write(state)
    if (path === 'history') {
      const stamp = i => Date.parse(i.sent_at || i.failed_at || i.remind_at)
      return state.history.sort((a,b) => stamp(b) - stamp(a) || b.id - a.id)
    }
    if (path === 'history/delete') {
      const ids = new Set(body)
      const history = state.history.filter(i => !ids.has(i.id))
      write({...state, history})
      return {deleted:state.history.length - history.length}
    }
    if (path === 'reminders' && method === 'GET') {
      return {timezone: state.timezone, items: items.sort((a,b) => a.remind_at.localeCompare(b.remind_at))}
    }
    if (path === 'suggest') return suggest(body.text, state.timezone, now)
    if (path === 'zones') return Intl.supportedValuesOf('timeZone')
    if (path.startsWith('timezone?')) {
      const params = new URLSearchParams(path.split('?')[1])
      const next = params.get('zone')
      if (next === state.timezone) return next
      if (params.has('source') && params.get('source') !== state.timezone)
        throw new Error('Часовой пояс изменился. Обновите список и повторите выбор')
      if (params.get('mode') === 'empty' && items.length) throw new Error('Обновите список напоминаний')
      if (params.get('mode') === 'local') {
        for (const item of items) {
          if (item.retry_at) continue
          const stamp = Date.parse(item.remind_at)
          const {date, time} = local(state.timezone, new Date(stamp))
          const shifted = instant(date + 'T' + time, next) + stamp % 60000
          if (shifted <= now) throw new Error('В новом часовом поясе время ' + time + ' уже прошло')
          if (shifted !== stamp) {
            item.remind_at = new Date(shifted).toISOString()
            item.version++
          }
        }
      }
      state.timezone = next
      write(state)
      return state.timezone
    }
    if (path === 'reminders/delete') {
      const selected = new Map(body.map(r => [r.id, r.version]))
      const remaining = items.filter(r => selected.get(r.id) !== r.version)
      if (items.length - remaining.length !== selected.size) throw new Error('Список изменился')
      write({...state, items: remaining})
      return {deleted: selected.size}
    }
    const creating = path === 'reminders' && method === 'POST'
    if (!creating && !(method === 'PATCH' && /^reminders\/\d+$/.test(path))) {
      throw new Error('Эта операция недоступна в локальном режиме')
    }
    const stamp = instant(body.local, state.timezone)
    if (stamp <= now) throw new Error('Выберите время в будущем')
    const id = creating ? state.nextId++ : Number(path.split('/')[1])
    const old = items.find(item => item.id === id)
    if (!creating && (!old || old.version !== body.version)) throw new Error('Список изменился')
    const item = {id, text: body.text.trim(), version: (old?.version ?? 0) + 1,
      remind_at: new Date(stamp).toISOString(), retry_at: null}
    write({...state, items: [...items.filter(i => i.id !== id), item]})
    return {id}
  }
  return {request, reset}
}
