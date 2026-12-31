import { Box3, MathUtils, Vector3 } from 'three'
import { settings } from './physics-settings'
import { stock } from '../../src/lib/label-stock'

// A strip owns its geometry for its entire lifetime, including after a tear.
export function paperSize(stockId?: string) {
  const { id, pageWidth, pageHeight } = stock(stockId)
  return { id, pageWidth, pageHeight, pitch: pageHeight / 300 * 25.4, stockWidth: pageWidth / 300 * 25.4 }
}
const standard = paperSize()
export const { pitch, stockWidth } = standard
// Resolve fast elastic recovery in substeps, independently of display Hz.
export const recoveryHz = 480
const spoolRadius = 26.2
export const guideInset = .025
export const paperLeft = 4.86 - 7.84 / 2 + 7.84 * guideInset
// Model centimetres. Register the paper in the recessed slot, just in
// front of the cutter teeth (fascia depth .448).
export const fasciaAngle = -.545
export const fasciaOrigin = new Vector3(0, 7, 5.59)
export const outlet = new Vector3(paperLeft + stockWidth / 20, -.46, .505)
  .applyAxisAngle(new Vector3(1, 0, 0), fasciaAngle).add(fasciaOrigin)
export type Grab = { s: number, u: number, move: (event: PointerEvent) => Vector3 }

// Estimated static response to distributed weight. The bending moment
// scales with remaining length squared, then saturates as the front and
// table support the coil. Calibrate the short-strip radius independently.
export function curl(length: number, bounce = 0, suspended = true, size = standard) {
  const { pitch, stockWidth } = size
  const physicalLength = length * pitch / standard.pitch
  const tight = MathUtils.smoothstep(physicalLength, 1, 2)
  function load(mm: number) {
    const overhang = suspended ? Math.max(0, physicalLength - mm / standard.pitch - 1.85) : 0
    return 1 - Math.exp(-.46 * overhang ** 2 * settings.weight! / settings.curlStrength!)
  }
  const lead = 42 * (1 - (1 - tight) ** 2) + 53 * load(0)
  const radius = spoolRadius + (1 - tight) * stockWidth / 2
  const spacing = 2.4 * tight / (2 * Math.PI)
  // At the table the strip lays down a horizontal run before turning
  // back up. The growing roll pushes the contact point further out.
  const excess = Math.max(0, physicalLength - 5.5)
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
  return Object.assign((s: number) => {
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
  }, { size })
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
  function prepare(start: number, reuseFrames = false) {
    count = 0
    for (let i = start / 2; i < spans; i++) {
      const j = i*2
      const a = before[j]!, b = before[j+1]!, c = before[j+2]!, d = before[j+3]!
      boxes[spans+i]!.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c).expandByPoint(d)
        .expandByPoint(points[j]!).expandByPoint(points[j+1]!).expandByPoint(points[j+2]!).expandByPoint(points[j+3]!)
        .expandByScalar(1)
      // The second contact pass needs new bounds, but both passes
      // measure separating axes in the same pre-integration frame.
      if (reuseFrames) continue
      const { across, along, normal } = frames[i]!
      across.addVectors(b, d).sub(a).sub(c).normalize()
      along.addVectors(c, d).sub(a).sub(b).normalize()
      normal.crossVectors(across, along).normalize()
    }
    for (let i = spans-1; i; i--) boxes[i]!.copy(boxes[i*2]!).union(boxes[i*2+1]!)
    for (let i = start / 2; i < spans-3; i++) query(i, 1)
  }
  function project(first: number) {
    let worst = 0
    for (let k = 0; k < count; k++) {
      const { a, b, n } = contacts[k]!
      let i = a, j = b
      let hi = points[a]!.dot(n), lo = points[b]!.dot(n)
      for (let t = 1; t < 4; t++) {
        const x = points[a+t]!.dot(n), y = points[b+t]!.dot(n)
        if (x > hi) { i = a+t; hi = x }
        if (y < lo) { j = b+t; lo = y }
      }
      // Leave room for the cubic rails between corners, well inside the
      // 2.4 mm spacing of the printed coil. Slide freely in the plane.
      const overlap = clearance + hi - lo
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
type Sample = (s: number, side: number) => Vector3

export function ribbon(length: number, profile: ReturnType<typeof curl>, grab: Grab, previous?: Sample, speedAt?: Sample) {
  const { pitch, stockWidth } = profile.size
  const segments = length < 16 ? 12 : length < 64 ? 8 : 6
  const step = pitch / segments
  const diagonal = Math.hypot(step, stockWidth)
  const rest = Array.from({ length: 2 * (length * segments + 1) }, (_, i) => {
    const { y, z } = profile(Math.floor(i / 2) / segments)
    return new Vector3(i % 2 * stockWidth, y, z)
  })
  const guide = new Vector3(0, Math.cos(.1), Math.sin(.1)).multiplyScalar(step)
  // The drag springs start from the actual shape under the pointer.
  if (previous) rest.forEach((p, i) => p.copy(previous(Math.floor(i / 2) / segments, i % 2)))
  const points = rest.map(p => p.clone())
  const velocity = points.map((_, i) => speedAt?.(Math.floor(i / 2) / segments, i % 2) ?? new Vector3())
  const before = points.map(p => p.clone())
  const contact = selfContact(points, before)
  const delta = new Vector3()
  let anchor = 0, hidden = 0
  let yaw = 0, pivotX = 0
  const up = new Vector3(0, 1, 0)
  const pivot = new Vector3()
  const row = (s: number) => Math.min(Math.floor(s * segments), length * segments - 1) * 2
  // Use the same cubic weights for the grip and the fine mesh. Sharing
  // tangents across joints keeps the rail smooth between solver nodes.
  function blend(s: number, weights: number[]) {
    const i = row(s)
    const t = s * segments - i / 2
    const a = i > anchor ? .5 * t * (1 - t) ** 2 : 0
    const b = i + 4 < points.length ? .5 * (1 - t) * t ** 2 : 0
    weights[0] = -a
    weights[1] = 1 - t + 2 * a - b
    weights[2] = t + 2 * b - a
    weights[3] = -b
    return weights
  }
  const weights = [0, 0, 0, 0]
  function sample(s: number, side: number, p = new Vector3()) {
    if (s === 0 && attached) return p.set(side * stockWidth, 0, 0)
    s = Math.min(length, s + hidden)
    const i = row(s) + side
    blend(s, weights)
    p.set(0, 0, 0)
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
  const grip = blend(grab.s, []).flatMap((w, j) => {
    const i = index + 2 * (j - 1)
    return [{ i, weight: w * (1 - u) }, { i: i + 1, weight: w * u }]
  }).filter(p => p.weight !== 0)
  const freeNorm = grip.reduce((sum, p) => sum + p.weight ** 2, 0)
  const norm = grip.reduce((sum, p) => sum + (p.i < 2 ? 0 : p.weight ** 2), 0)
  let attached = true
  const start = sample(grab.s, 0).lerp(sample(grab.s, 1), u)
  const target = start.clone()
  const destination = start.clone()
  const shift = new Vector3()
  // Maximum reach measured along the material, including diagonal pulls.
  const reach = points.map((_, i) =>
    Math.hypot((Math.floor(i / 2) / segments - grab.s) * pitch, (i % 2 - u) * stockWidth))
  let held = true
  let quiet = 0
  // Roll memory is a preferred turn per joint. Measure it in the local
  // paper frame so a displaced turn can curl anywhere along the strip.
  const curvature = 2 * step * Math.sin(step / (2 * spoolRadius))
  const turns = new Float64Array(length * segments + 1).fill(-curvature)
  const radius = 16
  const limit = step / radius
  const minCosine = Math.cos(limit)
  // A circular bend subtending theta has chord 2R sin(theta/2).
  const chords = [3, 4].map(n => n * limit <= Math.PI ? 2 * radius * Math.sin(n * limit / 2) : 0)
  // Only the rows within reach of the guide have a nonuniform turn.
  let previousEnd = 0
  function updateTurns() {
    const end = Math.min(turns.length, Math.ceil(hidden * segments + outlet.y * 10 / step))
    if (end < previousEnd) turns.fill(-curvature, end, previousEnd)
    previousEnd = end
    for (let i = anchor / 2; i < end; i++) {
      turns[i] = -curvature * MathUtils.smoothstep((i - hidden * segments) * step, 0, outlet.y * 10)
    }
  }
  updateTurns()

  const incoming = new Vector3(), outgoing = new Vector3()
  const axis = new Vector3(), left = new Vector3(), right = new Vector3()
  function bend(i: number, resistance: number) {
    const a = points[i - 2]!, b = points[i]!, c = points[i + 2]!
    const fixed = attached && i < anchor + 4
    // Penalize curvature changes across the whole strip. The second
    // difference is translation invariant; distribute its gradient in
    // the ratio 1:-2:1 instead of pushing the middle particle alone.
    if (resistance) {
      delta.addVectors(a, c).addScaledVector(b, -2)
      if (!held || !attached) {
        incoming.subVectors(c, a).normalize()
        const rail = i - i % 2
        axis.subVectors(points[rail + 1]!, points[rail]!).normalize()
        // The most recently fed stock has been flattened by the guide.
        // Keep that material history when the cutter releases the edge.
        delta.addScaledVector(left.crossVectors(incoming, axis), turns[rail / 2]!)
      } else {
        delta.sub(rest[i - 2]!).sub(rest[i + 2]!).addScaledVector(rest[i]!, 2)
      }
      if (!fixed) a.addScaledVector(delta, -resistance)
      b.addScaledVector(delta, 2 * resistance)
      c.addScaledVector(delta, -resistance)
    }
    // Project excessive turns in their own bending plane, on both
    // rails, including the two joints straddling a fractional grip.
    // Most joints are below the bend limit. Avoid two square roots
    // there, retaining the normalized test at the numerical boundary.
    const ux = b.x-a.x, uy = b.y-a.y, uz = b.z-a.z
    const vx = c.x-b.x, vy = c.y-b.y, vz = c.z-b.z
    const dot = ux*vx + uy*vy + uz*vz
    if (dot > 0 && dot * dot > (minCosine * minCosine + 1e-12) *
      (ux*ux + uy*uy + uz*uz) * (vx*vx + vy*vy + vz*vz)) return 0
    incoming.set(ux, uy, uz).normalize()
    outgoing.set(vx, vy, vz).normalize()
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
    const p = points[a]!, q = points[b]!
    const x = q.x - p.x, y = q.y - p.y, z = q.z - p.z
    const squared = x*x + y*y + z*z
    if (minimum && squared >= distance * distance) return
    const size = Math.sqrt(squared)
    if (!size) return
    const fixed = attached && a < anchor + 2
    const scale = (1 - distance / size) * (fixed ? 1 : .5) * (minimum ? .5 : 1)
    if (!fixed) {
      p.x += x * scale
      p.y += y * scale
      p.z += z * scale
    }
    q.x -= x * scale
    q.y -= y * scale
    q.z -= z * scale
  }
  // A plane through the slot clears the lip. Steepen it over the two
  // raised buttons (centres ±48.6 mm, outer radius 8.3 mm). Measure x
  // and the rounded shell's depth in the fixed housing's coordinates.
  function support(p: Vector3, margin = 0) {
    if (p.z >= 19 + margin) return
    const x = paperLeft * 10 + p.x
    const slope = .47 + (p.y < 0 ? .31 * MathUtils.smoothstep(Math.abs(x), 39, 44) : 0)
    p.z = Math.max(p.z, Math.min(19, -slope * p.y) + margin)
  }
  function supportRails() {
    // Reserve a millimetre for the spline between crossbars. Run after
    // bending and self-contact too: either can undo an earlier projection.
    if (attached) for (let i = anchor + 2; i < points.length; i++) support(points[i]!, 1)
  }
  function projectLengths() {
    for (let i = points.length - 2; i >= anchor + 2; i -= 2) {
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
  function resistTwist(i: number, stiffness: number) {
    // Off-centre pulls torque the crossbars. Keep the two rail
    // tangents from pointing in opposite directions at the grip.
    delta.subVectors(points[i + 1]!, points[i]!).sub(points[i - 1]!).add(points[i - 2]!)
    const limit = step * .6
    const excess = delta.lengthSq() > limit * limit ? 1 - limit / delta.length() : 0
    if (!excess && !stiffness) return
    const fixed = attached && i === anchor + 2
    delta.multiplyScalar(Math.max(excess, stiffness) / (fixed ? 2 : 4))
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
  let revision = 0
  return {
    size: profile.size,
    sample,
    get revision() { return revision },
    velocityAt(s: number, side: number) {
      const i = row(s)
      return velocity[i + side]!.clone().lerp(velocity[i + 2 + side]!, s * segments - i / 2)
    },
    wake() { quiet = 0 },
    turn(angle: number, leftEdgeX: number) {
      yaw += angle
      pivotX = leftEdgeX
      quiet = 0
    },
    // The mesh is indexed by material, including stock inside the slot.
    // Advance the last clamped crossbar and free each row as it emerges.
    feed(remaining: number) {
      revision++
      hidden = remaining
      anchor = 2 * Math.floor(hidden * segments)
      updateTurns()
      for (let i = 0; i < anchor + 2; i++) {
        const d = (Math.floor(i / 2) / segments - hidden) * pitch
        points[i]!.copy(guide).multiplyScalar(d / step)
        points[i]!.x = i % 2 * stockWidth
        before[i]!.copy(points[i]!)
      }
      quiet = 0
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
      return tension > 13
    },
    release() { held = false; quiet = 0 },
    get settled() { return quiet >= 12 },
    detach() {
      attached = false
      yaw = quiet = 0
      // Tear overtravel updates the target but hasn't moved the displayed
      // strip. Recoil about the actual last grip, not that pending target.
      target.copy(sample(grab.s, 0)).lerp(sample(grab.s, 1), u)
      destination.copy(target)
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
    revision++
    // Split abrupt pointer jumps into short pulls. Bound extra work by
    // span count; long rolls can catch up over subsequent ticks. Tear
    // tension above always uses the full pointer displacement.
    const first = attached ? anchor + 2 : 0
    // Work in the rotating housing frame. Free particles retain their
    // world positions and velocities; the clamped edge follows the motor.
    const angle = MathUtils.clamp(yaw, -step / (outlet.z * 10), step / (outlet.z * 10))
    yaw -= angle
    pivot.set(pivotX, 0, outlet.z * 10)
    const maxPull = 11
    const distance = held ? gripPosition() : 0
    const steps = Math.max(1, Math.min(Math.ceil(distance / maxPull), Math.ceil(100 / (length * segments))))
    const dt = 1 / steps
    const damping = attached && held ? .14 : .085
    const decay = 1 - dt * damping / Math.sqrt(settings.weight!)
    const resistance = !held || !attached ? .075 * settings.curlStrength! : .01
    const stiffness = !held || !attached ? .08 * settings.crossStiffness! : 0
    for (let substep = 0; substep < steps; substep++) {
      if (held) {
        const remaining = substep ? gripPosition() : distance
        target.lerp(destination, Math.min(1, maxPull / remaining))
      }
      shift.subVectors(target, start)
      for (let i = first; i < points.length; i++) {
        const p = points[i]!
        const speed = velocity[i]!.multiplyScalar(decay)
        if (angle && !substep) {
          p.add(pivot).applyAxisAngle(up, angle).sub(pivot)
          speed.applyAxisAngle(up, angle)
        }
        before[i]!.copy(p)
        // The loose body's world handles gravity and translation. Its
        // internal motion still uses the same bend and twist constraints.
        if (!attached) continue
        if (!held) {
          speed.y -= dt * 340 * settings.weight! / 120
          // A strip can be pulled below the base. Ease it back onto
          // the table without teleporting points at the instant of release.
          const penetration = -outlet.y * 10 - p.y
          if (penetration > 0) speed.y += Math.min(45, penetration * 3)
          continue
        }
        // The tail's rest frame moves with the hand during a pull.
        delta.subVectors(rest[i]!, p)
        if (i >= index) delta.add(shift)
        speed.addScaledVector(delta, dt * .42 * settings.curlStrength!)
        // Difference of neighbouring tangents relative to the rest bend,
        // with one-sided derivatives at both free ends.
        for (const j of [i - 2, i + 2]) {
          if (j < 0 || j >= points.length) continue
          delta.subVectors(points[j]!, p).sub(rest[j]!).add(rest[i]!)
          speed.addScaledVector(delta, dt * 14 * settings.curlStrength!)
        }
      }
      for (let i = first; i < points.length; i++) points[i]!.addScaledVector(velocity[i]!, dt / 120)
      // Limit compression over several joints to keep the load from
      // simply moving a crease one segment away from the grip.
      const passes = held ? 16 : 10
      // Bound the extra work for tight folds. Leave a little compliance
      // when radius, shell contact and the pointer position conflict.
      let correction = 0
      for (let pass = 0; pass < passes + 12; pass++) {
        // The slot guides the first segment. The free span has no
        // positional targets, just bending, weight and contact forces.
        if (attached && !held) {
          for (let side = 0; side < 2; side++) {
            delta.addVectors(points[anchor + side]!, guide)
            points[anchor + 2 + side]!.lerp(delta, .16)
          }
        }
        const finish = pass >= passes
        if (finish) {
          // Resolve residual stretch and sharp turns without repinning.
          // A hard collision can also shear the crossbars out of shape.
          if (correction > clearance) projectLengths()
          for (let i = anchor + 2; i < points.length; i++) constrain(i - 2, i, step)
        } else {
          if (held) pin()
          for (let k = 0; k < chords.length; k++) {
            const span = 2 * (k + 3)
            if (!chords[k]) continue
            for (let i = anchor; i < points.length - span; i++) constrain(i, i + span, chords[k]!, true)
          }
          projectLengths()
        }
        for (let i = anchor + 2; i < points.length; i += 2) resistTwist(i, stiffness)
        let worst = 0
        for (let i = anchor + 2; i < points.length - 2; i++) {
          const joint = pass % 2 ? points.length - 1 - i + anchor : i
          worst = Math.max(worst, bend(joint, finish ? 0 : resistance))
        }
        // Let the pull propagate before finding the swept contacts.
        if (pass === 3) contact.prepare(anchor)
        if (pass >= 3) correction = contact.project(first)
        supportRails()
        if (pass >= passes + 3 && worst < limit * 1.35) break
      }
      // Solving one contact can push a neighbouring turn into another.
      contact.prepare(anchor, true)
      for (let pass = 0; pass < 8; pass++) {
        const overlap = contact.project(first)
        supportRails()
        if (overlap < .1) break
      }
      let fastest = 0
      for (let i = first; i < points.length; i++) {
        velocity[i]!.subVectors(points[i]!, before[i]!).multiplyScalar(120 / dt).clampLength(0, 1250)
        fastest = Math.max(fastest, velocity[i]!.lengthSq())
      }
      // Once even the fastest node travels less than a tenth of a
      // millimetre per step, let the strip sleep in its current pose.
      quiet = (!held || !attached) && !yaw && fastest < 12 ** 2 ? quiet + 1 : 0
    }
  }
}

export type Ribbon = ReturnType<typeof ribbon>

// Prepend a pitch of unprinted material. Old ink keeps its coordinates
// relative to the tip, including when the solver changes resolution.
export function extend(length: number, old?: Ribbon, size = old?.size ?? standard) {
  if (old && old.size.id !== size.id) throw new Error('Detach the previous stock before feeding.')
  const { stockWidth } = size
  const strip = ribbon(length, curl(length, 0, true, size), { s: 0, u: .5, move: () => new Vector3() },
    (s, side) => old && s >= 1 ? old.sample(s - 1, side) : new Vector3(side * stockWidth, 0, 0),
    (s, side) => old && !old.settled && s > 1 ? old.velocityAt(s - 1, side) : new Vector3())
  strip.release()
  strip.feed(1)
  return strip
}
