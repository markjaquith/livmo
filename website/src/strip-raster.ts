import type { Vector3 } from 'three'
import type { Rails } from './strip-world'

type Ink = { x: number, y: number, width: number, height: number }

// Shared orthographic depth test for the loose canvases, in DOM order.
// An earlier canvas stays visible wherever a later fragment fails. The
// same winning triangle selects the material under the pointer.
export function depthBuffer() {
  let width = 0, height = 0
  // Labels can be thousands of pixels apart on the page. Reuse scanlines
  // only for rows touched by paper instead of allocating a page-sized map.
  type Line = { depths: Float32Array, hits: Int32Array }
  const lines = new Map<number, Line>()
  const spare: Line[] = []
  const owners: HTMLCanvasElement[] = []
  function begin(w: number, h: number) {
    if (width !== w) spare.length = 0
    else for (const line of lines.values()) spare.push(line)
    lines.clear()
    width = w
    height = h
    owners.length = 0
  }
  function scanline(y: number) {
    let line = lines.get(y)
    if (!line) {
      line = spare.pop() ?? { depths: new Float32Array(width), hits: new Int32Array(width) }
      line.depths.fill(-Infinity)
      line.hits.fill(0)
      lines.set(y, line)
    }
    return line
  }
  function pick(x: number, y: number) {
    const hit = lines.get(Math.floor(y))?.hits[Math.floor(x)] || 0
    return { canvas: owners[(hit & 15) - 1], band: hit >>> 4 }
  }
  function draw(ctx: CanvasRenderingContext2D, left: number, top: number, z: number,
    rows: Rails, bands: number, ink: Ink[], atlas: ImageData, image: ImageData) {
    const owner = owners.push(ctx.canvas)
    const cx = left + image.width / 2, cy = top + image.height / 2
    const pixels = image.data, source = atlas.data
    pixels.fill(0)
    // The two triangles share the diagonal b-c. Reverse both material
    // axes for the second one to keep winding and ink continuous.
    function triangle(a: Vector3, b: Vector3, c: Vector3, i: number, flip: boolean) {
      const ux = b.x-a.x, uy = b.y-a.y, vx = c.x-a.x, vy = c.y-a.y
      const det = ux*vy - uy*vx
      if (Math.abs(det) < 1e-6) return
      const x0 = Math.max(0, Math.ceil(cx + Math.min(a.x,b.x,c.x) - .5))
      const x1 = Math.min(width-1, Math.floor(cx + Math.max(a.x,b.x,c.x) - .5))
      const y0 = Math.max(0, Math.ceil(cy + Math.min(a.y,b.y,c.y) - .5))
      const y1 = Math.min(height-1, Math.floor(cy + Math.max(a.y,b.y,c.y) - .5))
      const map = ink[Math.floor(i / bands)]!
      const shade = 1 - .19 * (1 - Math.min(1, Math.abs(det) / (a.distanceTo(b)*a.distanceTo(c))))
      const du = vy/det, dv = -uy/det
      for (let y = y0; y <= y1; y++) {
        const { depths, hits } = scanline(y)
        const dx = x0+.5-cx-a.x, dy = y+.5-cy-a.y
        let u = (dx*vy-dy*vx)/det, v = (dy*ux-dx*uy)/det
        for (let x = x0; x <= x1; x++, u += du, v += dv) {
          if (u < -1e-6 || v < -1e-6 || u+v > 1.000001) continue
          const depth = z+a.z+u*(b.z-a.z)+v*(c.z-a.z)
          if (depth < depths[x]!) continue
          depths[x] = depth
          hits[x] = (i << 4) | owner
          const out = ((y-top)*image.width+x-left)*4
          let r = 218, g = 214, blue = 203
          if (det < 0) {
            const tx = map.x + Math.round((flip ? 1-u : u)*(map.width-1))
            const ty = map.y + Math.round((1-(i%bands+(flip ? 1-v : v))/bands)*(map.height-1))
            const offset = (ty*atlas.width+tx)*4
            r = source[offset]!
            g = source[offset+1]!
            blue = source[offset+2]!
          }
          pixels[out] = r*shade
          pixels[out+1] = g*shade
          pixels[out+2] = blue*shade
          pixels[out+3] = 255
        }
      }
    }
    for (let i = 0; i < rows.length-1; i++) {
      const [a,b] = rows[i]!, [c,d] = rows[i+1]!
      triangle(a,b,c,i,false)
      triangle(d,c,b,i,true)
    }
    ctx.putImageData(image, 0, 0)
  }
  return { begin, draw, pick }
}
