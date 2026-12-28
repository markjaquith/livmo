export const controls: Record<string, {
  label: string
  min: number
  max: number
  step: number
  default: number
  unit?: string
}> = {
  curlStrength: { label: 'Curl strength', min: .5, max: 2, step: .05, default: 1, unit: '×' },
  bendRadius: { label: 'Minimum bend radius', min: 7, max: 18, step: 1, default: 16, unit: 'mm' },
  weight: { label: 'Paper weight', min: .25, max: 2.5, step: .05, default: 1, unit: '×' },
  diameter: { label: 'Single label curl diameter', min: 60, max: 110, step: 1, default: 80, unit: 'mm' },
  coilDiameter: { label: 'Coil diameter', min: 46, max: 60, step: .2, default: 52.4, unit: 'mm' },
  damping: { label: 'Paper damping', min: .6, max: 1.7, step: .05, default: 1, unit: '×' },
  feedBounce: { label: 'Feed bounce', min: 0, max: 2, step: .05, default: 1, unit: '×' },
  tearThreshold: { label: 'Tear overtravel', min: 5, max: 24, step: 1, default: 13, unit: 'mm' },
  restitution: { label: 'Landing bounce', min: 0, max: .65, step: .01, default: .34 },
  airDrag: { label: 'Air drag', min: .005, max: .055, step: .001, default: .018 },
}

export const settings: Record<string, number> = Object.fromEntries(
  Object.entries(controls).map(([key, control]) => [key, control.default]),
)
if (!import.meta.env?.DEV) Object.freeze(settings)
