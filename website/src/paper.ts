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
  // Use the same cubic weights for the grip and the fine mesh. Sharing
  // tangents across joints keeps the rail smooth between solver nodes.
  function blend(s: number) {
    const i = row(s)
    const t = s * segments - i / 2
    const a = i >= 2 ? .5 * t * (1 - t) ** 2 : 0
    const b = i + 4 < points.length ? .5 * (1 - t) * t ** 2 : 0
    return [-a, 1 - t + 2 * a - b, t + 2 * b - a, -b]
  }
  function sample(s: number, side: number) {
    const i = row(s) + side
    const weights = blend(s)
    const p = new Vector3()
    for (let j = 0; j < 4; j++) {
      if (weights[j]) p.addScaledVector(points[i + 2 * (j - 1)]!, weights[j]!)
    }
    return p
  }
  const index = row(grab.s)
  const u = grab.u
  const grip = blend(grab.s).flatMap((w, j) => {
    const i = index + 2 * (j - 1)
    return [{ i, weight: w * (1 - u) }, { i: i + 1, weight: w * u }]
  }).filter(p => p.weight !== 0)
  const freeNorm = grip.reduce((sum, p) => sum + p.weight ** 2, 0)
  const norm = grip.reduce((sum, p) => sum + (p.i < 2 ? 0 : p.weight ** 2), 0)
  const start = sample(grab.s, 0).lerp(sample(grab.s, 1), u)
  const target = start.clone()
  const shift = new Vector3()
  // Maximum reach measured along the material, including diagonal pulls.
  const reach = points.map((_, i) =>
    Math.hypot((Math.floor(i / 2) / segments - grab.s) * pitch, (i % 2 - u) * stockWidth))
  let attached = true
  let held = true

  const incoming = new Vector3(), outgoing = new Vector3()
  const axis = new Vector3(), left = new Vector3(), right = new Vector3()
  function bend(i: number, limit: number, minCosine: number, resistance: number) {
    const a = points[i - 2]!, b = points[i]!, c = points[i + 2]!
    const fixed = attached && i < 4
    // Penalize curvature changes across the whole strip. The second
    // difference is translation invariant; distribute its gradient in
    // the ratio 1:-2:1 instead of pushing the middle particle alone.
    if (resistance) {
      delta.addVectors(a, c).addScaledVector(b, -2)
        .sub(rest[i - 2]!).sub(rest[i + 2]!).addScaledVector(rest[i]!, 2)
      if (!fixed) a.addScaledVector(delta, -resistance)
      b.addScaledVector(delta, 2 * resistance)
      c.addScaledVector(delta, -resistance)
    }
    // Project excessive turns in their own bending plane, on both
    // rails, including the two joints straddling a fractional grip.
    incoming.subVectors(b, a).normalize()
    outgoing.subVectors(c, b).normalize()
    const cosine = incoming.dot(outgoing)
    if (cosine >= minCosine) return 0
    axis.crossVectors(incoming, outgoing).normalize()
    left.crossVectors(axis, incoming)
    right.crossVectors(axis, outgoing)
    const angle = Math.acos(Math.max(-1, cosine))
    const correction = step * (angle - limit) / ((fixed ? 3 : 4) + 2 * cosine)
    if (!fixed) a.addScaledVector(left, -correction)
    c.addScaledVector(right, -correction)
    b.addScaledVector(left, correction).addScaledVector(right, correction)
    return angle
  }

  function constrain(a: number, b: number, distance: number, minimum = false) {
    delta.subVectors(points[b]!, points[a]!)
    if (minimum && delta.lengthSq() >= distance * distance) return
    const size = delta.length()
    if (!size) return
    const fixed = attached && a < 2
    delta.multiplyScalar((1 - distance / size) * (fixed ? 1 : .5) * (minimum ? .5 : 1))
    if (!fixed) points[a]!.add(delta)
    points[b]!.sub(delta)
  }
  // Approximate the sloping fascia and rounded lower shell. Project the
  // target too: a grip behind the shell would crush the adjacent spans.
  function support(p: Vector3) {
    if (p.x > -115 && p.x < 94)
      p.z = Math.max(p.z, Math.min(19, -.56 * p.y, 2 * (p.y + 55)))
  }
  function projectLengths() {
    for (let i = points.length - 2; i >= 2; i -= 2) {
      constrain(i - 2, i + 1, diagonal)
      constrain(i - 1, i, diagonal)
      constrain(i - 2, i, step)
      constrain(i - 1, i + 1, step)
      constrain(i, i + 1, stockWidth)
      if (attached) {
        support(points[i]!)
        support(points[i + 1]!)
      }
    }
    if (!attached) constrain(0, 1, stockWidth)
  }
  function resistTwist(i: number) {
    // Off-centre pulls torque the crossbars. Keep the two rail
    // tangents from pointing in opposite directions at the grip.
    delta.subVectors(points[i + 1]!, points[i]!).sub(points[i - 1]!).add(points[i - 2]!)
    const limit = step * .6
    if (delta.lengthSq() <= limit * limit) return
    const fixed = attached && i === 2
    delta.multiplyScalar((1 - limit / delta.length()) / (fixed ? 2 : 4))
    points[i]!.add(delta)
    points[i + 1]!.sub(delta)
    if (!fixed) {
      points[i - 2]!.sub(delta)
      points[i - 1]!.add(delta)
    }
  }
  function pin() {
    // Long-range limits propagate a fast pull through the entire coil
    // immediately. The short constraints still govern slack sections.
    for (let i = attached ? 2 : 0; i < points.length; i++) {
      delta.subVectors(points[i]!, target)
      if (delta.lengthSq() > reach[i]! ** 2) points[i]!.copy(target).add(delta.setLength(reach[i]!))
    }
    delta.copy(target)
    for (const { i, weight } of grip) delta.addScaledVector(points[i]!, -weight)
    for (const { i, weight } of grip) {
      if (!attached || i >= 2) points[i]!.addScaledVector(delta, weight / (attached ? Math.max(.2, norm) : freeNorm))
    }
  }
  return {
    sample,
    move(offset: Vector3) {
      target.copy(start).add(offset)
      support(target)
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
      // Tear overtravel updates the target but hasn't moved the displayed
      // strip. Recoil about the actual last grip, not that pending target.
      target.copy(sample(grab.s, 0)).lerp(sample(grab.s, 1), u)
      // Remove the hanging load without resetting positions or momentum.
      const natural = curl(length, 0, false)
      rest.forEach((p, i) => {
        const { y, z } = natural(Math.floor(i / 2) / segments)
        p.set(p.x, y, z)
      })
      start.set(0, 0, 0)
      for (const { i, weight } of grip) start.addScaledVector(rest[i]!, weight)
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
      const radius = settings.bendRadius!
      const limit = step / radius
      const minCosine = Math.cos(limit)
      const resistance = .01 * radius / 16
      // A circular bend subtending theta has chord 2R sin(theta/2).
      // Limit compression over several joints to keep the load from
      // simply moving a crease one segment away from the grip.
      const chords = [3, 4].map(n => n * limit <= Math.PI ? 2 * radius * Math.sin(n * limit / 2) : 0)
      const passes = held ? 16 : 10
      // Bound the extra work for tight folds. Leave a little compliance
      // when radius, shell contact and the pointer position conflict.
      for (let pass = 0; pass < passes + 12; pass++) {
        const finish = pass >= passes
        if (finish) {
          // Resolve residual stretch and sharp turns without repinning.
          for (let i = 2; i < points.length; i++) constrain(i - 2, i, step)
        } else {
          if (held) pin()
          for (let k = 0; k < chords.length; k++) {
            const span = 2 * (k + 3)
            if (!chords[k]) continue
            for (let i = 0; i < points.length - span; i++) constrain(i, i + span, chords[k]!, true)
          }
          projectLengths()
        }
        for (let i = 2; i < points.length; i += 2) resistTwist(i)
        let worst = 0
        for (let i = 2; i < points.length - 2; i++) {
          const joint = pass % 2 ? points.length - 1 - i : i
          worst = Math.max(worst, bend(joint, limit, minCosine, finish ? 0 : resistance))
        }
        if (pass >= passes + 3 && worst < limit * 1.35) break
      }
      for (let i = first; i < points.length; i++) {
        velocity[i]!.subVectors(points[i]!, before[i]!).multiplyScalar(120).clampLength(0, 1250)
      }
    },
  }
}

export type Ribbon = ReturnType<typeof ribbon>
