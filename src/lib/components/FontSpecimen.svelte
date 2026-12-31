<script lang="ts">
  import { browseFace, standardSample } from '../google-fonts';

  let { family, bold, italic, uppercase }: {
    family: string; bold: boolean; italic: boolean; uppercase: boolean;
  } = $props();
  let face = $state('');
  let failed = $state(false);
  const sentence = $derived(uppercase ? standardSample.toUpperCase() : standardSample);

  $effect(() => {
    const controller = new AbortController();
    const installed: FontFace[] = [];
    const name = family, weight = bold, slant = italic;
    face = '';
    failed = false;
    // Skip transient rows during a fling or a fast search.
    const timer = setTimeout(async () => {
      try {
        const fonts = await browseFace(name, weight, slant, controller.signal);
        if (controller.signal.aborted) return;
        if (!fonts.length) throw Error('No preview face');
        for (const font of fonts) {
          document.fonts.add(font);
          installed.push(font);
        }
        face = fonts[0]!.family;
      } catch {
        if (!controller.signal.aborted) failed = true;
      }
    }, 100);
    return () => {
      clearTimeout(timer);
      controller.abort();
      for (const font of installed) document.fonts.delete(font);
    };
  });

  function fit(node: HTMLElement) {
    const observer = new ResizeObserver(() => {
      const text = node.firstElementChild as HTMLElement;
      if (!text.offsetWidth) return;
      text.style.transform = `scale(${Math.min(1, node.clientWidth / text.offsetWidth, node.clientHeight / text.offsetHeight)})`;
    });
    observer.observe(node);
    observer.observe(node.firstElementChild!);
    return () => observer.disconnect();
  }
</script>

<div class="row" style:font-family={face || undefined} style:font-weight={bold ? 700 : 400}
  style:font-style={italic ? 'italic' : 'normal'}>
  <div class="name" {@attach fit}><span>{family}</span></div>
  {#if face}
    <div class="sentence" {@attach fit}><span>{sentence}</span></div>
  {:else}
    <small>{failed ? 'Preview unavailable' : 'Loading…'}</small>
  {/if}
</div>

<style>
  .row { display: grid; align-items: center; grid-template-columns: 21% minmax(0, 1fr); gap: 16px; font-size: 26px; }
  .name, .sentence { display: flex; align-items: center; min-width: 0; overflow: hidden; height: 52px; }
  span { flex: none; white-space: nowrap; transform-origin: left center; }
  .name { font-size: 22px; }
  small { font-size: 13px; color: #596174; }
  @media (max-width: 760px) {
    .row { grid-template-columns: minmax(0, 1fr); gap: 0; font-size: 22px; }
    .name { height: 32px; font-size: 18px; }
    .sentence { height: 56px; }
    .sentence span { white-space: normal; width: 100%; line-height: 1.2; overflow-wrap: anywhere; }
  }
</style>
