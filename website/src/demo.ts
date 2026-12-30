import './phone';

import { setupPrinter, type IntroPull } from './printer';

if (import.meta.env.DEV) void import('./physics-panel');

const copy = document.querySelector<HTMLButtonElement>('#copy')!;
const command = document.getElementById('install-command')!;
const copyStatus = document.getElementById('copy-status')!;
let copying = false;
let reset: number | undefined;
copy.hidden = !navigator.clipboard?.writeText;
copy.onclick = async () => {
  if (copying) return;
  copying = true;
  window.clearTimeout(reset);
  try {
    await navigator.clipboard.writeText(command.textContent!);
    copy.classList.add('copied');
    copyStatus.textContent = 'Install commands copied.';
    reset = window.setTimeout(() => {
      copy.classList.remove('copied');
      copyStatus.textContent = '';
    }, 2000);
  } catch {
    copy.classList.remove('copied');
    window.getSelection()?.selectAllChildren(command);
    copyStatus.textContent = 'Press ⌘C to copy the selected commands.';
  } finally {
    copying = false;
  }
};

const stage = document.querySelector<HTMLElement>('#printer')!;
const rolls = document.querySelector<HTMLFieldSetElement>('[data-livmo-phone] .rolls')!;
const printer = setupPrinter(document.querySelector<HTMLElement>('.machine')!,
  document.querySelector<HTMLButtonElement>('#clear-pile')!, value => { rolls.hidden = value !== 'twin'; }, true);
stage.addEventListener('livmo:intro-pull', event => printer.introPull((event as CustomEvent<IntroPull>).detail));
const status = document.querySelector('.demo > #status')!;
stage.addEventListener('livmo:tear', () => {
  status.textContent = 'Label strip torn off.';
});
let count = 0;
const print = document.querySelector<HTMLButtonElement>('[data-livmo-phone] button')!;
stage.addEventListener('livmo:printed', () => {
  print.disabled = false;
  rolls.disabled = false;
});
window.addEventListener('livmo:print', (event) => {
  const { text, intro } = (event as CustomEvent<{text: string, intro?: boolean}>).detail;
  send(text, intro);
});
if (import.meta.env.DEV) window.addEventListener('livmo:debug-print', () => {
  const text = document.querySelector<HTMLInputElement>('[data-livmo-phone] input[type=text]')!.value;
  send(text || 'Hello, world!', false, 6);
});
function send(text: string, intro = false, copies = 1) {
  const roll = !rolls.hidden && rolls.querySelector('[value=left]:checked') ? 'left' : 'right';
  if (!printer.print(text, roll, intro, undefined, copies)) return;
  rolls.disabled = true;
  print.disabled = true;
  status.textContent = `Virtual label ${++count} sent to ${rolls.hidden ? 'printer' : `${roll} roll`}: ${text}`;
}
window.addEventListener('pagehide', event => {
  if (!event.persisted) printer.destroy();
});
