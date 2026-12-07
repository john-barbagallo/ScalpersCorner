// R5 data export — filename + browser download. exportFilename() is pure/testable; downloadJson() touches
// the DOM (browser only).

// cockpit-export-YYYY-MM-DDTHHmmss.json — ISO timestamp so successive exports never overwrite.
export function exportFilename(nowIso) {
  const iso = nowIso || new Date().toISOString()
  return 'cockpit-export-' + iso.slice(0, 19).replace(/:/g, '') + '.json'
}

export function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

// Text download (already-serialised JSON) — used by the Trade Review Lab's trading-history file. Browser only.
export function downloadText(text, filename, type = 'application/json') {
  const blob = new Blob([text], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  // revoke later: revoking at once can cut off a large download in some browsers
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
