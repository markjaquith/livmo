import * as T from 'three'
import type { Rails } from './strip-world'

type Tile = { image: HTMLCanvasElement, x: number, y: number, width: number, height: number }

// One indexed mesh per strip. Duplicate only the seams where UVs jump
// between labels in the atlas. Triangle order also identifies the pick band.
function sheet(ink: Tile[], bands: number) {
  const texture = new T.CanvasTexture(ink[0]!.image)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4
  const geometry = new T.BufferGeometry()
  const bounds = geometry.boundingSphere = new T.Sphere()
  const count = ink.length * (bands + 1) * 2
  const position = new T.BufferAttribute(new Float32Array(count * 3), 3).setUsage(T.DynamicDrawUsage)
  const uv = new T.BufferAttribute(new Float32Array(count * 2), 2)
  const indices: number[] = []
  let k = 0
  for (const { image, x, y, width, height } of ink) {
    for (let i = 0; i <= bands; i++) {
      const v = 1 - (y + height * (1 - i / bands)) / image.height
      uv.setXY(k, x / image.width, v)
      uv.setXY(k + 1, (x + width) / image.width, v)
      if (i < bands) indices.push(k, k+1, k+2, k+3, k+2, k+1)
      k += 2
    }
  }
  geometry.setIndex(indices)
  geometry.setAttribute('position', position)
  geometry.setAttribute('uv', uv)
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { ink: { value: texture }, perspective: { value: 0 } },
    vertexShader: `
      uniform float perspective;
      varying vec2 st;
      varying vec3 surface;
      void main() {
        st = uv;
        surface = position;
        // Restore clip W for perspective-correct ink on the projected rails.
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0)
          / (1.0 + perspective * position.z);
      }`,
    fragmentShader: `
      uniform sampler2D ink;
      varying vec2 st;
      varying vec3 surface;
      void main() {
        vec3 n = normalize(cross(dFdx(surface), dFdy(surface)));
        vec3 paper = gl_FrontFacing ? texture2D(ink, st).rgb : vec3(.701, .672, .597);
        gl_FragColor = vec4(paper * (.63 + .37 * abs(n.z)), 1.0);
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  return {
    mesh,
    update(rows: Rails, perspective: number) {
      material.uniforms.perspective!.value = perspective
      let k = 0
      let radius2 = 0
      for (let j = 0; j < ink.length; j++) {
        for (let i = 0; i <= bands; i++) {
          const [a, b] = rows[j * bands + i]!
          position.setXYZ(k++, a.x, -a.y, a.z)
          position.setXYZ(k++, b.x, -b.y, b.z)
          radius2 = Math.max(radius2, a.lengthSq(), b.lengthSq())
        }
      }
      position.needsUpdate = true
      bounds.radius = Math.sqrt(radius2)
    },
    place(x: number, y: number, z: number, angle: number, held: boolean) {
      // Reserve the near half of the camera volume for captured paper.
      mesh.position.set(x, -y, held ? 4096 : z)
      mesh.rotation.z = -angle
    },
    remove() {
      mesh.removeFromParent()
      geometry.dispose()
      texture.dispose()
      material.dispose()
    },
  }
}

// The canvas travels with the page, so scrolling doesn't wait for JS.
// Crop to nearby paper with a little overscan, in coarse allocation steps.
export function gpuPile(layer: HTMLElement) {
  const canvas = document.createElement('canvas')
  canvas.className = 'pile-surface'
  canvas.setAttribute('aria-hidden', 'true')
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true })
  if (!gl) return
  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
  layer.append(canvas)
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(0, 1, 0, -1, 0, 16384)
  camera.position.z = 8192
  const ray = new T.Raycaster()
  ray.ray.direction.set(0, 0, -1)
  function draw() {
    const top = Math.floor(scrollY) - 96, bottom = top + innerHeight + 192
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const object of scene.children) {
      if (!(object instanceof T.Mesh)) continue
      const { x, y } = object.position
      const r = object.geometry.boundingSphere.radius + 2
      if (-y + r < top || -y - r > bottom) continue
      x0 = Math.min(x0, x - r)
      x1 = Math.max(x1, x + r)
      y0 = Math.min(y0, -y - r)
      y1 = Math.max(y1, -y + r)
    }
    const left = Math.max(0, Math.floor(x0)), upper = Math.max(top, Math.floor(y0))
    const w = Math.min(innerWidth, x1) - left, h = Math.min(bottom, y1) - upper
    const hidden = w <= 0 || h <= 0
    if (canvas.hidden !== hidden) canvas.hidden = hidden
    if (canvas.hidden) return
    const width = Math.min(innerWidth, Math.ceil(w / 256) * 256)
    const height = Math.min(bottom - top, Math.ceil(h / 256) * 256)
    const ratio = Math.min(2, devicePixelRatio, Math.sqrt(10_000_000 / (width * height)),
      renderer.capabilities.maxTextureSize / Math.max(width, height))
    const pixels = Math.ceil(width * ratio), lines = Math.ceil(height * ratio)
    if (canvas.width !== pixels || canvas.height !== lines) renderer.setSize(pixels, lines, false)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    canvas.style.transform = `translate(${left}px,${upper}px)`
    camera.left = left
    camera.right = left + width
    camera.top = -upper
    camera.bottom = -upper - height
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }
  window.addEventListener('scroll', draw)
  window.addEventListener('resize', draw)
  canvas.addEventListener('webglcontextrestored', draw)
  return {
    draw,
    add(ink: Tile[], bands: number) {
      const strip = sheet(ink, bands)
      scene.add(strip.mesh)
      return strip
    },
    pick(x: number, y: number) {
      ray.ray.origin.set(x, -y, camera.position.z)
      // WebGL's LessEqual depth test lets a later coincident strip win
      // (e.g. repeated reduced-motion drops at the same outlet).
      const hits = ray.intersectObjects(scene.children, false)
      let hit = hits[0]
      for (const next of hits) {
        if (next.distance !== hit?.distance) break
        hit = next
      }
      if (hit) return { mesh: hit.object, band: Math.floor(hit.faceIndex! / 2) }
    },
    clear() {
      canvas.hidden = true
      renderer.setSize(1, 1, false)
      renderer.renderLists.dispose()
    },
    destroy() {
      window.removeEventListener('scroll', draw)
      window.removeEventListener('resize', draw)
      canvas.removeEventListener('webglcontextrestored', draw)
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
