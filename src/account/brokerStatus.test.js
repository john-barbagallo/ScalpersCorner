import { brokerStatus } from './brokerStatus.js'

const NOW = Date.parse('2026-10-14T15:00:00Z')
const ago = (min) => new Date(NOW - min * 60000).toISOString()

describe('brokerStatus — disconnected broker values are never presented as current', () => {
  it('no answer yet -> checking', () => {
    expect(brokerStatus(null, NOW).state).toBe('checking')
  })
  it('API paused / not configured -> disconnected', () => {
    const s = brokerStatus({ connected: false, reason: 'http-500' }, NOW)
    expect(s.state).toBe('disconnected')
    expect(s.label).toMatch(/not connected/)
  })
  it('fresh snapshot -> connected', () => {
    expect(brokerStatus({ connected: true, asOf: ago(2) }, NOW).state).toBe('connected')
  })
  it('older than 10 minutes -> stale (same threshold as the balance read)', () => {
    expect(brokerStatus({ connected: true, asOf: ago(10) }, NOW).state).toBe('connected')
    expect(brokerStatus({ connected: true, asOf: ago(11) }, NOW).state).toBe('stale')
  })
  it('connected without a timestamp -> stale, never connected', () => {
    expect(brokerStatus({ connected: true }, NOW).state).toBe('stale')
  })
})
