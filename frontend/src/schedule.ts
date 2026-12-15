const formatters = new Map<string, Intl.DateTimeFormat>()

export function local(zone: string, stamp = new Date()) {
  let formatter = formatters.get(zone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit'
    })
    formatters.set(zone, formatter)
  }
  const parts = Object.fromEntries(formatter.formatToParts(stamp).map(p => [p.type, p.value]))
  return {date: [parts.year, parts.month, parts.day].join('-'), time: parts.hour + ':' + parts.minute}
}

export function tomorrow(date: string) {
  return new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10)
}

export function applySuggestion(current: {date: string, time: string}, hint: {date: string, time: string | null}) {
  return {date: current.date || hint.date, time: current.time || hint.time || ''}
}
