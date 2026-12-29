// Seconds on the recording's timeline. The motor spins up before paper moves.
export const startup = .5
export const cycle = 58228 / 48000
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
  return {
    unlock() {
      // A tension crossing may happen after the activating pointer gesture.
      if (!muted) void play(rip, () => {})
    },
    print(epoch: number) {
      const current = ++job
      if (muted && !output) return
      void play(single, (out, buffer) => {
        if (job !== current) return
        const now = performance.now() / 1000
        const elapsed = now - epoch
        // Preserve the first motor click on a cold device, or catch up
        // if the paper is already moving.
        if (elapsed < startup) onStartup(now)
        const offset = padding + (elapsed < startup ? 0 : elapsed)
        if (offset >= buffer.duration) return
        const source = out.context.createBufferSource()
        source.buffer = buffer
        source.connect(out)
        source.start(0, offset)
      })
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
