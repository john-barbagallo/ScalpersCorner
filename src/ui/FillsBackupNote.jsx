// Persistence-health chip beside the confirm queue. Best-effort raw-fill persistence otherwise fails only to
// server logs, so a rules/IAM/read problem would silently stop backing up fills while the panel keeps working
// off live fills — the original data-loss bug returning invisibly. This makes zero-or-stalled obvious. Same
// honesty idiom as STALE / OVERRIDE-ACTIVE / suspended / the legit-zero note (must survive narrow widths).

export default function FillsBackupNote({ fillsStore }) {
  if (!fillsStore) return null // pre-persistence server / not wired — show nothing rather than a false pulse
  if (fillsStore.ok === false) {
    return (
      <div className="fills-backup fills-backup--bad" role="status">
        ⚠ <b>Fills NOT backing up.</b> Persistence stopped (rules / permission / read) — trips are re-derived
        from Tradovate's ~24h window only, so <b>unconfirmed trips can still expire</b>. Check functions logs.
      </div>
    )
  }
  return (
    <div className="fills-backup fills-backup--ok" role="status">
      ✓ fills backed up: <b>{fillsStore.count}</b> <span className="fills-backup__sub">(recent)</span>
    </div>
  )
}
