// CLOUD HISTORY — ONE tab of a browser runs the sync rounds of a history (Web Locks), and hands over (audit SC-002). No React.
// The first free request leads at once. A tab that finds the lead taken says so (follow) and QUEUES: it leads as soon as the
// other tab closes, navigates away or stops syncing. Leaving gives the lead back after the running round ended (at most
// waitMs), drops a queued request, and a grant that arrives after leaving is returned at once — nothing stays held.
// A browser without Web Locks, or one that refuses them, runs in every tab: the device copy's compare-and-swap and the cloud's
// revision checks keep that safe.
export const HANDOVER_WAIT_MS = 10_000

// -> leave(settled?: Promise)
export function leadership({ locks, name, lead, follow, waitMs = HANDOVER_WAIT_MS }) {
  let alive = true, release = null
  const queue = new AbortController()
  const hold = (lock) => {
    if (!lock || !alive) return undefined // not free, or granted after leaving: given back at once
    lead()
    return new Promise((r) => { release = r })
  }
  async function apply() {
    let granted = false
    const take = (lock) => { granted = Boolean(lock); return hold(lock) }
    try {
      await locks.request(name, { ifAvailable: true }, take)
      if (granted || !alive) return
      follow()
      await locks.request(name, { signal: queue.signal }, take)
    } catch (e) {
      if (alive && !granted && !(e && e.name === 'AbortError')) lead()
    }
  }
  if (locks && locks.request) apply()
  else lead()
  return (settled = null) => {
    alive = false
    queue.abort()
    if (!release) return
    const r = release
    let timer = null
    const limit = new Promise((res) => { timer = setTimeout(res, waitMs) })
    Promise.race([Promise.resolve(settled).catch(() => {}), limit]).then(() => { clearTimeout(timer); r() })
  }
}
