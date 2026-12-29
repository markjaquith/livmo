export const controls: Record<string, {
  label: string
  min: number
  max: number
  step: number
  default: number
  unit?: string
}> = {
  curlStrength: { label: 'Lengthwise curl memory', min: .25, max: 2, step: .05, default: 1.5, unit: '×' },
  crossStiffness: { label: 'Crosswise stiffness', min: 0, max: 2, step: .05, default: 2, unit: '×' },
  weight: { label: 'Paper weight', min: .25, max: 2.5, step: .05, default: 1, unit: '×' },
}

export const settings: Record<string, number> = Object.fromEntries(
  Object.entries(controls).map(([key, control]) => [key, control.default]),
)
if (!import.meta.env?.DEV) Object.freeze(settings)
