<script lang="ts">
import { onMount } from "svelte";
onMount(() => { void import("../demo"); });
const site = "https://livmo.markjaquith.com/";
import '@fontsource-variable/archivo/standard.css';
import '../style.css';
import Phone from '../Phone.svelte';

const repo = 'https://github.com/markjaquith/livmo';
import Printer from '../Printer.svelte';
const tailscale = `${repo}/blob/main/docs/operations.md#tailscale`;
const shareTitle = 'Livmo — Easy label printing in your browser';
const shareDescription = 'Design, save, and print labels from a browser with a DYMO LabelWriter 450, 450 Turbo, or 450 Twin Turbo. No installation needed.';
const shareAlt = 'Livmo: Easy label printing. In your browser. A LabelWriter 450 Twin Turbo prints “Hello, world!” beside the Livmo phone editor.';
</script>

<svelte:head>
    <title>Livmo — Print labels on your Mac without DYMO software</title>
    <meta name="description" content="Design, save and print labels from a browser or terminal. Livmo connects your Mac directly to a DYMO LabelWriter 450, 450 Turbo or 450 Twin Turbo over USB." />
    <link rel="canonical" href={site} />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Livmo" />
    <meta property="og:url" content={site} />
    <meta property="og:title" content={shareTitle} />
    <meta property="og:description" content={shareDescription} />
    <meta property="og:image" content={new URL('/livmo-og.png?v=2', site).href} />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content={shareAlt} />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content={shareTitle} />
    <meta name="twitter:description" content={shareDescription} />
    <meta name="twitter:image" content={new URL('/livmo-twitter.png?v=2', site).href} />
    <meta name="twitter:image:alt" content={shareAlt} />
</svelte:head>
    <header>
      <div class="brand"><img src="/roll.svg" alt="" width="48" height="40" />Livmo</div>
      <nav>
        <a href="/print">Print</a>
        <a href="#install">Install</a>
        <a href={repo}>GitHub</a>
      </nav>
    </header>
    <main>
      <section class="hero">
        <div class="intro">
          <h1>Easy label printing.<br /><span>In your browser.</span></h1>
          <p>Print from a browser to your USB-connected LabelWriter 450, 450 Turbo or 450 Twin Turbo. No installation needed.</p>
          <p>Install Livmo on your Mac to <a href="#phone">print from your phone</a> or use the CLI and REST API.</p>
          <div class="actions">
            <a class="action" href="/print">
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path id="blade" d="M3 5.7A11 11 0 0 1 21.5 6.5H12a5.5 5.5 0 0 0-5.46 4.85Z" />
                <use href="#blade" transform="rotate(120 12 12)" />
                <use href="#blade" transform="rotate(240 12 12)" />
              </svg>
              Print in browser
              <svg class="arrow" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M1 12h21M17 7.5l4.5 4.5-4.5 4.5" />
              </svg>
            </a>
            <span class="or">or</span>
            <a class="action install" href="#install">
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M16.9.5c.2 1.5-.5 3-1.4 4.1-1 1.1-2.4 1.8-3.8 1.7-.2-1.5.5-3 1.4-4C14 1.2 15.6.5 16.9.5ZM21.1 8.3a5.2 5.2 0 0 0-2.5 4.4c0 2.2 1.3 4 3.1 4.8-.4 1.3-1 2.5-1.9 3.7-1 1.4-2 2.5-3.5 2.5-1.4 0-2.1-.9-4-.9-1.8 0-2.7.9-4 .9-1.5 0-2.5-1.3-3.5-2.7C2 17 1 11.4 3.6 8.4A6 6 0 0 1 8.2 6.3c1.6 0 3.1 1 4 1s2.8-1.2 4.6-1.1c1.8 0 3.2.7 4.3 2.1Z" />
              </svg>
              Install on macOS
              <svg class="arrow" viewBox="0 0 12 24" aria-hidden="true">
                <path d="M6 1v21M1.5 17 6 21.5l4.5-4.5" />
              </svg>
            </a>
          </div>
        </div>
        <div class="demo" data-intro role="group" aria-label="Virtual DYMO LabelWriter 450">
          <div class="devices">
            <Printer locked />
            <div class="handset" inert><Phone /></div>
          </div>
          <span id="status" role="status" aria-atomic="true"></span>
        </div>
      </section>
      <section id="features">
        <h2>Simple but powerful.</h2>
        <div>
          <svg viewBox="0 0 100 76" aria-hidden="true">
            <g transform="rotate(-6 50 38)">
              <rect x="5" y="14" width="84" height="50" rx="6" />
              <text x="14" y="51" font-size="38" font-weight="850" letter-spacing="-2" fill="currentColor" stroke="none">Aa</text>
              <path d="M15 56h46M66 18h16m-8 0v40m-8 0h16" stroke="var(--red)" stroke-width="4" />
            </g>
          </svg>
          <h3>Visual editing</h3>
          <p>Choose fonts and format text right on the label.</p>
        </div>
        <div>
          <svg viewBox="0 0 100 76" aria-hidden="true">
            <rect x="17" y="7" width="76" height="44" rx="5" transform="rotate(7 55 29)" />
            <rect x="10" y="15" width="76" height="44" rx="5" />
            <g transform="rotate(-5 43 45)">
              <rect x="4" y="23" width="78" height="44" rx="5" />
              <path d="M14 36h34m-34 9h26m-26 9h38" />
              <path d="M56 21h18v32l-9-7-9 7z" fill="var(--red)" stroke="none" />
            </g>
          </svg>
          <h3>Saved labels</h3>
          <p>Save the labels you use often and reprint them anytime.</p>
        </div>
        <div>
          <svg viewBox="0 0 100 76" aria-hidden="true">
            <path d="M2 10h14M9 3v14m74-7h14M90 3v14M2 66h14M9 59v14m74-7h14m-7-7v14" stroke="var(--red)" />
            <rect x="9" y="10" width="81" height="56" rx="5" stroke-dasharray="5 4" />
            <path d="M19 21h22v20H19z" fill="var(--red)" stroke="none" />
            <path d="M48 24h31M48 33h23M19 51h60m-60 5h60" />
          </svg>
          <h3>Custom templates</h3>
          <p>Design a label layout once and reuse it with new text.</p>
        </div>
        <div>
          <svg viewBox="0 0 100 76" aria-hidden="true">
            <path d="M7 12h86v44H7z" fill="currentColor" />
            <path d="M1 52h98" stroke="var(--red)" stroke-width="6" />
            <path d="M16 6h68v55l-6 6H22l-6-6z" />
            <path d="M17 16h66" stroke-dasharray="5 4" />
            <path d="M39 31 27 41l12 10m22-20 12 10-12 10" stroke-width="5" />
            <path d="M55 26 45 56" stroke="var(--red)" stroke-width="5" />
          </svg>
          <h3>REST API</h3>
          <p>Install Livmo on your Mac to automate printing or build your own UI.</p>
        </div>
      </section>
      <section class="uninstall">
        <div>
          <h2>Remove the bloat.</h2>
          <p>Livmo talks directly to your Dymo printer over USB. No CUPS print queue. No Dymo software at all.</p>
        </div>
        <ul>
          <li>DYMO Connect for Desktop</li>
          <li>DYMO Label Software</li>
          <li>DYMO Web Service</li>
          <li>DYMO printer driver</li>
        </ul>
      </section>
      <section id="phone">
        <div>
          <h2>Print from your phone.</h2>
          <p>With an always-on Mac, you can connect Livmo directly to your Tailscale tailnet, so you can print right from your phone. Save the mobile-optimized web interface to your home screen and use it like an app.</p>
          <p><a href={tailscale}>Docs: Set up Tailscale</a></p>
        </div>
        <svg viewBox="0 0 520 230" role="img" aria-label="Your phone sends a print request to Livmo on your Mac over their shared Tailscale tailnet. The Mac sends the label over USB to a DYMO LabelWriter 450 Twin Turbo outside the tailnet.">
          <g fill="var(--paper)" stroke="currentColor" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">
            <rect x="4" y="25" width="350" height="200" rx="22" stroke="var(--red)" stroke-width="3" stroke-dasharray="7 9" />
            <rect x="93" y="3" width="172" height="44" stroke="none" />
            <!-- Tailscale_icon_blk_rgb.svg from https://tailscale.com/press -->
            <image href="/tailscale.svg" x="104" y="5" width="40" height="40" />
            <g transform="translate(22 37) rotate(-9 48 88)">
              <rect x="14" y="22" width="68" height="132" rx="13" />
              <path d="M41 31h14m-18 114h22"/>
              <rect x="24" y="64" width="48" height="29" rx="4"/>
              <path d="M32 74h26m-26 9h17" stroke-width="3"/>
              <rect x="24" y="101" width="48" height="17" rx="8" fill="var(--red)" stroke="none"/>
            </g>
            <path d="M122 120h55m-16-16 16 16-16 16" fill="none" stroke="var(--red)" stroke-width="7"/>
            <path d="M300 136C305 200 397 208 419 125" fill="none" />
            <rect x="195" y="71" width="126" height="88" rx="7" />
            <path d="M195 141h126m-73 19-4 17m24-17 4 17m-39 3h50"/>
            <rect x="211" y="85" width="94" height="42" rx="5" stroke-width="3" />
            <!-- Twin Turbo: curved lid, two feed buttons and separate label exits. -->
            <path d="M410 147v-33q0-32 29-32h48q29 0 29 32v33q0 15-11 15h-84q-11 0-11-15Z" fill="currentColor"/>
            <path d="M410 133v-19q0-32 29-32h48q29 0 29 32v19q-53-8-106 0Z"/>
            <path d="M412 115q51-7 102 0" stroke-width="3"/>
            <path d="M427 123h12m48 0h12" stroke="var(--red)" stroke-width="5"/>
            <path d="M417 142h38m16 0h38" stroke="var(--paper)"/>
            <path d="M421 142h31q0 29-11 42h-31q11-13 11-42Z" fill="var(--red)" stroke="none"/>
            <path d="M427 152h18m-19 7h12" stroke="var(--paper)" stroke-width="3"/>
          </g>
          <g fill="currentColor" text-anchor="middle" font-weight="750" font-size="23">
            <text x="202" y="33">Tailscale</text>
            <text x="258" y="115" font-size="26" font-weight="900" letter-spacing="-1">Livmo</text>
            <text x="386" y="207" font-size="20">USB</text>
            <text x="463" y="105" font-size="18" font-weight="900">DYMO</text>
          </g>
        </svg>
      </section>
      <section id="install">
        <div>
          <h2>Install on macOS.</h2>
          <p>For direct USB printing, <a href="/print">open the web editor</a>. Install Livmo for phone access, the CLI, and the REST API.</p>
          <p>Choose the size below the label preview. <strong>30252 Address</strong> is the default and the size used by the virtual printer. Five more sizes are available for testing: 30321, 30330, 30336, 30323 and 30256. These still need physical calibration.</p>
        </div>
        <div class="commands">
          <div class="install-box">
            <pre><code id="install-command">brew install markjaquith/tap/livmo
brew services start livmo</code></pre>
            <button id="copy" type="button" hidden aria-controls="install-command" aria-label="Copy install commands" title="Copy install commands">
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <g>
                  <rect x="8" y="8" width="13" height="13" rx="2" />
                  <path d="M15 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h1" />
                </g>
                <path class="check" d="m4 12 5 5L20 6" />
              </svg>
            </button>
          </div>
          <span id="copy-status" role="status"></span>
          <p>Then open <a href="http://127.0.0.1:9595/">127.0.0.1:9595</a> to make your first label.</p>
        </div>
      </section>
    </main>
    <footer>
      <span>Made by <a href="https://markjaquith.com/">Mark Jaquith</a></span>
      <a href={`${repo}#cli-and-configuration`}>CLI &amp; configuration</a>
    </footer>
    <div class="controls"><button id="clear-pile" type="button" hidden>Clear pile</button></div>
