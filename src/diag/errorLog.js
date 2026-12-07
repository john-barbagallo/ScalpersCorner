// SC-R1.5 — a short list of this tab's errors, for the trader to send if a screen fails. NEVER the error message (it can
// carry account names, prices or file text): only the error's kind, the screen, and positions inside the app's own scripts.
// Kept in this tab (memory + sessionStorage), never sent anywhere, never in localStorage, gone when the tab closes.

const KEY = 'tc-diag-errors'
const MAX = 20
const MAX_FRAMES = 8
const KINDS = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError', 'URIError', 'AggregateError', 'DOMException', 'QuotaExceededError', 'SecurityError', 'AbortError', 'NetworkError', 'NotFoundError', 'InvalidStateError', 'DataError', 'FirebaseError'])
const PLACES = new Set(['App', 'uncaught', 'promise', 'Today', 'Session Check', 'Review', 'Journal', 'Insights', 'Account & tools', 'Cloud sync', 'Cloud copy', 'Discipline guard', 'Export boundaries', 'Trades from your CSV', 'Dashboard', 'Execution', 'Patterns', 'Trading intelligence', 'Commitments', 'Members', 'Evaluation workspaces'])

let list = null
const load = () => {
  if (list) return list
  try { const v = JSON.parse(window.sessionStorage.getItem(KEY)); list = Array.isArray(v) ? v.slice(-MAX) : [] } catch { list = [] }
  return list
}
const store = () => { try { window.sessionStorage.setItem(KEY, JSON.stringify(list)) } catch { /* blocked: the list stays in memory */ } }

// "    at fn (https://host/assets/index-abc.js?x:1:20)" | "fn@https://…/index-abc.js:1:20" -> "fn index-abc.js:1:20"
function frame(line) {
  const m = /^\s*(?:at\s+)?(?:(?:async\s+)?([A-Za-z_$][\w$.]{0,60})\s*(?:\(|@))?@?\(?(?:https?|file):\/\/[^\s?#)]*\/([\w.-]{1,80}\.(?:js|jsx|mjs))(?:\?[^\s:)]*)?:(\d{1,7}):(\d{1,7})\)?\s*$/.exec(line)
  return m ? `${m[1] ? m[1] + ' ' : ''}${m[2]}:${m[3]}:${m[4]}` : null
}

export function recordError(error, where) {
  const kind = error && KINDS.has(error.name) ? error.name : 'Error'
  const frames = String((error && error.stack) || '').split('\n').map(frame).filter(Boolean).slice(0, MAX_FRAMES)
  list = [...load(), { at: new Date().toISOString(), kind, where: PLACES.has(where) ? where : 'other', chunk: isChunkError(error), frames }].slice(-MAX)
  store()
}
export const readErrors = () => [...load()]
export function clearErrors() { list = []; try { window.sessionStorage.removeItem(KEY) } catch { /* blocked */ } }

// a script of the app that could not be fetched — usually a tab left open across a release
export function isChunkError(error) {
  const m = error && typeof error === 'object' && typeof error.message === 'string' ? error.message : ''
  return /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(m)
}

/* global __APP_COMMIT__ */
export function errorReport() {
  const commit = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : 'unknown'
  return [`Scalpers Corner error details — build ${commit}`, 'No trades, notes, account names or messages are included.', '',
    ...load().map((e) => `${e.at}  ${e.kind}  in ${e.where}${e.chunk ? '  (a script could not be loaded)' : ''}${e.frames.map((f) => `\n    ${f}`).join('')}`)].join('\n') + '\n'
}

// uncaught errors and unhandled rejections are listed (nothing is suppressed: the console still shows them) -> uninstall
export function installErrorListeners(target) {
  const onError = (ev) => recordError(ev.error, 'uncaught')
  const onRejection = (ev) => recordError(ev.reason, 'promise')
  target.addEventListener('error', onError)
  target.addEventListener('unhandledrejection', onRejection)
  return () => { target.removeEventListener('error', onError); target.removeEventListener('unhandledrejection', onRejection) }
}
