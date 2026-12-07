// ONE icon system for Scalpers Corner (Concept C): 24-px grid, 1.8 stroke, round caps, drawn in currentColor so every
// icon takes its colour and size from the surrounding text. Icons are decorative (aria-hidden) unless a `label` is given;
// the text next to them always carries the meaning (status icons never stand alone).

const P = {
  today: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  check: <><path d="M9 11.5l2.5 2.5L16 9.5" /><rect x="4" y="3.5" width="16" height="17" rx="2.5" /></>,
  review: <><path d="M4 19.5V5M4 19.5h16" /><path d="M7.5 15l3.5-4 3 2.5 4.5-6" /></>,
  journal: <><path d="M6 3.5h10.5A2.5 2.5 0 0 1 19 6v14.5H8.5A2.5 2.5 0 0 1 6 18z" /><path d="M6 18a2.5 2.5 0 0 1 2.5-2.5H19M10 8h5" /></>,
  insights: <><path d="M5 20v-7M10 20V5M15 20v-9M20 20V9" /></>,
  more: <><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c1.2-3.6 4-5.5 7-5.5s5.8 1.9 7 5.5" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5" /><circle cx="12" cy="7.8" r="0.6" fill="currentColor" /></>,
  pass: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 12.2l2.4 2.4 4.6-5" /></>,
  fail: <><circle cx="12" cy="12" r="8.5" /><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6" /></>,
  pending: <><circle cx="12" cy="12" r="8.5" strokeDasharray="3 3.2" /></>,
  warn: <><path d="M12 4l9 15.5H3z" /><path d="M12 10v4.5" /><circle cx="12" cy="17.2" r="0.6" fill="currentColor" /></>,
  close: <><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  chevronDown: <><path d="M6.5 9.5L12 15l5.5-5.5" /></>,
  library: <><path d="M5 4.5h4v15H5zM10.5 4.5h4v15h-4zM16 5.5l3.6-.8 2.6 14.5-3.6.7z" /></>,
  // Premium Cockpit V1 (2026-11-20): desk and panel headings
  desk: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M3.5 9.5h17M10 9.5v10" /></>,
  shield: <><path d="M12 3.5l7 2.8v5.2c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6.3z" /></>,
  calendar: <><rect x="4" y="5.5" width="16" height="14.5" rx="2.5" /><path d="M8 3.5v4M16 3.5v4M4 10.5h16" /></>,
  tools: <><path d="M4.5 7h9M17.5 7h2M4.5 17h2M10.5 17h9" /><circle cx="15.5" cy="7" r="2" /><circle cx="8.5" cy="17" r="2" /></>,
  layers: <><path d="M12 4l8.5 4.5L12 13 3.5 8.5z" /><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" /></>,
  image: <><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="M20.5 15.5l-5-4.5-8 8" /></>,
  upkeep: <><path d="M19.5 8.5A8 8 0 0 0 5 7.5M4.5 15.5A8 8 0 0 0 19 16.5" /><path d="M19.5 4v4.5H15M4.5 20v-4.5H9" /></>,
}

export function Icon({ name, size = 20, label = null, className = '', strokeWidth = 1.8 }) {
  const body = P[name]
  if (!body) return null
  return (
    <svg
      className={`icon icon--${name}${className ? ` ${className}` : ''}`}
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true', focusable: 'false' })}
    >
      {body}
    </svg>
  )
}

// gate / check state -> icon name (pass, fail, incomplete, info)
export const STATE_ICON_NAME = { pass: 'pass', fail: 'fail', incomplete: 'pending', info: 'info', warn: 'warn' }
export const StateIcon = ({ state, size = 18 }) => <Icon name={STATE_ICON_NAME[state] || 'pending'} size={size} className={`icon--state-${state}`} />
