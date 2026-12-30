export {};

  customElements.define('livmo-clock', class extends HTMLElement {
    private timer?: number;

    private update = () => {
      window.clearTimeout(this.timer);
      if (document.hidden) {
        this.textContent = '';
        return;
      }

      const now = new Date();
      // The iPhone status bar omits AM/PM even on a 12-hour clock.
      this.textContent = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
        .formatToParts(now)
        .filter(({ type }) => type === 'hour' || type === 'minute')
        .map(({ value }) => value)
        .join(':');
      this.timer = window.setTimeout(this.update, 60_000 - now.getTime() % 60_000);
    };

    connectedCallback() {
      document.addEventListener('visibilitychange', this.update);
      window.addEventListener('pageshow', this.update);
      this.update();
    }

    disconnectedCallback() {
      window.clearTimeout(this.timer);
      document.removeEventListener('visibilitychange', this.update);
      window.removeEventListener('pageshow', this.update);
    }
  });

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  for (const phone of document.querySelectorAll<HTMLElement>('.phone')) {
    const frame = phone.querySelector<HTMLElement>('.frame')!;
    function tilt(event: PointerEvent) {
      if (event.pointerType !== 'mouse' || reducedMotion.matches) return;
      // Measure the stationary wrapper so the rotation never feeds back into the angles.
      const { left, top, width, height } = phone.getBoundingClientRect();
      const angle = (fraction: number) => Math.max(-4, Math.min(4, (fraction - .5) * 8));
      frame.style.setProperty('--tilt-y', `${angle((event.clientX - left) / width)}deg`);
      frame.style.setProperty('--tilt-x', `${-angle((event.clientY - top) / height)}deg`);
    }
    function reset() {
      frame.style.removeProperty('--tilt-y');
      frame.style.removeProperty('--tilt-x');
    }
    phone.addEventListener('pointerenter', tilt);
    phone.addEventListener('pointermove', tilt);
    phone.addEventListener('pointerleave', reset);
    phone.addEventListener('pointercancel', reset);
    window.addEventListener('blur', reset);
    reducedMotion.addEventListener('change', reset);
  }

  for (const form of document.querySelectorAll<HTMLFormElement>('[data-livmo-phone]')) {
    const input = form.querySelector<HTMLInputElement>('input[type=text]')!;
    const print = form.querySelector('button')!;
    const measure = document.createElement('canvas').getContext('2d')!;
    measure.font = 'bold 100px Arial';

    // Fit the text inside the screenshot's 309px safe area, including wide glyphs.
    function fit() {
      const width = measure.measureText(input.value || input.placeholder).width;
      input.style.setProperty('--label-size', `${Math.min(14, 7600 / width)}cqw`);
    }
    fit();
    input.addEventListener('input', fit);
    input.addEventListener('focus', () => input.select());
    let intro = false;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (print.disabled) return;
      const text = input.value;
      if (navigator.maxTouchPoints) input.blur();
      window.dispatchEvent(new CustomEvent('livmo:print', { detail: { text, intro } }));
    });

    // The model tabs stay live even while the greeting is being typed.
    const demo = form.closest<HTMLElement>('.demo')!;
    const cursor = form.querySelector<SVGSVGElement>('.demo-pointer')!;
    const arrow = cursor.querySelector<SVGElement>('.arrow')!;
    const hand = cursor.querySelector<SVGElement>('.hand')!;
    const grabbing = cursor.querySelector<SVGElement>('.grabbing')!;
    const greeting = 'Hello, world!';
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let frame = 0;
    let chosen = false;
    demo.querySelector('.model-tabs')!.addEventListener('click', () => { chosen = true; }, { signal });
    function unlock() {
      demo.querySelectorAll<HTMLElement>('[inert]').forEach(el => el.inert = false);
    }
    function release() {
      controller.abort();
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      cursor.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
      cursor.remove();
      unlock();
      delete demo.dataset.intro;
    }
    window.addEventListener('pagehide', event => { if (!event.persisted) release(); }, { signal });
    if (import.meta.env.DEV) window.addEventListener('livmo:debug-print', release, { capture: true, signal });
    function chooseTwin() {
      unlock();
      demo.addEventListener('livmo:manual-pull', release, { signal });
      demo.querySelector('#tear')!.addEventListener('click', release, { capture: true, signal });
      window.addEventListener('livmo:print', release, { capture: true, signal });
      const tab = demo.querySelector<HTMLButtonElement>('#tab-twin')!;
      function click() {
        const stage = demo.querySelector<HTMLElement>('#printer')!;
        if (!chosen) tab.click();
        function pull() {
          const origin = cursor.isConnected
            ? new DOMPoint(2, 2).matrixTransform(cursor.getScreenCTM()!)
            : new DOMPoint();
          const left = origin.x + scrollX, top = origin.y + scrollY;
          const offset = cursor.clientWidth / 12;
          function follow(x: number, y: number, t: number) {
            hand.style.opacity = t < .08 ? '1' : '0';
            arrow.style.opacity = t >= .08 && t < 1 ? '1' : '0';
            grabbing.style.opacity = t === 1 ? '1' : '0';
            const dx = left + (x + scrollX - left) * t - offset;
            const dy = top + (y + scrollY - top) * t - offset;
            cursor.style.transform = `translate(${dx}px, ${dy}px)`;
          }
          stage.dispatchEvent(new CustomEvent('livmo:intro-pull', { detail: { follow, release, signal } }));
        }
        if (stage.hasAttribute('data-morphing')) {
          stage.addEventListener('livmo:model-ready', pull, { once: true, signal });
        } else pull();
      }
      if (reducedMotion.matches) {
        timer = window.setTimeout(click, 300);
        cursor.remove();
        return;
      }

      // Leave the tilted, clipped phone screen at the exact fingertip.
      const start = new DOMPoint(2, 2).matrixTransform(cursor.getScreenCTM()!);
      const size = cursor.getBoundingClientRect().width;
      cursor.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
      document.body.append(cursor);
      Object.assign(cursor.style, {
        left: '0', top: '0', width: `${size}px`, opacity: '1', zIndex: '110',
      });
      const origin = { x: start.x + scrollX, y: start.y + scrollY };
      const begun = performance.now();
      function move(now: number) {
        if (chosen) return click();
        const box = tab.getBoundingClientRect();
        const t = Math.min(1, Math.max(0, now - begun) / 720);
        const ease = t * t * (3 - 2 * t);
        const x = origin.x + (box.left + scrollX + box.width * .68 - origin.x) * ease;
        const y = origin.y + (box.top + scrollY + box.height * .57 - origin.y) * ease;
        const over = (el: Element) => {
          const r = el.getBoundingClientRect();
          return x-scrollX >= r.left && x-scrollX <= r.right && y-scrollY >= r.top && y-scrollY <= r.bottom;
        };
        const pointing = over(print) || over(tab);
        hand.style.opacity = pointing ? '1' : '0';
        arrow.style.opacity = pointing ? '0' : '1';
        cursor.style.transform = `translate(${x - size/12}px, ${y - size/12}px)`;
        if (t < 1) {
          frame = requestAnimationFrame(move);
        } else {
          const transform = cursor.style.transform;
          cursor.animate([
            { transform }, { transform: `${transform} scale(.75)`, offset: .25 },
            { transform, offset: .55 }, { transform },
          ], { duration: 360 });
          timer = window.setTimeout(click, 90);
        }
      }
      move(begun);
    }
    function press() {
      demo.addEventListener('livmo:printed', chooseTwin, { once: true, signal });
      intro = true;
      print.click();
      intro = false;
    }
    function typeNext() {
      input.value = reducedMotion.matches ? greeting : greeting.slice(0, input.value.length + 1);
      fit();
      if (input.value !== greeting) {
        timer = window.setTimeout(typeNext, input.value.endsWith(',') ? 155 : 65);
      } else if (reducedMotion.matches) {
        press();
      } else {
        // Keep the arrow tip and fingertip at (2, 2). Switch shapes at
        // the button's top edge, independent of the handset's CSS size.
        const edge = (print.offsetTop - parseFloat(getComputedStyle(cursor).top) - cursor.clientWidth / 12) / cursor.clientHeight;
        const pointer = cursor.animate([
          { opacity: 0, transform: 'translate(150%, -185%)' },
          { opacity: 1, offset: .2 },
          { opacity: 1, transform: `translate(48%, ${edge * 100}%)`, offset: .32 },
          { opacity: 1, transform: 'none', offset: .5 },
          { opacity: 1, transform: 'scale(.78)', offset: .6 },
          { opacity: 1, transform: 'none', offset: .75 },
          { opacity: 1, transform: 'none' },
        ], { duration: 800, easing: 'linear', fill: 'forwards' });
        for (const [shape, opacity] of [['.arrow', 1], ['.hand', 0]] as const) {
          cursor.querySelector(shape)!.animate([
            { opacity, easing: 'steps(1, end)' },
            { opacity: 1 - opacity, offset: .32 },
            { opacity: 1 - opacity },
          ], { duration: 800, fill: 'forwards' });
        }
        timer = window.setTimeout(() => {
          if (pointer.playState === 'idle') return;
          print.animate([{ backgroundColor: '#46100080' }, { backgroundColor: '#ffffff99' }], 190);
          press();
        }, 480);
      }
    }
    function startIntro() { timer = window.setTimeout(typeNext, 400); }
    if (document.readyState === 'complete') startIntro();
    else window.addEventListener('load', startIntro, { once: true, signal });
  }
