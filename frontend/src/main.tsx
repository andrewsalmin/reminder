import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bell, CalendarDays, ChevronLeft, ChevronRight, Clock3, Globe, MapPin, Plus, Settings, Trash2 } from 'lucide-react'
import { api, deviceZone, Item, List, locate, login, Suggestion, tg } from './client'
import { local, tomorrow, suggestionPreview } from './schedule'
import './style.css'

type Page = 'list' | 'edit' | 'settings'
type Run = (work: () => Promise<void>) => void
const names: Record<string, string> = {
  'Europe/Moscow': 'Москва', 'Asia/Yekaterinburg': 'Екатеринбург', 'Europe/Minsk': 'Минск',
  'Asia/Yerevan': 'Ереван', 'Asia/Tbilisi': 'Тбилиси', UTC: 'UTC'
}
const zoneLabel = (z: string) => names[z] || z
function heading(day: string, today: string) {
  const date = new Date(day + 'T12:00:00')
  const label = day === today ? 'Сегодня' : day === tomorrow(today) ? 'Завтра' :
    date.toLocaleDateString('ru', {weekday: 'long'})
  return label + ' · ' + date.toLocaleDateString('ru', {day: 'numeric', month: 'long',
    year: day.slice(0,4) === today.slice(0,4) ? undefined : 'numeric'})
}

function Editor({item, zone, run, finish, remove}: {
  item?: Item, zone: string, run: Run, finish: () => Promise<void>, remove: (items: Item[]) => void
}) {
  const initial = item ? local(zone, new Date(item.remind_at)) : {date:'', time:''}
  const [text, setText] = useState(item?.text ?? '')
  const [date, setDate] = useState(initial.date)
  const [time, setTime] = useState(initial.time)
  const [hint, setHint] = useState<Suggestion | null>(null)
  const key = useRef({payload: '', id: ''})
  const today = local(zone).date
  useEffect(() => {
    if (!text.trim().includes(' ') || (item && item.text === text)) return
    let active = true
    const timer = setTimeout(() => {
      api<Suggestion | null>('suggest', {text}).then(s => {
        if (active) setHint(s)
      }).catch(() => {})
    }, 450)
    return () => { active = false; clearTimeout(timer) }
  }, [text, item])
  function delay(minutes: number) {
    const next = local(zone, new Date(Date.now() + minutes * 60000))
    setDate(next.date)
    setTime(next.time)
  }
  function save() {
    run(async () => {
      const body = { text, local: date + 'T' + time, timezone: zone }
      if (item) await api('reminders/' + item.id, {...body, version: item.version}, 'PATCH')
      else {
        const payload = JSON.stringify(body)
        if (key.current.payload !== payload) key.current = {payload, id: crypto.randomUUID()}
        await api('reminders', {...body, request_id: key.current.id})
      }
      await finish()
    })
  }
  const preview = hint && suggestionPreview(today, time, hint)
  return <form onSubmit={e => { e.preventDefault(); save() }}>
    <textarea autoFocus={!item} aria-label="Текст напоминания" maxLength={4000} value={text}
      onChange={e => {setText(e.target.value); setHint(null)}}
      placeholder="Например, завтра в 18:00 купить продукты"/>
    {hint && preview && <button type="button" className="hint schedule-hint" onClick={() => {
      setDate(preview.date)
      setTime(preview.time)
      setText(hint.text)
      setHint(null)
    }}>
      <Clock3 size={18} aria-hidden="true"/>
      <strong>{preview.label}</strong>
      <span>Применить</span>
    </button>}
    <section>
      <label><CalendarDays/>Дата<input type="date" required min={today} value={date} onChange={e => setDate(e.target.value)}/></label>
      <label><Clock3/>Время<input type="time" required value={time} onChange={e => setTime(e.target.value)}/></label>
    </section>
    <small>{zoneLabel(zone)}</small>
    <div className="choices">
      <button type="button" onClick={() => delay(15)}>+15 мин</button>
      <button type="button" onClick={() => delay(60)}>+1 час</button>
      <button type="button" onClick={() => setDate(tomorrow(today))}>Завтра</button>
    </div>
    {item && <button type="button" className="danger" onClick={() => remove([item])}><Trash2/>Удалить</button>}
    <footer><button className="primary" disabled={!text.trim() || !date || !time}>
      {item ? 'Сохранить изменения' : 'Создать напоминание'}
    </button></footer>
  </form>
}

function Preferences({zone, run, refresh, writable, grant}: {
  zone: string, run: Run, refresh: () => Promise<void>, writable: boolean, grant: () => void
}) {
  const [zones, setZones] = useState<string[]>([])
  const [query, search] = useState('')
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'Авто')
  async function choose(z: string | null) {
    if (!z) throw new Error('Выберите часовой пояс вручную')
    await api('timezone?zone=' + encodeURIComponent(z), undefined, 'PUT')
    setZones([])
    await refresh()
  }
  return <>
    <section>
      <button onClick={() => run(async () => setZones(zones.length ? [] : await api<string[]>('zones')))}>
        <Globe/><span>Часовой пояс<small>{zoneLabel(zone)}</small></span><ChevronRight/>
      </button>
      {zones.length > 0 && <div className="picker">
        <input type="search" placeholder="Город или часовой пояс" value={query} onChange={e => search(e.target.value)}/>
        <button onClick={() => run(() => choose(deviceZone))}>Как на устройстве</button>
        {Array.from(new Set([...Object.keys(names), ...zones])).filter(z =>
          (zoneLabel(z) + ' ' + z).toLowerCase().includes(query.toLowerCase())).map(z =>
            <button key={z} onClick={() => run(() => choose(z))}>{zoneLabel(z)}</button>)}
      </div>}
      <button onClick={() => run(async () => choose(await locate()))}><MapPin/>По геолокации<ChevronRight/></button>
    </section>
    <section><button disabled={writable} onClick={() => {
      if (tg?.isVersionAtLeast('6.9')) tg.requestWriteAccess(ok => {if (ok) grant()})
      else alert('Отправьте боту /start и откройте приложение снова')
    }}><Bell/><span>Уведомления<small>{writable ? 'Telegram подключён' : 'Разрешить сообщения'}</small></span></button></section>
    <section className="theme">Оформление
      <div className="choices">{['Авто','Светлое','Тёмное'].map(t =>
        <button key={t} className={theme === t ? 'active' : ''} onClick={() => {
          setTheme(t); localStorage.setItem('theme', t); applyTheme()
        }}>{t}</button>)}</div>
    </section>
    <details><summary>Справка</summary>
      <p>Выберите дату и время вручную или начните текст с «Завтра в 12:30» или «Через 15 минут». Нажмите «Применить», чтобы подставить показанные значения и убрать эту фразу из текста. Перед сохранением можно изменить любое поле.</p>
      <p>Нажмите на запись, чтобы перенести или удалить её. Смена часового пояса меняет отображение уже созданных напоминаний.</p>
    </details>
  </>
}

function App() {
  const [list, setList] = useState<List>()
  const [page, setPage] = useState<Page>('list')
  const [item, select] = useState<Item>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [writable, setWritable] = useState(false)
  const lock = useRef(false)
  const run: Run = async work => {
    if (lock.current) return
    lock.current = true
    setBusy(true); setError('')
    try { await work() }
    catch (e) {setError(e instanceof Error ? e.message : 'Не удалось выполнить запрос')}
    finally {setBusy(false); lock.current = false}
  }
  async function refresh() {setList(await api<List>('reminders'))}
  async function finish() {await refresh(); setPage('list')}
  useEffect(() => {run(async () => {setWritable(await login()); await refresh()})}, [])
  function back() {
    if (lock.current) return
    setPage('list')
    run(refresh)
  }
  useEffect(() => {
    if (page === 'list' || !tg?.isVersionAtLeast('6.1')) return
    const button = tg.BackButton
    button.onClick(back)
    button.show()
    return () => {button.offClick(back); button.hide()}
  }, [page])
  useEffect(() => {
    function resume() {if (!document.hidden && page === 'list' && list) run(refresh)}
    document.addEventListener('visibilitychange', resume)
    const timer = setInterval(() => {
      if (list?.items.some(i => Date.parse(i.retry_at || i.remind_at) <= Date.now())) resume()
    }, 15000)
    return () => {
      document.removeEventListener('visibilitychange', resume)
      clearInterval(timer)
    }
  }, [page, list])
  function edit(i?: Item) {select(i); setPage('edit'); setError('')}
  function remove(items: Item[]) {
    if (!confirm(items.length === 1 ? 'Удалить «' + items[0].text + '»?' : 'Удалить все напоминания (' + items.length + ')?')) return
    run(async () => {
      await api('reminders/delete', items.map(({id,version}) => ({id,version})))
      await finish()
    })
  }
  const zone = list?.timezone || 'UTC'
  const groups = new Map<string, Item[]>()
  for (const i of list?.items || []) {
    const day = local(zone, new Date(i.remind_at)).date
    if (!groups.has(day)) groups.set(day, [])
    groups.get(day)!.push(i)
  }
  return <main>
    <fieldset disabled={busy}>
      <header>
        {page !== 'list' && <button aria-label="Назад" onClick={back}><ChevronLeft/></button>}
        <h1>{page === 'list' ? 'Напоминания' : page === 'settings' ? 'Настройки' : item ? 'Изменить' : 'Новое напоминание'}</h1>
        {page === 'list' && list && <button aria-label="Настройки" onClick={() => setPage('settings')}><Settings/></button>}
      </header>
      {error && <p role="alert">{error}
        {list && page === 'list' && <button onClick={() => run(refresh)}>Обновить список</button>}
      </p>}
      {!list ? !error && <p>Загружаем…</p> : page === 'edit' ?
        <Editor item={item} zone={zone} run={run} finish={finish} remove={remove}/> :
        page === 'settings' ? <Preferences zone={zone} run={run} refresh={refresh} writable={writable} grant={() => setWritable(true)}/> :
        <>
          {!writable && <button className="hint" onClick={() => setPage('settings')}>Проверить разрешение на уведомления ›</button>}
          {!groups.size && <div className="empty"><Bell size={44}/><h2>Пока нет напоминаний</h2>Нажмите «Создать», чтобы добавить первое.</div>}
          {[...groups].map(([day, items]) => <div key={day}>
            <h2>{heading(day, local(zone).date)}</h2>
            <section>{items.map(i => <button key={i.id} onClick={() => edit(i)}>
              <strong>{local(zone, new Date(i.remind_at)).time}</strong>
              <span>{i.text}{i.retry_at && <small>Повторная отправка</small>}</span><ChevronRight/>
            </button>)}</section>
          </div>)}
          {list.items.length > 0 && <details><summary>Управление списком</summary>
            <button onClick={() => remove([list.items[0]])}>Удалить ближайшее</button>
            <button className="danger" onClick={() => remove(list.items)}>Удалить все</button>
          </details>}
          <footer><button className="primary" onClick={() => edit()}><Plus/>Создать</button></footer>
        </>}
    </fieldset>
  </main>
}

function applyTheme() {
  const theme = localStorage.getItem('theme')
  document.documentElement.classList.toggle('dark', theme === 'Тёмное' || (theme !== 'Светлое' && tg?.colorScheme === 'dark'))
}
applyTheme()
tg?.onEvent('themeChanged', applyTheme)
createRoot(document.getElementById('root')!).render(<App/>)
