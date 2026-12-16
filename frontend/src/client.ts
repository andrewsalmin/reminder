type Position = { latitude: number, longitude: number }
type TelegramApp = {
  initData: string
  ready(): void
  expand(): void
  colorScheme: string
  onEvent(name: string, callback: () => void): void
  BackButton: {
    show(): void
    hide(): void
    onClick(callback: () => void): void
    offClick(callback: () => void): void
  }
  isVersionAtLeast(version: string): boolean
  requestWriteAccess(callback: (ok: boolean) => void): void
  LocationManager?: {
    isInited: boolean
    isLocationAvailable: boolean
    isAccessRequested: boolean
    isAccessGranted: boolean
    init(callback: () => void): void
    getLocation(callback: (position: Position | null) => void): void
  }
}

export const tg = (window as Window & { Telegram?: { WebApp: TelegramApp } }).Telegram?.WebApp
export const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone
export type Item = {id: number, version: number, text: string, remind_at: string, retry_at: string | null}
export type List = {items: Item[], timezone: string}
export type Suggestion = {date: string, time: string | null, text: string}

let token = ''
export async function api<T>(path: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
  const response = await fetch('/api/v1/' + path, {
    method, headers: {'Content-Type': 'application/json', ...(token && {Authorization: 'Bearer ' + token})},
    body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(15000)
  })
  const result = await response.json().catch(() => null)
  if (!result && !response.ok) throw new Error('Сервис временно недоступен. Попробуйте ещё раз')
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Проверьте введённые данные')
  return result
}

export async function login() {
  tg?.ready()
  if (!tg?.initData) throw new Error('Откройте «Напоминалку» через меню бота в Telegram')
  tg.expand()
  const session = await api<{token: string, can_write: boolean}>('auth/telegram',
    {init_data: tg.initData, timezone: deviceZone})
  token = session.token
  return session.can_write
}

export class LocationError extends Error {}

export async function locate() {
  let timer: number | undefined
  const pos = await new Promise<Position>((resolve, reject) => {
    const manager = tg?.LocationManager
    const fail = () => reject(new LocationError('Геолокация недоступна. В разделе «Часовой пояс» выберите «Как на устройстве» или укажите город.'))
    const denied = () => reject(new LocationError('Нет доступа к геолокации. Разрешите доступ к местоположению или выберите город в разделе «Часовой пояс».'))
    const browserLocation = () => {
      try {
        if (!navigator.geolocation) return fail()
        navigator.geolocation.getCurrentPosition(p => resolve(p.coords),
          error => error.code === 1 ? denied() : fail(), {timeout: 12000})
      } catch { fail() }
    }
    timer = window.setTimeout(() => {
      timer = undefined
      fail()
    }, 15000)
    if (manager && tg?.isVersionAtLeast('8.0')) {
      const requestPosition = () => {
        if (timer === undefined) return
        if (!manager.isLocationAvailable) return browserLocation()
        try {
          manager.getLocation(p => {
            if (p) resolve(p)
            else if (manager.isAccessRequested && !manager.isAccessGranted) denied()
            else fail()
          })
        }
        catch { fail() }
      }
      if (manager.isInited) requestPosition()
      else manager.init(requestPosition)
    } else browserLocation()
  }).finally(() => window.clearTimeout(timer))
  return api<string | null>('locate', {lat: pos.latitude, lng: pos.longitude})
}
