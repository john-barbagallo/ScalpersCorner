// V1.4 — a failure in one read-only analytics panel (Insights › Execution, the Journal's CSV trade list) must never take
// the rest of the screen with it (security review L5). Shows a plain message instead; nothing is stored or retried.
import { Component } from 'react'
import { recordError } from '../diag/errorLog.js'

export default class SafePanel extends Component {
  constructor(props) {
    super(props)
    this.state = { failed: false }
  }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error) { recordError(error, this.props.name) }
  render() {
    if (this.state.failed) return <section className="panel ex-empty" role="status">{this.props.name} could not be shown just now. Your data is unchanged; reload the page to try again.</section>
    return this.props.children
  }
}
