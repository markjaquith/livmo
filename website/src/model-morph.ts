import * as T from 'three'

export type Model = '450' | 'turbo' | 'twin'
// The Turbo is the neutral shape: the 450 adds a taller, deeper lid,
// and the Twin adds width. These coordinates also support mid-flight edits.
export type Shape = { tall: number, wide: number, split: number, name: string }
export const shapes = {
  '450': { tall: 1, wide: 0, split: 0, name: '450' },
  turbo: { tall: 0, wide: 0, split: 0, name: '450 Turbo' },
  twin: { tall: 0, wide: 1, split: 1, name: '450 Twin Turbo' },
}

function pop(t: number, overshoot = .09) {
  return t < .58 ? (1 + overshoot) * T.MathUtils.smootherstep(t, 0, .58)
    : 1 + overshoot * (1 - T.MathUtils.smootherstep(t, .58, 1))
}

function edit(from: string, to: string, t: number) {
  let common = 0
  while (common < from.length && from[common] === to[common]) common++
  const erase = from.length - common
  const steps = Math.round(t * (erase + to.length - common))
  return steps < erase ? from.slice(0, from.length - steps) : to.slice(0, common + steps - erase)
}

// Grow the case before opening the second bay. On the way back the
// cutters travel first, so they always have room inside the housing.
export function pose(from: Shape, to: Shape, ms: number): Shape {
  const opening = to.split > from.split
  const travel = Math.abs(to.split - from.split)
  const shell = Math.max(Math.abs(to.wide - from.wide), Math.abs(to.tall - from.tall))
  const bodyTime = 460 * Math.min(1, Math.sqrt(shell))
  const mouthTime = 390 * Math.sqrt(travel)
  if (ms >= bodyTime + mouthTime) return to
  const body = bodyTime ? pop((ms - (opening ? 0 : mouthTime)) / bodyTime) : 1
  const mouth = mouthTime ? pop((ms - (opening ? bodyTime : 0)) / mouthTime, opening ? .04 : .1) : 1
  return {
    tall: T.MathUtils.lerp(from.tall, to.tall, body),
    wide: T.MathUtils.lerp(from.wide, to.wide, body),
    split: T.MathUtils.lerp(from.split, to.split, mouth),
    name: edit(from.name, to.name, ms / (bodyTime + mouthTime)),
  }
}

export function modelMotion(initial: Model, stage: HTMLElement,
  paint: (shape: Shape, settled: boolean) => void) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let current: Shape = shapes[initial]
  let target = current
  let frame = 0
  function finish() {
    if (!stage.hasAttribute('data-morphing')) return
    cancelAnimationFrame(frame)
    current = target
    paint(current, true)
    delete stage.dataset.morphing
    stage.dispatchEvent(new Event('livmo:model-ready'))
  }
  function start(model: Model) {
    cancelAnimationFrame(frame)
    const from = current
    target = shapes[model]
    let previous = performance.now(), elapsed = 0
    stage.dataset.morphing = ''
    function tick(now: number) {
      // First-use shader compilation must not skip the expansion.
      elapsed += T.MathUtils.clamp(now - previous, 0, 50)
      previous = now
      current = pose(from, target, elapsed)
      if (reduced.matches || current === target) return finish()
      paint(current, false)
      frame = requestAnimationFrame(tick)
    }
    tick(previous)
  }
  return { start, finish, destroy: () => cancelAnimationFrame(frame) }
}

// All three mouldings use the same sequence of rings, from the top seam
// over the lid and down to the base. Blend positions, colors and normals
// so the reflections move with the shell, including in the shadow pass.
export function shellMorph(twin: T.Group, standard: T.Group, turbo: T.Group) {
  const bands = (body: T.Group) => body.children.filter((m): m is T.Mesh =>
    m instanceof T.Mesh && m.name === 'shell')
  const shell = bands(twin), tall = bands(standard), neutral = bands(turbo)
  for (const [i, mesh] of shell.entries()) {
    const geometry = mesh.geometry
    for (const key of ['position', 'normal', 'color'] as const) {
      if (!geometry.hasAttribute(key)) continue
      geometry.morphAttributes[key] = [tall[i]!, neutral[i]!].map(part => {
        const attr = part.geometry.getAttribute(key)
        if (attr.count !== geometry.getAttribute(key).count) throw Error('Incompatible shell rings')
        return attr
      })
    }
    mesh.updateMorphTargets()
  }

  const fascia = twin.getObjectByName('fascia')!
  const parts = fascia.children.map(part => {
    const mesh = part as T.Mesh
    const pos = mesh.geometry.getAttribute('position')
    return { mesh, side: Math.sign(part.position.x), pos, rest: pos.clone() }
  })
  return ({ tall, wide, split }: Shape) => {
    for (const mesh of shell) {
      mesh.morphTargetInfluences![0] = tall
      mesh.morphTargetInfluences![1] = 1 - wide - tall
    }
    const distance = 4.86 * Math.max(0, split)
    const pinch = T.MathUtils.smoothstep(split, .56, .8) * (1 - T.MathUtils.smoothstep(split, .8, .98))
    const squash = Math.max(0, -split)
    for (const { mesh, side, pos, rest } of parts) {
      if (side === 0) {
        // The plate edges follow the case; the two scallops stay under
        // the moving feed buttons, folding away at the centre line.
        for (let i = 0; i < pos.count; i++) {
          const x = rest.getX(i), r = Math.abs(x)
          const edge = T.MathUtils.smoothstep(r, 6.25, 8.05)
          const offset = T.MathUtils.lerp(distance - 4.86, (wide - 1) * 4.66, edge)
          pos.setX(i, Math.sign(x) * Math.max(0, r + offset))
        }
      } else {
        mesh.visible = side > 0 || distance > .01
        mesh.position.x = side * distance
        if (mesh.position.y < -1) continue
        // The nested slot layers overlap to form one opening. Narrow
        // their inner lips just before separation, then spring them back.
        for (let i = 0; i < pos.count; i++) {
          const x = rest.getX(i), y = rest.getY(i)
          const tip = T.MathUtils.smoothstep(-side*x, 2.5, 3.85)
          pos.setXY(i, x * (1 - squash), y * (1 + 2*squash - .52*pinch*tip))
        }
      }
      pos.needsUpdate = true
      mesh.geometry.computeBoundingSphere()
    }
  }
}
