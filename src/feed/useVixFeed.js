// F0 — React hook wrapping the VIX feed. Fetches once on mount and on request (the 18:00 ET roll, the Refresh
// button) — never on a timer. Any failure is captured as an 'error' status (never thrown) and CLEARS the previous
// reading: an unavailable feed is never shown as the last value it gave.
//
// lastCheck records how the most recent request ended, for an honest "checked at" line: { atMs, ok, changed }.
// A request counts as a success only after the response parsed into a finite value (vix.js).

import { useCallback, useEffect, useRef, useState } from 'react'
import { feedConfigured, fetchLatestVix } from './vix.js'

// status: 'off' (no VITE_FEED_BASE_URL) | 'loading' | 'ok' | 'error'
export function useVixFeed() {
  const [state, setState] = useState({
    status: feedConfigured ? 'loading' : 'off',
    data: null,
    error: '',
    lastCheck: null,
  })
  const inFlight = useRef(null)

  const refresh = useCallback(async () => {
    if (!feedConfigured) {
      setState({ status: 'off', data: null, error: '', lastCheck: null })
      return null
    }
    if (inFlight.current) return inFlight.current // one request at a time: a second press joins the first
    setState((s) => ({ ...s, status: 'loading', error: '' }))
    const run = (async () => {
      try {
        const data = await fetchLatestVix()
        setState((s) => ({
          status: 'ok', data, error: '',
          lastCheck: { atMs: Date.now(), ok: true, changed: !s.data || s.data.value !== data.value || s.data.date !== data.date },
        }))
        return data
      } catch (e) {
        setState({ status: 'error', data: null, error: String(e?.message || e), lastCheck: { atMs: Date.now(), ok: false, changed: false } })
        return null
      } finally {
        inFlight.current = null
      }
    })()
    inFlight.current = run
    return run
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  return { ...state, refresh }
}

export default useVixFeed
