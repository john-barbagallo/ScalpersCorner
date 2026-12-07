// MEMBER MANAGEMENT (owner only; docs/cockpit2/V2_2_MEMBERS.md). Invite people by email, see what happened to each
// invitation, and suspend, reinstate or end a member's access. Every action goes to the members Function, which checks
// the owner on the SERVER; showing this panel to anyone else would only show them "Only the owner can manage members".
// The parent renders it only when auth.owner === true (the backend's ownerProof).
//
// Props: { getIdToken, apiBase }  (apiBase: see src/auth/membersApi.js; omitted -> the app's own /api mechanism)
//        api: tests only (a createMembersApi-shaped object)
//
// Delivery wording is exact: the app can only know that Firebase ACCEPTED an email for sending, never that it arrived.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createMembersApi, memberErrorText, deliveryText } from '../auth/membersApi.js'

// security review L3: the account now signs in with another address than the one invited
const EmailChanged = ({ row }) => (row.emailChanged && row.authEmail ? (
  <p className="mm-msg mm-msg--error mm-email-changed" data-testid="mm-email-changed">Signs in now as <b>{row.authEmail}</b>, not the invited address.</p>
) : null)

const fmt = (ms) => (ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—')
const fmtDay = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—')

const STATUS_LABEL = { active: 'Active', suspended: 'Suspended', revoked: 'Access ended', invited: 'Invited' }
const ADMISSION_LABEL = { verified: 'Email verified', 'pending verification': 'Email not verified yet', disabled: 'Sign-in disabled' }

// what each confirm step says and does
const CONFIRM = {
  revokeInvite: { verb: 'Withdraw invitation', text: (e) => `Withdraw the invitation to ${e}? The link in their email stops working. You can invite this address again later. Nothing else changes.` },
  suspend: { verb: 'Suspend', text: (e) => `Suspend ${e}? They are signed out and cannot open Scalpers Corner until you reinstate them. Their data is kept.` },
  reinstate: { verb: 'Reinstate', text: (e) => `Reinstate ${e}? They can sign in again with their own password. Their data is as they left it.` },
  revokeMember: { verb: 'End access', text: (e) => `End access for ${e}? This cannot be undone: they cannot be reinstated or invited again. Their data is kept, not deleted.` },
}
const DONE = {
  revokeInvite: (e) => `Invitation to ${e} withdrawn.`,
  suspend: (e) => `${e} is suspended.`,
  reinstate: (e) => `${e} is active again.`,
  revokeMember: (e) => `Access for ${e} has ended.`,
}

function inviteOutcome(email, data) {
  const d = deliveryText(data.delivery, fmt)
  if (data.reopened) return `Invitation to ${email} re-opened with a new link. ${d}.`
  if (data.reissued) return `A new invitation to ${email} replaced the expired one. ${d}.`
  if (data.resent) return `Invitation to ${email} sent again. ${d}.`
  return `Invitation to ${email} created. ${d}.`
}

export default function MemberManagement({ getIdToken, apiBase, api: injected }) {
  // the parent passes a new getIdToken function on every render: keep the newest in a ref so the client (and the list
  // request it triggers) is made once, not on every re-render of the app (V2.2 journey finding: repeated list calls)
  const tokenRef = useRef(getIdToken)
  tokenRef.current = getIdToken
  const api = useMemo(() => injected || createMembersApi({ getIdToken: () => tokenRef.current(), apiBase }), [injected, apiBase])
  const [rows, setRows] = useState(null) // null = loading
  const [loadError, setLoadError] = useState(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(null) // what is running: 'invite' | `${action}:${id}` | 'list'
  const [msg, setMsg] = useState(null) // { level: 'ok' | 'error', text }
  const [confirm, setConfirm] = useState(null) // { action, row }
  const [link, setLink] = useState(null) // { email, link }
  const msgRef = useRef(null)
  const confirmRef = useRef(null)

  const listSeq = useRef(0)
  const load = useCallback(async () => {
    const seq = ++listSeq.current
    setBusy((b) => b || 'list')
    const r = await api.list()
    if (seq !== listSeq.current) return // a newer list request was made: its answer wins
    if (r.ok) { setRows(Array.isArray(r.data.members) ? r.data.members : []); setLoadError(null) } else { setLoadError(memberErrorText(r.error)); setRows((x) => x || []) }
    setBusy((b) => (b === 'list' ? null : b))
  }, [api])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (confirm) confirmRef.current?.focus() }, [confirm])
  useEffect(() => { if (msg) msgRef.current?.focus() }, [msg])

  const say = (level, text) => setMsg({ level, text, at: Date.now() })

  async function onInvite(e) {
    e.preventDefault()
    const value = email.trim()
    if (!value) { say('error', 'Enter the email address to invite.'); return }
    setBusy('invite'); setMsg(null); setLink(null)
    const r = await api.invite(value)
    setBusy(null)
    if (!r.ok) { say('error', memberErrorText(r.error)); return }
    setEmail('')
    say('ok', inviteOutcome(value.toLowerCase(), r.data))
    await load()
  }
  async function onReinvite(row) {
    setBusy('reinvite:' + row.uid); setMsg(null); setLink(null)
    const r = await api.invite(row.email)
    setBusy(null)
    if (!r.ok) { say('error', memberErrorText(r.error)); return }
    say('ok', inviteOutcome(row.email, r.data))
    await load()
  }
  async function onResend(row) {
    setBusy('resend:' + row.invite.inviteId); setMsg(null); setLink(null)
    const r = await api.resend(row.invite.inviteId)
    setBusy(null)
    if (!r.ok) { say('error', memberErrorText(r.error)); return }
    say('ok', inviteOutcome(row.email, r.data))
    await load()
  }
  async function onCopyLink(row) {
    setBusy('copyLink:' + row.invite.inviteId); setMsg(null)
    const r = await api.copyLink(row.invite.inviteId)
    setBusy(null)
    if (!r.ok) { say('error', memberErrorText(r.error)); return }
    setLink({ email: row.email, link: r.data.link })
    await load()
  }
  async function onConfirmed() {
    const { action, row } = confirm
    const id = action === 'revokeInvite' ? row.invite.inviteId : row.uid
    setBusy(action + ':' + id); setMsg(null)
    const r = await api[action](id)
    setBusy(null); setConfirm(null)
    // refused (e.g. the invitation was accepted meanwhile): say why and show the list as it is now
    if (!r.ok) { say('error', memberErrorText(r.error)); await load(); return }
    say('ok', DONE[action](row.email))
    await load()
  }
  async function copyToClipboard() {
    try { await navigator.clipboard.writeText(link.link); say('ok', 'Link copied. Send it to ' + link.email + ' yourself.') } catch { say('error', 'Could not copy automatically. Select the link and copy it.') }
  }

  const list = rows || []
  const pending = list.filter((r) => r.status === 'invited')
  const members = list.filter((r) => r.status === 'active' || r.status === 'suspended')
  const ended = list.filter((r) => r.status === 'revoked')
  const isBusy = Boolean(busy && busy !== 'list')

  const ask = (action, row) => { setMsg(null); setConfirm({ action, row }) }
  const confirmFor = (row) => (confirm && confirm.row.uid === row.uid ? (
    <div className="mm-confirm" role="group" aria-labelledby={'mm-confirm-' + row.uid}>
      <p id={'mm-confirm-' + row.uid} className="mm-confirm__text" tabIndex={-1} ref={confirmRef}>{CONFIRM[confirm.action].text(row.email)}</p>
      <div className="mm-actions">
        <button type="button" className={confirm.action === 'revokeMember' || confirm.action === 'revokeInvite' ? 'mm-btn mm-btn--danger' : 'mm-btn primary'} disabled={isBusy} onClick={onConfirmed}>{isBusy ? 'Working…' : CONFIRM[confirm.action].verb}</button>
        <button type="button" className="mm-btn" disabled={isBusy} onClick={() => setConfirm(null)}>Cancel</button>
      </div>
    </div>
  ) : null)

  return (
    <section className="panel mm-panel" aria-labelledby="mm-title" data-testid="member-management">
      <h2 id="mm-title" className="mm-title" tabIndex={-1}>Members</h2>
      <p className="mm-muted">Invite people by email. Each invitee gets an email from Scalpers Corner to set a password; once they sign in they start with an empty workspace of their own. They never see your data.</p>

      <form className="mm-invite" onSubmit={onInvite} noValidate>
        <label className="mm-field" htmlFor="mm-email">
          <span>Email address to invite</span>
          <input id="mm-email" type="email" inputMode="email" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} disabled={isBusy} aria-describedby={msg && msg.level === 'error' ? 'mm-msg' : undefined} />
        </label>
        <button type="submit" className="mm-btn primary" disabled={isBusy}>{busy === 'invite' ? 'Sending…' : 'Send invitation'}</button>
      </form>

      {msg ? <div id="mm-msg" className={msg.level === 'error' ? 'mm-msg mm-msg--error' : 'mm-msg mm-msg--ok'} role={msg.level === 'error' ? 'alert' : 'status'} tabIndex={-1} ref={msgRef}>{msg.text}</div> : null}

      {link ? (
        <div className="mm-link" data-testid="mm-link">
          <p className="mm-muted">Send this link to <b>{link.email}</b> yourself. Whoever has it can set the password for this invitation, so share it only with them.</p>
          <label className="mm-field" htmlFor="mm-link-input"><span>Invitation link</span><input id="mm-link-input" readOnly value={link.link} onFocus={(e) => e.target.select()} /></label>
          <div className="mm-actions">
            <button type="button" className="mm-btn primary" onClick={copyToClipboard}>Copy link</button>
            <button type="button" className="mm-btn" onClick={() => setLink(null)}>Done</button>
          </div>
        </div>
      ) : null}

      {loadError ? <div className="mm-msg mm-msg--error" role="alert">{loadError} <button type="button" className="mm-btn mm-btn--link" onClick={load}>Try again</button></div> : null}
      {rows === null ? <p className="mm-muted" role="status">Loading members…</p> : null}

      <h3 className="mm-h3">Pending invitations <span className="mm-count">({pending.length})</span></h3>
      {rows && !pending.length ? <p className="mm-muted">No pending invitations.</p> : null}
      <ul className="mm-list">
        {pending.map((row) => {
          const inv = row.invite || {}
          const expired = inv.expired === true
          const manual = !inv.delivery || inv.delivery.state === 'not-sent' || inv.delivery.state === 'failed'
          return (
            <li key={row.uid} className="mm-row" data-testid="mm-pending">
              <div className="mm-row__head"><span className="mm-email">{row.email}</span><span className={expired ? 'mm-badge mm-badge--warn' : 'mm-badge'}>{expired ? 'Expired' : 'Invited'}</span></div>
              <EmailChanged row={row} />
              <dl className="mm-facts">
                <div><dt>{expired ? 'Expired' : 'Expires'}</dt><dd>{fmt(inv.expiresAt)}</dd></div>
                <div><dt>Email</dt><dd data-testid="mm-delivery">{deliveryText(inv.delivery, fmt)}</dd></div>
                <div><dt>Invited</dt><dd>{fmtDay(row.createdAt)}</dd></div>
              </dl>
              {confirmFor(row) || (
                <div className="mm-actions">
                  <button type="button" className="mm-btn" disabled={isBusy} onClick={() => onResend(row)} aria-label={(expired ? 'Send a new invitation to ' : 'Resend the invitation to ') + row.email}>{busy === 'resend:' + inv.inviteId ? 'Sending…' : expired ? 'Send a new invitation' : 'Resend'}</button>
                  {manual && !expired ? <button type="button" className="mm-btn" disabled={isBusy} onClick={() => onCopyLink(row)} aria-label={'Copy the invitation link for ' + row.email}>Copy link</button> : null}
                  <button type="button" className="mm-btn mm-btn--danger-quiet" disabled={isBusy} onClick={() => ask('revokeInvite', row)} aria-label={'Withdraw the invitation to ' + row.email}>Revoke</button>
                </div>
              )}
            </li>
          )
        })}
      </ul>

      <h3 className="mm-h3">Members <span className="mm-count">({members.length})</span></h3>
      {rows && !members.length ? <p className="mm-muted">No members yet.</p> : null}
      <ul className="mm-list">
        {members.map((row) => (
          <li key={row.uid} className="mm-row" data-testid="mm-member">
            <div className="mm-row__head"><span className="mm-email">{row.email}</span><span className={row.status === 'suspended' ? 'mm-badge mm-badge--warn' : 'mm-badge mm-badge--ok'}>{STATUS_LABEL[row.status]}</span></div>
            <EmailChanged row={row} />
            <dl className="mm-facts">
              <div><dt>Admission</dt><dd>{ADMISSION_LABEL[row.admission] || row.admission}</dd></div>
              <div><dt>Joined</dt><dd>{fmtDay(row.activatedAt)}</dd></div>
              <div><dt>Last sign-in</dt><dd>{fmt(row.lastSignIn)}</dd></div>
            </dl>
            {confirmFor(row) || (
              <div className="mm-actions">
                {row.status === 'active'
                  ? <button type="button" className="mm-btn" disabled={isBusy} onClick={() => ask('suspend', row)} aria-label={'Suspend ' + row.email}>Suspend</button>
                  : <button type="button" className="mm-btn" disabled={isBusy} onClick={() => ask('reinstate', row)} aria-label={'Reinstate ' + row.email}>Reinstate</button>}
                <button type="button" className="mm-btn mm-btn--danger-quiet" disabled={isBusy} onClick={() => ask('revokeMember', row)} aria-label={'End access for ' + row.email}>Revoke access</button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {ended.length ? (
        <details className="mm-ended">
          <summary>Ended ({ended.length})</summary>
          <ul className="mm-list">
            {ended.map((row) => (
              <li key={row.uid} className="mm-row" data-testid="mm-ended">
                <div className="mm-row__head"><span className="mm-email">{row.email}</span><span className="mm-badge">{row.activatedAt == null ? 'Invitation withdrawn' : 'Access ended'} {fmtDay(row.revokedAt)}</span></div>
                {row.activatedAt == null ? (
                  // a withdrawn invitation (never joined) can be re-opened; access ended after joining cannot
                  <div className="mm-actions"><button type="button" className="mm-btn" disabled={isBusy} onClick={() => onReinvite(row)} aria-label={'Invite ' + row.email + ' again'}>{busy === 'reinvite:' + row.uid ? 'Sending…' : 'Invite again'}</button></div>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {rows ? <div className="mm-actions"><button type="button" className="mm-btn mm-btn--link" disabled={busy === 'list'} onClick={load}>{busy === 'list' ? 'Refreshing…' : 'Refresh list'}</button></div> : null}
    </section>
  )
}
