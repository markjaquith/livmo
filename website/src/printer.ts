import * as T from 'three'
import { cycle, printerSound, startup } from './sound'

const greeting = 'Hello, world!'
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

function label(c: Ink, text: string) {
  const { width, height } = c.canvas
  c.clearRect(0, 0, width, height)
  c.fillStyle = '#dedbd3'
  c.fillRect(0, 0, width, height)
  c.fillStyle = 'white'
  c.beginPath()
  c.roundRect(9, 16, width - 18, height - 32, 20)
  c.fill()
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

// Six pitches of backing plus one partially emerging label.
const pitches = 6
type Strip = (maps: T.CanvasTexture[], travel: number) => void

// 30252: 329 × 1050 dots at 300 dpi. Work in millimetres along the
// strip, then convert to the model's centimetres at the outlet.
const pitch = 88.9
const stockWidth = 329 / 300 * 25.4
// Register the backing against the left guide of the right-hand outlet,
// just beyond the rounded end of the slot. Same fraction in both renderers.
const guideInset = .025
const paperLeft = 4.86 - 7.84 / 2 + 7.84 * guideInset
function curl(length: number) {
  const tight = T.MathUtils.smoothstep(length, 1, 2)
  const lead = 42 * (1 - (1 - tight) ** 2)
  // The first tight revolution runs from 26.2 to 23.8 mm (mean 25).
  const radius = 40 - 13.8 * tight
  const spacing = 2.4 * tight / (2 * Math.PI)
  const exit = -.68
  const sin = Math.sin(exit), cos = Math.cos(exit)
  return (s: number) => {
    const mm = pitch * s
    const straight = Math.min(lead, mm)
    const arc = mm - straight
    // Radius of curvature decreases by 2.4 mm per revolution. Integrate
    // ds = (radius - spacing * angle) dAngle to preserve feed length.
    const r = Math.sqrt(radius ** 2 - 2 * spacing * arc)
    const angle = exit + 2 * arc / (radius + r)
    const y = straight * cos + r * Math.sin(angle) - radius * sin - spacing * (Math.cos(angle) - cos)
    const z = -straight * sin + r * Math.cos(angle) - radius * cos + spacing * (Math.sin(angle) - sin)
    return { y, z, angle }
  }
}

function spool(draw: Strip, describe: (text: string) => void, tear: HTMLButtonElement) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const maps: T.CanvasTexture[] = []
  const queue: string[] = []
  let frame = 0
  let epoch = 0
  const sound = printerSound(time => { epoch = time })
  let printed = 0
  let total = 0
  function insert(text: string) {
    const map = maps.length > pitches ? maps.pop()! : artwork(329, 1050, () => {})
    map.anisotropy = 4
    const ink = map.image.getContext('2d')!
    ink.resetTransform()
    label(ink, text)
    map.needsUpdate = true
    maps.unshift(map)
    describe(text)
  }
  function advance() {
    const position = (performance.now() / 1000 - epoch - startup) / cycle
    // Catch up after slow or background frames without drifting from audio.
    const previous = printed
    while (queue.length && printed <= position) {
      insert(queue.shift()!)
      printed++
    }
    if (motion.matches) {
      if (previous !== printed) draw(maps, 1)
    } else if (printed) draw(maps, Math.min(1, position - printed + 1))
    if (position < total) frame = requestAnimationFrame(advance)
    else {
      frame = 0
      tear.disabled = false
    }
  }
  insert(greeting)
  draw(maps, 1)
  return {
    print(text: string) {
      if (!frame) {
        epoch = performance.now() / 1000
        printed = total = 0
        tear.disabled = true
      }
      sound.print(epoch, total++)
      queue.push(text)
      if (!frame) advance()
    },
    toggle: sound.toggle,
    tear() {
      if (frame || !maps.length) return
      sound.tear()
      maps.splice(0).forEach(map => map.dispose())
      describe('')
      draw(maps, 1)
      tear.disabled = true
    },
    destroy() {
      sound.destroy()
      cancelAnimationFrame(frame)
      queue.length = 0
      maps.forEach(map => map.dispose())
    },
  }
}

function fallback(canvas: HTMLCanvasElement): Strip {
  const c = canvas.getContext('2d')!
  canvas.width = 1000
  canvas.height = 800
  return (maps, travel) => {
    c.clearRect(0, 0, 1000, 800)
    function panel(x: number, y: number, w: number, h: number, r: number, ...colors: string[]) {
      const g = c.createLinearGradient(0, y, 0, y + h)
      colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
      c.fillStyle = g
      c.beginPath()
      c.roundRect(x, y, w, h, r)
      c.fill()
    }
    c.shadowBlur = 42
    c.shadowColor = '#28190966'
    panel(110, 639, 780, 34, 17, '#30291f', '#30291f')
    c.shadowBlur = 0
    panel(58, 116, 884, 550, 100, '#0e1013', '#55565a', '#141519')
    panel(81, 132, 838, 322, 80, '#33353c', '#aaadb2', '#444750', '#17181b')
    panel(42, 409, 916, 261, 65, '#111214', '#36383b', '#0c0d10')
    panel(85, 404, 830, 65, 32, '#999ca0', '#fff', '#aeaeb2')
    for (const x of [295, 705]) {
      panel(x - 185, 416, 370, 38, 19, '#08090a', '#414245', '#020305')
      panel(x - 44, 450, 88, 90, 44, '#ccc', '#787980')
      panel(x - 34, 461, 68, 68, 34, '#1144b3', '#70deff', '#122555', '#ddd')
    }
    lettering(c, 'DYMO', 379, 27, 94, '#69b8fa')
    lettering(c, 'LabelWriter® 450 Twin Turbo', 579, 37, 490, '#ddd')
    // Project short bands of the same curve, stopping at the top of the coil.
    const point = curl(maps.length - 1 + travel)
    const left = Math.round(705 - 185 + 370 * guideInset)
    maps.slice(0, 3).forEach(({ image }, i) => {
      for (let j = 0; j < 105; j++) {
        const s = i + travel - j / 105
        if (s <= 0) continue
        const { y, angle } = point(s)
        if (angle > Math.PI / 2) continue
        const h = (y - point(Math.max(0, s - 1 / 105)).y) * 4.8
        const top = Math.round(442 - 4.8 * y)
        const height = Math.round(442 - 4.8 * y + h) - top
        c.drawImage(image, 0, j * 10, 329, 10, left, top, 146, height)
        c.fillStyle = `rgba(61,49,44,${.2 * Math.abs(Math.sin(angle))})`
        c.fillRect(left, top, 146, height)
      }
    })
  }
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

function build(scene: T.Scene) {
  const body = new T.Group()
  scene.add(body)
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
      mesh(strip.geo, mat).receiveShadow = mat === gloss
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
  fascia.position.set(0, 7, 5.59)
  fascia.rotation.x = -.545
  body.add(fascia)
  function trim(shape: T.Shape, mat: T.Material, x: number, y: number, z: number, bevel: number) {
    mesh(new T.ExtrudeGeometry(shape, { depth: .045, bevelSegments: 4,
      bevelSize: bevel, bevelThickness: bevel }), mat, x, y, z, fascia)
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
  function brand(text: string, w: number, h: number, color: string, y: number, z: number, angle: number) {
    const map = artwork(Math.round(w / h * 200), 192, c => {
      c.transform(1, 0, -.17, 1, 16, 0)
      lettering(c, text, 96, 151, c.canvas.width - 20, color)
    })
    mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
      0, y, z).rotation.x = angle
  }
  brand('DYMO', 3.15, 1.09, '#5ca5e1', 7.82, 5.08, -.6)
  brand('LabelWriter 450 Twin Turbo', 10.3, .94, '#dadbdd', 3.6, 7.18, -.305)

  const backing = new T.MeshStandardMaterial({ side: T.BackSide, color: 0xe3dfd6, vertexColors: true })
  const paper = Array.from({ length: pitches + 1 }, () => {
    const strip = surface(1, 72)
    const mat = new T.MeshStandardMaterial({ roughness: .96, emissive: 0x282828, vertexColors: true })
    strip.geo.setAttribute('color', new T.BufferAttribute(new Float32Array(73 * 2 * 3), 3))
    const sheet = mesh(strip.geo, mat)
    const reverse = mesh(strip.geo, backing)
    reverse.castShadow = true
    reverse.visible = false
    sheet.visible = false
    return { ...strip, sheet, reverse, mat }
  })
  const feed: Strip = (maps, travel) => {
    const point = curl(maps.length - 1 + travel)
    for (const { sheet, reverse } of paper) reverse.visible = sheet.visible = false
    maps.forEach((map, index) => {
      const { sheet, reverse, mat, geo, update } = paper[index]!
      const end = index + travel
      const lo = Math.max(0, end - 1)
      const hi = Math.min(pitches, end)
      reverse.visible = sheet.visible = hi > lo
      if (!sheet.visible) return
      mat.map = mat.emissiveMap = map
      // Adjacent labels share endpoints. Arc length controls both the
      // bend and the UV crop at the slot, so ink never stretches.
      const uv = geo.getAttribute('uv')
      const colors = geo.getAttribute('color')
      update((i, j) => {
        const s = T.MathUtils.lerp(hi, lo, j / 72)
        uv.setXY(j * 2 + i, i, 1 + s - end)
        const { y, z, angle } = point(s)
        const shade = 1 - .45 * T.MathUtils.smoothstep(angle, 4.5, 6.5)
          - .22 * T.MathUtils.smoothstep(angle, 10, 13)
        colors.setXYZ(j * 2 + i, shade, shade, shade)
        return [paperLeft + i * stockWidth / 10, 6.51 + y / 10, 6.09 + z / 10]
      })
      uv.needsUpdate = true
      colors.needsUpdate = true
    })
  }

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
  mesh(new T.PlaneGeometry(33, 20), new T.MeshBasicMaterial({ map: shadow, transparent: true,
    depthWrite: false }), 0, 0, 0).rotation.x = -Math.PI / 2
  return feed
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

export function mountPrinter(container: HTMLElement, tear: HTMLButtonElement) {
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain'
  canvas.setAttribute('role', 'img')
  function describe(text: string) {
    canvas.setAttribute('aria-label', `DYMO LabelWriter 450 Twin Turbo${text ? ` showing “${text}”` : ', empty'}`)
  }
  container.append(canvas)
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true })
  if (!gl) {
    const strip = spool(fallback(canvas), describe, tear)
    return {
      ...strip,
      destroy() {
        strip.destroy()
        canvas.remove()
      },
    }
  }

  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene()
  studio(scene)
  const feed = build(scene)
  const camera = new T.PerspectiveCamera(20, 1, 1, 160)
  const home = -.48
  let yaw = home
  let frame = 0
  let extension = 0
  function render() {
    frame = 0
    const center = 5.46 + .56 * extension
    camera.position.setFromSphericalCoords(63 + 2 * extension, Math.PI / 2 - .245, yaw)
    camera.position.y += center
    camera.lookAt(0, center, 0)
    renderer.render(scene, camera)
  }
  function redraw() {
    if (!frame) frame = requestAnimationFrame(render)
  }
  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    renderer.setPixelRatio(Math.min(2, Math.max(1.5, devicePixelRatio)))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.zoom = Math.min(1, camera.aspect / 1.25)
    camera.updateProjectionMatrix()
    redraw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(container)
  resize()
  const strip = spool((maps, travel) => {
    extension = T.MathUtils.clamp(maps.length - 2 + travel, 0, 1)
    feed(maps, travel)
    redraw()
  }, describe, tear)
  canvas.style.touchAction = 'pan-y'
  canvas.style.cursor = 'grab'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-description', 'Drag or use the left and right arrows to rotate. Home resets the view.')
  let lastX = 0
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    lastX = e.clientX
    canvas.style.cursor = 'grabbing'
  }
  canvas.onpointermove = e => {
    if (!canvas.hasPointerCapture(e.pointerId)) return
    yaw -= (e.clientX - lastX) * 4 / canvas.clientWidth
    lastX = e.clientX
    redraw()
  }
  canvas.onlostpointercapture = () => { canvas.style.cursor = 'grab' }
  canvas.onkeydown = e => {
    if (e.key === 'Home') yaw = home
    else if (e.key === 'ArrowLeft') yaw += .13
    else if (e.key === 'ArrowRight') yaw -= .13
    else return
    e.preventDefault()
    redraw()
  }
  return {
    ...strip,
    destroy() {
      observer.disconnect()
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
      canvas.remove()
    },
  }
}
