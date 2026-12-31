import { defineParams } from '@sveltejs/kit/params';

// Both URLs use one page so changing document kind keeps the editor mounted.
export const params = defineParams({
  library: kind => kind === 'label' || kind === 'template' ? kind : undefined
});
