// Seconds on the recording's timeline. The motor spins up before paper moves.
export const startup = .5
export const cycle = 58228 / 48000
const fade = .04
const splice = 2.08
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
  async function play(sounds: ReturnType<typeof clip>[], schedule: (out: GainNode, buffers: AudioBuffer[]) => void) {
    try {
      if (!context || !output) {
        context = new AudioContext()
        output = context.createGain()
        output.connect(context.destination)
      }
      const ctx = context
      const buffers = sounds.map(sound => sound(ctx))
      const [decoded] = await Promise.all([Promise.all(buffers), ctx.resume()])
      if (ctx.state === 'running') schedule(output, decoded)
    } catch {
      // The visual demo also works offline or without Web Audio.
    }
  }

  let tail: GainNode | undefined
  let start = 0
  let burst = 0
  return {
    unlock() {
      // A tension crossing may happen after the activating pointer gesture.
      if (!muted) void play([rip], () => {})
    },
    print(epoch: number, index: number) {
      if (!index) {
        burst++
        tail = undefined
      }
      if (muted && !output) return
      const current = burst
      void play([single, triple], (out, clips) => {
        if (current !== burst) return
        const ctx = out.context
        if (!tail) {
          const now = performance.now() / 1000
          // Preserve the first motor click on a cold audio device. If the
          // paper is already moving, catch up instead of rewinding it.
          if (!index && now - epoch < startup) {
            start = ctx.currentTime
            onStartup(now)
          } else start = ctx.currentTime - (now - epoch)
        }
        // Each extra press replaces only the pending shutdown. Enter the
        // triple at 2.08s, then crossfade back one pitch on later presses.
        const join = splice + (index - 2) * cycle
        const when = Math.max(ctx.currentTime, start + (index ? join : 0))
        const offset = padding + when - start + (index ? splice - join : 0)
        const source = ctx.createBufferSource()
        source.buffer = clips[index ? 1 : 0]!
        if (offset >= source.buffer.duration) return
        const gain = ctx.createGain()
        if (tail) {
          tail.gain.setValueAtTime(1, when).linearRampToValueAtTime(0, when + fade)
          gain.gain.setValueAtTime(0, when).linearRampToValueAtTime(1, when + fade)
        }
        source.connect(gain).connect(out)
        source.start(when, offset)
        tail = gain
      })
    },
    tear() {
      burst++
      if (muted) return
      const at = performance.now()
      void play([rip], (out, clips) => {
        const elapsed = (performance.now() - at) / 1000
        if (elapsed > .3) return
        const source = out.context.createBufferSource()
        source.buffer = clips[0]!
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
