import * as T from 'three'
import { fasciaAngle, fasciaOrigin } from './paper'

// LabelWriter 450, item 1752264. Dimensions in cm; the cutter is the
// registration point, so the additional depth extends behind the roll.
export function build450(body: T.Group): void {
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

  // The lid and lower moulding share the same horizontal split. Sweep
  // their depth/height profiles out to the rolled edges of the cheeks.
  const lid = new T.Path()
  lid.moveTo(5.52, 7)
  lid.bezierCurveTo(2.45, 12.05, -.8, 14.54, -5.25, 14.54)
  lid.bezierCurveTo(-9.23, 14.54, -10.95, 11.55, -10.95, 7)
  const base = new T.Path()
  base.moveTo(-10.95, 7)
  base.bezierCurveTo(-10.95, 2.4, -10.2, .24, -7.1, .24)
  base.lineTo(4.8, .24)
  base.bezierCurveTo(8.6, .24, 7.65, 3.5, 5.52, 7)

  type Ring = [x: number, scale: number, gap?: number]
  for (const [path, sign, material] of [[lid, 1, gloss], [base, -1, satin]] as const) {
    const outline = path.getSpacedPoints(112).reverse()
    function band(side: number, mat: T.Material, ...rings: Ring[]) {
      if (side < 0) rings.reverse()
      const geo = new T.PlaneGeometry(1, 1, rings.length - 1, outline.length - 1)
      const pos = geo.getAttribute('position')
      const colors: number[] = []
      let i = 0
      for (const p of outline) {
        for (const [x, scale, gap = .045] of rings) {
          const y = (p.y - 7) * scale
          const z = (p.x + 2.715) * scale - 2.715
          // Narrow shoulders above a flared skirt, with a slight taper aft.
          const taper = 1 - .011 * y - .003 * (5.52 - z)
          pos.setXYZ(i++, side * x * taper, 7 + y + sign * gap, z)
          if (mat === insert) {
            const shade = scale >= .71 ? 1.2 : .93 + .043 * z - .075 * y
            colors.push(shade, shade * 1.03, shade * 1.05)
          }
        }
      }
      if (colors.length) geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
      geo.computeVertexNormals()
      mesh(geo, mat).receiveShadow = mat === gloss
    }
    band(1, material, [-4.91, 1], [4.91, 1])
    band(1, recess, [-4.96, .993, 0], [4.96, .993, 0])
    for (const side of [-1, 1]) {
      band(side, rim, [4.91, 1], [4.95, .992], [5, 1.002], [5.22, 1.002],
        [5.44, .995], [5.66, .976], [5.78, .944], [5.82, .896], [5.82, .853], [5.78, .842])
      band(side, insert, [5.78, .842], [5.82, .836], [5.84, .81], [5.84, .712],
        [5.83, .7], [5.77, .68], [5.68, .61], [5.6, .46], [5.55, .23], [5.54, 0])
      band(side, recess, [4.96, .993, 0], [5.76, .9, 0], [5.49, .65, 0], [5.49, 0, 0])
    }
  }

  const fascia = new T.Group()
  fascia.position.copy(fasciaOrigin)
  fascia.rotation.x = fasciaAngle
  body.add(fascia)
  function trim(shape: T.Shape, mat: T.Material, y: number, z: number, bevel: number) {
    mesh(new T.ExtrudeGeometry(shape, { depth: .045, bevelSegments: 4,
      bevelSize: bevel, bevelThickness: bevel }), mat, 0, y, z, fascia)
  }
  const plate = new T.Shape()
  plate.moveTo(-4.77, 0)
  plate.lineTo(4.77, 0)
  plate.quadraticCurveTo(4.77, -1.36, 3.58, -1.36)
  plate.lineTo(1.32, -1.36)
  plate.quadraticCurveTo(.97, -1.36, .97, -1.85)
  plate.absarc(0, -1.85, .97, 0, -Math.PI, true)
  plate.quadraticCurveTo(-.97, -1.36, -1.32, -1.36)
  plate.lineTo(-3.58, -1.36)
  plate.quadraticCurveTo(-4.77, -1.36, -4.77, 0)
  trim(plate, rim, -.04, -.035, .15)
  trim(plate, aluminum, 0, .05, .087)
  function slot(width: number, radius: number) {
    const shape = new T.Shape()
    const d = width / 2 - radius
    shape.absarc(d, 0, radius, -Math.PI / 2, Math.PI / 2, false)
    shape.absarc(-d, 0, radius, Math.PI / 2, 1.5 * Math.PI, false)
    return shape
  }
  trim(slot(8.49, .62), rim, -.32, .146, .095)
  trim(slot(8.28, .54), aluminum, -.32, .226, .09)
  trim(slot(7.99, .361), satin, -.32, .322, .04)
  trim(slot(7.84, .174), recess, -.445, .37, .018)
  const teeth = new T.Shape()
  teeth.moveTo(-3.77, 0)
  for (let i = 1; i <= 116; i++) teeth.lineTo(-3.77 + .065 * i, i % 2 ? .082 : 0)
  teeth.lineTo(3.77, -.035)
  teeth.lineTo(-3.77, -.035)
  mesh(new T.ShapeGeometry(teeth), aluminum, 0, -.627, .448, fascia)

  const lens = finish(0x1651ba, .11, .35)
  lens.emissive.setHex(0x073db0)
  for (const [r, z, mat] of [[.83, .16, chrome], [.729, .23, rim], [.668, .285, lens]] as const) {
    mesh(new T.SphereGeometry(r, 48, 24), mat, 0, -1.91, z, fascia).scale.z = .46
  }
  mesh(new T.SphereGeometry(.626, 48, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    satin, 0, -1.91, .363, fascia).scale.z = .46
  trim(slot(1.012, .034), new T.MeshBasicMaterial({ color: 0xa8f5ff }), -1.906, .568, .012)

  // Conform the pad printing to the shell so the letters stay flush in profile.
  function badge(path: T.Path, text: string, w: number, h: number, y: number, color: string) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w / h * 192)
    canvas.height = 192
    const c = canvas.getContext('2d')!
    c.fillStyle = color
    c.font = 'italic 900 151px Arial Black, Arial, sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.transform(1, 0, -.17, 1, 16, 0)
    const width = canvas.width - 50
    c.save()
    c.translate(canvas.width / 2 - 8, 96)
    c.scale(width / c.measureText(text).width, 1)
    c.strokeStyle = color
    c.lineWidth = path === lid ? 9 : 4
    c.strokeText(text, 0, 0)
    c.fillText(text, 0, 0)
    c.restore()
    c.font = 'bold 48px Arial, sans-serif'
    c.fillText('®', path === lid ? canvas.width - 18 : canvas.width * .739, 51)
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = 4
    const geo = new T.PlaneGeometry(w, h, 1, 12)
    const pos = geo.getAttribute('position')
    const front = path.getSpacedPoints(112).filter(p => p.x > 4).sort((a, b) => a.y - b.y)
    for (let i = 0; i < pos.count; i++) {
      const height = y + pos.getY(i)
      const j = front.findIndex(p => p.y >= height)
      const a = front[j - 1]!
      const b = front[j]!
      const depth = T.MathUtils.mapLinear(height, a.y, b.y, a.x, b.x)
      pos.setXYZ(i, pos.getX(i), height + (path === lid ? .045 : -.045), depth + .012)
    }
    mesh(geo, new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }))
  }
  badge(lid, 'DYMO', 3.3, 1.06, 7.96, '#42a3df')
  badge(base, 'LabelWriter 450', 6.45, .94, 3.52, '#dadbdd')

  // The 450 routes its cables under the rear edge. The sockets face down.
  for (const side of [-1, 1]) {
    for (const [x, z] of [[4.32, 3.65], [2.35, -6.75]] as const) {
      mesh(new T.CylinderGeometry(.66, .58, .21, 32), recess, side * x, .105, z)
    }
    mesh(new T.CylinderGeometry(.18, .18, 3.5, 24), rim, side * 3.02, 7, -10.82)
      .rotation.z = Math.PI / 2
  }
  mesh(new T.BoxGeometry(5.2, .10, 5.25), recess, 0, .17, -4.7)
  mesh(new T.BoxGeometry(1.18, .05, 1), chrome, 1.14, .11, -2.96)
  mesh(new T.BoxGeometry(1.02, .04, .84), recess, 1.14, .08, -2.96)
  mesh(new T.BoxGeometry(.65, .04, .32), aluminum, 1.14, .06, -2.96)
  mesh(new T.CylinderGeometry(.48, .48, .05, 32), chrome, -1.14, .11, -2.96)
  mesh(new T.CylinderGeometry(.38, .38, .04, 32), recess, -1.14, .08, -2.96)
  mesh(new T.CylinderGeometry(.095, .095, .04, 16), chrome, -1.14, .06, -2.96)
}
