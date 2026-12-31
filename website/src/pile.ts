import { Quaternion, Vector2, Vector3, type CanvasTexture } from 'three'
import { curl, recoveryHz, stockWidth, type Grab, type Ribbon } from './paper'
import { fit, sleeping, stripWorld } from './strip-world'
import { depthBuffer } from './strip-raster'
import { gpuPile } from './strip-gpu'

type Project = (point: Vector3) => Vector3

// Calibrate once at the printer fascia (about 59 cm from the camera).
// Only the stage width sets the loose world's pixels per millimetre.
// Camera rotation is rigid; perspective belongs to the attached view.
export function tearView(width: number, screen: Project, rotation = new Quaternion(),
  lens?: { origin: Vector3, focal: number }) {
  const scale = width / (2 * 590 * Math.tan(Math.PI / 18) * 1.25)
  const physical = (p: Vector3) => {
    const q = p.clone().applyQuaternion(rotation).multiplyScalar(scale)
    q.y = -q.y
    return q
  }
  return { screen, physical, scale, lens }
}
export type TearView = ReturnType<typeof tearView>
export function detail(length: number) {
  return length < 16 ? 48 : length < 64 ? 24 : 12
}

// Project both rails of the strip. Z increases towards the viewer.
export function projectStrip(length: number, sample: Ribbon['sample'], project: Project) {
  const bands = detail(length)
  return Array.from({ length: length * bands + 1 }, (_, i) =>
    [project(sample(i / bands, 0)), project(sample(i / bands, 1))] as const)
}
type Rows = ReturnType<typeof projectStrip>

function centroid(rows: Rows) {
  const center = new Vector3()
  for (const [a,b] of rows) center.add(a).add(b)
  return center.multiplyScalar(.5 / rows.length)
}

// Project the current curl about its centre while easing out of the
// printer camera. A fixed offset per vertex would stretch a recoiling
// coil. The simulation always sees the unprojected, rigidly scaled rows.
export function projectCurl(rows: Rows, eye: Vector3, focal: number, weight: number) {
  const perspective = weight / -eye.z
  const zoom = focal / -eye.z
  const scale = 1 + (zoom - 1) * weight
  const project = (p: Vector3) => new Vector3(
    scale * p.x + zoom * eye.x * perspective * p.z,
    scale * p.y + zoom * eye.y * perspective * p.z, p.z
  ).divideScalar(1 - perspective * p.z)
  const display = rows.map(([a,b]) => [project(a), project(b)] as const)
  const center = centroid(display)
  for (const row of display) for (const point of row) {
    point.x -= center.x
    point.y -= center.y
  }
  return { display, perspective }
}

// Use a single affine deformation for the whole curl. Weighting by distance
// along the paper can drive adjacent turns in opposite directions. Bounding
// the displacement gradient below one keeps every triangle on its own side.
export function flexStrip(base: Rows, pivot: Vector3, orientation: Quaternion, grip: number, lag: Vector3) {
  const i = Math.min(Math.floor(grip), base.length - 2)
  const middle = (j: number) => base[j]![0].clone().lerp(base[j]![1], .5)
  const arm = middle(i).lerp(middle(i + 1), grip - i).sub(pivot)
  const bend = new Vector3(lag.x, lag.y, 0)
  const reach = arm.length()
  bend.clampLength(0, .28 * reach)
  arm.multiplyScalar(-1 / Math.max(1, reach * reach))
  function shift(p: Vector3) {
    const q = p.clone().sub(pivot)
    const weight = q.dot(arm)
    return q.applyQuaternion(orientation).addScaledVector(bend, weight)
  }
  return base.map(([a,b]) => [shift(a), shift(b)] as const)
}

// Reuse the original canvas for singles. Pack longer rolls once, with
// a fixed per-strip budget even when the roll is hundreds of labels long.
function compact(maps: CanvasTexture[], gpu: boolean) {
  if (gpu && maps.length === 1) {
    const image = maps[0]!.image
    return [{ image, x: 0, y: 0, width: image.width, height: image.height }]
  }
  const limit = gpu ? 1536 : 768
  const first = maps[0]!.image
  const aspect = first.height / first.width
  const columns = Math.min(maps.length, Math.ceil(Math.sqrt(aspect * maps.length)))
  const width = Math.min(gpu ? first.width : 192, Math.floor(limit / columns))
  const height = Math.min(Math.round(width * aspect), Math.floor(limit / Math.ceil(maps.length / columns)))
  const image = document.createElement('canvas')
  image.width = columns * width
  image.height = Math.ceil(maps.length / columns) * height
  const ctx = image.getContext('2d')!
  if (gpu) {
    // Keep empty neighbours paper-coloured at the coarser mip levels.
    ctx.fillStyle = '#dedbd3'
    ctx.fillRect(0, 0, image.width, image.height)
  }
  return maps.map((map, i) => {
    const x = i % columns * width, y = Math.floor(i / columns) * height
    ctx.drawImage(map.image, x, y, width, height)
    return { image, x, y, width, height }
  })
}

// Let clicks through the open parts of a curl.
function paperClip(rows: Rows, w: number, h: number) {
  const point = (p: Vector3) => `${(p.x + w).toFixed(2)} ${(p.y + h).toFixed(2)}`
  let path = ''
  let left = point(rows[0]![0]), right = point(rows[0]![1])
  for (let i = 1; i < rows.length; i++) {
    const [a, b] = rows[i - 1]!
    const [c, d] = rows[i]!
    // Wind both faces alike so overlapping turns don't cancel.
    const front = (b.x - a.x) * (c.y - a.y) > (b.y - a.y) * (c.x - a.x)
    const nextLeft = point(c), nextRight = point(d)
    path += front ? `M${left} ${right} ${nextRight} ${nextLeft}Z`
      : `M${left} ${nextLeft} ${nextRight} ${right}Z`
    left = nextLeft
    right = nextRight
  }
  return `path('${path}')`
}

// Short affine bands keep the original ink and expose the unprinted back
// on turns of the coil. Also used by the software printer.
export function paint(ctx: CanvasRenderingContext2D, maps: CanvasTexture[] | ReturnType<typeof compact>, rows: Rows, travel = 1) {
  const bands = detail(maps.length - 1 + travel)
  const order = Array.from({ length: rows.length - 1 }, (_, i) => i)
  const depth = (i: number) => rows[i]![0].z + rows[i]![1].z
  order.sort((i, j) => depth(i) - depth(j))
  for (const i of order) {
    const [a, b] = rows[i]!
    const [c, d] = rows[i + 1]!
    const x = (b.x - a.x + d.x - c.x) / 2
    const y = (b.y - a.y + d.y - c.y) / 2
    const dx = (a.x - c.x + b.x - d.x) / 2
    const dy = (a.y - c.y + b.y - d.y) / 2
    const area = x * dy - y * dx
    const end = (i + 1) / bands + 1 - travel
    const label = Math.ceil(end - 1e-8) - 1
    const map = maps[label]
    if (!map || !area) continue
    ctx.save()
    ctx.transform(x, y, dx, dy, (c.x + d.x - x) / 2, (c.y + d.y - y) / 2)
    const overlap = .55 / Math.max(.5, Math.hypot(dx, dy))
    ctx.fillStyle = '#dad6cb'
    ctx.fillRect(0, -overlap, 1, 1 + 2 * overlap)
    if (area > 0) {
      const { image } = map
      const { x, y, width, height } = 'x' in map ? map : { x: 0, y: 0, width: image.width, height: image.height }
      ctx.drawImage(image, x, y + (label + 1 - end) * height, width, height / bands,
        0, -overlap, 1, 1 + 2 * overlap)
    }
    const normal = Math.abs(area) / (Math.hypot(x, y) * Math.hypot(dx, dy))
    ctx.fillStyle = `rgba(55,41,23,${.24 * (1 - normal)})`
    ctx.fillRect(0, 0, 1, 1)
    ctx.restore()
  }
  return order
}

function anchor(rows: Rows, s: number, u: number) {
  const i = Math.min(Math.floor(s), rows.length - 2)
  const at = (j: number) => rows[j]![0].clone().lerp(rows[j]![1], u)
  const p = at(i).lerp(at(i + 1), s - i)
  return new Vector2(p.x, p.y)
}

// Recover the material point under the pointer, frontmost band first.
// Invert the same bilinear interpolation used to place the grip.
function locate(rows: Rows, order: number[], point: Vector2) {
  let best = { s: 0, u: 0, error: Infinity }
  for (let j = order.length - 1; j >= 0; j--) {
    const i = order[j]!
    const [a, b] = rows[i]!, [c, d] = rows[i + 1]!
    let u = .5, v = .5
    for (let k = 0; k < 4; k++) {
      const dx = (b.x - a.x) * (1 - v) + (d.x - c.x) * v
      const dy = (b.y - a.y) * (1 - v) + (d.y - c.y) * v
      const ex = (c.x - a.x) * (1 - u) + (d.x - b.x) * u
      const ey = (c.y - a.y) * (1 - u) + (d.y - b.y) * u
      const det = dx * ey - dy * ex
      if (Math.abs(det) < 1e-6) break
      const x = point.x - a.x - (b.x - a.x) * u - ex * v
      const y = point.y - a.y - (b.y - a.y) * u - ey * v
      u = Math.max(0, Math.min(1, u + (x * ey - y * ex) / det))
      v = Math.max(0, Math.min(1, v + (y * dx - x * dy) / det))
    }
    const error = anchor(rows, i + v, u).distanceTo(point)
    if (error < best.error) best = { s: i + v, u, error }
    if (error < .01) break
  }
  return best
}

function pointer(e: PointerEvent) {
  return new Vector2(e.pageX, e.pageY)
}

const origin = new Vector2()
// Positions in paper widths, or fractions of the page on small screens.
// The last two strips settle across the edges of the earlier ones.
const starters = [
  { text: '', x: -6.85, narrow: -.18, yaw: .38, roll: .2, lift: .15, z: 1.22 },
  { text: '', x: 4.15, narrow: .16, yaw: -.78, roll: -1.4, lift: 1.1, z: -.64 },
  { text: 'Test 2', x: -5.13, narrow: -.25, yaw: -.26, roll: Math.PI + .64, lift: .6, z: 1.25 },
  { text: 'Test 3 final', x: 2.83, narrow: .25, yaw: .18, roll: 0, lift: 0, z: 1 },
  { text: 'test 87 final (final)', x: -2.77, narrow: -.41, yaw: -.23, roll: -.12, lift: 0, z: 1.12 },
  { text: 'DO NOT EAT', x: 4.62, narrow: .42, yaw: .09, roll: 1.07, lift: .65, z: 1.22 },
]
type Tear = { paper: Ribbon, view: TearView, grab: Grab, event?: PointerEvent }
type Starter = { index: number, scale: number }

export function pile(clear: HTMLButtonElement, motion: MediaQueryList, webgl = true) {
  // Clip the rotating targets to the document so their padded corners
  // can never extend the scroll range and move the floor beneath them.
  const layer = document.createElement('div')
  layer.className = 'label-pile'
  document.body.append(layer)
  const gpu = webgl ? gpuPile(layer) : undefined
  const sim = stripWorld()
  const raster = depthBuffer()
  // Software fallback: held paper rotates with its canvas and sits above
  // the pile. Resolve its depth without changing the pile's pick map.
  const heldRaster = depthBuffer()
  const pieces: ReturnType<typeof piece>[] = []
  let depth = 0
  let serial = 0
  let frame = 0
  let clock = 0
  let floor = 0
  let width = 0
  let cancelRefine: (() => void) | undefined

  // Software only: refine once after motion stops. Keep the CSS-pixel depth and
  // picking map intact, and skip unusually large piles to bound memory.
  function refine() {
    cancelRefine = undefined
    if (frame || pieces.some(p => p.canvas.classList.contains('held'))) return
    if (pieces.reduce((sum, p) => sum + p.pixels(), 0) > 1_000_000) return
    const detailRaster = depthBuffer()
    detailRaster.begin(width * 2, Math.ceil(floor) * 2)
    for (const piece of pieces) piece.refine(detailRaster)
  }

  function wake() {
    cancelRefine?.()
    cancelRefine = undefined
    if (!frame) {
      clock = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  function tick(now: number) {
    clock = Math.max(clock, now - 66)
    while (clock < now) {
      if (!motion.matches) sim.world.step(1 / 240)
      clock += 1000 / 240
    }
    let active = false
    if (!gpu && pieces.length) raster.begin(width, Math.ceil(floor))
    for (const p of pieces) if (p.render(now)) active = true
    gpu?.draw()
    frame = active ? requestAnimationFrame(tick) : 0
    if (!gpu && !active && pieces.length) {
      if (typeof requestIdleCallback === 'function') {
        const id = requestIdleCallback(refine)
        cancelRefine = () => cancelIdleCallback(id)
      } else {
        const id = window.setTimeout(refine, 50)
        cancelRefine = () => clearTimeout(id)
      }
    }
  }
  function wakeStack() {
    for (const { body } of pieces) body.wakeUp()
    wake()
  }
  function resize() {
    width = layer.clientWidth
    floor = layer.clientHeight
    sim.resize(width, floor, depth, motion.matches)
    wakeStack()
  }
  function piece(maps: CanvasTexture[], velocity: Vector2, source: Tear | Starter) {
    const tear = 'paper' in source ? source : undefined
    // The transparent target owns CSS clipping, touch-action and capture.
    // Only the software path needs a per-strip drawing buffer.
    const canvas = gpu ? document.createElement('div') : document.createElement('canvas')
    canvas.className = 'torn-label'
    canvas.setAttribute('aria-hidden', 'true')
    layer.append(canvas)
    const ctx = canvas instanceof HTMLCanvasElement ? canvas.getContext('2d')! : undefined
    const event = tear?.event
    const physical = tear?.view.physical
    // Reduced motion skips recoil and goes straight to physical scale.
    let recoil = motion.matches ? undefined : tear?.paper
    recoil?.detach()
    const ink = compact(maps, !!gpu)
    const bands = detail(ink.length)
    const strip = gpu?.add(ink, bands)
    let grip = { s: (tear?.grab.s ?? .5) * bands, u: tear?.grab.u ?? .5 }
    const span = (tear?.paper.size.stockWidth ?? stockWidth) * ('scale' in source ? source.scale : source.view.scale)
    const required = Math.ceil(span * Math.max(5.6, 1 + Math.sqrt(ink.length) * .74))
    if (required > depth) sim.resize(width, floor, depth = required)
    let base: Rows = tear ? projectStrip(ink.length, tear.paper.sample, tear.view.physical) : []
    // The attached view projects into client coordinates. From separation
    // onward the simulation, pointer and depth buffer use page coordinates.
    const offset = new Vector3(scrollX, scrollY, 0)
    let handoff = tear && projectStrip(ink.length, tear.paper.sample, p => tear.view.screen(p).add(offset))
    let rows = base
    let displayed = base
    const body = sim.create(ink.length)
    const orientation = new Quaternion()
    const axis = new Vector3(0, 0, 1)
    const image = ink[0]!.image
    const atlas = ctx && image.getContext('2d')!.getImageData(0, 0, image.width, image.height)
    let buffer: ImageData | undefined
    let cached = false
    let angle = 0
    let w = 0, h = 0
    const begun = performance.now()
    let ticks = 0
    let painted = -1
    let previous = begun
    let held = event?.pointerId
    let hand = event ? pointer(event) : new Vector2()
    // Before the tear the pointer can travel beyond the tensioned stock.
    // Close that gap over the first few frames instead of teleporting.
    const gap = handoff ? anchor(handoff, grip.s, grip.u).sub(hand) : new Vector2()
    const lens = tear?.view.lens
    const duration = lens ? recoveryHz / 8 : 18
    const initial = tear ? centroid(base) : new Vector3()
    const eye = lens && new Vector3(lens.origin.x, -lens.origin.y, lens.origin.z)
      .multiplyScalar(tear!.view.scale).add(initial)
    // Only the software printer uses fixed screen offsets.
    if (handoff) {
      const center = centroid(handoff)
      body.position.set(center.x, center.y, 0)
      if (!lens) handoff.forEach((row, i) => row.forEach((p, j) => {
        p.sub(center).sub(base[i]![j]!).add(initial).setZ(0)
      }))
    }
    let catchup = event && !motion.matches ? 1 : 0
    let last = begun
    let local = new Vector2()
    let radius = 40
    // Two bending components in the paper's frame, plus a slower angular
    // mode around the hand. Pointer travel displaces the free mass; the
    // springs keep moving even when no more pointer events arrive.
    const lag = new Vector3(), speed = new Vector3()
    let springTime = begun
    let dirty = false
    if ('index' in source) {
      // Start with the same relaxed curl and scale as a torn label, turned
      // so its long edge rests on the floor and the ink faces the reader.
      const { index, scale } = source
      const natural = curl(1, 0, false)
      const pose = starters[index]!
      const narrow = width < 17 * span
      const angle = natural(.5).angle + pose.yaw
      const c = Math.cos(angle), s = Math.sin(angle)
      base = projectStrip(1, (t, rail) => {
        const { y, z } = natural(t)
        return new Vector3(y*c - z*s, rail * stockWidth, y*s + z*c).multiplyScalar(scale)
      }, p => p)
      const roll = narrow && index === 2 ? Math.PI : narrow && index === 4 ? -.83 : pose.roll
      body.quaternion.setFromEuler(0, 0, roll)
      const x = narrow ? width * pose.narrow : pose.x * span
      const lift = narrow && index === 4 ? .7 : pose.lift
      const bottom = .5 * Math.abs(Math.cos(roll)) + 1.3 * Math.abs(Math.sin(roll))
      const z = narrow && index === 0 ? -1 : pose.z
      body.position.set(width / 2 + x, floor - span * (bottom + lift) - 3, z * span)
    }
    function advance(now: number) {
      let dt = Math.min(.1, (now - springTime) / 1000)
      springTime = Math.max(now, springTime)
      if (!lag.lengthSq() && !speed.lengthSq()) return
      dirty = true
      while (dt > 0) {
        const h = Math.min(dt, 1 / 120)
        speed.x -= (520 * lag.x + 14 * speed.x) * h
        speed.y -= (520 * lag.y + 14 * speed.y) * h
        speed.z -= (175 * lag.z + 10 * speed.z) * h
        lag.addScaledVector(speed, h)
        dt -= h
      }
      if (motion.matches || (Math.hypot(lag.x, lag.y, 80 * lag.z) < .08 &&
          Math.hypot(speed.x, speed.y, 80 * speed.z) < 1)) {
        lag.setScalar(0)
        speed.setScalar(0)
      }
      if (held !== undefined) angle = lag.z
    }
    if (event) {
      canvas.classList.add('held')
    }

    function place() {
      const offset = local.clone().rotateAround(origin, angle)
      const p = hand.clone().addScaledVector(gap, catchup).sub(offset)
      body.position.set(p.x, p.y, body.position.z)
    }
    function move(e: PointerEvent) {
      if (e.pointerId !== held) return
      const next = pointer(e)
      const now = performance.now()
      advance(now)
      if (!next.equals(hand)) {
        const delta = next.clone().sub(hand)
        const elapsed = Math.max(8, now - last)
        velocity.multiplyScalar(Math.exp(-elapsed / 85))
          .lerp(delta.clone().multiplyScalar(16.67 / elapsed), .55)
        if (!motion.matches) {
          delta.rotateAround(origin, -angle)
          const bend = new Vector2(lag.x, lag.y).addScaledVector(delta, -.38).clampLength(0, radius * .44)
          lag.x = bend.x
          lag.y = bend.y
          const torque = local.cross(delta) / (radius ** 2 + local.lengthSq())
          lag.z = Math.max(-.65, Math.min(.65, lag.z + .65 * torque))
          angle = lag.z
          dirty = true
        }
        last = now
      }
      hand = next
      place()
      wake()
    }
    function drop(e?: PointerEvent) {
      if (e && e.pointerId !== held) return
      if (e?.type === 'pointerup') move(e)
      if (held !== undefined) render(performance.now())
      // While captured the strip is outside the world, so its colliders
      // may still describe an earlier curl. Fit before the first step.
      if (held !== undefined) refit()
      recoil?.release()
      if (held !== undefined && canvas.hasPointerCapture(held)) canvas.releasePointerCapture(held)
      held = undefined
      canvas.classList.remove('held')
      orientation.premultiply(new Quaternion().setFromAxisAngle(axis, angle))
      body.quaternion.set(orientation.x, orientation.y, orientation.z, orientation.w)
      // Stagger launches within the tray; contacts can move them freely.
      body.position.z = ((serial++ % 3) - 1) * depth * .28
      sim.world.addBody(body)
      sim.contain(body, motion.matches)
      // Release events may arrive a frame after the final touch sample.
      velocity.multiplyScalar(Math.exp(-Math.max(0, performance.now() - last - 30) / 100)).clampLength(0, 26)
      const arm = local.clone().rotateAround(origin, angle)
      const spin = Math.max(-.18, Math.min(.18, speed.z / 60 + arm.cross(velocity) * .00015))
      // Bound travel per substep to limit tunnelling through thin panels,
      // especially when a short flick crosses most of a phone screen.
      velocity.add(new Vector2(arm.y, -arm.x).multiplyScalar(spin)).clampLength(0, Math.min(14, span * .18))
      body.velocity.set(60 * velocity.x, 60 * velocity.y, 0)
      // A little yaw as the paper leaves the hand breaks the mirror
      // symmetry of a straight drop, which otherwise balances edge-on.
      const yaw = (serial % 2 ? -1 : 1) * 2.4
      body.angularVelocity.set(-.012 * velocity.y, yaw + .012 * velocity.x, 60 * spin)
      angle = lag.z = speed.z = 0
      dirty = true
      if (motion.matches) body.sleep()
      wake()
    }
    function refit() {
      const inverse = orientation.clone().invert()
      fit(body, rows.map(([a,b]) => [a.clone().applyQuaternion(inverse), b.clone().applyQuaternion(inverse)]), bands)
    }
    function render(now: number) {
      advance(now)
      catchup = Math.min(catchup, Math.max(0, 1 - (now - begun) / 110) ** 2)
      // Freeze only the underlying recoil shape. Drag flex always starts
      // from these rows, so repeated shakes cannot distort the resting curl.
      // Don't skip the first recoil arc when a slow frame straddles a tear.
      previous = Math.max(previous, now - (ticks < 12 ? 25 : 66))
      if (motion.matches) {
        recoil = undefined
        handoff = undefined
      }
      if (recoil) {
        while ((!recoil.settled || ticks < duration) && previous < now) {
          recoil.tick()
          previous += 1000 / recoveryHz
          ticks++
        }
        if (ticks && painted !== ticks) base = projectStrip(ink.length, recoil.sample, physical!)
        if (recoil.settled && held === undefined && ticks >= duration) recoil = undefined
      }
      const changed = painted !== ticks || dirty
      // A sleeping label still participates in the shared depth test.
      // Reuse its projected rails, canvas size and clip path until it wakes.
      const q = body.quaternion
      const rotated = orientation.x !== q.x || orientation.y !== q.y || orientation.z !== q.z || orientation.w !== q.w
      if (strip && !recoil && !changed && !rotated && held === undefined && sleeping(body) &&
          strip.mesh.position.x === body.position.x && strip.mesh.position.y === -body.position.y &&
          strip.mesh.position.z === body.position.z) return false
      if (ctx && cached && !changed && held === undefined && sleeping(body)) {
        const { x, y, z } = body.position
        raster.draw(ctx, Math.round(x)-w, Math.round(y)-h, z, rows, bands, ink, atlas!, buffer!)
      } else if (changed || (held === undefined && (!strip || rotated))) {
        painted = ticks
        dirty = false
        const pivot = centroid(base)
        orientation.set(q.x, q.y, q.z, q.w)
        rows = flexStrip(base, pivot, orientation, grip.s, lag)
        if (changed && held === undefined) refit()
        if (ticks >= duration) handoff = undefined
        const weight = handoff ? (1 - ticks / duration) ** 2 : 0
        const projection = handoff && lens && eye && projectCurl(rows, eye, lens.focal, weight)
        const display = projection?.display ?? (handoff ? rows.map(([a,b], i) => {
          const [da, db] = handoff![i]!
          return [a.clone().addScaledVector(da, weight), b.clone().addScaledVector(db, weight)] as const
        }) : rows)
        displayed = display
        if (held !== undefined) {
          local = anchor(display, grip.s, grip.u)
          place()
        }
        w = h = 0
        for (const [a,b] of display) {
          w = Math.max(w, Math.abs(a.x), Math.abs(b.x))
          h = Math.max(h, Math.abs(a.y), Math.abs(b.y))
        }
        w = Math.ceil(w + 2)
        h = Math.ceil(h + 2)
        radius = Math.max(25, Math.min(90, w * .84))
        const loose = held === undefined && now !== begun
        cached = loose && !handoff && sleeping(body)
        canvas.style.width = (2*w) + 'px'
        canvas.style.height = (2*h) + 'px'
        canvas.style.clipPath = paperClip(display, w, h)
        strip?.update(display, projection?.perspective ?? 0)
        if (ctx) software(ctx, display, loose)
      }
      const { x, y, z } = body.position
      const snap = !strip && held === undefined
      const tx = snap ? Math.round(x) : x, ty = snap ? Math.round(y) : y
      strip?.place(x, y, z, angle, held !== undefined)
      canvas.style.transform = `translate(${tx}px,${ty}px) translate(-50%,-50%) rotate(${angle}rad)`
      return !!(recoil && (!recoil.settled || ticks < duration)) || !!(lag.lengthSq() || speed.lengthSq()) ||
        (!motion.matches && !sleeping(body) && held === undefined)
    }
    function software(ctx: CanvasRenderingContext2D, display: Rows, loose: boolean) {
      const ratio = loose ? 1 : Math.min(2, devicePixelRatio, 900 / Math.max(w,h))
      const pixels = Math.ceil(w * 2 * ratio), lines = Math.ceil(h * 2 * ratio)
      if (ctx.canvas.width !== pixels || ctx.canvas.height !== lines) {
        ctx.canvas.width = pixels
        ctx.canvas.height = lines
      }
      if (!buffer || buffer.width !== pixels || buffer.height !== lines) buffer = ctx.createImageData(pixels, lines)
      if (loose) {
        const { x,y,z } = body.position
        raster.draw(ctx, Math.round(x)-w, Math.round(y)-h, z, display, bands, ink, atlas!, buffer)
      } else {
        heldRaster.begin(pixels, lines)
        const scale = new Vector3(pixels / (2*w), lines / (2*h), 1)
        const scaled = ratio === 1 ? display : display.map(([a,b]) =>
          [a.clone().multiply(scale), b.clone().multiply(scale)] as const)
        heldRaster.draw(ctx, 0, 0, 0, scaled, bands, ink, atlas!, buffer)
      }
    }
    function refine(detailRaster: ReturnType<typeof depthBuffer>) {
      if (!ctx) return
      const { x, y, z } = body.position
      const scale = new Vector3(2, 2, 1)
      const scaled = rows.map(([a,b]) => [a.clone().multiply(scale), b.clone().multiply(scale)] as const)
      ctx.canvas.width = 4 * w
      ctx.canvas.height = 4 * h
      detailRaster.draw(ctx, 2 * (Math.round(x) - w), 2 * (Math.round(y) - h), z,
        scaled, bands, ink, atlas!, ctx.createImageData(ctx.canvas.width, ctx.canvas.height))
      cached = false
    }
    function take(e: PointerEvent, band: number | undefined) {
      if (!e.isPrimary || e.button || held !== undefined) return
      canvas.setPointerCapture(e.pointerId)
      held = e.pointerId
      canvas.classList.add('held')
      sim.world.removeBody(body)
      wakeStack()
      hand = pointer(e)
      const { x, y } = body.position
      local = hand.clone().sub(strip ? new Vector2(x, y) : new Vector2(Math.round(x), Math.round(y)))
      grip = locate(displayed, band === undefined ? displayed.slice(1).map((_, i) => i) : [band], local)
      catchup = 0
      lag.setScalar(0)
      speed.setScalar(0)
      dirty = true
      springTime = performance.now()
      velocity.set(0,0)
      last = performance.now()
    }
    canvas.onpointerdown = e => {
      if (gpu) {
        const hit = gpu.pick(e.pageX, e.pageY)
        const target = hit && pieces.find(p => p.mesh === hit.mesh)
        if (target) target.take(e, hit.band)
        else take(e, undefined)
        return
      }
      const hit = raster.pick(e.pageX, e.pageY)
      const target = pieces.find(p => p.canvas === hit.canvas)
      if (target) target.take(e, hit.band)
      else take(e, undefined)
    }
    canvas.onpointermove = move
    canvas.onpointerup = canvas.onlostpointercapture = canvas.onpointercancel = drop
    function blur() { if (held !== undefined) drop() }
    window.addEventListener('blur', blur)
    render(begun)
    if (!tear) {
      sim.world.addBody(body)
      sim.contain(body, motion.matches)
      if (motion.matches) body.sleep()
    } else if (!event) drop()
    return {
      body, canvas, mesh: strip?.mesh, take, render, refine, move, drop,
      pixels: () => ctx ? ctx.canvas.width * ctx.canvas.height : 0,
      remove() {
        window.removeEventListener('blur', blur)
        sim.world.removeBody(body)
        strip?.remove()
        canvas.remove()
      },
    }
  }
  function empty() {
    cancelRefine?.()
    cancelRefine = undefined
    pieces.splice(0).forEach(p => p.remove())
    gpu?.clear()
    clear.hidden = true
    cancelAnimationFrame(frame)
    frame = 0
    depth = serial = 0
    raster.begin(0, 0)
    heldRaster.begin(0, 0)
  }
  clear.onclick = empty
  const observer = new ResizeObserver(resize)
  observer.observe(layer)
  resize()
  return {
    seed(scale: number, make: (text: string) => CanvasTexture) {
      clear.hidden = false
      resize()
      starters.forEach(({ text }, index) => {
        const map = make(text)
        pieces.push(piece([map], new Vector2(), { index, scale }))
        map.dispose()
      })
      wake()
    },
    refresh() {
      for (const { body } of pieces) {
        sim.tune(body)
      }
      wakeStack()
    },
    add(maps: CanvasTexture[], paper: Ribbon, view: TearView, grab: Grab, velocity: Vector2, event?: PointerEvent) {
      if (pieces.length >= 12) {
        pieces.shift()!.remove()
        wakeStack()
      }
      const p = piece(maps, velocity, { paper, view, grab, event })
      pieces.push(p)
      gpu?.draw()
      clear.hidden = false
      wake()
      return p
    },
    destroy() {
      empty()
      gpu?.destroy()
      clear.onclick = null
      observer.disconnect()
      layer.remove()
    },
  }
}
