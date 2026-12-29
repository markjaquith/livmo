import * as T from 'three'
import { fasciaAngle, fasciaOrigin } from './paper'

export function build450Turbo(body: T.Group): void {
  function mesh(geo: T.BufferGeometry, material: T.Material, x = 0, y = 0, z = 0, parent = body) {
    const part = new T.Mesh(geo, material)
    part.position.set(x, y, z)
    parent.add(part)
    return part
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

  // Profiles run from the cutter over the roll to the hinge, then back
  // along the underside. Both shells terminate at the same horizontal seam.
  const lid = new T.Path()
  lid.moveTo(5.52, 7)
  lid.bezierCurveTo(3.1, 11, .7, 12.9, -2.4, 12.9)
  lid.bezierCurveTo(-5.6, 12.9, -7.1, 10.7, -7.2, 7)
  const base = new T.Path()
  base.moveTo(-7.2, 7)
  base.bezierCurveTo(-7.3, 2.5, -7.1, .23, -4.7, .23)
  base.lineTo(4.8, .23)
  base.bezierCurveTo(8.6, .23, 7.65, 3.5, 5.52, 7)

  type Ring = [halfWidth: number, scale: number, gap?: number]
  for (const [profile, sign, material] of [[lid, 1, gloss], [base, -1, satin]] as const) {
    const points = profile.getSpacedPoints(96).reverse()
    function band(side: number, mat: T.Material, ...rings: Ring[]) {
      if (side < 0) rings.reverse()
      const geo = new T.PlaneGeometry(1, 1, rings.length - 1, points.length - 1)
      const pos = geo.getAttribute('position')
      const colors: number[] = []
      let index = 0
      for (const p of points) {
        // The single lid narrows towards the crown; the base flares at the toe.
        for (const [x, scale, gap = .043] of rings) {
          const y = 7 + (p.y - 7) * scale + sign * gap
          const taper = 1 - .012 * (y - 7)
          pos.setXYZ(index++, side * x * taper, y, (p.x + .5) * scale - .5)
          if (mat === insert) {
            const v = scale >= .7 ? 1.25 : .94 + scale * (.06 * p.x - .092 * (p.y - 7))
            colors.push(v, v * 1.03, v * 1.05)
          }
        }
      }
      if (mat === insert) geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
      geo.computeVertexNormals()
      mesh(geo, mat).receiveShadow = mat === gloss
    }
    band(1, material, [-4.86, 1], [4.86, 1])
    band(1, recess, [-4.9, .993, 0], [4.9, .993, 0])
    for (const side of [-1, 1]) {
      band(side, rim, [4.86, 1], [4.9, .991], [4.95, 1.006], [5.22, 1.006],
        [5.47, .999], [5.68, .981], [5.83, .949], [5.89, .91], [5.89, .86], [5.85, .85])
      band(side, insert, [5.85, .85], [5.9, .841], [5.93, .813], [5.93, .711],
        [5.92, .7], [5.86, .68], [5.77, .61], [5.69, .46], [5.64, .23], [5.63, 0])
      band(side, recess, [4.9, .993, 0], [5.82, .9, 0], [5.58, .65, 0], [5.58, 0, 0])
    }
  }

  // Rear hinge knuckles and the cable exit above the inset rubber foot.
  for (const x of [-3.64, 3.64]) {
    mesh(new T.CylinderGeometry(.19, .19, 1.52, 32), rim, x, 7, -7.13).rotation.z = Math.PI / 2
  }
  mesh(new T.CylinderGeometry(4.45, 4.4, .24, 64), recess, 0, .12).scale.z = 1.26
  function slot(width: number, radius: number) {
    const shape = new T.Shape()
    const d = width / 2 - radius
    shape.absarc(d, 0, radius, -Math.PI / 2, Math.PI / 2, false)
    shape.absarc(-d, 0, radius, Math.PI / 2, 1.5 * Math.PI, false)
    return shape
  }
  const exit = new T.Group()
  exit.position.set(0, 1.32, -6.65)
  exit.rotation.set(-.48, Math.PI, 0)
  body.add(exit)
  const fascia = new T.Group()
  fascia.position.copy(fasciaOrigin)
  fascia.rotation.x = fasciaAngle
  body.add(fascia)
  function trim(shape: T.Shape, mat: T.Material, y: number, z: number, bevel: number, parent = fascia) {
    mesh(new T.ExtrudeGeometry(shape, { depth: .045, bevelSegments: 4,
      bevelSize: bevel, bevelThickness: bevel }), mat, 0, y, z, parent)
  }
  trim(slot(3.5, .42), rim, 0, 0, .06, exit)
  trim(slot(3.31, .32), recess, 0, .075, .018, exit)

  const plate = new T.Shape()
  plate.moveTo(-4.74, 0)
  plate.lineTo(4.74, 0)
  plate.quadraticCurveTo(4.68, -1.36, 3.42, -1.36)
  plate.lineTo(1.32, -1.36)
  plate.quadraticCurveTo(.97, -1.36, .97, -1.85)
  plate.absarc(0, -1.85, .97, 0, -Math.PI, true)
  plate.quadraticCurveTo(-.97, -1.36, -1.32, -1.36)
  plate.lineTo(-3.42, -1.36)
  plate.quadraticCurveTo(-4.68, -1.36, -4.74, 0)
  trim(plate, rim, -.04, -.035, .15)
  trim(plate, aluminum, 0, .05, .087)
  trim(slot(8.49, .62), rim, -.32, .146, .095)
  trim(slot(8.28, .54), aluminum, -.32, .226, .09)
  trim(slot(7.99, .361), satin, -.32, .322, .04)
  // Leave the stock origin (0, -.46, .505) clear of the serrated lip.
  trim(slot(7.84, .174), recess, -.445, .37, .018)
  const teeth = new T.Shape()
  teeth.moveTo(-3.77, 0)
  for (let i = 1; i <= 116; i++) teeth.lineTo(-3.77 + .065 * i, i % 2 ? .082 : 0)
  teeth.lineTo(3.77, -.035)
  teeth.lineTo(-3.77, -.035)
  mesh(new T.ShapeGeometry(teeth), aluminum, 0, -.627, .448, fascia)

  const key = finish(0x1651ba, .11, .35)
  key.emissive.setHex(0x073db0)
  for (const [r, z, mat] of [[.83, .16, chrome], [.729, .23, rim], [.668, .285, key]] as const) {
    mesh(new T.SphereGeometry(r, 48, 24), mat, 0, -1.91, z, fascia).scale.z = .46
  }
  mesh(new T.SphereGeometry(.626, 48, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    chrome, 0, -1.91, .363, fascia).scale.z = .46
  trim(slot(1.012, .034), new T.MeshBasicMaterial({ color: 0xa8f5ff }), -1.906, .568, .012)

  function badge(text: string, w: number, h: number, color: string, y: number, z: number, angle: number) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w / h * 200)
    canvas.height = 192
    const c = canvas.getContext('2d')!
    c.transform(1, 0, -.17, 1, 16, 0)
    c.fillStyle = c.strokeStyle = color
    c.font = 'italic bold 151px Arial, sans-serif'
    c.textBaseline = 'middle'
    const [name = '', model] = text.split('®')
    const nameWidth = c.measureText(name).width
    const width = nameWidth + (model ? 63 + c.measureText(model).width : 0)
    c.translate(24, 96)
    c.scale((canvas.width - 48) / width, 1)
    c.fillText(name, 0, 0)
    if (model) {
      c.fillText(model, nameWidth + 63, 0)
      c.font = 'bold 78px Arial, sans-serif'
      c.fillText('®', nameWidth, -42)
    } else {
      c.lineWidth = 9
      c.strokeText(name, 0, 0)
    }
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    const ink = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false })
    mesh(new T.PlaneGeometry(w, h), ink, 0, y, z).rotation.x = angle
  }
  badge('DYMO', 3.15, 1.09, '#5ca5e1', 7.82, 5.08, -.6)
  badge('LabelWriter® 450 Turbo', 8.5, .94, '#dadbdd', 3.6, 7.18, -.305)
}
