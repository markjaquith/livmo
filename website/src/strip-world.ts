import { Body, Box, GSSolver, Plane, Quaternion as Rotation, Vec3, World } from 'cannon-es'
import { Matrix4, Quaternion, Vector3 } from 'three'
import { settings } from './physics-settings'

export type Rails = (readonly [Vector3, Vector3])[]
export const sleeping = (body: Body) => body.sleepState === Body.SLEEPING

// CSS pixels, seconds, y down and z towards the viewer. The two depth
// stops leave room for about two curled labels to pass one another.
export function stripWorld() {
  const solver = new GSSolver()
  solver.iterations = 14
  const world = new World({ gravity: new Vec3(0, 1150, 0), allowSleep: true, solver })
  // Cull distant walls before testing individual panels. Plane bounding
  // spheres are infinite; only narrowphase panel tests make contacts.
  world.broadphase.useBoundingBoxes = true
  const contact = world.defaultContactMaterial
  contact.friction = .48
  contact.contactEquationRelaxation = 4
  function wall(x: number, y: number, z: number) {
    const body = new Body({ shape: new Plane() })
    body.quaternion.setFromVectors(new Vec3(0, 0, 1), new Vec3(x, y, z))
    world.addBody(body)
    return body
  }
  wall(1, 0, 0)
  const right = wall(-1, 0, 0), ground = wall(0, -1, 0)
  const front = wall(0, 0, -1), back = wall(0, 0, 1)
  function resize(width: number, floor: number, depth: number, reduced = false) {
    right.position.x = width
    ground.position.y = floor
    front.position.z = depth / 2
    back.position.z = -depth / 2
    for (const body of world.bodies) {
      body.aabbNeedsUpdate = true
      if (body.mass) contain(body, reduced)
    }
  }
  function contain(body: Body, reduced = false) {
    body.updateAABB()
    const { lowerBound: lo, upperBound: hi } = body.aabb
    const p = body.position
    p.x += Math.max(0, -lo.x) + Math.min(0, right.position.x - hi.x)
    p.y += reduced ? ground.position.y - hi.y : Math.min(0, ground.position.y - hi.y)
    p.z += Math.max(0, back.position.z - lo.z) + Math.min(0, front.position.z - hi.z)
    body.aabbNeedsUpdate = true
    body.wakeUp()
  }
  function tune(body: Body) {
    contact.restitution = settings.restitution!
    body.linearDamping = 1 - (1 - settings.airDrag!) ** 60
    body.angularDamping = .95
  }
  function create(length: number) {
    const body = new Body({ mass: Math.sqrt(length), sleepSpeedLimit: 7, sleepTimeLimit: .45 })
    tune(body)
    return body
  }
  return { world, create, tune, resize, contain }
}

// A thin oriented slab per short chord, including the return side of each
// curl. Never span the hollow centre. Reuse the compound through recoil.
export function fit(body: Body, rows: Rails, bands: number) {
  const across = new Vector3(), along = new Vector3(), normal = new Vector3()
  const center = new Vector3(), matrix = new Matrix4(), q = new Quaternion()
  const stride = Math.max(1, Math.round(bands / 12))
  let index = 0
  for (let i = 0; i < rows.length - 1; i += stride) {
    const [a, b] = rows[i]!, [c, d] = rows[Math.min(rows.length - 1, i + stride)]!
    center.copy(a).add(b).add(c).add(d).multiplyScalar(.25)
    across.copy(b).sub(a).add(d).sub(c).multiplyScalar(.5)
    along.copy(c).sub(a).add(d).sub(b).multiplyScalar(.5)
    const width = across.length(), length = along.length()
    normal.crossVectors(across, along).normalize()
    if (!normal.lengthSq()) continue
    across.normalize()
    along.crossVectors(normal, across)
    q.setFromRotationMatrix(matrix.makeBasis(across, along, normal))
    const shape = body.shapes[index] as Box | undefined
    const half = new Vec3(width / 2, length / 2 + .18, Math.max(.85, width * .022))
    if (shape) {
      shape.halfExtents.copy(half)
      shape.updateConvexPolyhedronRepresentation()
      shape.updateBoundingSphereRadius()
    } else {
      // Defer mass and bounds until all panels are present (addShape
      // recomputes both for every insertion on a long roll).
      const panel = new Box(half)
      panel.body = body
      body.shapes.push(panel)
      body.shapeOffsets.push(new Vec3())
      body.shapeOrientations.push(new Rotation())
    }
    body.shapeOffsets[index]!.set(center.x, center.y, center.z)
    body.shapeOrientations[index]!.set(q.x, q.y, q.z, q.w)
    index++
  }
  body.shapes.length = body.shapeOffsets.length = body.shapeOrientations.length = index
  body.updateBoundingRadius()
  body.updateMassProperties()
  body.aabbNeedsUpdate = true
  body.wakeUp()
}
