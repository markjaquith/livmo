import Matter from 'matter-js'
import { Vector2, Vector3, type CanvasTexture } from 'three'
import { curl, stockWidth, type Grab, type Ribbon } from './paper'
import { settings } from './physics-settings'

const { Bodies, Body, Composite, Engine, Sleeping, Vertices } = Matter
// hull sorts points by x/y; the typings require body metadata it never reads.
const convexHull = Vertices.hull as unknown as (points: Matter.Vector[]) => Matter.Vector[]
export type Project = (point: Vector3) => Vector3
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

// Keep one bounded sheet of ink for re-grabs, never the print-resolution
// textures. Pack the labels in a grid so even long rolls fit in 768² pixels.
function compact(maps: CanvasTexture[]) {
  const columns = Math.min(maps.length, Math.ceil(Math.sqrt(3.2 * maps.length)))
  const width = Math.min(192, Math.floor(768 / columns))
  const height = Math.min(Math.round(width * 3.2), Math.floor(768 / Math.ceil(maps.length / columns)))
  const image = document.createElement('canvas')
  image.width = columns * width
  image.height = Math.ceil(maps.length / columns) * height
  const ctx = image.getContext('2d')!
  return maps.map((map, i) => {
    const x = i % columns * width, y = Math.floor(i / columns) * height
    ctx.drawImage(map.image, x, y, width, height)
    return { image, x, y, width, height }
  })
}

// The collision hull spans empty space inside curls. Use the union of the
// actual bands for input so those gaps pass clicks through to the page.
function paperClip(rows: Rows, w: number, h: number) {
  const point = (p: Vector3) => `${(p.x + w).toFixed(2)} ${(p.y + h).toFixed(2)}`
  let path = ''
  for (let i = 1; i < rows.length; i++) {
    const [a, b] = rows[i - 1]!
    const [c, d] = rows[i]!
    // Wind both faces alike so overlapping turns don't cancel.
    const front = (b.x - a.x) * (c.y - a.y) > (b.y - a.y) * (c.x - a.x)
    path += `M${(front ? [a, b, d, c] : [a, c, d, b]).map(point).join(' ')}Z`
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
  return new Vector2(e.clientX, e.clientY)
}

const origin = new Vector2()
export function pile(clear: HTMLButtonElement, motion: MediaQueryList) {
  const engine = Engine.create({ enableSleeping: true })
  const pieces: ReturnType<typeof piece>[] = []
  let walls: Matter.Body[] = []
  let frame = 0
  let clock = 0
  let floor = 0
  let width = 0

  function wake() {
    if (!frame) {
      clock = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  function tick(now: number) {
    clock = Math.max(clock, now - 66)
    while (clock < now) {
      Engine.update(engine, 1000 / 120)
      clock += 1000 / 120
    }
    let active = false
    for (const p of pieces) if (p.render(now)) active = true
    frame = active ? requestAnimationFrame(tick) : 0
  }
  function contain(body: Matter.Body) {
    const { min, max } = body.bounds
    Body.translate(body, {
      x: Math.max(0, -min.x) + Math.min(0, width - max.x),
      y: Math.min(0, floor - max.y),
    })
  }
  function wakeStack() {
    for (const { body } of pieces) if (!body.isStatic) Sleeping.set(body, false)
    wake()
  }
  function resize() {
    width = document.documentElement.clientWidth
    const viewport = window.visualViewport
    floor = viewport ? viewport.height + viewport.offsetTop : innerHeight
    Composite.remove(engine.world, walls)
    walls = [
      Bodies.rectangle(width / 2, floor + 80, width + 320, 160, { isStatic: true }),
      ...[-80, width + 80].map(x => Bodies.rectangle(x, 0, 160, floor * 4, { isStatic: true })),
    ]
    Composite.add(engine.world, walls)
    for (const { body } of pieces) {
      if (body.isStatic) continue
      contain(body)
    }
    wakeStack()
  }
  function piece(maps: CanvasTexture[], paper: Ribbon, project: Project, grab: Grab,
    velocity: Vector2, event?: PointerEvent) {
    const canvas = document.createElement('canvas')
    canvas.className = 'torn-label'
    canvas.setAttribute('aria-hidden', 'true')
    document.body.append(canvas)
    const ctx = canvas.getContext('2d')!
    let recoil: Ribbon | undefined = paper
    if (!motion.matches) recoil.detach()
    const ink = compact(maps)
    const bands = detail(ink.length)
    let grip = { s: grab.s * bands, u: grab.u }
    let base = projectStrip(ink.length, paper.sample, project)
    let rows = base
    let order: number[] = []
    const hull = convexHull(base.flat())
    const start = Vertices.centre(hull)
    const body = Bodies.fromVertices(start.x, start.y, [hull], {
      restitution: settings.restitution!, friction: .6, frictionAir: settings.airDrag!, sleepThreshold: 34,
    })
    Composite.add(engine.world, body)
    const begun = performance.now()
    let ticks = 0
    let painted = -1
    let previous = begun
    let held = event?.pointerId
    let hand = event ? pointer(event) : new Vector2()
    // Before the tear the pointer can travel beyond the tensioned stock.
    // Close that gap over the first few frames instead of teleporting.
    const gap = anchor(base, grip.s, grip.u).sub(hand)
    let catchup = event && !motion.matches ? 1 : 0
    let last = begun
    let local = new Vector2()
    let outline = hull
    let radius = 40
    // Two bending components in the paper's frame, plus a slower angular
    // mode around the hand. Pointer travel displaces the free mass; the
    // springs keep moving even when no more pointer events arrive.
    const lag = new Vector3(), speed = new Vector3()
    let springTime = begun
    let restAngle = body.angle
    let dirty = false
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
      if (held !== undefined) Body.setAngle(body, restAngle + lag.z)
    }
    if (event) {
      Body.setStatic(body, true)
      canvas.classList.add('held')
    }

    function place() {
      const offset = local.clone().rotateAround(origin, body.angle)
      Body.setPosition(body, hand.clone().addScaledVector(gap, catchup).sub(offset))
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
          delta.rotateAround(origin, -body.angle)
          const bend = new Vector2(lag.x, lag.y).addScaledVector(delta, -.38).clampLength(0, radius * .44)
          lag.x = bend.x
          lag.y = bend.y
          const torque = local.cross(delta) / (radius ** 2 + local.lengthSq())
          lag.z = Math.max(-.65, Math.min(.65, lag.z + .65 * torque))
          Body.setAngle(body, restAngle + lag.z)
          dirty = true
        }
        last = now
      }
      hand = next
      place()
      wake()
    }
    function fit() {
      const angle = body.angle
      const fixed = body.isStatic
      if (fixed) Body.setStatic(body, false)
      Body.setAngle(body, 0)
      Body.setVertices(body, outline)
      Body.setAngle(body, angle)
      if (fixed) Body.setStatic(body, true)
    }
    function drop(e?: PointerEvent) {
      if (e && e.pointerId !== held) return
      if (e?.type === 'pointerup') move(e)
      if (held !== undefined) render(performance.now())
      recoil?.release()
      if (held !== undefined && canvas.hasPointerCapture(held)) canvas.releasePointerCapture(held)
      held = undefined
      canvas.classList.remove('held')
      Body.setStatic(body, false)
      fit()
      Sleeping.set(body, false)
      contain(body)
      velocity.multiplyScalar(Math.exp(-(performance.now() - last) / 85)).clampLength(0, 26)
      const arm = local.clone().rotateAround(origin, body.angle)
      const spin = Math.max(-.18, Math.min(.18, speed.z / 60 + arm.cross(velocity) * .00015))
      Body.setVelocity(body, velocity.clone().add(new Vector2(arm.y, -arm.x).multiplyScalar(spin)).clampLength(0, 30))
      Body.setAngularVelocity(body, spin)
      lag.z = speed.z = 0
      if (motion.matches) {
        Body.translate(body, { x: 0, y: floor - body.bounds.max.y })
        Body.setVelocity(body, origin)
        Body.setAngularVelocity(body, 0)
      }
      wake()
    }
    function render(now: number) {
      advance(now)
      catchup = Math.min(catchup, Math.max(0, 1 - (now - begun) / 110) ** 2)
      // Freeze only the underlying recoil shape. Drag flex always starts
      // from these rows, so repeated shakes cannot distort the resting curl.
      // Don't skip the first recoil arc when a slow frame straddles a tear.
      previous = Math.max(previous, now - (ticks < 12 ? 25 : 66))
      if (recoil && motion.matches) {
        // Skip solving 168 invisible frames in a single input handler.
        const natural = curl(ink.length, 0, false)
        base = projectStrip(ink.length, (s, side) => {
          const { y, z } = natural(s)
          return new Vector3(side * stockWidth, y, z)
        }, project)
        ticks = 168
      } else if (recoil) {
        while (ticks < 168 && previous < now) {
          recoil.tick()
          previous += 1000 / 120
          ticks++
        }
        if (ticks && painted !== ticks) base = projectStrip(ink.length, recoil.sample, project)
      }
      if (ticks === 168) recoil = undefined
      if (painted !== ticks || dirty) {
        painted = ticks
        dirty = false
        rows = base.map(([a, b], i) => {
          // A clamped slope at the grip, with compliance growing toward
          // either end and saturating for distant turns of a long roll.
          const t = (i - grip.s) / bands
          const weight = t * t / (.28 + t * t)
          const shift = (p: Vector3) => new Vector3(p.x + weight * lag.x, p.y + weight * lag.y, p.z)
          return [shift(a), shift(b)] as const
        })
        const points = rows.flat()
        outline = convexHull(points)
        const pivot = Vertices.centre(outline)
        for (const p of points) { p.x -= pivot.x; p.y -= pivot.y }
        fit()
        if (!body.isStatic) Sleeping.set(body, false)
        if (held !== undefined) {
          local = anchor(rows, grip.s, grip.u)
          place()
        }
        const w = Math.ceil(points.reduce((max, p) => Math.max(max, Math.abs(p.x)), 0) + 2)
        const h = Math.ceil(points.reduce((max, p) => Math.max(max, Math.abs(p.y)), 0) + 2)
        radius = Math.max(25, Math.min(90, w * .84))
        const ratio = Math.min(2, devicePixelRatio, 900 / Math.max(w,h))
        const pixels = Math.ceil(w * 2 * ratio), lines = Math.ceil(h * 2 * ratio)
        if (canvas.width !== pixels || canvas.height !== lines) {
          canvas.width = pixels
          canvas.height = lines
        } else {
          ctx.resetTransform()
          ctx.clearRect(0, 0, pixels, lines)
        }
        canvas.style.width = `${2*w}px`
        canvas.style.height = `${2*h}px`
        ctx.setTransform(ratio, 0, 0, ratio, w*ratio, h*ratio)
        order = paint(ctx, ink, rows)
        canvas.style.clipPath = paperClip(rows, w, h)
      }
      const { x, y } = body.position
      canvas.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) rotate(${body.angle}rad)`
      return ticks < 168 || !!(lag.lengthSq() || speed.lengthSq()) || (!body.isSleeping && !body.isStatic)
    }
    canvas.onpointerdown = e => {
      if (!e.isPrimary || e.button || held !== undefined) return
      canvas.setPointerCapture(e.pointerId)
      held = e.pointerId
      canvas.classList.add('held')
      Body.setStatic(body, true)
      wakeStack()
      hand = pointer(e)
      local = hand.clone().sub(new Vector2(body.position.x, body.position.y)).rotateAround(origin, -body.angle)
      grip = locate(rows, order, local)
      catchup = 0
      restAngle = body.angle
      lag.setScalar(0)
      speed.setScalar(0)
      dirty = true
      springTime = performance.now()
      velocity.set(0,0)
      last = performance.now()
    }
    canvas.onpointermove = move
    canvas.onpointerup = canvas.onlostpointercapture = canvas.onpointercancel = drop
    function blur() { if (held !== undefined) drop() }
    window.addEventListener('blur', blur)
    render(begun)
    if (!event) drop()
    return { body, render, move, drop, remove() {
      window.removeEventListener('blur', blur)
      Composite.remove(engine.world, body)
      canvas.remove()
    } }
  }
  function empty() {
    pieces.splice(0).forEach(p => p.remove())
    clear.hidden = true
    cancelAnimationFrame(frame)
    frame = 0
    Engine.clear(engine)
  }
  clear.onclick = empty
  window.addEventListener('resize', resize)
  window.visualViewport?.addEventListener('resize', resize)
  resize()
  return {
    refresh() {
      for (const { body } of pieces) {
        body.restitution = settings.restitution!
        body.frictionAir = settings.airDrag!
      }
      wakeStack()
    },
    add(maps: CanvasTexture[], paper: Ribbon, project: Project, grab: Grab, velocity: Vector2, event?: PointerEvent) {
      if (pieces.length >= 12) {
        pieces.shift()!.remove()
        wakeStack()
      }
      const p = piece(maps, paper, project, grab, velocity, event)
      pieces.push(p)
      clear.hidden = false
      wake()
      return p
    },
    destroy() {
      empty()
      clear.onclick = null
      window.removeEventListener('resize', resize)
      window.visualViewport?.removeEventListener('resize', resize)
    },
  }
}
