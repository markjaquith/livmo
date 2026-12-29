import { Box3, MathUtils, Vector3 } from 'three'
import { settings } from './physics-settings'

export const pitch = 88.9
export const stockWidth = 329 / 300 * 25.4
export const guideInset = .025
export const paperLeft = 4.86 - 7.84 / 2 + 7.84 * guideInset
// Model centimetres. Register the paper in the recessed slot, just in
// front of the cutter teeth (fascia depth .448), before scaling the stock.
export const fasciaAngle = -.545
export const fasciaOrigin = new Vector3(0, 7, 5.59)
export const outlet = new Vector3(paperLeft + stockWidth / 20, -.46, .505)
  .applyAxisAngle(new Vector3(1, 0, 0), fasciaAngle).add(fasciaOrigin)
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

const clearance = 1.35

// Keep nearby spans on their original sides of a separating plane. Testing
// only distances after a pull would miss a layer that crossed in one tick.
function selfContact(points: Vector3[], before: Vector3[]) {
  const spans = points.length / 2 - 1
  const boxes = Array.from({ length: 2 * spans }, () => new Box3())
  const frames = Array.from({ length: spans }, () => ({
    across: new Vector3(), along: new Vector3(), normal: new Vector3(),
  }))
  const contacts: { a: number, b: number, n: Vector3 }[] = []
  let count = 0
  const axis = new Vector3(), best = new Vector3()
  // Try face normals first: most candidates are parallel turns in a roll.
  // Include edge directions and cross products for tilted and edge-on grabs.
  function pair(a: number, b: number) {
    const p = frames[a / 2]!, q = frames[b / 2]!
    let gap = -Infinity
    function test(n: Vector3) {
      if (!n.lengthSq()) return false
      let loA = Infinity, hiA = -Infinity, loB = Infinity, hiB = -Infinity
      for (let i = 0; i < 4; i++) {
        const x = before[a+i]!.dot(n), y = before[b+i]!.dot(n)
        loA = Math.min(loA, x)
        hiA = Math.max(hiA, x)
        loB = Math.min(loB, y)
        hiB = Math.max(hiB, y)
      }
      if (loB - hiA > gap && loB - hiA >= loA - hiB) {
        gap = loB - hiA
        best.copy(n)
      } else if (loA - hiB > gap) {
        gap = loA - hiB
        best.copy(n).negate()
      } else return false
      return gap > 0 && separation(a, b, best) > 2
    }
    if (test(p.normal) || test(q.normal) || test(p.along) || test(q.along) ||
        test(p.across) || test(q.across) ||
        test(axis.crossVectors(p.across, q.across).normalize()) ||
        test(axis.crossVectors(p.across, q.along).normalize()) ||
        test(axis.crossVectors(p.along, q.across).normalize()) ||
        test(axis.crossVectors(p.along, q.along).normalize())) return
    const c = contacts[count++] ??= { a, b, n: new Vector3() }
    c.a = a
    c.b = b
    c.n.copy(best)
  }
  function separation(a: number, b: number, n: Vector3) {
    return Math.min(points[b]!.dot(n), points[b+1]!.dot(n), points[b+2]!.dot(n), points[b+3]!.dot(n))
      - Math.max(points[a]!.dot(n), points[a+1]!.dot(n), points[a+2]!.dot(n), points[a+3]!.dot(n))
  }
  // Refit an implicit binary tree of swept span bounds. Adjacent spans
  // and their immediate neighbours are handled by bend and twist limits.
  function query(i: number, node: number) {
    if (!boxes[spans+i]!.intersectsBox(boxes[node]!)) return
    if (node >= spans) {
      if (node-spans >= i+3) pair(i*2, (node-spans)*2)
      return
    }
    query(i, node*2)
    query(i, node*2+1)
  }
  function prepare() {
    count = 0
    for (let i = 0; i < spans; i++) {
      const j = i*2
      const a = before[j]!, b = before[j+1]!, c = before[j+2]!, d = before[j+3]!
      boxes[spans+i]!.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c).expandByPoint(d)
        .expandByPoint(points[j]!).expandByPoint(points[j+1]!).expandByPoint(points[j+2]!).expandByPoint(points[j+3]!)
        .expandByScalar(1)
      const { across, along, normal } = frames[i]!
      across.addVectors(b, d).sub(a).sub(c).normalize()
      along.addVectors(c, d).sub(a).sub(b).normalize()
      normal.crossVectors(across, along).normalize()
    }
    for (let i = spans-1; i; i--) boxes[i]!.copy(boxes[i*2]!).union(boxes[i*2+1]!)
    for (let i = 0; i < spans-3; i++) query(i, 1)
  }
  function project(first: number) {
    let worst = 0
    for (let k = 0; k < count; k++) {
      const { a, b, n } = contacts[k]!
      let i = a, j = b
      for (let t = 1; t < 4; t++) {
        if (points[a+t]!.dot(n) > points[i]!.dot(n)) i = a+t
        if (points[b+t]!.dot(n) < points[j]!.dot(n)) j = b+t
      }
      // Leave room for the cubic rails between corners, well inside the
      // 2.4 mm spacing of the printed coil. Slide freely in the plane.
      const overlap = clearance + points[i]!.dot(n) - points[j]!.dot(n)
      if (overlap <= 0) continue
      worst = Math.max(worst, overlap)
      if (i >= first) points[i]!.addScaledVector(n, -overlap/2)
      points[j]!.addScaledVector(n, i >= first ? overlap/2 : overlap)
    }
    return worst
  }
  return { prepare, project }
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
  const contact = selfContact(points, before)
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
    // Cubic interpolation has negative weights: even two supported
    // crossbars can dip behind the lip between solver nodes.
    if (attached) support(p)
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
  let attached = true
  let scale = 1
  const start = sample(grab.s, 0).lerp(sample(grab.s, 1), u)
  const target = start.clone()
  const destination = start.clone()
  const shift = new Vector3()
  // Maximum reach measured along the material, including diagonal pulls.
  const reach = points.map((_, i) =>
    Math.hypot((Math.floor(i / 2) / segments - grab.s) * pitch, (i % 2 - u) * stockWidth))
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
  // A plane through the slot clears the lip. Steepen it over the two
  // raised buttons (centres ±48.6 mm, outer radius 8.3 mm). Measure x
  // and the rounded shell's depth in the fixed housing's coordinates.
  function support(p: Vector3, margin = 0) {
    const x = outlet.x * 10 + (p.x - stockWidth / 2) * scale
    const slope = .47 + (p.y < 0 ? .31 * MathUtils.smoothstep(Math.abs(x), 39, 44) : 0)
    p.z = Math.max(p.z, Math.min(19 / scale, -slope * p.y) + margin)
  }
  function supportRails() {
    // Reserve a millimetre for the spline between crossbars. Run after
    // bending and self-contact too: either can undo an earlier projection.
    if (attached) for (let i = 2; i < points.length; i++) support(points[i]!, 1)
  }
  function projectLengths() {
    for (let i = points.length - 2; i >= 2; i -= 2) {
      constrain(i - 2, i + 1, diagonal)
      constrain(i - 1, i, diagonal)
      constrain(i - 2, i, step)
      constrain(i - 1, i + 1, step)
      constrain(i, i + 1, stockWidth)
      if (attached) {
        support(points[i]!, 1)
        support(points[i + 1]!, 1)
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
    setScale(value: number) {
      if (scale === value) return false
      scale = value
      return true
    },
    move(offset: Vector3) {
      destination.copy(start).add(offset)
      support(destination)
      let tension = 0
      for (let i = 0; i < 2; i++) {
        delta.subVectors(destination, rest[i]!)
        tension = Math.max(tension, delta.length() - reach[i]!)
        if (delta.length() > reach[i]!) destination.copy(rest[i]!).add(delta.setLength(reach[i]!))
      }
      return tension > settings.tearThreshold!
    },
    release() { held = false },
    detach() {
      attached = false
      // Tear overtravel updates the target but hasn't moved the displayed
      // strip. Recoil about the actual last grip, not that pending target.
      target.copy(sample(grab.s, 0)).lerp(sample(grab.s, 1), u)
      destination.copy(target)
      // Remove the hanging load without resetting positions or momentum.
      const natural = curl(length, 0, false)
      rest.forEach((p, i) => {
        const { y, z } = natural(Math.floor(i / 2) / segments)
        p.set(p.x, y, z)
      })
      start.set(0, 0, 0)
      for (const { i, weight } of grip) start.addScaledVector(rest[i]!, weight)
    },
    tick,
  }
  function gripPosition() {
    target.set(0, 0, 0)
    for (const { i, weight } of grip) target.addScaledVector(points[i]!, weight)
    return target.distanceTo(destination)
  }
  // Fixed 120 Hz semi-implicit integration followed by distance projection.
  function tick() {
    // Split abrupt pointer jumps into short pulls. Bound extra work by
    // span count; long rolls can catch up over subsequent ticks. Tear
    // tension above always uses the full pointer displacement.
    const first = attached ? 2 : 0
    const maxPull = 11
    const distance = held ? gripPosition() : 0
    const steps = Math.max(1, Math.min(Math.ceil(distance / maxPull), Math.ceil(100 / (length * segments))))
    const dt = 1 / steps
    for (let substep = 0; substep < steps; substep++) {
      if (held) {
        const remaining = substep ? gripPosition() : distance
        target.lerp(destination, Math.min(1, maxPull / remaining))
      }
      shift.subVectors(target, start)
      for (let i = first; i < points.length; i++) {
        const p = points[i]!
        const speed = velocity[i]!.multiplyScalar(1 - dt * settings.damping! * (attached ? .14 : .085))
        before[i]!.copy(p)
        // The tail's rest frame moves with the hand. Once the outlet
        // releases, both ends recoil in that frame. Gravity and rigid
        // motion are handled separately by the viewport collision body.
        delta.subVectors(rest[i]!, p)
        if (!attached || (held && i >= index)) delta.add(shift)
        speed.addScaledVector(delta, dt * (attached && held ? .42 : 1.55) * settings.curlStrength!)
        // Difference of neighbouring tangents relative to the rest bend,
        // with one-sided derivatives at both free ends.
        for (const j of [i - 2, i + 2]) {
          if (j < 0 || j >= points.length) continue
          delta.subVectors(points[j]!, p).sub(rest[j]!).add(rest[i]!)
          speed.addScaledVector(delta, dt * 14 * settings.curlStrength!)
        }
      }
      for (let i = first; i < points.length; i++) points[i]!.addScaledVector(velocity[i]!, dt / 120)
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
      let correction = 0
      for (let pass = 0; pass < passes + 12; pass++) {
        const finish = pass >= passes
        if (finish) {
          // Resolve residual stretch and sharp turns without repinning.
          // A hard collision can also shear the crossbars out of shape.
          if (correction > clearance) projectLengths()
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
        // Let the pull propagate before finding the swept contacts.
        if (pass === 3) contact.prepare()
        if (pass >= 3) correction = contact.project(first)
        supportRails()
        if (pass >= passes + 3 && worst < limit * 1.35) break
      }
      // Solving one contact can push a neighbouring turn into another.
      contact.prepare()
      for (let pass = 0; pass < 8; pass++) {
        const overlap = contact.project(first)
        supportRails()
        if (overlap < .1) break
      }
      for (let i = first; i < points.length; i++) {
        velocity[i]!.subVectors(points[i]!, before[i]!).multiplyScalar(120 / dt).clampLength(0, 1250)
      }
    }
  }
}

export type Ribbon = ReturnType<typeof ribbon>
