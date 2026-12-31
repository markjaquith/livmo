import assert from 'node:assert/strict'
import { PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { fit, sleeping, stripWorld } from '../src/strip-world.ts'
import { depthBuffer } from '../src/strip-raster.ts'
import { curl, pitch, stockWidth } from '../src/paper.ts'
import { projectCurl, projectStrip, tearView } from '../src/pile.ts'

// Check every rail of a long off-axis curl, including the near and far
// sides of overlapping turns. At separation the loose mesh must reproduce
// the perspective camera; after the handoff it must recover physical scale.
{
  const camera = new PerspectiveCamera(20, 1.25, 1, 160)
  camera.position.set(-30, 15, 55)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const origin = new Vector3(5, 7, 6)
  const view = tearView(500, p => {
    const q = p.clone().multiplyScalar(.1).add(origin).project(camera)
    return new Vector3(q.x * 250, -q.y * 200, 0)
  }, camera.quaternion.clone().invert())
  const curlAt = curl(32)
  const sample = (s, u) => {
    const { y, z } = curlAt(s)
    return new Vector3(u * stockWidth, y, z)
  }
  const center = rows => rows.flat().reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(rows.length * 2)
  const physical = projectStrip(32, sample, view.physical)
  const pivot = center(physical)
  const eye = origin.clone().applyMatrix4(camera.matrixWorldInverse)
    .multiply(new Vector3(10, -10, 10)).multiplyScalar(view.scale).add(pivot)
  physical.flat().forEach(p => p.sub(pivot))
  const screen = projectStrip(32, sample, view.screen)
  const offset = center(screen)
  const focal = 200 * camera.projectionMatrix.elements[5]
  const first = projectCurl(physical, eye, focal, 1)
  const last = projectCurl(physical, eye, focal, 0)
  const points = physical.flat(), projected = screen.flat()
  first.display.flat().forEach((p, i) => {
    assert.ok(p.clone().setZ(0).add(offset).distanceTo(projected[i]) < 1e-8)
    assert.ok(Math.abs(1 / (1 + first.perspective * p.z) - (1 + points[i].z / eye.z)) < 1e-8)
  })
  last.display.flat().forEach((p, i) => assert.ok(p.distanceTo(points[i]) < 1e-8))
}

// Perspective and the choice of outlet must only affect the handoff.
for (const yaw of [-Math.PI/2, -.48, 0, .48, Math.PI/2]) {
  for (const outlet of [-48.6, 0, 48.6]) {
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(0,1,0), yaw)
    const view = tearView(500, p => p.clone().addScalar(outlet).multiplyScalar(2 + p.z/100), rotation)
    const start = view.physical(new Vector3())
    for (const point of [new Vector3(stockWidth,0,0), new Vector3(0,pitch,0), new Vector3(0,0,pitch)]) {
      const mm = start.distanceTo(view.physical(point)) / tearView(500, p => p).scale
      assert.ok(Math.abs(mm - point.length()) < 1e-9)
    }
  }
}

// Same projected rectangle. The upper one must fall all the way down
// behind its neighbour, but land on top if they share depth.
function trial(z) {
  const sim = stripWorld()
  sim.resize(500, 500, 300)
  function platform(y, z) {
    const body = sim.create(1)
    fit(body, [-30, 30].map(t => [-40, 40].map(x => new Vector3(x, 0, t))), 12)
    body.position.set(250, y, z)
    sim.world.addBody(body)
    return body
  }
  const below = platform(498, 0), above = platform(400, z)
  let contacts = 0
  for (let i = 0; i < 600; i++) {
    sim.world.step(1/240)
    contacts += sim.world.contacts.filter(c => c.bi.mass && c.bj.mass).length
  }
  console.log({ z, contacts, height: below.position.y - above.position.y, asleep: sleeping(above) })
  return { contacts, height: below.position.y - above.position.y }
}
const apart = trial(90), touching = trial(0)
assert.equal(apart.contacts, 0)
assert.ok(Math.abs(apart.height) < .2)
assert.ok(touching.contacts && touching.height > 2)

// A smaller U drops through the missing lid of a larger U. Both curl
// around the x axis. The lower arc must only catch it at the bottom.
function nest() {
  const sim = stripWorld()
  sim.resize(500, 500, 300)
  function arc(radius, y) {
    const body = sim.create(1)
    const rows = Array.from({ length: 25 }, (_, i) => {
      const angle = Math.PI * (i/24 - .5)
      return [-30,30].map(x => new Vector3(x, radius*(Math.cos(angle)-2/Math.PI), radius*Math.sin(angle)))
    })
    fit(body, rows, 12)
    body.position.set(250, y + radius*2/Math.PI, 0)
    sim.world.addBody(body)
    return body
  }
  const outer = arc(70, 428), inner = arc(25, 385)
  const penetration = () => inner.position.y - outer.position.y + 45*2/Math.PI
  let first
  for (let i = 0; i < 960; i++) {
    sim.world.step(1/240)
    if (sim.world.contacts.some(c => c.bi.mass && c.bj.mass)) first ??= penetration()
  }
  const nested = penetration()
  console.log({ first, nested })
  assert.ok(first > 40 && first < 46)
  assert.ok(nested > 40 && nested < 46)
  assert.ok(sleeping(inner) && sleeping(outer))
}
nest()

// Throw a real single-pitch curl at the front stop. Allow one substep
// of penetration and check that it tips and settles on the visible floor.
function roll() {
  const sim = stripWorld()
  sim.resize(390, 800, 310)
  const body = sim.create(1)
  const profile = curl(1, 0, false)
  const rows = Array.from({ length: 49 }, (_, i) => {
    const { y, z } = profile(i/48)
    return [-stockWidth, stockWidth].map(x => new Vector3(x, -2*y, 2*z))
  })
  const points = rows.flat()
  const center = points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(points.length)
  points.forEach(p => p.sub(center))
  fit(body, rows, 48)
  body.position.set(180, 300, 0)
  body.angularVelocity.set(.01, .03, .025)
  body.velocity.z = 650
  sim.world.addBody(body)
  let furthest = 0
  for (let i = 0; i < 1440; i++) {
    sim.world.step(1/240)
    body.updateAABB()
    furthest = Math.max(furthest, body.aabb.upperBound.z, -body.aabb.lowerBound.z)
  }
  console.log({ furthest, floor: body.aabb.upperBound.y, tipped: body.quaternion.x })
  assert.ok(furthest >= 154 && furthest < 158)
  assert.ok(Math.abs(body.quaternion.x) > .2)
  assert.ok(sleeping(body) && Math.abs(body.aabb.upperBound.y - 800) < .1)
}
roll()

// Both canvases cover the same square, swapping depth at the centre.
const raster = depthBuffer()
raster.begin(10, 10)
function draw(canvas, slope) {
  const rows = [5,-5].map(y => [-5,5].map(x => new Vector3(x, y, x*slope)))
  const data = new Uint8ClampedArray(400)
  const image = { data, width: 10, height: 10 }
  const atlas = { data: [100,150,200,255], width: 1 }
  raster.draw({ canvas, putImageData() {} }, 0, 0, 0, rows, 1,
    [{ x: 0, y: 0, width: 1, height: 1 }], atlas, image)
  return data
}
draw('first', -1)
const second = draw('second', 1)
assert.equal(raster.pick(2,5).canvas, 'first')
assert.equal(raster.pick(7,5).canvas, 'second')
assert.equal(second[52*4+3], 0)
assert.equal(second[57*4+3], 255)
assert.ok(second[57*4+2] > second[57*4], 'printed side retains blue ink')
raster.begin(10, 10)
assert.equal(raster.pick(7,5).canvas, undefined, 'no stale grip after removing a strip')
