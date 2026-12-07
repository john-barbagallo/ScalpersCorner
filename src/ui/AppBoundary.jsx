// SC-R1.5 — error recovery: the whole app (AppBoundary), one view (ViewBoundary), one background part (ScopedBoundary).
// None of them reads, writes, resets or erases a stored record; they offer a reload, another try, and the error list
// (diag/errorLog.js: kinds and code positions only).
import { Component } from 'react'
import { recordError, errorReport, isChunkError } from '../diag/errorLog.js'
import { downloadText } from '../export/download.js'

class Boundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error: error || new Error('unknown') } }
  componentDidCatch(error) { recordError(error, this.props.name || 'App') }
  reload = () => (this.props.reload || (() => window.location.reload()))()
  details = () => downloadText(errorReport(), 'scalpers-corner-error-details.txt')
  why() { return isChunkError(this.state.error) ? 'A part of the app could not be loaded. A new version may have been released while this tab was open: reload to get it.' : 'An error stopped it from being drawn.' }
}

export default class AppBoundary extends Boundary {
  render() {
    if (!this.state.error) return this.props.children
    return (
      <main className="panel app-failed" role="alert">
        <h1>Scalpers Corner could not be shown</h1>
        <p>{this.why()}</p>
        <p><b>Nothing saved was changed or deleted.</b> Anything typed and not yet saved in this tab may be lost. Do not clear this browser’s site data: it holds your saved history.</p>
        <p>Until it works again, the session check is not available: treat it as NO-GO.</p>
        <p>
          <button type="button" className="lab-btn" onClick={this.reload}>Reload the app</button>{' '}
          <button type="button" className="lab-btn" onClick={this.details}>Download error details</button>
        </p>
        <p>The details file holds no trades, notes or account names.</p>
      </main>
    )
  }
}

export class ViewBoundary extends Boundary {
  render() {
    if (!this.state.error) return this.props.children
    return (
      <section className="panel app-failed" role="alert">
        <h2>{this.props.name} could not be shown</h2>
        <p>{this.why()} The other screens still work. Nothing saved was changed or deleted; anything typed here and not saved may be lost.</p>
        {this.props.name === 'Session Check' ? <p><b>Treat this as NO-GO</b> until the check can be read again.</p> : null}
        <p>
          <button type="button" className="lab-btn" onClick={() => this.setState({ error: null })}>Try again</button>{' '}
          <button type="button" className="lab-btn" onClick={this.reload}>Reload the app</button>{' '}
          <button type="button" className="lab-btn" onClick={this.details}>Download error details</button>
        </p>
      </section>
    )
  }
}

export class ScopedBoundary extends Boundary {
  render() {
    return this.state.error ? <p className="app__signout-warn" role="status">{this.props.name} is not running in this tab. Reload the page to start it again; your saved records are unchanged.</p> : this.props.children
  }
}
