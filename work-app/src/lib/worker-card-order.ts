/** Display order only: no employee or payroll record is written. */
export function parseWorkerOrder(value: string | null): string[] {
  try {
    const parsed: unknown = value === null ? [] : JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch { return [] }
}

export function reconcileWorkerOrder(current: readonly string[], saved: readonly string[]): string[] {
  const available = new Set(current)
  const ordered = [...new Set(saved.filter(id => available.has(id)))]
  const included = new Set(ordered)
  return [...ordered, ...current.filter(id => !included.has(id))]
}

export function moveWorkerCard(current: readonly string[], active: string, over: string): string[] {
  const next = [...current], from = next.indexOf(active), to = next.indexOf(over)
  if (from < 0 || to < 0 || from === to) return next
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
