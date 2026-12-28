import { MathUtils, Vector3 } from 'three'
import { settings } from './physics-settings'

export const pitch = 88.9
export const stockWidth = 329 / 300 * 25.4
export type Grab = { s: number, u: number, move: (event: PointerEvent) => Vector3 }

// Estimated static response to distributed weight. The bending moment
// scales with remaining length squared, then saturates as the front and
// table support the coil. Calibrate the short-strip radius independently.
export function curl(length: number, bounce = 0, suspended = true) {
  const tight = MathUtils.smoothstep(length, 1, 2)
  function load(mm: number) {
    const overhang = suspended ? Math.max(0, length - mm / pitch - 1.85) : 0
    return 1 - Math.exp(-.46 * overhang ** 2 * settings.weight! / settings.curlStrength!)
  }
  const lead = 42 * (1 - (1 - tight) ** 2) + 53 * load(0)
  const radius = MathUtils.lerp(settings.diameter!, settings.coilDiameter!, tight) / 2
  const spacing = 2.4 * tight / (2 * Math.PI)
  // At the table the strip lays down a horizontal run before turning
  // back up. The growing roll pushes the contact point further out.
  const excess = Math.max(0, length - 5.5)
  const run = suspended ? 36 * (Math.sqrt(1 + excess * excess / (1 + excess)) - 1) : 0
  const entry = -.68 - 2.23 * load(lead)
  const bend = Math.max(0, -Math.PI / 2 - entry)
  const contact = (radius - spacing * bend / 2) * bend
  // Size the OUTER turn from the remaining stock, leaving an 18 mm
  // minimum inner radius even on an arbitrarily long roll.
  const remaining = Math.max(0, pitch * length - lead - contact - run)
  const outer = Math.max(radius - spacing * bend, Math.sqrt(18 ** 2 + 2 * spacing * remaining))
  function turn(arc: number, r: number) {
    return 2 * arc / (r + Math.sqrt(Math.max(1, r*r - 2 * spacing * arc)))
  }
  function tangent(mm: number) {
    const arc = Math.max(0, mm - lead)
    const sag = 2.23 * load(Math.min(mm, lead)) * MathUtils.smoothstep(mm, 0, 61)
    const flex = bounce * MathUtils.smoothstep(mm, 0, 87) * (1 - load(0) * MathUtils.smoothstep(mm, 60, 130))
    const rotation = arc < contact ? turn(arc, radius)
      : bend + turn(Math.max(0, arc - contact - run), outer)
    return -.68 - sag + rotation + flex
  }
  // Integrate unit tangents: changing load and feed acceleration bend
  // the paper without adding length or moving the exit point.
  const samples = [{ y: 0, z: 0, angle: tangent(0) }]
  return (s: number) => {
    const t = s * 72
    while (samples.length <= Math.ceil(t)) {
      const i = samples.length
      const last = samples[i - 1]!
      const angle = tangent(i * pitch / 72)
      const mid = (last.angle + angle) / 2
      samples.push({ y: last.y + pitch / 72 * Math.cos(mid), z: last.z - pitch / 72 * Math.sin(mid), angle })
    }
    const a = samples[Math.floor(t)]!, b = samples[Math.ceil(t)]!
    const f = t - Math.floor(t)
    return { y: MathUtils.lerp(a.y,b.y,f), z: MathUtils.lerp(a.z,b.z,f), angle: MathUtils.lerp(a.angle,b.angle,f) }
  }
}

// Damped step response to motor start and stop, on the audio timeline.
export function feedFlex(seconds: number, duration: number) {
  const step = (t: number) => t < 0 ? 0 : 1 - Math.exp(-5 * t) * (Math.cos(17 * t) + 5 / 17 * Math.sin(17 * t))
  return -.095 * settings.feedBounce! * (step(seconds) - step(seconds - duration))
}

// Two rails in outlet-local millimetres. Each pair of crossbars has two
// diagonals to resist shear. Render more finely than the simulation.
export function ribbon(length: number, profile: ReturnType<typeof curl>, grab: Grab) {
  const segments = length < 16 ? 12 : length < 64 ? 8 : 6
  const step = pitch / segments
  const diagonal = Math.hypot(step, stockWidth)
  const rest = Array.from({ length: 2 * (length * segments + 1) }, (_, i) => {
    const { y, z } = profile(Math.floor(i / 2) / segments)
    return new Vector3(i % 2 * stockWidth, y, z)
  })
  const points = rest.map(p => p.clone())
  const velocity = points.map(() => new Vector3())
  const before = points.map(p => p.clone())
  const delta = new Vector3()
  const row = (s: number) => Math.min(Math.floor(s * segments), length * segments - 1) * 2
  function sample(s: number, side: number) {
    const i = row(s)
    return points[i + side]!.clone().lerp(points[i + side + 2]!, s * segments - i / 2)
  }
  const index = row(grab.s)
  const v = grab.s * segments - index / 2
  const u = grab.u
  const weights = [(1-v)*(1-u), (1-v)*u, v*(1-u), v*u]
  const freeNorm = weights.reduce((sum, w) => sum + w*w, 0)
  const norm = weights.reduce((sum, w, i) => sum + (index + i < 2 ? 0 : w*w), 0)
  const start = sample(grab.s, 0).lerp(sample(grab.s, 1), u)
  const target = start.clone()
  const shift = new Vector3()
  // Maximum reach measured along the material, including diagonal pulls.
  const reach = points.map((_, i) =>
    Math.hypot((Math.floor(i / 2) / segments - grab.s) * pitch, (i % 2 - u) * stockWidth))
  let attached = true
  let held = true

  function constrain(a: number, b: number, distance: number) {
    delta.subVectors(points[b]!, points[a]!)
    const size = delta.length()
    if (!size) return
    const fixed = attached && a < 2
    delta.multiplyScalar((1 - distance / size) * (fixed ? 1 : .5))
    if (!fixed) points[a]!.add(delta)
    points[b]!.sub(delta)
  }
  function pin() {
    // Long-range limits propagate a fast pull through the entire coil
    // immediately. The short constraints still govern slack sections.
    for (let i = attached ? 2 : 0; i < points.length; i++) {
      delta.subVectors(points[i]!, target)
      if (delta.lengthSq() > reach[i]! ** 2) points[i]!.copy(target).add(delta.setLength(reach[i]!))
    }
    delta.copy(target)
    weights.forEach((w, i) => delta.addScaledVector(points[index + i]!, -w))
    weights.forEach((w, i) => {
      if (!attached || index + i >= 2) points[index + i]!.addScaledVector(delta, w / (attached ? Math.max(.2, norm) : freeNorm))
    })
  }
  return {
    sample,
    move(offset: Vector3) {
      target.copy(start).add(offset)
      let tension = 0
      for (let i = 0; i < 2; i++) {
        delta.subVectors(target, rest[i]!)
        tension = Math.max(tension, delta.length() - reach[i]!)
        if (delta.length() > reach[i]!) target.copy(rest[i]!).add(delta.setLength(reach[i]!))
      }
      return tension > settings.tearThreshold!
    },
    release() { held = false },
    detach() {
      attached = false
      // Remove the hanging load without resetting positions or momentum.
      const natural = curl(length, 0, false)
      rest.forEach((p, i) => {
        const { y, z } = natural(Math.floor(i / 2) / segments)
        p.set(p.x, y, z)
      })
      start.copy(rest[index]!).lerp(rest[index + 2]!, v)
      start.x = u * stockWidth
    },
    // Fixed 120 Hz semi-implicit integration followed by distance projection.
    tick() {
      const first = attached ? 2 : 0
      shift.subVectors(target, start)
      for (let i = first; i < points.length; i++) {
        const p = points[i]!
        const speed = velocity[i]!.multiplyScalar(1 - settings.damping! * (attached ? .14 : .085))
        before[i]!.copy(p)
        // The tail's rest frame moves with the hand. Once the outlet
        // releases, both ends recoil in that frame. Gravity and rigid
        // motion are handled separately by the viewport collision body.
        delta.subVectors(rest[i]!, p)
        if (!attached || (held && i >= index)) delta.add(shift)
        speed.addScaledVector(delta, (attached && held ? .42 : 1.55) * settings.curlStrength!)
        // Difference of neighbouring tangents relative to the rest bend,
        // with one-sided derivatives at both free ends.
        for (const j of [i - 2, i + 2]) {
          if (j < 0 || j >= points.length) continue
          delta.subVectors(points[j]!, p).sub(rest[j]!).add(rest[i]!)
          speed.addScaledVector(delta, 14 * settings.curlStrength!)
        }
      }
      for (let i = first; i < points.length; i++) points[i]!.addScaledVector(velocity[i]!, 1 / 120)
      for (let pass = 0; pass < 10; pass++) {
        if (held) pin()
        for (let i = points.length - 2; i >= 2; i -= 2) {
          constrain(i-2, i+1, diagonal)
          constrain(i-1, i, diagonal)
          constrain(i-2, i, step)
          constrain(i-1, i+1, step)
          constrain(i, i+1, stockWidth)
          if (attached) {
            // Approximate the sloping fascia and rounded lower shell.
            for (const p of [points[i]!, points[i+1]!]) {
              if (p.y > -65 && p.y < 65 && p.x > -115 && p.x < 94)
                p.z = Math.max(p.z, Math.min(19, -.56 * p.y))
            }
          }
        }
        if (!attached) constrain(0, 1, stockWidth)
      }
      for (let i = first; i < points.length; i++) {
        velocity[i]!.subVectors(points[i]!, before[i]!).multiplyScalar(120).clampLength(0, 1250)
      }
    },
  }
}

export type Ribbon = ReturnType<typeof ribbon>
