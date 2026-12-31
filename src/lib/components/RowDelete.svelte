<script lang="ts">
  import { Button } from './ui/button/index.js';

  let { label, disabled, onclick }: {
    label: string;
    disabled: boolean;
    onclick: () => void;
  } = $props();
</script>

<Button class="deleteIcon mr-1 grid size-[30px] flex-none place-items-center bg-transparent p-0 text-[var(--text-muted)] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-[color-mix(in_srgb,var(--delete-color,var(--danger)),transparent_90%)] hover:text-[var(--delete-color,var(--danger))] focus-visible:text-[var(--delete-color,var(--danger))] max-[760px]:size-[38px] max-[760px]:opacity-100 [@media(hover:none)]:opacity-100 [&_svg]:size-[18px] [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:stroke-[1.9] [&_svg]:[stroke-linecap:round] [&_svg]:[stroke-linejoin:round]"
  type="button" variant="ghost" size="icon-sm" {onclick} {disabled} aria-label={label}>
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 3h6l1 2h4v2H4V5h4l1-2Z"></path>
    <path d="M6 9h12l-1 12H7L6 9Z"></path>
    <path d="M10 12v6M14 12v6"></path>
  </svg>
</Button>
