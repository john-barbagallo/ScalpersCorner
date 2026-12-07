// Session Check V3 test helpers: the Mindset ratings are radio groups (one tap), not <select>s.
import { within, fireEvent } from '@testing-library/react'

export const RATING_LABELS = ['Focus', 'Stress', 'Sleep']
export const isRating = (label) => RATING_LABELS.includes(String(label).replace(/^\^/, ''))

// the rating's group (fieldset named "<Label> · <rule>")
export const ratingGroup = (root, label) => within(root).getByRole('group', { name: new RegExp(`^${label}\\b`) })

// rate(root, 'Focus', '7') taps 7; an empty value clears the rating (the Clear button), exactly like choosing "—" did
export function rate(root, label, value) {
  const g = ratingGroup(root, label)
  if (value === '' || value == null) {
    const clear = within(g).queryByRole('button', { name: `Clear ${label}` })
    if (clear) fireEvent.click(clear)
    else if (g.querySelector('input[type=radio]:checked')) throw new Error(`${label} is rated but offers no Clear button`)
    return
  }
  fireEvent.click(within(g).getByRole('radio', { name: `${label} ${value}` }))
}

// the chosen value as the old select reported it: '7', or '' when not rated
export function ratingValue(root, label) {
  const on = ratingGroup(root, label).querySelector('input[type=radio]:checked')
  return on ? on.value : ''
}
