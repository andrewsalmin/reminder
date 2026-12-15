import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bell, CalendarDays, Check, ChevronLeft, ChevronRight, CircleHelp, Clock3, Globe, ListChecks, MapPin, Plus, Settings, Trash2 } from 'lucide-react'
import { api, deviceZone, Item, List, locate, login, Suggestion, tg } from './client'
import { local, tomorrow, suggestionPreview } from './schedule'
import './style.css'
import { randomPlaceholder } from './examples'

type Page = 'list' | 'edit' | 'settings'
type Past = Pick<Item, 'id' | 'text' | 'remind_at'> & {sent_at:string|null, failed_at:string|null}
type Run = (work: () => Promise<void>) => void
const names: Record<string, string> = {
  'Europe/Moscow': 'Москва', 'Asia/Yekaterinburg': 'Екатеринбург', 'Europe/Minsk': 'Минск',
  'Asia/Yerevan': 'Ереван', 'Asia/Tbilisi': 'Тбилиси', UTC: 'UTC'
}
const zoneLabel = (z: string) => names[z] || z.replaceAll('_', ' ')
function zoneInfo(zone: string, day?: string) {
  const offset = new Intl.DateTimeFormat('en', {timeZone: zone, timeZoneName: 'shortOffset'})
    .formatToParts(day ? new Date(day + 'T12:00:00Z') : new Date())
    .find(p => p.type === 'timeZoneName')?.value.replace('GMT', 'UTC')
  return zone === 'UTC' || !offset ? zoneLabel(zone) : zoneLabel(zone) + ' · ' + offset
}
function heading(day: string, today: string) {
  const date = new Date(day + 'T12:00:00')
  const label = day === today ? 'Сегодня' : day === tomorrow(today) ? 'Завтра' : tomorrow(day) === today ? 'Вчера' :
    date.toLocaleDateString('ru', {weekday: 'long'})
  return label + ', ' + date.toLocaleDateString('ru', {day: 'numeric', month: 'long',
    year: day.slice(0,4) === today.slice(0,4) ? undefined : 'numeric'})
}

function Editor({item, zone, run, finish, remove, draft}: {
  draft: string
  item?: Item, zone: string, run: Run, finish: () => Promise<void>, remove: (items: Item[]) => void
}) {
  const initial = item ? local(zone, new Date(item.remind_at)) : {date:'', time:''}
  const [text, setText] = useState(item?.text ?? draft)
  const [placeholder] = useState(() => item ? 'Текст напоминания' : randomPlaceholder())
  const [date, setDate] = useState(initial.date)
  const [time, setTime] = useState(initial.time)
  const [hint, setHint] = useState<Suggestion | null>(null)
  const key = useRef({payload: '', id: ''})
  const today = local(zone).date
  useEffect(() => {
    if (!text.trim().includes(' ') || (item?.text ?? draft) === text) return
    let active = true
    const timer = setTimeout(() => {
      api<Suggestion | null>('suggest', {text}).then(s => {
        if (active) setHint(s)
      }).catch(() => {})
    }, 450)
    return () => { active = false; clearTimeout(timer) }
  }, [text, item, draft])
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
      placeholder={placeholder}/>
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
    <section className="schedule">
      <label><CalendarDays/>Дата
        <span>{date ? heading(date, today) : 'Выбрать'}</span><ChevronRight/>
        <input type="date" aria-label="Дата" required min={today} value={date} onChange={e => setDate(e.target.value)}/>
      </label>
      <label><Clock3/>Время
        <span>{time || 'Выбрать'}</span><ChevronRight/>
        <input type="time" aria-label="Время" required value={time} onChange={e => setTime(e.target.value)}/>
      </label>
    </section>
    <small>{zoneInfo(zone, date)}</small>
    <div className="choices">
      <button type="button" onClick={() => delay(15)}><span>+15 мин</span></button>
      <button type="button" onClick={() => delay(60)}><span>+1 час</span></button>
      <button type="button" onClick={() => setDate(tomorrow(today))}><span>Завтра</span></button>
    </div>
    {item && <button type="button" className="danger" onClick={() => remove([item])}><Trash2/><span>Удалить</span></button>}
    <footer><button className="primary" disabled={!text.trim() || !date || !time}>
      <span>{item ? 'Сохранить изменения' : 'Создать напоминание'}</span>
    </button></footer>
  </form>
}

type ZoneMode = 'local' | 'instant'

function ZoneDialog({zone, target, example, cancel, apply}: {
  zone: string, target: string, example: string, cancel: () => void, apply: (mode: ZoneMode) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [mode, select] = useState<ZoneMode>('local')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const stamp = new Date(example)
  const before = local(zone, stamp)
  const after = local(target, stamp)
  const show = (value: typeof before) => before.date === after.date ? value.time :
    value.date.split('-').reverse().join('.') + ' ' + value.time
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  async function confirmChange() {
    setSaving(true)
    try { await apply(mode) }
    catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось изменить часовой пояс')
      setSaving(false)
    }
  }
  return <dialog className="zone-dialog" ref={dialog} aria-labelledby="zone-title"
    onCancel={e => {e.preventDefault(); if (!saving) cancel()}}>
    <h2 id="zone-title">Как перенести напоминания?</h2>
    <p>{zoneLabel(zone)} → {zoneLabel(target)}</p>
    <fieldset disabled={saving}>
      {(['local', 'instant'] as const).map(value => <label key={value}>
        <input type="radio" name="zone-mode" checked={mode === value}
          onChange={() => {select(value); setError('')}}/>
        <span>{value === 'local' ? 'Сохранить местное время' : 'Сохранить момент отправки'}
          <small>{show(before)} → {show(value === 'local' ? before : after)}</small>
        </span>
      </label>)}
      <p>Пример для ближайшего напоминания. Выбор действует на все будущие напоминания.</p>
      {error && <p role="alert">{error}</p>}
      <button className="primary" onClick={confirmChange}><span>{saving ? 'Сохраняем…' : 'Применить'}</span></button>
      <button className="cancel" onClick={cancel}><span>Отмена</span></button>
    </fieldset>
  </dialog>
}

function Preferences({zone, run, refresh, writable, grant, items, remove}: {
  zone: string, run: Run, refresh: () => Promise<void>, writable: boolean, grant: () => void
  items: Item[], remove: (items: Item[]) => void
}) {
  const [zones, setZones] = useState<string[]>([])
  const [query, search] = useState('')
  const [pending, setPending] = useState<{target:string, example:string} | null>(null)
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'Авто')
  async function changeZone(target: string, mode: ZoneMode | 'empty') {
    const params = new URLSearchParams({zone:target, source:zone, mode})
    await api('timezone?' + params, undefined, 'PUT')
    setPending(null)
    setZones([])
    search('')
  }
  async function choose(target: string | null) {
    if (!target) throw new Error('Выберите часовой пояс вручную')
    if (target === zone) {setZones([]); search(''); return}
    const latest = await api<List>('reminders')
    if (latest.timezone !== zone) {
      await refresh()
      throw new Error('Часовой пояс изменился. Повторите выбор')
    }
    const next = latest.items.find(i => !i.retry_at && Date.parse(i.remind_at) > Date.now())
    if (next) setPending({target, example:next.remind_at})
    else {
      await changeZone(target, 'empty')
      await refresh()
    }
  }
  return <div className="preferences">
    {pending && <ZoneDialog zone={zone} {...pending} cancel={() => setPending(null)}
      apply={async mode => {await changeZone(pending.target, mode); run(refresh)}}/>}
    <section>
      <button aria-expanded={zones.length > 0} onClick={() => run(async () => setZones(zones.length ? [] : await api<string[]>('zones')))}>
        <Globe/><span>Часовой пояс<small>{zoneInfo(zone)}</small></span><ChevronRight/>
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
    }}><Bell/><span>Уведомления<small>{writable && <Check className="success"/>}{writable ? 'Telegram подключён' : 'Разрешить сообщения'}</small></span>{!writable && <ChevronRight/>}</button></section>
    <section className="theme">Оформление
      <div className="choices">{['Авто','Светлое','Тёмное'].map(t =>
        <button key={t} aria-pressed={theme === t} className={theme === t ? 'active' : ''} onClick={() => {
          setTheme(t); localStorage.setItem('theme', t); applyTheme()
        }}><span>{t}</span></button>)}</div>
    </section>
    <Help year={Number(local(zone).date.slice(0, 4)) + 1}/>
    {items.length > 0 && <details><summary><ListChecks/>Управление списком<ChevronRight/></summary>
      <button onClick={() => remove([items[0]])}><Clock3 aria-hidden="true"/><span>Удалить ближайшее</span></button>
      <button onClick={() => remove(items)}><Trash2 aria-hidden="true"/><span>Удалить все предстоящие</span></button>
    </details>}
  </div>
}

function Help({year}: {year: number}) {
  return <details className="help">
    <summary><CircleHelp/>Справка<ChevronRight/></summary>
    <p>Выберите дату и время вручную, используйте кнопки «+15 мин», «+1 час», «Завтра» или укажите время в начале текста. Например, «Через 15 минут проверить почту».</p>
    <p>Проверьте подсказку и нажмите «Применить». Дата и время появятся в форме, а в тексте останется «проверить почту». Чтобы сохранить запись, нажмите «Создать напоминание».</p>
    <h3>Примеры ввода</h3>
    <ul>
      <li><b>Через 2 часа</b> выключить духовку</li>
      <li><b>18:30</b> купить хлеб</li>
      <li><b>Сегодня в 20:00</b> полить цветы</li>
      <li><b>Завтра в 12:30</b> забрать заказ</li>
      <li><b>Послезавтра</b> позвонить маме</li>
      <li><b>В пятницу в 9:00</b> отправить отчёт</li>
      <li><b>25.12.{year} 10:00</b> купить подарки</li>
      <li><b>Tomorrow at 9:00</b> call Alex</li>
    </ul>
    <p>Дату также можно написать через косую черту или словами, например «25/12/{year} 10:00» или «25 декабря {year} 10:00».</p>
    <p>Без даты напоминание назначается на сегодня. Если указанное время уже прошло, приложение предложит завтра. Если указать только день, время нужно выбрать вручную.</p>
    <h3>Как изменить напоминание</h3>
    <p>Нажмите на запись в списке, чтобы изменить текст, перенести или удалить напоминание.</p>
    <h3>История</h3>
    <p>Здесь видны отправленные напоминания и ошибки доставки. Нажмите на запись, чтобы удалить её или создать новое напоминание с тем же текстом. Очистка истории не затрагивает предстоящие напоминания и сообщения в чате.</p>
    <h3>Смена часового пояса</h3>
    <p>При смене часового пояса вы решаете, когда получать уже запланированные напоминания. Например, вы поставили напоминание на 09:00 в Екатеринбурге, а затем сменили часовой пояс на московский.</p>
    <ul>
      <li><b>Сохранить местное время</b> — уведомление придёт в 09:00 по Москве.</li>
      <li><b>Сохранить момент отправки</b> — уведомление придёт в 07:00 по Москве, когда в Екатеринбурге будет 09:00.</li>
    </ul>
    <p>Выбранный вариант применяется ко всем будущим напоминаниям.</p>
  </details>
}

function History({items, zone, repeat, remove}: {
  items: Past[], zone: string, repeat: (text:string) => void, remove: (row?:Past) => void
}) {
  const [selected, select] = useState<number>()
  const groups = new Map<string, Past[]>()
  const stamp = (row:Past) => local(zone, new Date(row.sent_at || row.failed_at || row.remind_at))
  for (const row of items) {
    const day = stamp(row).date
    if (!groups.has(day)) groups.set(day, [])
    groups.get(day)!.push(row)
  }
  if (!items.length) return <div className="empty"><Clock3/><h2>История пуста</h2>Здесь появятся отправленные напоминания и ошибки доставки.</div>
  return <>
    {[...groups].map(([day, rows]) => <div key={day}>
      <h2>{heading(day, local(zone).date).replace(', ', ' · ')}</h2>
      <section className="reminders history">{rows.map(row => <div key={row.id}>
        <button aria-expanded={selected === row.id} onClick={() => select(selected === row.id ? undefined : row.id)}>
          <strong>{stamp(row).time}</strong>
          <span>{row.text}<small className={row.failed_at ? 'failed' : ''}>
            {row.failed_at ? 'Не отправлено' : row.sent_at ? 'Отправлено' : 'Отправлено · время по плану'}
          </small></span><ChevronRight/>
        </button>
        {selected === row.id && <div className="history-actions">
          <button onClick={() => repeat(row.text)}><Plus/><span>Создать снова</span></button>
          <button onClick={() => remove(row)}><Trash2/><span>Удалить</span></button>
        </div>}
      </div>)}</section>
    </div>)}
    <button className="danger clear" onClick={() => remove()}><Trash2/><span>Очистить историю</span></button>
  </>
}

function App() {
  const [past, setPast] = useState<Past[] | null>(null)
  const [draft, setDraft] = useState('')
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
  async function refresh(history = past !== null) {
    const [next, records] = await Promise.all([api<List>('reminders'), history ? api<Past[]>('history') : null])
    setList(next)
    setPast(records)
  }
  async function finish() {await refresh(false); setPage('list')}
  function deletePast(row?: Past) {
    if (!past || !confirm(row ? 'Удалить из истории «' + row.text + '»?' :
      'Очистить историю (' + past.length + ')? Восстановить записи будет нельзя. Предстоящие напоминания сохранятся.')) return
    run(async () => {
      await api('history/delete', row ? [row.id] : past.map(i => i.id))
      await refresh(true)
    })
  }
  useEffect(() => {run(async () => {setWritable(await login()); await refresh()})}, [])
  function back() {
    if (lock.current) return
    const dialog = document.querySelector('dialog[open]')
    if (dialog) {dialog.dispatchEvent(new Event('cancel', {cancelable:true})); return}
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
  function edit(i?: Item, text = '') {select(i); setDraft(text); setPage('edit'); setError('')}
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
  useEffect(() => {window.scrollTo(0, 0)}, [page])
  return <main className={'page-' + page}>
    <fieldset disabled={busy}>
      <header className={page !== 'list' ? 'subpage' : undefined}>
        {page !== 'list' && !tg?.isVersionAtLeast('6.1') && <button aria-label="Назад" onClick={back}><ChevronLeft/></button>}
        {page === 'list' ? <nav aria-label="Напоминания">
          {['Предстоящие', 'История'].map((label, i) => <button key={label}
            disabled={!list} aria-pressed={Boolean(i) === (past !== null)}
            onClick={() => run(() => refresh(Boolean(i)))}><span>{label}</span></button>)}
        </nav> : <h1 className={page === 'edit' && item ? 'edit-title' : undefined}>
          {page === 'settings' ? 'Настройки' : item ? 'Изменить напоминание' : 'Новое напоминание'}
        </h1>}
        {page === 'list' && list && <button aria-label="Настройки" onClick={() => setPage('settings')}><Settings/></button>}
      </header>
      {error && <p role="alert">{error}
        {list && page === 'list' && <button onClick={() => run(refresh)}>Обновить список</button>}
      </p>}
      {!list ? !error && <p>Загружаем…</p> : page === 'edit' ?
        <Editor item={item} draft={draft} zone={zone} run={run} finish={finish} remove={remove}/> :
        page === 'settings' ? <Preferences zone={zone} run={run} refresh={refresh} writable={writable} grant={() => setWritable(true)} items={list.items} remove={remove}/> :
        past !== null ? <History items={past} zone={zone} repeat={text => edit(undefined, text)} remove={deletePast}/> :
        <>
          {!writable && <button className="hint" onClick={() => setPage('settings')}>Проверить разрешение на уведомления ›</button>}
          {!groups.size && <div className="empty"><Bell size={60} strokeWidth={1.6}/><h2>Пока нет напоминаний</h2>Нажмите «Создать», чтобы добавить первое.</div>}
          {[...groups].map(([day, items]) => <div key={day}>
            <h2>{heading(day, local(zone).date).replace(', ', ' · ')}</h2>
            <section className="reminders">{items.map(i => <button key={i.id} onClick={() => edit(i)}>
              <strong>{local(zone, new Date(i.remind_at)).time}</strong>
              <span>{i.text}{i.retry_at && <small>Повторная отправка</small>}</span><ChevronRight/>
            </button>)}</section>
          </div>)}
          <footer><button className="primary" onClick={() => edit()}><Plus/><span>Создать</span></button></footer>
        </>}
    </fieldset>
  </main>
}

// A WebView can keep :hover and :active on the last tapped control.
let pressed: Element | null = null
function releasePress() {
  pressed?.classList.remove('touch-pressed')
  pressed = null
}
document.addEventListener('pointerover', event => {
  if (event.isPrimary) document.documentElement.classList.toggle('mouse', event.pointerType === 'mouse')
})
document.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.pointerType === 'mouse') return
  releasePress()
  if (event.target instanceof Element) {
    pressed = event.target.closest('button:enabled, summary')
    pressed?.classList.add('touch-pressed')
  }
})
window.addEventListener('pointerup', releasePress, true)
window.addEventListener('pointercancel', releasePress, true)
window.addEventListener('blur', releasePress)
document.addEventListener('visibilitychange', releasePress)

function applyTheme() {
  const theme = localStorage.getItem('theme')
  document.documentElement.classList.toggle('dark', theme === 'Тёмное' || (theme !== 'Светлое' && tg?.colorScheme === 'dark'))
}
applyTheme()
tg?.onEvent('themeChanged', applyTheme)
createRoot(document.getElementById('root')!).render(<App/>)
