// Seconds on the recording's timeline. The motor spins up before paper moves.
export const startup = .5
export const cycle = 58228 / 48000
const splice = 2.08
const fade = .04
const padding = 1105 / 48000 // MP3 encoder + decoder delay without a Xing header

export function printerSound(onStartup: (time: number) => void) {
  let context: AudioContext | undefined
  let output: GainNode | undefined
  let muted = false
  function clip(name: string) {
    const bytes = fetch(`/${name}.mp3`).then(r => r.arrayBuffer()).catch(() => null)
    let decoded: Promise<AudioBuffer> | undefined
    return async (ctx: AudioContext) => {
      const data = await bytes
      if (!data) throw new Error('Missing printer sound')
      return decoded ??= ctx.decodeAudioData(data)
    }
  }
  const single = clip('single')
  const triple = clip('triple')
  const rip = clip('tear')

  // Only open the audio device from a user gesture. Loading or resuming it
  // must never block the spool, even if the browser denies audio entirely.
  async function play(sound: ReturnType<typeof clip>, schedule: (out: GainNode, buffer: AudioBuffer) => void) {
    try {
      if (!context || !output) {
        context = new AudioContext()
        output = context.createGain()
        output.connect(context.destination)
      }
      const ctx = context
      const [decoded] = await Promise.all([sound(ctx), ctx.resume()])
      if (ctx.state === 'running') schedule(output, decoded)
    } catch {
      // The visual demo also works offline or without Web Audio.
    }
  }

  let job = 0
  let shorten: ((count: number) => void) | undefined
  return {
    unlock() {
      // A tension crossing may happen after the activating pointer gesture.
      if (!muted) void play(rip, () => {})
    },
    print(epoch: number, copies: number) {
      const current = ++job
      shorten = count => { copies = count }
      if (muted && !output) return
      const multi = copies > 1
      void play(multi ? triple : single, (out, buffer) => {
        if (job !== current) return
        const now = performance.now() / 1000
        const elapsed = now - epoch
        // Preserve the first motor click on a cold device, or catch up
        // if the paper is already moving.
        if (elapsed < startup) onStartup(now)
        const ctx = out.context
        const start = ctx.currentTime - (elapsed < startup ? 0 : elapsed)
        const sources: AudioBufferSourceNode[] = []
        const motor = ctx.createGain()
        motor.connect(out)
        // Crossfade at matching points in the motor cycle. Two labels skip
        // one pitch; longer jobs repeat only the middle of the recording.
        function segment(at: number, offset: number, end?: number) {
          const when = Math.max(ctx.currentTime, start + at)
          const from = padding + offset + (when - start - at)
          if (from >= buffer.duration || (end !== undefined && when >= start + end + fade)) return
          const source = ctx.createBufferSource()
          source.buffer = buffer
          const gain = ctx.createGain()
          if (at) gain.gain.setValueAtTime(0, start + at).linearRampToValueAtTime(1, start + at + fade)
          source.connect(gain).connect(motor)
          source.start(when, from)
          if (end !== undefined) {
            gain.gain.setValueAtTime(1, start + end).linearRampToValueAtTime(0, start + end + fade)
            source.stop(start + end + fade)
          }
          sources.push(source)
        }
        if (!multi || copies === 3) segment(0, 0)
        else if (copies <= 2) {
          segment(0, 0, splice - cycle)
          segment(splice - cycle, splice)
        } else {
          segment(0, 0, splice)
          for (let i = 0; i < copies - 3; i++) {
            segment(splice + i * cycle, splice - cycle, i === copies - 4 ? undefined : splice + (i + 1) * cycle)
          }
        }
        shorten = count => {
          const end = start + startup + count * cycle
          motor.gain.setValueAtTime(1, end).linearRampToValueAtTime(0, end + fade)
          for (const source of sources) source.stop(end + fade)
        }
        if (multi && copies === 1) shorten(1)
      })
    },
    stopAfter(count: number) {
      shorten?.(count)
    },
    tear() {
      job++
      if (muted) return
      const at = performance.now()
      void play(rip, (out, buffer) => {
        const elapsed = (performance.now() - at) / 1000
        if (elapsed > .3) return
        const source = out.context.createBufferSource()
        source.buffer = buffer
        source.connect(out)
        source.start(0, padding + .08)
      })
    },
    toggle() {
      muted = !muted
      if (output) output.gain.setTargetAtTime(muted ? 0 : 1, output.context.currentTime, .005)
      return muted
    },
    destroy() {
      void context?.close()
    },
  }
}
