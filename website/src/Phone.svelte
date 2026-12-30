<div class="phone">
  <div class="frame">
    <span class="volume" aria-hidden="true"></span>
    <span class="power" aria-hidden="true"></span>
    <div class="glass">
      <div class="screen">
        <div class="status" aria-hidden="true">
          <livmo-clock></livmo-clock>
          <span class="camera"></span>
          <svg viewBox="0 0 68 14" fill="currentColor">
            <path d="M0 13V9h3v4zm5 0V7h3v6zm5 0V4h3v9zm5 0V1h3v12z"/>
            <path d="M23 5q9-8 18 0l-2 2q-7-6-14 0zm3 3q6-5 12 0l-2 2q-4-3-8 0zm3 3q3-3 6 0l-3 3z"/>
            <rect x="46" y="2" width="19" height="11" rx="3" fill="none" stroke="currentColor"/>
            <rect x="48" y="4" width="15" height="7" rx="1"/>
            <path d="M67 5v5q2-2 0-5"/>
          </svg>
        </div>
        <form data-livmo-phone aria-label="Label printer demo">
          <img src="/phone/editor.webp" width="1080" height="1950" alt="" draggable="false"/>
          <input
            type="text" aria-label="Label text, up to 22 characters" maxlength="22"
            placeholder="Your label" autocomplete="off"
            enterkeyhint="go" required pattern=".*\S.*" title="Enter some label text"
          />
          <fieldset class="rolls" aria-label="Print roll" hidden>
            <label><input type="radio" name="roll" value="left" />Left</label>
            <label><input type="radio" name="roll" value="right" checked />Right</label>
          </fieldset>
          <button type="submit">Print</button>
          <svg class="demo-pointer" viewBox="0 0 24 28" aria-hidden="true">
            <path class="arrow" d="M2 2 21 16 12.8 17 17 25 12 27 8 18 2 23Z" fill="#111827"
              stroke="white" stroke-width="1.8" stroke-linejoin="round"/>
            <g class="hand" opacity="0" fill="white" stroke="#111827" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round">
              <path d="M0 14V4a2 2 0 0 1 4 0v6a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v5c0 4-2 5-2 9H2c0-3-2-4-4-7l-4-6c-1.2-2 1-3.6 3-2Z"/>
              <path d="M4 10v4m4-3v3m4-2v3"/>
            </g>
            <g class="grabbing" opacity="0" transform="translate(-10 -11)" fill="white"
              stroke="#111827" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round">
              <path d="M5 13V8a2.2 2.2 0 0 1 4.4 0V6a2.2 2.2 0 0 1 4.4 0v1a2.2 2.2 0 0 1 4.4 0v2a2.1 2.1 0 0 1 4.2 0v5c0 4-3 5-3 9H8c0-3-2-4-4-6l-2-3c-1.6-2.6.8-4.2 3-1Z"/>
              <path d="M9.4 8v3m4.4-4v4m4.4-2v3M5 13l2 2"/>
            </g>
          </svg>
        </form>
      </div>
    </div>
  </div>
</div>



<style>
  .phone {
    width: 100%;
    aspect-ratio: 392 / 752;
    container-type: inline-size;
    position: relative;
    isolation: isolate;
  }
  .phone::before {
    content: "";
    position: absolute;
    inset: 96% -8% -8%;
    background: radial-gradient(ellipse, #38241055, transparent 68%);
    filter: blur(2cqw);
  }
  .frame {
    position: absolute;
    inset: 0;
    transform: perspective(440cqw) rotateY(calc(-12deg + var(--tilt-y, 0deg)))
      rotateX(calc(4deg + var(--tilt-x, 0deg))) rotateZ(3deg);
    border-radius: 15cqw;
    background: linear-gradient(165deg, #393938, #f9f8f4 5%, #696965 12%, #c3bfb6 42%, #555450 79%, #f4efe5 96%, #484743);
    box-shadow:
      inset 0 0 0 .35cqw #3b3935,
      inset 0 0 0 .6cqw #ffffff88,
      -.45cqw .3cqw .2cqw #3c3a36,
      -1.6cqw 1cqw .3cqw #949089,
      -2cqw 1.2cqw .2cqw #343332,
      -4cqw 6cqw 9cqw #39250e38;
  }
  @media (prefers-reduced-motion: no-preference) {
    .frame { transition: transform 220ms ease-out; }
  }
  .volume, .power {
    position: absolute;
    width: 1.6cqw;
    height: 14cqw;
    top: 26%;
    left: -2.8cqw;
    border-radius: 1cqw;
    background: linear-gradient(#ece9e3, #504e4b 6%, #817d76 87%, #ded9ce);
    box-shadow: 0 0 .4cqw #111, 0 17cqw #66645f, 0 17cqw .4cqw #111;
  }
  .power {
    left: auto;
    right: -1cqw;
    top: 31%;
    height: 22cqw;
    box-shadow: 0 0 .4cqw #111;
  }
  .glass, .screen {
    position: absolute;
    inset: 1.15cqw;
    border-radius: 14cqw;
    background: #090909;
    box-shadow: inset 0 0 0 .4cqw #444;
  }
  .screen {
    inset: 2.93cqw;
    border-radius: 11cqw;
    overflow: hidden;
    background: white;
    box-shadow: none;
    color: #090909;
  }
  .status {
    height: calc(50 / 720 * 100%);
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 8% 0 12%;
    font: bold 4.25cqw Arial, sans-serif;
  }
  livmo-clock { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .status svg { width: 17cqw; }
  .camera {
    position: absolute;
    left: 35%;
    width: 30%;
    height: 7.6cqw;
    border-radius: 6cqw;
    background: radial-gradient(circle at 86% 50%, #34394a, #0f1019 4%, black 6%);
  }
  .screen::after {
    content: "";
    position: absolute;
    bottom: 2.4cqw;
    left: 32%;
    width: 36%;
    height: 1.2cqw;
    border-radius: 1cqw;
    background: currentColor;
  }
  form {
    position: relative;
    margin: 0;
    height: calc(650 / 720 * 100%);
  }
  img { display: block; width: 100%; height: 100%; pointer-events: none; }
  /* Replace the legacy icon in the 1080 × 1950 editor screenshot. */
  form::after {
    content: '';
    position: absolute;
    left: calc(33 / 1080 * 100%);
    top: calc(39 / 1950 * 100%);
    width: calc(132 / 1080 * 100%);
    height: calc(132 / 1950 * 100%);
    background: white url('/roll.svg') center / contain no-repeat;
    pointer-events: none;
  }
  .demo-pointer {
    position: absolute;
    left: 60%;
    top: 90%;
    width: 13cqw;
    overflow: visible;
    opacity: 0;
    pointer-events: none;
    transform-origin: 8% 7%;
    filter: drop-shadow(0 .6cqw .8cqw #0006);
  }
  /* Coordinates in the 360 × 650 mobile app capture, stored at 3×. */
  .rolls {
    position: absolute;
    inset: 70% 4.44% 18%;
    margin: 0;
    border: 1px solid #cbd5e1;
    padding: 1.1cqw;
    border-radius: 2.4cqw;
    background: #f1f5f9;
    min-width: 0;
  }
  .rolls:not([hidden]) { display: flex; }
  .rolls::before {
    content: "";
    position: absolute;
    inset: 1.1cqw 50% 1.1cqw 1.1cqw;
    border-radius: 1.6cqw;
    background: #111827;
  }
  .rolls:has([value=right]:checked)::before { transform: translateX(100%); }
  @media (prefers-reduced-motion: no-preference) {
    .rolls::before { transition: transform .3s cubic-bezier(.2,.8,.2,1); }
    .rolls label { transition: color .2s; }
  }
  .rolls label {
    position: relative;
    display: grid;
    place-items: center;
    flex: 1;
    border-radius: 1.6cqw;
    color: #334155;
    font: bold 6cqw Arial, sans-serif;
  }
  .rolls input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
  .rolls label:has(:checked) { color: white; }
  .rolls label:has(:focus-visible) { outline: 2px solid #2155c2; }
  .rolls:disabled input { cursor: wait; }
  input[type=text], button {
    position: absolute;
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 1.6cqw;
    appearance: none;
    background: transparent;
    touch-action: manipulation;
  }
  input[type=text] {
    inset: calc(205 / 650 * 100%) auto auto calc(5 / 360 * 100%);
    width: calc(350 / 360 * 100%);
    height: calc(110 / 650 * 100%);
    text-align: center;
    font: bold var(--label-size, 12cqw)/1 Arial, sans-serif;
    color: #111827;
    caret-color: #d9480f;
  }
  input[type=text]:focus { font-size: max(16px, var(--label-size, 12cqw)); }
  button {
    top: calc(542 / 650 * 100%);
    left: calc(16 / 360 * 100%);
    width: calc(328 / 360 * 100%);
    height: calc(90 / 650 * 100%);
    color: transparent;
    cursor: pointer;
  }
  /* The orange button artwork is part of the editor screenshot. */
  button:disabled {
    cursor: wait;
    background: #ffffff99;
    backdrop-filter: grayscale(1);
  }
  @media (forced-colors: active) {
    button { background: ButtonFace; color: ButtonText; border: 1px solid; }
  }
  input:focus, button:focus-visible { outline: max(2px, .9cqw) solid #2155c2; outline-offset: 0; }
  @media (hover: hover) {
    input:hover { box-shadow: inset 0 0 0 .65cqw #d9480f; }
    button:enabled:hover { background: #65180024; }
  }
  button:enabled:active { background: #46100050; box-shadow: inset 0 1cqw 2cqw #45140055; }
</style>
