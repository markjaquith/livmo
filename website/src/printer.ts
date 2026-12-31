import * as T from 'three'
import { build450 } from './model-450'
import { build450Turbo } from './model-450-turbo'
import { modelMotion, shapes, shellMorph, type Model, type Shape } from './model-morph'
import { cycle, printerSound, startup } from './sound'
import { curl, extend, fasciaAngle, fasciaOrigin, guideInset, outlet, paperLeft, ribbon,
  recoveryHz, paperSize, type Grab, type Ribbon } from './paper'
import { detail, paint, pile, projectStrip, tearView, type TearView } from './pile'

const builders = { twin: buildTwin, '450': build450, turbo: build450Turbo }

type Ink = CanvasRenderingContext2D

function artwork(width: number, height: number, draw: (c: Ink) => void) {
  const sheet = document.createElement('canvas')
  sheet.width = width
  sheet.height = height
  draw(sheet.getContext('2d')!)
  const texture = new T.CanvasTexture(sheet)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

function lettering(c: Ink, text: string, y: number, size: number, width: number, color: string) {
  c.fillStyle = color
  c.font = `italic 900 ${size}px Arial, sans-serif`
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillText(text, c.canvas.width / 2, y, width)
}

// Original 450 Turbo wordmark, in its 578 × 192 artwork coordinates.
function wordmark(c: Ink) {
  c.save()
  c.transform(1, 0, -.17, 1, 16, 0)
  c.fillStyle = c.strokeStyle = '#5ca5e1'
  c.font = 'italic bold 151px Arial, sans-serif'
  c.textBaseline = 'middle'
  c.textAlign = 'left'
  c.translate(24, 96)
  c.scale((578 - 48) / c.measureText('DYMO').width, 1)
  c.fillText('DYMO', 0, 0)
  c.lineWidth = 9
  c.strokeText('DYMO', 0, 0)
  c.restore()
}

function label(c: Ink, text: string, image?: CanvasImageSource) {
  const { width, height } = c.canvas
  c.clearRect(0, 0, width, height)
  c.fillStyle = '#dedbd3'
  c.fillRect(0, 0, width, height)
  c.fillStyle = 'white'
  c.beginPath()
  c.roundRect(9, 16, width - 18, height - 32, 20)
  c.fill()
  if (image) {
    // The editor raster is a clockwise portrait page. The spool feeds
    // the opposite edge first. Keep the stock backing and rounded corners.
    c.clip()
    c.translate(width, height)
    c.rotate(Math.PI)
    c.drawImage(image, 0, 0, width, height)
    return
  }
  c.fillStyle = '#13151a'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const chars = Array.from(text)
  const rows = Math.min(5, Math.ceil(chars.length / 16) || 1)
  const lines: string[] = []
  for (let i = rows; i > 0; i--) {
    let length = Math.ceil(chars.length / i)
    if (i > 1) {
      for (let distance = 0; distance <= 5; distance++) {
        const space = [length - distance, length + distance].find(n => chars[n] === ' ')
        if (space !== undefined) {
          length = space + 1
          break
        }
      }
    }
    lines.push(chars.splice(0, length).join('').trim())
  }
  c.translate(width / 2, height * .56)
  c.rotate(-Math.PI / 2)
  const line = Math.min(146, (width - 38) / rows)
  c.font = `bold ${line * .82}px Arial, sans-serif`
  lines.forEach((row, i) => {
    c.fillText(row, 0, (i - (rows - 1) / 2) * line, height * .64)
  })
}

type Roll = 'left' | 'right'
type Pick = Grab & { roll: Roll }
type Feed = { roll: Roll, maps: T.CanvasTexture[], travel: number, paper?: Ribbon, moving?: boolean }
type Strip = (feeds: Feed[]) => void

export type IntroPull = {
  follow: (x: number, y: number, approach: number) => void
  release: () => void
  signal: AbortSignal
}

function spool(canvas: HTMLCanvasElement, foreground: HTMLCanvasElement, render: Strip, describe: (feeds: Feed[]) => void,
  tear: HTMLButtonElement, clear: HTMLButtonElement, hit: (e: PointerEvent) => Pick | undefined,
  projection: (roll: Roll) => TearView, selected: () => Model, seed: boolean, rotate?: (dx: number) => void) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const pileup = pile(clear, motion, !!rotate)
  const scale = tearView(canvas.getBoundingClientRect().width, p => p).scale
  if (seed) pileup.seed(scale, text => artwork(329, 1050, ink => label(ink, text)))
  // Single-feed housings share the original right-hand strip. Park the
  // left strip when switching away from the Twin without losing its ink.
  const rolls: Record<Roll, T.CanvasTexture[]> = { right: [], left: [] }
  const resting: Partial<Record<Roll, Ribbon>> = {}
  let physicsFrame = 0, physicsTime = 0
  let travel = 1
  let active: Roll = 'right'
  const visible = (): Roll[] => selected() === 'twin' ? ['left', 'right'] : ['right']
  const loaded = () => visible().filter(roll => rolls[roll].length)
  function draw(progress = 1, current?: Ribbon) {
    travel = progress
    render(loaded().map(roll => roll === active
      ? { roll, maps: rolls[roll], travel, paper: current ?? resting[roll], moving: !!current }
      : { roll, maps: rolls[roll], travel: 1, paper: resting[roll] }))
  }
  function wake() {
    if (physicsFrame || motion.matches) return
    physicsTime = performance.now()
    physicsFrame = requestAnimationFrame(simulate)
  }
  function simulate(now: number) {
    physicsFrame = 0
    if (motion.matches) return
    physicsTime = Math.max(now - 66, physicsTime)
    const free = loaded().flatMap(roll => {
      const strip = resting[roll]
      return strip && !strip.settled && !(roll === active && batch?.started) ? [strip] : []
    })
    if (!free.length) return
    while (physicsTime < now) {
      for (const strip of free) strip.tick()
      physicsTime += 1000 / recoveryHz
    }
    draw(travel, paper)
    physicsFrame = requestAnimationFrame(simulate)
  }
  function describeStock() {
    describe(loaded().map(roll => ({ roll, maps: rolls[roll], travel: 1 })))
  }
  type Batch = { text: string, image?: CanvasImageSource, size: Ribbon['size'], copies: number, started: number, onRemaining?: (n: number) => void }
  let batch: Batch | undefined
  let frame = 0
  let epoch = 0
  const sound = printerSound(time => { epoch = time })
  function insert({ text, image, size }: Batch) {
    const maps = rolls[active]
    resting[active] = extend(maps.length + 1, resting[active], size)
    travel = 0
    const map = artwork(size.pageWidth, size.pageHeight, ink => label(ink, text, image))
    map.userData.text = text
    map.anisotropy = 4
    maps.unshift(map)
    // Older turns occupy fewer pixels. Retain every label and its text,
    // reducing the raster only as it moves deeper into the roll.
    for (const age of [8, 24, 64]) {
      const old = maps[age]
      if (!old) continue
      const { width, height } = old.image
      const smaller = artwork(Math.ceil(width / 2), Math.ceil(height / 2), c =>
        c.drawImage(old.image, 0, 0, c.canvas.width, c.canvas.height))
      smaller.userData.text = old.userData.text
      old.dispose()
      maps[age] = smaller
    }
    describeStock()
  }
  function advanceStock(progress: number) {
    const strip = resting[active]
    if (!strip) return
    const ticks = Math.ceil(cycle * recoveryHz)
    const end = Math.floor(progress * ticks)
    for (let i = Math.round(travel * ticks) + 1; i <= end; i++) {
      strip.feed(1 - i / ticks)
      strip.tick()
    }
    travel = end / ticks
    if (progress === 1) wake()
  }
  function advance() {
    if (!batch) return
    const elapsed = performance.now() / 1000 - epoch - startup
    // Use one clock for the entire strip, including frames crossing a seam.
    while (batch.started < batch.copies && elapsed >= batch.started * cycle) {
      if (batch.started) advanceStock(1)
      insert(batch)
      batch.onRemaining?.(batch.copies - batch.started)
      batch.started++
    }
    if (batch.started && travel < 1) {
      const progress = motion.matches ? 1 : Math.min(1, elapsed / cycle - (batch.started - 1))
      advanceStock(progress)
      draw(travel)
    }
    if (elapsed < batch.copies * cycle) frame = requestAnimationFrame(advance)
    else {
      batch = undefined
      frame = 0
      tear.disabled = !loaded().length
      refreshCursor()
      canvas.dispatchEvent(new Event('livmo:printed', { bubbles: true }))
    }
  }
  let paper: Ribbon | undefined
  let grab: Grab | undefined
  let pointer: number | undefined
  let lastX = 0
  let animation = 0
  let clock = 0
  let loose: ReturnType<typeof pileup.add> | undefined
  let automatic = false
  let unloaded: (() => void) | undefined
  let intro: IntroPull | undefined
  let pullTime = 0
  let lastPull = 0
  let previousGrip: T.Vector3 | undefined
  let lastY = 0
  let lastTime = 0
  const velocity = new T.Vector2()
  function stop() {
    cancelAnimationFrame(animation)
    animation = 0
    if (paper && rolls[active].length) resting[active] = paper
    paper = grab = undefined
    automatic = false
    draw()
    tear.disabled = !loaded().length
  }
  function animate(now: number) {
    if (!paper) return
    if (!grab && (motion.matches || paper.settled)) {
      stop()
      return
    }
    clock = Math.max(clock, now - 66)
    const elapsed = now - lastPull
    if (automatic) {
      // Test for separation before advancing any substeps. The last pose
      // shown on screen is also the first pose of the loose strip.
      // Don't skip the pull on a slow GPU or after a suspended tab.
      pullTime += T.MathUtils.clamp(elapsed, 0, 34)
      lastPull = now
      const t = T.MathUtils.smoothstep(pullTime, 0, intro ? 720 : 470)
      if (paper.move(new T.Vector3(-70, -106, 54).multiplyScalar(t))) {
        rip()
        return
      }
    }
    while (clock < now) {
      paper.tick()
      clock += 1000 / (grab ? 120 : recoveryHz)
    }
    draw(1, paper)
    if (automatic && grab) {
      // Launch the button-torn label along the visible pull, in Matter's
      // pixels per 60 Hz step, even with a rotated or zoomed-out camera.
      const point = projection(active).screen(paper.sample(grab.s, 0).lerp(paper.sample(grab.s, 1), grab.u))
      if (previousGrip && elapsed > 0) {
        velocity.lerp(new T.Vector2(point.x - previousGrip.x, point.y - previousGrip.y)
          .multiplyScalar(16.67 / elapsed), .55).clampLength(0, 14)
      }
      previousGrip = point
      intro?.follow(point.x, point.y, T.MathUtils.smoothstep(pullTime, -520, 0))
    }
    animation = requestAnimationFrame(animate)
  }
  function rip(event?: PointerEvent) {
    if (!grab || !paper) return
    if (!intro) sound.tear()
    const all = automatic
    const maps = rolls[active]
    const part = pileup.add(maps, paper, projection(active), grab, velocity.clone(), event)
    if (event) loose = part
    maps.splice(0).forEach(map => map.dispose())
    describeStock()
    stop()
    const cursor = intro
    intro = undefined
    cursor?.release()
    canvas.dispatchEvent(new Event('livmo:tear', { bubbles: true }))
    if (unloaded) {
      unloaded()
      unloaded = undefined
    } else if (all && loaded().length) tearNext()
  }
  function tearNext() {
    const roll = loaded()[0]
    if (!roll) {
      intro?.release()
      intro = undefined
      return
    }
    automatic = true
    refreshCursor()
    begin({ roll, s: .66, u: .2, move: () => new T.Vector3() })
    if (motion.matches) rip()
  }
  function begin(pick: Pick) {
    if (!intro) sound.unlock()
    grab = pick
    tear.disabled = !intro
    if (paper) resting[active] = paper
    active = pick.roll
    const length = rolls[active].length
    const previous = resting[active]
    paper = ribbon(length, curl(length, 0, true, previous?.size), pick, previous?.sample, previous?.settled ? undefined : previous?.velocityAt)
    delete resting[active]
    // Hold the resting ribbon until the fingertip reaches its grip.
    pullTime = intro ? -520 : 0
    previousGrip = undefined
    velocity.set(0, 0)
    lastPull = clock = performance.now()
    if (!animation) animation = requestAnimationFrame(animate)
  }
  function finish() {
    if (pointer === undefined) return
    const id = pointer
    pointer = undefined
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    resetCursor()
    loose?.drop()
    loose = undefined
    if (!grab || intro) return
    grab = undefined
    paper?.release()
    tear.disabled = false
    if (motion.matches) stop()
  }
  canvas.style.touchAction = 'pinch-zoom'
  const idleCursor = rotate ? 'ew-resize' : 'auto'
  canvas.style.cursor = idleCursor
  function stockAt(e: PointerEvent, target: Element) {
    if (frame || (automatic && !intro) || !loaded().length || canvas.closest('[inert]')) return
    if (target !== canvas) {
      if (target.closest('.torn-label, .handset, #clear-pile, .model-tabs')) return
      const box = foreground.getBoundingClientRect()
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) return
    }
    return hit(e)
  }
  // Overflow paper is painted on a pointer-transparent layer. Change only
  // the cursor of the element beneath the actual paper, never its hit area.
  let hovered: HTMLElement | SVGElement | undefined
  let previousCursor = ''
  let mouse: PointerEvent | undefined
  function resetCursor() {
    if (hovered) hovered.style.cursor = previousCursor
    hovered = undefined
    canvas.style.cursor = idleCursor
  }
  function hover(e: PointerEvent) {
    if (e.pointerType !== 'mouse' || pointer !== undefined) return
    mouse = e
    refreshCursor()
  }
  function refreshCursor() {
    if (!mouse || pointer !== undefined) return
    const target = document.elementFromPoint(mouse.clientX, mouse.clientY)
    if (!(target instanceof HTMLElement || target instanceof SVGElement) || !stockAt(mouse, target)) {
      resetCursor()
      return
    }
    if (target === hovered) return
    resetCursor()
    hovered = target
    previousCursor = target.style.cursor
    target.style.cursor = 'grab'
  }
  function leave(e: PointerEvent) {
    if (e.pointerType !== 'mouse') return
    mouse = undefined
    if (pointer === undefined) resetCursor()
  }
  function press(e: PointerEvent) {
    if (canvas.closest('[inert]')) return
    if (!e.isPrimary || e.button !== 0 || pointer !== undefined || (automatic && !intro) || !(e.target instanceof Element)) return
    const onStage = e.target === canvas
    const pick = stockAt(e, e.target)
    if (!pick && (!onStage || !rotate)) return
    // Visible stock can cover another control. Only intercept its real
    // surface; the transparent foreground itself never takes input.
    if (!onStage) {
      e.preventDefault()
      e.stopPropagation()
    }
    if (pick) canvas.dispatchEvent(new Event('livmo:manual-pull', { bubbles: true }))
    canvas.setPointerCapture(e.pointerId)
    pointer = e.pointerId
    lastX = e.clientX
    lastY = e.clientY
    lastTime = e.timeStamp
    velocity.set(0, 0)
    resetCursor()
    if (pick) {
      canvas.style.cursor = 'grabbing'
      begin(pick)
    }
  }
  window.addEventListener('pointerdown', press, true)
  window.addEventListener('pointermove', hover, true)
  window.addEventListener('pointerover', hover, true)
  window.addEventListener('pointerout', leave, true)
  // Touch-action is chosen from the original hit element before capture.
  // A control underneath the paper may otherwise start scrolling the page.
  function preventPan(e: TouchEvent) {
    if (e.target instanceof Element && e.target.closest('.handset')) return
    if (grab && pointer !== undefined && e.cancelable) e.preventDefault()
  }
  window.addEventListener('touchstart', preventPan, { capture: true, passive: false })
  function move(e: PointerEvent) {
    if (pointer !== e.pointerId) return
    if (loose) loose.move(e)
    else if (grab && paper && !intro) {
      velocity.lerp(new T.Vector2(e.clientX - lastX, e.clientY - lastY)
        .multiplyScalar(16.67 / Math.max(8, e.timeStamp - lastTime)), .55)
      if (paper.move(grab.move(e))) rip(e)
    } else rotate?.(e.clientX - lastX)
    lastX = e.clientX
    lastY = e.clientY
    lastTime = e.timeStamp
  }
  canvas.onpointermove = move
  canvas.onpointerup = e => {
    if (e.pointerId !== pointer) return
    move(e)
    finish()
    hover(e)
  }
  canvas.onpointercancel = canvas.onlostpointercapture = e => {
    if (e.pointerId === pointer) finish()
  }
  window.addEventListener('blur', finish)
  function tune() {
    pileup.refresh()
    if (!frame && !grab) {
      for (const roll of loaded()) resting[roll]?.wake()
      wake()
    }
  }
  if (import.meta.env.DEV && seed) {
    window.addEventListener('livmo:physics-change', tune)
  }
  tear.disabled = true
  describeStock()
  draw()
  return {
    refreshCursor,
    turn(delta: number, center: (roll: Roll) => number) {
      if (motion.matches) return
      for (const roll of loaded()) {
        if (roll === active && paper) paper.turn(delta, center(roll))
        else {
          resting[roll]?.turn(delta, center(roll))
          wake()
        }
      }
    },
    get pulling() { return !!grab },
    beforeSwitch() {
      // The greeting travels with the shared right outlet. Keep its
      // simulation and cursor running through an interrupted morph.
      if (intro) return
      while (automatic) rip()
      if (paper) {
        finish()
        stop()
      }
    },
    refreshModel() {
      tear.disabled = !!frame || !loaded().length
      describeStock()
      draw(travel, paper)
      wake()
    },
    async unload(roll: Roll) {
      if (frame || grab || unloaded) throw new Error('Finish feeding or tearing the paper first.')
      if (!rolls[roll].length) return
      if (paper) stop()
      // Use the ordinary animated tear, but leave the other outlet alone.
      await new Promise<void>(resolve => {
        unloaded = resolve
        automatic = true
        refreshCursor()
        begin({ roll, s: .66, u: .2, move: () => new T.Vector3() })
        if (motion.matches) rip()
      })
    },
    print(text: string, roll: Roll = 'right', silent = false, image?: CanvasImageSource, copies = 1, onRemaining?: (n: number) => void, stockId?: string) {
      if (frame || unloaded) return false
      const size = paperSize(stockId)
      const destination = selected() === 'twin' ? roll : 'right'
      const previous = destination === active && paper ? paper : resting[destination]
      if (previous && previous.size.id !== size.id) return false
      frame = requestAnimationFrame(advance)
      refreshCursor()
      while (automatic) rip()
      if (paper) {
        finish()
        stop()
      }
      active = destination
      wake()
      epoch = performance.now() / 1000
      tear.disabled = true
      batch = { text, image, size, copies, started: 0, onRemaining }
      if (!silent) sound.print(epoch, copies)
      return true
    },
    stopAfterCurrent() {
      if (!batch) return
      batch.copies = Math.max(1, batch.started)
      batch.onRemaining?.(1)
      sound.stopAfter(batch.copies)
    },
    toggle: sound.toggle,
    introPull(cursor: IntroPull) {
      intro = cursor
      cursor.signal.addEventListener('abort', () => {
        if (intro !== cursor) return
        intro = undefined
        paper?.release()
        stop()
      }, { once: true })
      tearNext()
    },
    tear() {
      if (tear.disabled || frame || !loaded().length) return
      finish()
      tearNext()
    },
    destroy() {
      unloaded?.()
      unloaded = undefined
      cancelAnimationFrame(physicsFrame)
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointermove', hover, true)
      window.removeEventListener('pointerover', hover, true)
      window.removeEventListener('pointerout', leave, true)
      resetCursor()
      window.removeEventListener('touchstart', preventPan, true)
      window.removeEventListener('blur', finish)
      if (import.meta.env.DEV) window.removeEventListener('livmo:physics-change', tune)
      finish()
      pileup.destroy()
      cancelAnimationFrame(animation)
      sound.destroy()
      cancelAnimationFrame(frame)
      Object.values(rolls).flat().forEach(map => map.dispose())
    },
  }
}

// Vertical overflow in stage heights. A turn can swing the very same
// strip far past its original projection, even while it's still feeding.
class PaperBounds {
  above = 0
  below = 0
  include(y: number) {
    this.above = Math.max(this.above, -y)
    this.below = Math.max(this.below, y - 1)
  }
}
type Align = (bounds: PaperBounds, moving: boolean) => { left: number, top: number, width: number, height: number }

function fallback(canvas: HTMLCanvasElement, foreground: HTMLCanvasElement, align: Align, shape: () => Shape) {
  const c = canvas.getContext('2d')!
  const ink = foreground.getContext('2d')!
  canvas.width = 1000
  canvas.height = 800
  const scale = 4.8
  const strips = new Map<Roll, {
    rows: ReturnType<typeof projectStrip>, order: number[], bands: number, tilt: number, origin: number
  }>()
  const project = (p: T.Vector3, tilt: number, origin: number) =>
    new T.Vector3(origin + scale * (p.x + p.z * tilt), 442 - scale * p.y, p.z * scale)
  const projection = (roll: Roll) => {
    const box = canvas.getBoundingClientRect()
    const { tilt, origin } = strips.get(roll)!
    return tearView(box.width, p => project(p, tilt, origin).multiplyScalar(box.width / 1000)
      .add(new T.Vector3(box.left, box.top, 0)))
  }
  function hit(e: PointerEvent): Pick | undefined {
    for (const roll of ['right', 'left'] as const) {
      const strip = strips.get(roll)
      if (!strip) continue
      const picked = hitStrip(e, strip.rows, strip.bands, strip.order)
      if (picked) return { ...picked, roll }
    }
  }
  function hitStrip(e: PointerEvent, rows: ReturnType<typeof projectStrip>, bands: number, order: number[]): Grab | undefined {
    const box = canvas.getBoundingClientRect()
    const k = 1000 / box.width
    const mm = k / scale
    const pos = new T.Vector2((e.clientX - box.left) * k, (e.clientY - box.top) * k)
    for (const i of order) {
      const [a, b] = rows[i]!
      const [c] = rows[i + 1]!
      const x = new T.Vector2(b.x - a.x, b.y - a.y)
      const y = new T.Vector2(c.x - a.x, c.y - a.y)
      const delta = pos.clone().sub(new T.Vector2(a.x, a.y))
      const u = delta.cross(y) / x.cross(y)
      const v = x.cross(delta) / x.cross(y)
      if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) continue
      return { s: (i + v) / bands, u, move: ev =>
        new T.Vector3(ev.clientX - e.clientX, e.clientY - ev.clientY, 0).multiplyScalar(mm) }
    }
  }
  const draw: Strip = feeds => {
    c.clearRect(0, 0, 1000, 800)
    function panel(x: number, y: number, w: number, h: number, r: number, ...colors: string[]) {
      const g = c.createLinearGradient(0, y, 0, y + h)
      colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
      c.fillStyle = g
      c.beginPath()
      c.roundRect(x, y, w, h, r)
      c.fill()
    }
    const { wide, tall, split, name } = shape()
    const opening = Math.max(0, split)
    const inset = 205 * (1 - wide)
    c.shadowBlur = 42
    c.shadowColor = '#28190966'
    panel(110 + inset, 639, 780 - 2 * inset, 34, 17, '#30291f', '#30291f')
    c.shadowBlur = 0
    panel(58 + inset, 116 - 48*tall, 884 - 2 * inset, 550 + 48*tall, 100, '#0e1013', '#55565a', '#141519')
    panel(81 + inset, 132 - 48*tall, 838 - 2 * inset, 322 + 48*tall, 80, '#33353c', '#aaadb2', '#444750', '#17181b')
    panel(42 + inset, 409, 916 - 2 * inset, 261, 65, '#111214', '#36383b', '#0c0d10')
    panel(85 + inset, 404, 830 - 2 * inset, 65, 32, '#999ca0', '#fff', '#aeaeb2')
    const span = 185 * (1 + Math.min(0, split))
    for (const x of [500 - 205 * opening, 500 + 205 * opening]) {
      panel(x - span, 416, 2*span, 38, 19, '#08090a', '#414245', '#020305')
      panel(x - 44, 450, 88, 90, 44, '#ccc', '#787980')
      panel(x - 34, 461, 68, 68, 34, '#1144b3', '#70deff', '#122555', '#ddd')
    }
    c.save()
    c.translate(453, 363)
    c.scale(94 / 578, 32 / 192)
    wordmark(c)
    c.restore()
    lettering(c, `LabelWriter ${name}`, 579, 37, 490, '#ddd')
    const bounds = new PaperBounds()
    strips.clear()
    for (const { roll, maps, travel, paper } of feeds) {
      const length = maps.length - 1 + travel
      if (roll === 'left' && opening < .85) continue
      const origin = 500 + (roll === 'left' ? -205 : 205) * opening - 185 + 370 * guideInset
      const point = curl(length, 0, true, paper?.size)
      const tilt = .45 * T.MathUtils.smoothstep(length, 2, 5)
      const rows = projectStrip(length, paper?.sample ?? ((s, side) => {
        const { y, z } = point(s)
        return new T.Vector3(side * point.size.stockWidth, y, z)
      }), p => project(p, tilt, origin))
      for (const row of rows) for (const p of row) bounds.include(p.y / 800)
      strips.set(roll, { origin, tilt, rows, order: [], bands: detail(length) })
    }
    const view = align(bounds, feeds.some(f => f.moving))
    // Bound the paper buffer on small stages; projection stays in 1000x800 units.
    const ratio = Math.min(1, Math.max(1, canvas.clientWidth) * 2 / 1000)
    const width = Math.ceil(1000 * view.width * ratio)
    const height = Math.ceil(800 * view.height * ratio)
    if (foreground.width !== width || foreground.height !== height) {
      foreground.width = width
      foreground.height = height
    }
    ink.resetTransform()
    ink.clearRect(0, 0, foreground.width, foreground.height)
    ink.scale(width / (1000 * view.width), height / (800 * view.height))
    ink.translate(view.left * 1000, view.top * 800)
    for (const { roll, maps, travel } of feeds) {
      const strip = strips.get(roll)
      if (strip) strip.order = paint(ink, maps, strip.rows, travel).reverse()
    }
  }
  return { draw, projection, hit }
}

// A grid with shared normals; used for the moulded shell and the moving web.
function surface(cols: number, rows: number) {
  const geo = new T.PlaneGeometry(1, 1, cols, rows)
  const pos = geo.getAttribute('position')
  function update(point: (i: number, j: number) => [number, number, number]) {
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const [x, y, z] = point(i, j)
        pos.setXYZ(j * (cols + 1) + i, x, y, z)
      }
    }
    pos.needsUpdate = true
    geo.computeVertexNormals()
    geo.computeBoundingSphere()
  }
  return { geo, update }
}

function buildTwin(body: T.Group) {
  function mesh(geo: T.BufferGeometry, mat: T.Material, x = 0, y = 0, z = 0, parent = body) {
    const m = new T.Mesh(geo, mat)
    m.position.set(x, y, z)
    parent.add(m)
    return m
  }
  function finish(color: number, roughness: number, metalness = 0) {
    return new T.MeshStandardMaterial({ color, roughness, metalness, side: T.DoubleSide })
  }
  const satin = finish(0x101113, .365, .48)
  const gloss = finish(0x181b20, .145, .24)
  const rim = finish(0x111214, .23)
  const aluminum = finish(0xd7d9de, .31, .42)
  const insert = aluminum.clone()
  insert.vertexColors = true
  const chrome = finish(0xdddddf, .18, .79)
  const recess = finish(0x06070a, .8)

  // Side outline in (depth, height), starting at the joint above the cutters.
  const top = new T.Path()
  top.moveTo(5.52, 7)
  top.bezierCurveTo(3.1, 11, .7, 12.9, -2.4, 12.9)
  top.bezierCurveTo(-5.6, 12.9, -7.1, 10.7, -7.2, 7)
  const base = new T.Path()
  base.moveTo(-7.2, 7)
  base.bezierCurveTo(-7.3, 2.5, -7.1, .18, -4.7, .18)
  base.lineTo(4.8, .18)
  base.bezierCurveTo(8.6, .18, 7.65, 3.5, 5.52, 7)

  for (const [path, sign, material] of [[top, 1, gloss], [base, -1, satin]] as const) {
    const points = path.getSpacedPoints(96)
    // Sweep smaller outlines across each end to roll the black lip over
    // the recessed silver insert. Keep the horizontal lid gap continuous.
    type Ring = [halfWidth: number, scale: number, gap?: number]
    function band(side: number, mat: T.Material, ...rings: Ring[]) {
      const strip = surface(rings.length - 1, points.length - 1)
      strip.update((i, j) => {
        const [x, scale, gap = .043] = rings[side > 0 ? i : rings.length - 1 - i]!
        const p = points[points.length - 1 - j]!
        return [side * x, 7 + (p.y - 7) * scale + sign * gap, (p.x + .5) * scale - .5]
      })
      if (mat === insert) {
        const colors: number[] = []
        for (const p of points.slice().reverse()) {
          for (let i = 0; i < rings.length; i++) {
            const [, scale] = rings[side > 0 ? i : rings.length - 1 - i]!
            const v = scale >= .7 ? 1.25 : .94 + scale * (.06 * p.x - .092 * (p.y - 7))
            colors.push(v, v * 1.03, v * 1.05)
          }
        }
        strip.geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
      }
      const shell = mesh(strip.geo, mat)
      shell.name = 'shell'
      shell.receiveShadow = mat === gloss
    }
    band(1, material, [-9.52, 1], [9.52, 1])
    band(1, recess, [-9.56, .993, 0], [9.56, .993, 0])
    for (const side of [-1, 1]) {
      band(side, rim, [9.52, 1], [9.56, .991], [9.61, 1.006], [9.94, 1.006],
        [10.19, .999], [10.4, .981], [10.55, .949], [10.61, .91], [10.61, .86], [10.57, .85])
      band(side, insert, [10.57, .85], [10.62, .841], [10.65, .813], [10.65, .711],
        [10.64, .7], [10.58, .68], [10.49, .61], [10.41, .46], [10.36, .23], [10.35, 0])
      band(side, recess, [9.56, .993, 0], [10.54, .9, 0], [10.3, .65, 0], [10.3, 0, 0])
    }
  }

  const fascia = new T.Group()
  fascia.name = 'fascia'
  fascia.position.copy(fasciaOrigin)
  fascia.rotation.x = fasciaAngle
  body.add(fascia)
  function trim(shape: T.Shape, mat: T.Material, x: number, y: number, z: number, bevel: number) {
    const part = mesh(new T.ExtrudeGeometry(shape, { depth: .045, bevelSegments: 4,
      bevelSize: bevel, bevelThickness: bevel }), mat, x, y, z, fascia)
    part.name = x === 0 ? 'plate' : 'slot'
  }
  const plate = new T.Shape()
  plate.moveTo(-9.42, 0)
  plate.lineTo(9.42, 0)
  plate.quadraticCurveTo(9.36, -1.36, 8.1, -1.36)
  for (const x of [4.86, -4.86]) {
    plate.lineTo(x + 1.32, -1.36)
    plate.quadraticCurveTo(x + .97, -1.36, x + .97, -1.85)
    plate.absarc(x, -1.85, .97, 0, -Math.PI, true)
    plate.quadraticCurveTo(x - .97, -1.36, x - 1.32, -1.36)
  }
  plate.lineTo(-8.1, -1.36)
  plate.quadraticCurveTo(-9.36, -1.36, -9.42, 0)
  trim(plate, rim, 0, -.04, -.035, .15)
  trim(plate, aluminum, 0, 0, .05, .087)
  function slot(width: number, radius: number) {
    const shape = new T.Shape()
    const d = width / 2 - radius
    shape.absarc(d, 0, radius, -Math.PI / 2, Math.PI / 2, false)
    shape.absarc(-d, 0, radius, Math.PI / 2, 1.5 * Math.PI, false)
    return shape
  }
  const key = finish(0x1651ba, .11, .35)
  key.emissive.setHex(0x073db0)
  const led = new T.MeshBasicMaterial({ color: 0xa8f5ff })
  for (const x of [-4.86, 4.86]) {
    trim(slot(8.49, .62), rim, x, -.32, .146, .095)
    trim(slot(8.28, .54), aluminum, x, -.32, .226, .09)
    trim(slot(7.99, .361), satin, x, -.32, .322, .04)
    trim(slot(7.84, .174), recess, x, -.445, .37, .018)
    const teeth = new T.Shape()
    teeth.moveTo(-3.77, 0)
    for (let i = 0; i < 116; i++) teeth.lineTo(-3.77 + .065 * i, i % 2 ? .082 : 0)
    teeth.lineTo(3.77, -.035)
    teeth.lineTo(-3.77, -.035)
    mesh(new T.ShapeGeometry(teeth), aluminum, x, -.627, .448, fascia)
    for (const [r, z, mat] of [[.83, .16, chrome], [.729, .23, rim], [.668, .285, key]] as const) {
      mesh(new T.SphereGeometry(r, 48, 24), mat, x, -1.91, z, fascia).scale.z = .46
    }
    mesh(new T.SphereGeometry(.626, 48, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      chrome, x, -1.91, .363, fascia).scale.z = .46
    trim(slot(1.012, .034), led, x, -1.906, .568, .012)
  }
}

// One pair of decals follows the front profile of the current moulding.
// Keep a fixed type size and only repaint the canvas when a letter changes.
function decal(scene: T.Scene, width: number, height: number, y: number, draw: (c: Ink, text: string) => void) {
  const map = artwork(Math.round(width / height * 200), 192, () => {})
  map.anisotropy = 4
  const c = map.image.getContext('2d')!
  const band = surface(1, 12)
  scene.add(new T.Mesh(band.geo, new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false })))
  let previous = ''
  return (front: T.Mesh, text: string) => {
    if (previous !== text) {
      c.clearRect(0, 0, c.canvas.width, c.canvas.height)
      draw(c, text)
      map.needsUpdate = true
      previous = text
    }
    const points: T.Vector3[] = []
    for (let i = 0; i < front.geometry.getAttribute('position').count; i += 2) {
      const p = front.getVertexPosition(i, new T.Vector3())
      if (p.z > 4) points.push(p)
    }
    points.sort((a,b) => a.y - b.y)
    band.update((i,j) => {
      const h = y + (.5 - j/12) * height
      const k = points.findIndex(p => p.y >= h)
      const a = points[k-1]!, b = points[k]!
      return [(i-.5)*width, h, T.MathUtils.mapLinear(h, a.y, b.y, a.z, b.z) + .016]
    })
  }
}

function build(scene: T.Scene) {
  const logo = decal(scene, 3.15, 1.09, 7.95, wordmark)
  const badge = decal(scene, 10.3, .94, 3.6, (c, text) =>
    lettering(c, text, 96, 145, c.canvas.width - 24, '#dadbdd'))
  const stock = { left: new T.Group(), right: new T.Group() }
  stock.left.position.x = -9.72
  scene.add(stock.left, stock.right)
  const housings = new Map<Model, T.Group>()
  let active: T.Group
  const shadow = artwork(512, 512, c => {
    c.fillStyle = '#261908'
    for (const [blur, opacity, inset] of [[30, .27, 91], [13, .52, 98], [5, .7, 104]] as const) {
      c.filter = `blur(${blur}px)`
      c.globalAlpha = opacity
      c.beginPath()
      c.roundRect(inset, inset, 512 - inset * 2, 512 - inset * 2, 58)
      c.fill()
    }
  })
  const base = new T.Mesh(new T.PlaneGeometry(33, 20),
    new T.MeshBasicMaterial({ map: shadow, transparent: true, depthWrite: false }))
  base.rotation.x = -Math.PI / 2
  scene.add(base)
  function housingFor(model: Model) {
    let housing = housings.get(model)
    if (!housing) {
      housing = new T.Group()
      builders[model](housing)
      housing.visible = false
      housings.set(model, housing)
      scene.add(housing)
    }
    return housing
  }
  let morph: ReturnType<typeof shellMorph> | undefined
  function select(model: Model, shape: Shape, settled: boolean) {
    if (active) active.visible = false
    active = housingFor(settled ? model : 'twin')
    if (!settled) morph ??= shellMorph(active, housingFor('450'), housingFor('turbo'))
    if (!settled || model === 'twin') morph?.(shape)
    active.visible = true
    // Keep the stock in Twin coordinates, including its tear projection.
    const faces = active.children.filter((m): m is T.Mesh =>
      m instanceof T.Mesh && m.name === 'shell' && m.geometry.parameters.widthSegments === 1)
    logo(faces[0]!, 'DYMO')
    badge(faces[2]!, `LabelWriter ${shape.name}`)
    const opening = Math.max(0, shape.split)
    stock.right.position.x = 4.86 * (opening - 1)
    stock.left.position.x = -4.86 * (opening + 1)
    stock.left.visible = opening >= .85
    base.scale.set(.56 + .44 * shape.wide, 1 + .3 * shape.tall, 1)
    base.position.z = -1.85 * shape.tall
  }
  const backing = new T.MeshStandardMaterial({ side: T.BackSide, color: 0xdad6cd, vertexColors: true })
  function panel(index: number, roll: Roll) {
    const rows = index < 8 ? 72 : index < 24 ? 32 : 16
    const strip = surface(1, rows)
    const mat = new T.MeshStandardMaterial({ roughness: .96, emissive: 0x282828, vertexColors: true })
    strip.geo.setAttribute('color', new T.BufferAttribute(new Float32Array((rows + 1) * 6), 3))
    const sheet = new T.Mesh(strip.geo, mat)
    const reverse = new T.Mesh(strip.geo, backing)
    stock[roll].add(sheet, reverse)
    sheet.layers.set(1)
    // Also cast shadows in the printer pass without painting the backing.
    reverse.layers.enable(1)
    reverse.castShadow = true
    reverse.visible = false
    sheet.visible = false
    return { ...strip, sheet, reverse, mat, rows, inkLength: -1, inkEnd: -1 }
  }
  const panels: Record<Roll, ReturnType<typeof panel>[]> = { left: [], right: [] }
  const uploaded: Partial<Record<Roll, { strip: Ribbon, revision: number }>> = {}
  const vertex = new T.Vector3()
  function feed({ roll, maps, travel, paper: ribbon }: Feed) {
    // Turning the camera or updating the other roll doesn't change this
    // mesh. A new feed or grab owns a new ribbon even at the same length.
    const last = uploaded[roll]
    if (ribbon && last?.strip === ribbon && last.revision === ribbon.revision) return
    if (ribbon) uploaded[roll] = { strip: ribbon, revision: ribbon.revision }
    else delete uploaded[roll]
    const paper = panels[roll]
    const length = maps.length - 1 + travel
    let profile: ReturnType<typeof curl> | undefined
    while (paper.length > maps.length) {
      const { sheet, reverse, mat, geo } = paper.pop()!
      stock[roll].remove(sheet, reverse)
      mat.dispose()
      geo.dispose()
    }
    maps.forEach((map, index) => {
      const panelMesh = paper[index] ??= panel(index, roll)
      const { sheet, reverse, mat, geo, update, rows } = panelMesh
      const end = index + travel
      const lo = Math.max(0, end - 1)
      const hi = end
      reverse.visible = sheet.visible = hi > lo
      if (!sheet.visible) return
      mat.map = mat.emissiveMap = map
      // Adjacent labels share endpoints. Arc length controls both the
      // bend and the UV crop at the slot, so ink never stretches.
      // Ink coordinates and shading depend only on the exposed length.
      // Pulls, recoil and rotation update positions and normals alone.
      if (panelMesh.inkLength !== length || panelMesh.inkEnd !== end) {
        profile ??= curl(length, 0, true, ribbon?.size)
        const uv = geo.getAttribute('uv')
        const colors = geo.getAttribute('color')
        for (let j = 0; j <= rows; j++) {
          const s = T.MathUtils.lerp(hi, lo, j / rows)
          const { angle } = profile(s)
          const shade = 1 - .45 * T.MathUtils.smoothstep(angle, 4.5, 6.5)
            - .22 * T.MathUtils.smoothstep(angle, 10, 13)
          for (let i = 0; i < 2; i++) {
            uv.setXY(j * 2 + i, i, 1 + s - end)
            colors.setXYZ(j * 2 + i, shade, shade, shade)
          }
        }
        uv.needsUpdate = true
        colors.needsUpdate = true
        panelMesh.inkLength = length
        panelMesh.inkEnd = end
      }
      update((i, j) => {
        const s = T.MathUtils.lerp(hi, lo, j / rows)
        if (ribbon) {
          const p = ribbon.sample(s, i, vertex)
          return [paperLeft + p.x / 10, outlet.y + p.y / 10, outlet.z + p.z / 10]
        }
        const { y, z } = (profile ??= curl(length))(s)
        return [paperLeft + i * profile.size.stockWidth / 10, outlet.y + y / 10, outlet.z + z / 10]
      })
    })
  }

  function pick(ray: T.Raycaster) {
    const hit = ray.intersectObjects(stock.left.visible ? [active, stock.left, stock.right] : [active, stock.right]).find(({ object }) =>
      object.visible && object instanceof T.Mesh && !object.material.transparent)
    if (!hit?.uv) return
    const roll: Roll = hit.object.parent === stock.left ? 'left' : 'right'
    const index = panels[roll].findIndex(p => p.sheet === hit.object || p.reverse === hit.object)
    if (index >= 0) return { roll, point: hit.point, u: hit.uv.x, s: index + hit.uv.y }
  }
  // Project the uploaded vertices once per roll (the back shares them).
  // Use the stage camera before applying the foreground's view offset.
  const matrix = new T.Matrix4()
  function paperBounds(camera: T.PerspectiveCamera) {
    const bounds = new PaperBounds()
    camera.updateMatrixWorld()
    for (const roll of ['left', 'right'] as const) {
      const group = stock[roll]
      if (!group.visible || !panels[roll].length) continue
      group.updateMatrixWorld()
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(group.matrixWorld)
      for (const { sheet, geo } of panels[roll]) {
        if (!sheet.visible) continue
        const positions = geo.getAttribute('position')
        for (let i = 0; i < positions.count; i++) {
          vertex.fromBufferAttribute(positions, i).applyMatrix4(matrix)
          bounds.include((1 - vertex.y) / 2)
        }
      }
    }
    return bounds
  }
  return { feed, pick, backing, stock, select, paperBounds }
}

function studio(scene: T.Scene) {
  const env = artwork(1024, 512, c => {
    c.fillStyle = '#14151a'
    c.fillRect(0, 0, 1024, 512)
    c.fillStyle = '#fffdfa'
    c.fillRect(63, 32, 282, 108)
    const bank = c.createLinearGradient(0, 60, 0, 176)
    bank.addColorStop(0, '#33353b')
    bank.addColorStop(.68, '#ffffff')
    bank.addColorStop(1, '#cdd4dd')
    c.fillStyle = bank
    c.fillRect(550, 60, 391, 89)
    c.fillStyle = '#ffffff'
    c.fillRect(562, 105, 22, 145)
    c.fillRect(895, 108, 38, 170)
    c.fillRect(477, 129, 52, 166)
    c.fillStyle = '#858b97'
    c.fillRect(650, 201, 153, 28)
    c.fillRect(0, 340, 1024, 172)
  })
  env.mapping = T.EquirectangularReflectionMapping
  scene.environment = env
  scene.environmentIntensity = 2.05
  scene.add(new T.HemisphereLight(0xfffaff, 0xffeee1, .72))
  const light = new T.DirectionalLight(0xfff6e8, 1.31)
  light.position.set(-7, 11, 8)
  light.castShadow = true
  Object.assign(light.shadow.camera, { left: -1, right: 13, top: 11, bottom: -3, far: 30 })
  light.shadow.camera.updateProjectionMatrix()
  light.shadow.radius = 5
  scene.add(light)
  const kicker = new T.DirectionalLight(0xdbeaff, .29)
  kicker.position.set(5, 9, 2)
  scene.add(kicker)
}

export function mountPrinter(container: HTMLElement, tear: HTMLButtonElement, clear: HTMLButtonElement, seed = true) {
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain'
  canvas.setAttribute('role', 'img')
  const demo = container.closest('.demo') ?? container
  let model: Model = '450'
  function describe(feeds: Feed[]) {
    const name = `DYMO LabelWriter ${shapes[model].name}`
    const labels = feeds.map(({roll, maps}) =>
      `${feeds.length > 1 ? roll + ': ' : ''}“${maps[0]!.userData.text}”`)
    canvas.setAttribute('aria-label', `${name}${labels.length ? ` showing ${labels.join(', ')}` : ', empty'}`)
    if (demo !== container) demo.setAttribute('aria-label', `Virtual ${name}`)
  }
  let shape: Shape = shapes[model]
  let switchHousing: (settled: boolean) => void
  const motion = modelMotion(model, container, (pose, settled) => {
    shape = pose
    switchHousing(settled)
  })
  let beforeSwitch: () => void
  let refreshStock: () => void
  function selectModel(value: string) {
    beforeSwitch()
    model = value === 'twin' || value === 'turbo' ? value : '450'
    refreshStock()
    motion.start(model)
    const status = demo.querySelector(':scope > #status')
    if (status) status.textContent = `Selected DYMO LabelWriter ${shapes[model].name}.`
  }
  container.append(canvas)
  // Keep the interactive printer at its layout size. The foreground can
  // extend past all four edges during a pull without widening the page.
  const foreground = document.createElement('canvas')
  foreground.className = 'attached-label'
  foreground.setAttribute('aria-hidden', 'true')
  container.after(foreground)
  function align(bounds: PaperBounds, moving: boolean) {
    foreground.classList.toggle('expanded', moving)
    const box = canvas.getBoundingClientRect()
    if (!box.width || !box.height) return { left: 0, top: 0, width: 1, height: 1 }
    const left = Math.max(0, box.left) / box.width
    const right = Math.max(0, document.documentElement.clientWidth - box.right) / box.width
    // Grow in half-stage steps to avoid reallocating the buffer for every
    // small movement. Stop at the page edges so paper can't extend layout.
    const page = document.documentElement.getBoundingClientRect()
    const pad = (extra: number) => extra > 0 ? Math.ceil(extra * 2 + .02) / 2 : 0
    const top = moving ? Math.max(0, box.top) / box.height
      : Math.min(pad(bounds.above), Math.max(0, box.top - page.top) / box.height)
    const bottom = moving ? Math.max(0, innerHeight - box.bottom) / box.height
      : Math.min(pad(bounds.below), Math.max(0, Math.max(innerHeight, page.bottom) - box.bottom) / box.height)
    const width = 1 + left + right
    const height = 1 + top + bottom
    foreground.style.left = `${-left * 100}%`
    foreground.style.width = `${width * 100}%`
    foreground.style.top = `${-top * 100}%`
    foreground.style.height = `${height * 100}%`
    return { left, top, width, height }
  }
  function remove() {
    motion.destroy()
    foreground.remove()
    canvas.remove()
  }
  const gl = foreground.getContext('webgl2', { alpha: true, antialias: true })
  if (!gl) {
    const { draw, hit, projection } = fallback(canvas, foreground, align, () => shape)
    let refresh: (() => void) | undefined
    const strip = spool(canvas, foreground, (...args) => {
      refresh = () => draw(...args)
      refresh()
    }, describe, tear, clear, hit, projection, () => model, seed)
    beforeSwitch = strip.beforeSwitch
    refreshStock = strip.refreshModel
    switchHousing = () => {
      refresh?.()
      strip.refreshCursor()
    }
    const observer = new ResizeObserver(() => refresh?.())
    observer.observe(document.documentElement)
    observer.observe(container)
    return {
      ...strip,
      selectModel,
      tear() { motion.finish(); strip.tear() },
      destroy() {
        observer.disconnect()
        strip.destroy()
        remove()
      },
    }
  }

  const printer = canvas.getContext('2d')!
  const renderer = new T.WebGLRenderer({ canvas: foreground, context: gl, alpha: true, antialias: true })
  renderer.autoClear = false
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene()
  studio(scene)
  scene.traverse(object => { if (object instanceof T.Light) object.layers.enable(1) })
  const { feed, pick, backing, stock, select, paperBounds } = build(scene)
  select(model, shape, true)
  switchHousing = settled => {
    select(model, shape, settled)
    cancelAnimationFrame(frame)
    render()
  }
  const camera = new T.PerspectiveCamera(20, 1, 1, 160)
  const home = -.48
  let yaw = home
  let frame = 0
  const focus = new T.Vector3(0, 5.6, 0)
  let moving = false
  function sizeForeground() {
    const view = align(moving ? new PaperBounds() : paperBounds(camera), moving)
    // Expand the already rounded backing store. Rounding after expansion
    // can shift the housing crop by a pixel at fractional device ratios.
    const width = Math.ceil(canvas.width * view.width), height = Math.ceil(canvas.height * view.height)
    if (foreground.width !== width || foreground.height !== height) {
      renderer.setSize(width, height, false)
    }
    return view
  }
  let refreshCursor: (() => void) | undefined
  function render() {
    frame = 0
    camera.position.setFromSphericalCoords(65, Math.PI / 2 - .245, yaw).add(focus)
    camera.lookAt(focus)
    const view = sizeForeground()
    const width = canvas.clientWidth, height = canvas.clientHeight
    camera.setViewOffset(width, height, -width * view.left, -height * view.top,
      width * view.width, height * view.height)
    // Copy the printer into its own canvas, then keep its depth buffer
    // for the paper pass so the housing still hides stock at rear angles.
    renderer.clear()
    backing.colorWrite = backing.depthWrite = false
    renderer.shadowMap.autoUpdate = true
    renderer.render(scene, camera)
    const x = Math.round(view.left * canvas.width)
    const y = Math.round(view.top * canvas.height)
    printer.clearRect(0, 0, canvas.width, canvas.height)
    printer.drawImage(foreground, -x, -y)
    renderer.clearColor()
    if (stock.left.children.length || stock.right.children.length) {
      backing.colorWrite = backing.depthWrite = true
      renderer.shadowMap.autoUpdate = false
      camera.layers.set(1)
      renderer.render(scene, camera)
      camera.layers.set(0)
    }
    camera.clearViewOffset()
    refreshCursor?.()
  }
  function redraw() {
    if (!frame) frame = requestAnimationFrame(render)
  }
  function setYaw(angle: number) {
    // Zero is straight-on; Home is the angled opening view.
    const next = T.MathUtils.clamp(angle, -Math.PI / 2, Math.PI / 2)
    if (next === yaw) return
    strip.turn(next - yaw, roll => (stock[roll].position.x + paperLeft) * 10)
    yaw = next
    redraw()
  }
  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    const ratio = Math.min(2, Math.max(1.5, devicePixelRatio))
    // Even assigning the same dimensions clears the housing for a frame.
    if (canvas.width !== Math.floor(width * ratio)) canvas.width = Math.floor(width * ratio)
    if (canvas.height !== Math.floor(height * ratio)) canvas.height = Math.floor(height * ratio)
    camera.aspect = width / height
    camera.zoom = Math.min(1, camera.aspect / 1.25)
    camera.updateProjectionMatrix()
    // ResizeObserver can run after rAF. Repaint both cleared buffers
    // before the browser presents this layout.
    cancelAnimationFrame(frame)
    render()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(container)
  window.addEventListener('resize', resize)
  resize()
  const ray = new T.Raycaster()
  ray.layers.enable(1)
  function hit(e: PointerEvent): Pick | undefined {
    const box = canvas.getBoundingClientRect()
    const view = camera.clone()
    function aim(ev: PointerEvent) {
      ray.setFromCamera(new T.Vector2(2 * (ev.clientX - box.left) / box.width - 1,
        1 - 2 * (ev.clientY - box.top) / box.height), view)
    }
    aim(e)
    const found = pick(ray)
    if (!found) return
    const plane = new T.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new T.Vector3()), found.point)
    return { ...found, move(ev) {
      aim(ev)
      return ray.ray.intersectPlane(plane, new T.Vector3())!.sub(found.point).multiplyScalar(10)
    } }
  }
  function projection(roll: Roll) {
    const box = canvas.getBoundingClientRect()
    const view = camera.clone()
    const transform = stock[roll].matrixWorld.clone()
    const origin = new T.Vector3(paperLeft, outlet.y, outlet.z).applyMatrix4(transform)
      .applyMatrix4(view.matrixWorldInverse).multiplyScalar(10)
    return tearView(box.width, p => {
      const q = new T.Vector3(paperLeft + p.x / 10, outlet.y + p.y / 10, outlet.z + p.z / 10)
        .applyMatrix4(transform).project(view)
      return new T.Vector3(box.left + (1 + q.x) * box.width / 2, box.top + (1 - q.y) * box.height / 2, -q.z)
    }, view.quaternion.clone().invert(), {
      origin, focal: box.height * view.projectionMatrix.elements[5]! / 2,
    })
  }
  const strip = spool(canvas, foreground, feeds => {
    // A fast pointer can tear before even one expanded render. Hide the
    // old pixels immediately, including when no buffer resize clears them.
    foreground.hidden = !feeds.length
    moving = feeds.some(f => f.moving)
    for (const roll of ['left', 'right'] as const) {
      const current = feeds.find(f => f.roll === roll)
      if (current) feed(current)
      else if (stock[roll].children.length) feed({ roll, maps: [], travel: 1 })
    }
    // Pull updates already run on rAF. Deferring them one more frame put
    // the displayed mesh and camera a step behind the tear simulation.
    // Returning to rest also clears the WebGL buffer when it shrinks.
    // Paint the resting mesh in that same frame.
    if (feeds.some(f => f.paper) || !feeds.length) {
      cancelAnimationFrame(frame)
      render()
    } else redraw()
  }, describe, tear, clear, hit, projection, () => model, seed, dx => {
    setYaw(yaw - dx * 4 / canvas.clientWidth)
  })
  refreshCursor = strip.refreshCursor
  beforeSwitch = strip.beforeSwitch
  refreshStock = strip.refreshModel
  canvas.tabIndex = 0
  canvas.setAttribute('aria-description', 'Drag or use the left and right arrows to rotate. Home resets the view.')
  canvas.onkeydown = e => {
    if (strip.pulling) return
    if (e.key === 'Home') setYaw(home)
    else if (e.key === 'ArrowLeft') setYaw(yaw + .13)
    else if (e.key === 'ArrowRight') setYaw(yaw - .13)
    else return
    e.preventDefault()
  }
  return {
    ...strip,
    selectModel,
    tear() { motion.finish(); strip.tear() },
    destroy() {
      observer.disconnect()
      window.removeEventListener('resize', resize)
      strip.destroy()
      cancelAnimationFrame(frame)
      scene.traverse(obj => {
        if (obj instanceof T.DirectionalLight) obj.dispose()
        if (obj instanceof T.Mesh) {
          obj.geometry.dispose()
          obj.material.map?.dispose()
          obj.material.dispose()
        }
      })
      scene.environment?.dispose()
      renderer.dispose()
      remove()
    },
  }
}

// Both pages use the same model picker, keyboard controls, sound and tear button.
export function setupPrinter(root: HTMLElement, clear: HTMLButtonElement, onModel: (value: string) => void, seed: boolean) {
  const stage = root.querySelector<HTMLElement>('#printer')!;
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('.model-tabs button'));
  tabs.forEach((tab, i) => {
    tab.onclick = () => {
      if (tab.getAttribute('aria-selected') === 'true') return;
      for (const item of tabs) {
        item.setAttribute('aria-selected', String(item === tab));
        item.tabIndex = item === tab ? 0 : -1;
      }
      stage.setAttribute('aria-labelledby', tab.id);
      onModel(tab.value);
      printer.selectModel(tab.value);
    };
    tab.onkeydown = event => {
      const next = event.key === 'ArrowRight' ? i + 1 : event.key === 'ArrowLeft' ? i - 1
        : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
      if (next === null) return;
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length]!;
      target.focus();
      target.click();
    };
  });
  const tear = root.querySelector<HTMLButtonElement>('#tear')!;
  const mute = root.querySelector<HTMLButtonElement>('#mute')!;
  const printer = mountPrinter(stage, tear, clear, seed);
  mute.onclick = () => {
    const muted = printer.toggle();
    mute.setAttribute('aria-pressed', String(muted));
    mute.title = muted ? 'Unmute printer' : 'Mute printer';
  };
  tear.onclick = printer.tear;
  return printer;
}
