import Matter from 'matter-js'
import { Vector2, Vector3, type CanvasTexture } from 'three'
import type { Grab, Ribbon } from './paper'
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
export function paint(ctx: CanvasRenderingContext2D, maps: CanvasTexture[], rows: Rows, travel = 1) {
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
    const image = maps[label]?.image
    if (!image || !area) continue
    ctx.save()
    ctx.transform(x, y, dx, dy, (c.x + d.x - x) / 2, (c.y + d.y - y) / 2)
    const overlap = .55 / Math.max(.5, Math.hypot(dx, dy))
    ctx.fillStyle = '#dad6cb'
    ctx.fillRect(0, -overlap, 1, 1 + 2 * overlap)
    if (area > 0) {
      ctx.drawImage(image, 0, (label + 1 - end) * image.height, image.width, image.height / bands,
        0, -overlap, 1, 1 + 2 * overlap)
    }
    const normal = Math.abs(area) / (Math.hypot(x, y) * Math.hypot(dx, dy))
    ctx.fillStyle = `rgba(55,41,23,${.24 * (1 - normal)})`
    ctx.fillRect(0, 0, 1, 1)
    ctx.restore()
  }
  return order
}

function anchor(rows: Rows, grab: Grab, length: number) {
  const s = grab.s * detail(length)
  const i = Math.min(Math.floor(s), rows.length - 2)
  const at = (j: number) => rows[j]![0].clone().lerp(rows[j]![1], grab.u)
  const p = at(i).lerp(at(i + 1), s - i)
  return new Vector2(p.x, p.y)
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
    paper.detach()
    const shape = () => projectStrip(maps.length, paper.sample, project)
    const hull = convexHull(shape().flat())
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
    let last = begun
    let local = new Vector2()
    let outline = hull
    let curlAnchor = true
    if (event) {
      Body.setStatic(body, true)
      canvas.classList.add('held')
    }

    function place() {
      const offset = local.clone().rotateAround(origin, body.angle)
      Body.setPosition(body, hand.clone().sub(offset))
    }
    function move(e: PointerEvent) {
      if (e.pointerId !== held) return
      const next = pointer(e)
      const now = performance.now()
      if (!next.equals(hand)) {
        velocity.lerp(next.clone().sub(hand).multiplyScalar(16.67 / Math.max(8, now - last)), .55)
        last = now
      }
      hand = next
      place()
      wake()
    }
    function fit() {
      const angle = body.angle
      Body.setAngle(body, 0)
      Body.setVertices(body, outline)
      Body.setAngle(body, angle)
    }
    function drop(e?: PointerEvent) {
      if (e && e.pointerId !== held) return
      paper.release()
      if (held !== undefined && canvas.hasPointerCapture(held)) canvas.releasePointerCapture(held)
      held = undefined
      canvas.classList.remove('held')
      Body.setStatic(body, false)
      fit()
      Sleeping.set(body, false)
      contain(body)
      velocity.multiplyScalar(Math.exp(-(performance.now() - last) / 85)).clampLength(0, 26)
      Body.setVelocity(body, velocity)
      Body.setAngularVelocity(body, Math.max(-.15, Math.min(.15, local.cross(velocity) * .00023 + .038)))
      if (motion.matches) {
        Body.translate(body, { x: 0, y: floor - body.bounds.max.y })
        Body.setVelocity(body, origin)
        Body.setAngularVelocity(body, 0)
      }
      wake()
    }
    function render(now: number) {
      // Continue the same two-rail simulation until the bending modes
      // have damped out. Cache just the final curled artwork after that.
      previous = Math.max(previous, now - 66)
      while (ticks < 168 && (motion.matches || previous < now)) {
        paper.tick()
        previous += 1000 / 120
        ticks++
      }
      if (painted !== ticks) {
        painted = ticks
        const rows = shape()
        const points = rows.flat()
        outline = convexHull(points)
        const pivot = Vertices.centre(outline)
        for (const p of points) { p.x -= pivot.x; p.y -= pivot.y }
        if (!body.isStatic) {
          fit()
          Sleeping.set(body, false)
        }
        if (curlAnchor && held !== undefined) {
          local = anchor(rows, grab, maps.length)
          place()
        }
        const w = Math.ceil(points.reduce((max, p) => Math.max(max, Math.abs(p.x)), 0) + 2)
        const h = Math.ceil(points.reduce((max, p) => Math.max(max, Math.abs(p.y)), 0) + 2)
        const ratio = Math.min(2, devicePixelRatio, 900 / Math.max(w,h))
        canvas.width = Math.ceil(w * 2 * ratio)
        canvas.height = Math.ceil(h * 2 * ratio)
        canvas.style.width = `${2*w}px`
        canvas.style.height = `${2*h}px`
        ctx.setTransform(ratio, 0, 0, ratio, w*ratio, h*ratio)
        paint(ctx, maps, rows)
        canvas.style.clipPath = paperClip(rows, w, h)
        if (ticks === 168) maps.length = 0
      }
      const { x, y } = body.position
      canvas.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) rotate(${body.angle}rad)`
      return ticks < 168 || (!body.isSleeping && !body.isStatic)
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
      curlAnchor = false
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
