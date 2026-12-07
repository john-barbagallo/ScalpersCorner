// Research Library and My Trading Playbook — keeping the trader's CURRENT discretionary method apart from historical
// research (owner request, 2026-10-16).
//   ResearchLibrary  the historical research Playbook (P1–P6, read-only, unchanged — PlaybookView) and the paper exam
//                    (Shadow Ledger, frozen law — rendered unchanged by the caller), each with a plain-language note
//   MyPlaybook       a clearly labelled, EMPTY place for the trader's own current observations. Nothing is written or
//                    stored yet: where such notes would be kept is an owner decision (no new cloud editor without one).
// Presentation only. Research findings are never shown here as current trading guidance.

import { useState } from 'react'
import { Tabs, TabPanel } from './Tabs.jsx'

export const MY_PLAYBOOK_TOPICS = [
  ['Support and resistance', 'Which levels you mark, and how you judge whether one still matters.'],
  ['Repeated tests and retests', 'What you watch for when price comes back to a level again.'],
  ['Breakthrough versus rejection', 'How a break that holds differs, for you, from one that fails.'],
  ['Range contraction', 'What a tightening range looks like on your one-minute chart, and what you do with it.'],
  ['Structural invalidation', 'Where your idea is wrong — the structure that tells you to stand aside or get out.'],
  ['Entry timing and risk awareness', 'When you act, and how you keep the risk of each entry in view.'],
]

export function MyPlaybook() {
  return (
    <section className="panel mpb" aria-labelledby="mpb-h">
      <h2 id="mpb-h">My Trading Playbook <span className="lab-local">your current method · observations, not proven rules</span></h2>
      <p className="mpb-intro">
        A place for your own observations about how you trade ES today. It is <b>empty</b>: nothing here has been written
        yet, and nothing here is a rule the cockpit checks, a signal or a recommendation.
      </p>
      <ul className="mpb-topics" aria-label="Planned sections">
        {MY_PLAYBOOK_TOPICS.map(([t, d]) => (
          <li key={t} className="mpb-topic">
            <span className="mpb-topic__t">{t}</span>
            <span className="mpb-topic__d">{d}</span>
            <span className="mpb-topic__s">Not written yet</span>
          </li>
        ))}
      </ul>
      <div className="sc-note">
        Writing and saving these notes is not built yet — where they would be kept (only in this browser, or in your private
        cloud journal) is your decision first. The historical research in the Research Library is not part of this playbook.
      </div>
    </section>
  )
}

const RESEARCH_TABS = [
  { key: 'playbook', label: 'Historical Playbook' },
  { key: 'paper', label: 'Paper exam (Shadow Ledger)' },
  { key: 'trades', label: 'Paper trades (all contracts)' },
]

export function PaperExamNote({ ledgerShown = true }) {
  return (
    <div className="panel rl-note" role="note" aria-label="About the paper exam">
      <p className="rl-note__h"><b>Paper exam (Shadow Ledger)</b></p>
      <p>A paper-only research examination for recording hypothetical discretionary decisions before their outcomes.</p>
      <ul className="rl-note__list">
        <li>It does not execute trades and does not connect to Tradovate.</li>
        <li>It is not needed for your daily CSV imports, and it is separate from the Trade Review Lab.</li>
        <li>It is not a live TakeProfitTrader account evaluation.</li>
      </ul>
      <p className="rl-note__small">Its rules are frozen ({ledgerShown ? 'THE LAW below' : 'docs/SHADOW_LEDGER_LAW.md'}) and are not changed by this view.{ledgerShown ? '' : ' Sign in to see your ledger.'}</p>
    </div>
  )
}

// playbook / paper: the existing views, rendered unchanged inside the library
// paperTrades: Shadow Ledger V2 (all 16 contracts, never exam calls — docs/cockpit2/SHADOW_LEDGER_V2.md)
export default function ResearchLibrary({ playbook, paper, paperTrades }) {
  const [tab, setTab] = useState('playbook')
  // the paper-trades workflow mounts on first open and then stays (nothing typed is lost): the shell re-renders every
  // second, and an always-mounted 16-contract form made every App render measurably slower (full regression 2026-11-20)
  const [tradesOpened, setTradesOpened] = useState(false)
  if (tab === 'trades' && !tradesOpened) setTradesOpened(true)
  return (
    <div className="rl">
      <div className="rl-head">
        <h2 className="rl-head__h">Research Library</h2>
        <p className="rl-head__p">
          Records of earlier research: what was studied, what was found and its limits. They are <b>not</b> your current
          trading method and not trading rules — your own method belongs in <b>My Playbook</b>.
        </p>
      </div>
      <Tabs tabs={RESEARCH_TABS} value={tab} onChange={setTab} idPrefix="research" label="Research Library" className="more-tabs rl-tabs" />
      <TabPanel idPrefix="research" k="playbook" value={tab}>{playbook}</TabPanel>
      <TabPanel idPrefix="research" k="paper" value={tab}>
        <PaperExamNote ledgerShown={paper != null} />
        {paper}
      </TabPanel>
      <TabPanel idPrefix="research" k="trades" value={tab}>
        {tradesOpened ? (paperTrades || <div className="panel rl-note"><p>Sign in to record paper trades.</p></div>) : null}
      </TabPanel>
    </div>
  )
}
