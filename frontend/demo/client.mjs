import { createDemo } from './store.mjs'

export const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const theme = matchMedia('(prefers-color-scheme: dark)')
export const tg = {
  get colorScheme() { return theme.matches ? 'dark' : 'light' },
  onEvent(name, callback) {
    if (name === 'themeChanged') theme.addEventListener('change', callback)
  },
  isVersionAtLeast: () => false
}

const demo = createDemo(localStorage, deviceZone)
if (location.search === '?reset') {
  demo.reset()
  history.replaceState(null, '', '/')
}
export const api = demo.request
export const login = async () => true
export const locate = async () => deviceZone
