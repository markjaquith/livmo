<script lang="ts">
  import type { EditorEngine, PrinterStatus, VirtualPrinter } from './editor-engine';
  import type { Snippet } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import { onDestroy, onMount, untrack } from 'svelte';
  import GoogleFonts from './components/GoogleFonts.svelte';
  import { alias, googleFamily } from './google-fonts';
  import { beforeNavigate, goto } from '$app/navigation';
  import { Editor, Extension, type JSONContent } from '@tiptap/core';
  import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
  import { Decoration, DecorationSet } from '@tiptap/pm/view';
  import StarterKit from '@tiptap/starter-kit';
  import { BubbleMenu } from '@tiptap/extension-bubble-menu';
  import { TextStyle } from '@tiptap/extension-text-style';
  import FontFamily from '@tiptap/extension-font-family';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { cn } from '#lib/utils.js';
  import { shellQuote } from '#lib/frontend-command.js';
  import PrintHistory from '#lib/components/PrintHistory.svelte';
  import CommandPalette, { type Command } from '#lib/components/CommandPalette.svelte';
  import Copy from '@lucide/svelte/icons/copy';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import LayoutTemplate from '@lucide/svelte/icons/layout-template';
  import Monitor from '@lucide/svelte/icons/monitor';
  import Moon from '@lucide/svelte/icons/moon';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Save from '@lucide/svelte/icons/save';
  import Scaling from '@lucide/svelte/icons/scaling';
  import Scroll from '@lucide/svelte/icons/scroll';
  import Sun from '@lucide/svelte/icons/sun';
  import RowDelete from '#lib/components/RowDelete.svelte';
  import { stock, stocks } from './label-stock';
  import type { PrintHistoryEntry } from '#lib/print-history.js';
  import { libraryEntry, parseStoredContent } from '#lib/label-library.js';
  import {
    extractTemplateVariables,
    renderTemplateText,
    hasTemplateValue,
    getLabelTextLayout,
    plainTextFromLines,
    renderTemplateContent,
    resolveFontCss,
    richTextFonts,
    tiptapDocFromLines,
    type LabelRecord,
    type LabelFitMode,
    type TipTapDoc
  } from '#lib/label.js';

  type ToastKind = 'info' | 'success' | 'error';
  type ToastItem = { id: number; message: string; kind: ToastKind };

  const selectedStorageKey = 'livmo-selected-label';
  const printSlotStorageKey = 'livmo-print-slot';
  const printQuantityStorageKey = 'livmo-print-quantity';

  let { data, engine, printerPanel, printerSelector, virtualPrinter, tryPrinter }: {
    engine: EditorEngine;
    printerPanel?: Snippet<[boolean]>;
    printerSelector?: Snippet<[boolean]>;
    tryPrinter?: () => void;
    virtualPrinter?: VirtualPrinter;
    data: { labels: LabelRecord[]; selectedLabelId: number | null; selectedTemplateId: number | null; newLabel: boolean; historyEntry?: PrintHistoryEntry | null }
  } = $props();

  // svelte-ignore state_referenced_locally
  let labels = $state<LabelRecord[]>(data.labels);
  let selectedId = $state<number | null>(null);
  let selectedKind = $state<'label' | 'template' | null>(null);
  let name = $state('');
  let content = $state.raw<TipTapDoc>(
    tiptapDocFromLines([
      {
        text: 'DYMO LabelWriter',
        fontFamily: 'Helvetica',
        bold: true,
        italic: false,
        segments: [{ text: 'DYMO LabelWriter', fontFamily: 'Helvetica', bold: true, italic: false }]
      },
      {
        text: '450 Twin Turbo',
        fontFamily: 'Times-Roman',
        bold: false,
        italic: true,
        segments: [{ text: '450 Twin Turbo', fontFamily: 'Times-Roman', bold: false, italic: true }]
      }
    ])
  );
  let dryRun = $state(false);
  let physicalSlot = $state<'Left' | 'Right'>('Left');
  let printQuantity = $state(1);
  let virtualSlot = $state<'Left' | 'Right'>('Left');
  let printSlot = $derived(virtualPrinter ? (virtualPrinter.status.rollCount === 2 ? virtualSlot : 'Left') : physicalSlot);
  let historyVersion = $state(0);
  let printHistory: PrintHistory;
  let busy = $state(false);
  let printing = $state(false);
  let toasts = $state<ToastItem[]>([]);
  let systemFonts = $state.raw<string[]>([]);
  let requestingFonts = $state(false);
  let editorElement = $state<HTMLElement | null>(null);
  let editPreviewElement = $state<HTMLElement | null>(null);
  let previewToolbar: HTMLDivElement;
  let printControls: HTMLDivElement;
  let bubbleMenuElement = $state<HTMLElement | null>(null);
  let formattingDismissed = false;
  let editor = $state<Editor | null>(null);
  let editorVersion = $state(0);
  let previewScale = $state(0.7);
  const longestPage = Math.max(...stocks.map(s => s.pageHeight));
  const widestPage = Math.max(...stocks.map(s => s.pageWidth));
  let templateValues = $state<Record<string, string>>({});
  let fitMode = $state<LabelFitMode>('auto');
  let theme = $state<'light' | 'dark'>('light');
  let themeMode = $state<'light' | 'dark' | 'system'>('system');
  let themeMenuOpen = $state(false);
  let appOrigin = $state('');
  let apiWide = $state(false);
  let apiCommandMounted = $state(false);
  let apiCommandVisible = $state(false);
  let mobileMenuOpen = $state(false);
  let curlCopied = $state(false);
  let curlCopiedTimeout: number | null = null;
  let apiAnimationTimeout: number | null = null;
  let physicalStatus = $state.raw<PrinterStatus>({
    ok: false,
    status: 'Checking',
    slots: [],
    message: 'Checking printer...',
    jobCount: 0,
    checkedAt: ''
  });
  let appliedData: typeof data | null = null;
  let appliedRouteKey = '';
  let documentContext = 0;
  let documentRevision = 0;
  let cleanRevision = 0;
  const showDryRun = import.meta.env.MODE === 'test' || import.meta.env.VITE_SHOW_DRY_RUN === 'true';
  const apiAnimationMs = 250;
  const TextStyleWithSize = TextStyle.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        fontSize: {
          default: 24,
          parseHTML: (element) => Number(element.getAttribute('data-font-size') ?? 24),
          renderHTML: (attributes) => ({ 'data-font-size': attributes.fontSize ?? 24 })
        }
      };
    }
  });

  let templateVariables = $derived(extractTemplateVariables(content));
  let renderedContent = $derived(
    templateVariables.some((variable) => hasTemplateValue(templateValues, variable))
      ? renderTemplateContent(content, templateValues)
      : content
  );
  let printerStatus = $derived(virtualPrinter?.status ?? physicalStatus);
  const labelStock = $derived(stock(printerStatus.rolls?.[printSlot]));
  const stockId = $derived(labelStock.id);
  const safe = $derived(labelStock.safe);
  let textLayout = $derived(getLabelTextLayout({ content, fitMode, stockId }));
  let previewTextLayout = $derived(renderedContent === content ? textLayout : getLabelTextLayout({ content: renderedContent, fitMode, stockId }));
  let text = $derived(plainTextFromLines(textLayout.lines));
  let previewText = $derived(plainTextFromLines(previewTextLayout.lines));
  let hasLabelName = $derived(name.trim().length > 0);
  // The stock profile is portrait; the editable label is landscape.
  const previewWidth = $derived(labelStock.pageWidth * previewScale);
  const previewHeight = $derived(labelStock.pageHeight * previewScale);
  // Print layout omits blank paragraphs. Size the initial caret like the first
  // character without adding any text to the document or print preview.
  const blankLabel = $derived(!previewTextLayout.lines.length && Array.isArray(content.content) && content.content.length === 1);
  const editorLayout = $derived(blankLabel ? getLabelTextLayout({ text: 'M', fitMode, stockId }) : previewTextLayout);

  function focusBlankLabel(event: PointerEvent) {
    if (!blankLabel || !editor?.isEditable || event.button !== 0) return;
    if (event.target instanceof Node && editor.view.dom.contains(event.target)) return;
    event.preventDefault();
    editor.view.focus();
  }
  let canPrint = $derived(printerStatus.ok && printerStatus.status !== 'Disconnected');
  let singleRoll = $derived(printerStatus.rollCount === 1 || printerStatus.slots?.length === 1);
  let showRollSelector = $derived(!singleRoll && printerStatus.slots?.length !== 0);

  function revealRolls(_node: HTMLElement) {
    return {
      duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260,
      easing: cubicOut,
      css: (_t: number, remaining: number) =>
        `clip-path: inset(0 0 0 ${remaining * 100}% round var(--radius-lg))`
    };
  }
  let library = $derived(labels.map(libraryEntry));
  let savedLabels = $derived(library.filter(({ label }) => label.kind === 'label'));
  let templateLabels = $derived(library.filter(({ label }) => label.kind === 'template'));
  let selectedTemplate = $derived(selectedKind === 'template' ? templateLabels.find(({ label }) => label.id === selectedId) : undefined);
  let selectedLabelCurl = $derived.by(() => {
    if (!selectedTemplate || !appOrigin) return '';
    const { label, variables } = selectedTemplate;
    const payload = {
      slot: printSlot,
      stockId,
      quantity: 1
    };
    if (variables.length > 0) {
      Object.assign(payload, { values: Object.fromEntries(variables.map((variable) => [variable, hasTemplateValue(templateValues, variable) ? templateValues[variable] : `<${variable}>`])) });
    }
    return `curl -X POST ${shellQuote(`${appOrigin}/api/templates/${label.id}/print`)} -H ${shellQuote('content-type: application/json')} -d ${shellQuote(JSON.stringify(payload))}`;
  });
  let additionalFonts = $derived.by(() => {
    const curated = new Set<string>(richTextFonts.map((font) => font.id));
    return systemFonts.filter((font) => !curated.has(font));
  });
  let activeFont = $derived.by(() => {
    editorVersion;
    const fontFamily = String(editor?.getAttributes('textStyle').fontFamily ?? 'Helvetica');
    return fontFamily || 'Helvetica';
  });
  let googleFonts = $state<GoogleFonts>()!;
  let favorites = $state.raw<string[]>([]);
  const myFonts = $derived(favorites.map(name => ({ id: alias(name), label: name })));
  let activeGoogleFamily = $derived(googleFamily(activeFont));
  let activeTextFontSize = $derived.by(() => {
    editorVersion;
    const value = Number(editor?.getAttributes('textStyle').fontSize ?? 24);
    return Number.isFinite(value) ? value : 24;
  });

  function selectVariable(from: number, to: number) {
    if (!editor?.isEditable) return;
    formattingDismissed = false;
    editor.commands.setTextSelection({ from, to });
    editor.view.focus();
    // Reopen even when Escape left this same range selected.
    editor.commands.setMeta('bubbleMenu', 'show');
    editor.commands.setMeta('bubbleMenu', 'updatePosition');
  }

  type TemplatePreview = {
    decorations: DecorationSet;
    widgets: { from: number; to: number; element: HTMLElement }[];
  };
  const templatePreviewKey = new PluginKey<TemplatePreview>('templatePreview');

  function createTemplatePreviewExtension() {
    const measureContext = document.createElement('canvas').getContext('2d');
    return Extension.create({
      name: 'templatePreview',
      addProseMirrorPlugins() {
        return [
          new Plugin<TemplatePreview>({
            key: templatePreviewKey,
            props: {
              decorations: state => templatePreviewKey.getState(state)?.decorations
            },
            state: {
              init: (_, state) => buildPreview(state),
              apply(transaction, previous, _oldState, state) {
                return transaction.docChanged || transaction.getMeta(templatePreviewKey)
                  ? buildPreview(state)
                  : previous;
              }
            },
            view: () => ({
              update({ state }) {
                // The bubble menu anchors to the selected occurrence, even for repeated keys.
                for (const { from, to, element } of templatePreviewKey.getState(state)?.widgets ?? []) {
                  element.classList.toggle('selectedVariable', state.selection.from === from && state.selection.to === to);
                }
              }
            })
          })
        ];
      }
    });

    function buildPreview(state: EditorState): TemplatePreview {
      const decorations: Decoration[] = [];
      const widgets: TemplatePreview['widgets'] = [];
      // The view updates before Tiptap's onUpdate copies the document into Svelte.
      const doc = state.doc.toJSON();
      const preview = Object.values(templateValues).some(value => value.trim())
        ? renderTemplateContent(doc, templateValues)
        : doc;
      const browserLayout = getLabelTextLayout({ content: preview, fitMode, stockId }, measureContext ? (segment) => {
        measureContext.font = `${segment.italic ? 'italic' : 'normal'} ${segment.bold ? '700' : '400'} 100px ${resolveFontCss(segment.fontFamily)}`;
        return measureContext.measureText(segment.text).width / 100;
      } : undefined);
      let paragraphIndex = 0;
      let currentLineStyle: Partial<CSSStyleDeclaration> = {};
      state.doc.descendants((node, position) => {
        if (node.type.name === 'paragraph') {
          // The layout omits empty paragraphs.
          if (!node.textContent) return false;
          const line = browserLayout.lines[paragraphIndex++];
          if (line) {
            // CSS scales the measured point sizes as the preview resizes.
            currentLineStyle = {
              fontSize: `calc(${line.fontSize} * var(--preview-point))`,
              lineHeight: `calc(${line.lineHeight} * var(--preview-point))`
            };
            decorations.push(
              Decoration.node(position, position + node.nodeSize, {
                style: `font-size: ${currentLineStyle.fontSize}; line-height: ${currentLineStyle.lineHeight};`
              })
            );
          }
        }
        if (!node.isText) return;
        for (const match of String(node.text ?? '').matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)) {
          const variable = match[1];
          if (!hasTemplateValue(templateValues, variable)) continue;
          const from = position + match.index!;
          const to = from + match[0].length;
          const element = document.createElement('span');
          element.className = 'templateValuePreview';
          element.onmousedown = event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            selectVariable(from, to);
          };
          element.onclick = () => selectVariable(from, to);
          Object.assign(element.style, currentLineStyle);
          element.textContent = templateValues[variable];
          widgets.push({ from, to, element });
          decorations.push(Decoration.widget(from, element, { side: -1, marks: node.marks }));
          decorations.push(Decoration.inline(from, to, { class: 'templatePlaceholderPreview' }));
        }
      });
      return { decorations: DecorationSet.create(state.doc, decorations), widgets };
    }
  }

  function refreshTemplatePreview() {
    editor?.view.dispatch(editor.state.tr.setMeta(templatePreviewKey, true));
  }

  function dismissFormatting() {
    if (!editor || formattingDismissed) return;
    formattingDismissed = true;
    editor.commands.setMeta('bubbleMenu', 'hide');
  }

  function outsideFormatting(event: PointerEvent | FocusEvent) {
    if (!editor || editor.state.selection.empty || !(event.target instanceof Node)) return;
    if (editor.view.dom.contains(event.target) || bubbleMenuElement?.contains(event.target)) return;
    // The font picker operates on the editor selection while it owns focus.
    if (event.target instanceof Element && event.target.closest('dialog')) return;
    editor.commands.setTextSelection(editor.state.selection.to);
    dismissFormatting();
  }

  function focusVariableInput() {
    if (!editor) return;
    const { selection } = editor.state;
    if (!selection.empty) editor.commands.setTextSelection(selection.to);
    editor.commands.setMeta('bubbleMenu', 'hide');
    const browserSelection = window.getSelection();
    if (editorElement?.contains(browserSelection?.anchorNode ?? null)) browserSelection?.removeAllRanges();
  }

  function setTemplateValue(variable: string, value: string) {
    templateValues[variable] = value;
  }

  function setFitMode(nextMode: LabelFitMode) {
    fitMode = nextMode;
  }

  function resetTemplateValues() {
    if (!Object.values(templateValues).some(Boolean)) return;
    templateValues = Object.fromEntries(templateVariables.map((variable) => [variable, '']));
  }

  function tabOrder(value: number) {
    return (node: HTMLElement) => { node.tabIndex = value; };
  }

  function updatePreviewScale() {
    if (!editPreviewElement) return;
    const styles = getComputedStyle(editPreviewElement);
    const paddingX = (Number.parseFloat(styles.paddingLeft) || 0) + (Number.parseFloat(styles.paddingRight) || 0);
    const availableWidth = Math.max(0, editPreviewElement.clientWidth - paddingX);
    if (!availableWidth) return;
    const gap = parseFloat(styles.rowGap);
    const top = previewToolbar.getBoundingClientRect().bottom + window.scrollY + gap;
    let footer = printControls.offsetHeight + parseFloat(getComputedStyle(printControls).bottom);
    const picker = editPreviewElement.querySelector<HTMLElement>('.previewMeta');
    const tryButton = printControls.querySelector<HTMLElement>('.tryPrinter');
    if (tryButton && picker && tryButton.getBoundingClientRect().left < picker.getBoundingClientRect().right + gap) {
      footer += printControls.getBoundingClientRect().top - tryButton.getBoundingClientRect().top;
    }
    const pickerSpace = (picker?.offsetHeight ?? 32) + 2 * gap;
    // Keep a usable editing surface even with the keyboard or simulator open.
    const availableHeight = Math.max(240, window.innerHeight - top - footer - pickerSpace);
    // Use one zoom for every stock on roomy screens. On narrow screens let
    // short labels use the available width so the editing target stays legible.
    const sharedScale = Math.min(availableWidth / longestPage, availableHeight / widestPage);
    const maxLabelWidth = longestPage * sharedScale;
    const readableScale = Math.min(maxLabelWidth / labelStock.pageHeight, 760 / stock().pageHeight);
    previewScale = Math.max(sharedScale, readableScale);
  }

  $effect(() => {
    const nextValues = Object.fromEntries(templateVariables.map((variable) => [variable, Object.hasOwn(templateValues, variable) ? templateValues[variable] : '']));
    const currentKeys = Object.keys(templateValues).sort().join('\0');
    const nextKeys = Object.keys(nextValues).sort().join('\0');
    if (currentKeys !== nextKeys) templateValues = nextValues;
  });

  $effect(updatePreviewScale);

  $effect(() => {
    // Document changes are handled by the plugin. Only external inputs need a dispatch.
    Object.values(templateValues);
    fitMode;
    stockId;
    untrack(refreshTemplatePreview);
  });

  function applyThemeMode(nextMode: 'light' | 'dark' | 'system') {
    themeMode = nextMode;
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const nextTheme = nextMode === 'system' ? (prefersDark ? 'dark' : 'light') : nextMode;
    theme = nextTheme;
    document.documentElement.dataset.theme = nextTheme;
    window.localStorage.setItem('livmo-theme', nextMode);
  }

  function refreshSystemTheme() {
    if (themeMode === 'system') applyThemeMode('system');
  }

  function persistSelection() {
    if (selectedId === null || selectedKind === null) {
      window.localStorage.removeItem(selectedStorageKey);
      return;
    }
    window.localStorage.setItem(selectedStorageKey, JSON.stringify({ id: selectedId, kind: selectedKind }));
  }

  function restorePrintSettings() {
    const storedSlot = window.localStorage.getItem(printSlotStorageKey);
    if (storedSlot === 'Left' || storedSlot === 'Right') physicalSlot = storedSlot;

    const storedQuantity = Number(window.localStorage.getItem(printQuantityStorageKey));
    if (Number.isFinite(storedQuantity)) setPrintQuantity(storedQuantity);
  }

  function restoreSelection() {
    if (data.selectedLabelId !== null || data.selectedTemplateId !== null || data.newLabel) return;
    const storedSelection = window.localStorage.getItem(selectedStorageKey);
    if (!storedSelection) return;

    try {
      const parsed = JSON.parse(storedSelection) as { id?: unknown; kind?: unknown };
      if (typeof parsed.id !== 'number' || (parsed.kind !== 'label' && parsed.kind !== 'template')) return;
      const storedLabel = labels.find((label) => label.id === parsed.id && label.kind === parsed.kind);
      if (storedLabel) {
        selectLabel(storedLabel);
      } else {
        window.localStorage.removeItem(selectedStorageKey);
      }
    } catch {
      window.localStorage.removeItem(selectedStorageKey);
    }
  }

  function toast(message: string, kind: ToastKind = 'success') {
    const id = Date.now() + Math.random();
    const duration = kind === 'error' ? 8000 : kind === 'info' ? 5200 : 3600;
    toasts = [...toasts.slice(-2), { id, message, kind }];
    window.setTimeout(() => {
      dismissToast(id);
    }, duration);
  }

  function dismissToast(id: number) {
    toasts = toasts.filter((item) => item.id !== id);
  }

  function toastTitle(kind: ToastKind) {
    if (kind === 'error') return 'Needs attention';
    if (kind === 'info') return 'Heads up';
    return 'Success';
  }

  let statusRequest = 0;
  async function assignStock(next: string) {
    if (busy || next === stockId) return;
    busy = true;
    try {
      if (virtualPrinter) {
        await virtualPrinter.assignStock(printSlot, next);
        return;
      }
      const rolls = await engine.assignStock(physicalSlot, next, stockId);
      statusRequest++;
      physicalStatus = { ...physicalStatus, rolls };
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save label size.', 'error');
      if (!virtualPrinter) await refreshPrinterStatus();
    } finally {
      busy = false;
    }
  }
  let usbAvailable = $state(false);
  async function connectPrinter() {
    if (!engine.connect || busy) return;
    busy = true;
    try {
      await engine.connect(refreshPrinterStatus);
      await refreshPrinterStatus();
      toast(printerStatus.message, canPrint ? 'success' : 'error');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Connection failed.', 'error');
    } finally {
      busy = false;
    }
  }

  let printerInterval: number | undefined;
  function stopPrinterPolling() {
    window.clearInterval(printerInterval);
    printerInterval = undefined;
    statusRequest++; // Ignore late responses after hiding or unmounting.
  }

  function syncPrinterPolling() {
    if (engine.kind !== 'server') return;
    if (document.hidden) return stopPrinterPolling();
    if (printerInterval !== undefined) return;
    void refreshPrinterStatus();
    printerInterval = window.setInterval(refreshPrinterStatus, 15000);
  }

  async function refreshPrinterStatus() {
    const request = ++statusRequest;
    try {
      const status = await engine.status();
      if (request !== statusRequest) return;
      physicalStatus = status;
    } catch (error) {
      if (request !== statusRequest) return;
      physicalStatus = {
        ok: false,
        status: 'Unavailable',
        slots: [],
        message: error instanceof Error ? error.message : 'Could not check printer.',
        jobCount: 0,
        checkedAt: new Date().toISOString()
      };
    }
    if ((physicalStatus.rollCount === 1 || physicalStatus.slots?.length === 1) && physicalSlot !== 'Left') {
      physicalSlot = 'Left';
      window.localStorage.setItem(printSlotStorageKey, physicalSlot);
    }
  }

  // Store a single CSS family in the mark, including quotes when required
  // (e.g. leading digits or apostrophes). Canvas and SVG consume the same CSS.
  function fontValue(family: string) {
    if (!engine.requestLocalFonts) return family;
    return !family.includes(',') && CSS.supports('font-family', family)
      && !/^(inherit|initial|unset|revert|revert-layer|serif|sans-serif|monospace|system-ui|cursive|fantasy)$/i.test(family)
      ? family : `"${family}"`;
  }

  async function requestLocalFonts() {
    if (!engine.requestLocalFonts || requestingFonts) return;
    requestingFonts = true;
    try {
      systemFonts = await engine.requestLocalFonts();
      toast(systemFonts.length ? 'Select text to choose a local font.' : 'No additional fonts found. Check local font access in site permissions.', 'info');
    } catch {
      toast('Local fonts unavailable. Check site permissions or use the built-in fonts.', 'info');
    } finally {
      requestingFonts = false;
    }
  }

  async function loadSystemFonts() {
    try {
      const fonts = await engine.fonts?.() ?? [];
      if (fonts.length) systemFonts = fonts;
    } catch {
      // Permission checks may be unsupported. Keep the manual action available.
    }
  }

  function setEditorContent(nextContent: TipTapDoc) {
    content = nextContent;
    editor?.commands.setContent(nextContent as JSONContent, { emitUpdate: false });
  }

  function clearLabelEditor() {
    documentContext += 1;
    cleanRevision = documentRevision;
    templateValues = {};
    selectedId = null;
    selectedKind = null;
    curlCopied = false;
    resetApiChit();
    name = '';
    setEditorContent({ type: 'doc', content: [{ type: 'paragraph' }] });
    persistSelection();
  }

  function applyRouteSelection(sourceLabels = labels) {
    const routeKey = `${data.selectedLabelId ?? ''}:${data.selectedTemplateId ?? ''}:${data.newLabel}:${data.historyEntry?.id ?? ''}`;
    if (routeKey === appliedRouteKey) return;
    appliedRouteKey = routeKey;

    if (data.newLabel) {
      clearLabelEditor();
      if (data.historyEntry) {
        name = data.historyEntry.name;
        fitMode = data.historyEntry.fitMode;
        setEditorContent($state.snapshot(data.historyEntry.content));
      }
      return;
    }

    const routeId = data.selectedLabelId ?? data.selectedTemplateId;
    if (routeId === null) return;
    const routeKind = data.selectedLabelId !== null ? 'label' : 'template';

    const routeLabel = sourceLabels.find((label) => label.id === routeId && label.kind === routeKind);
    if (routeLabel) selectLabel(routeLabel);
  }

  function clearApiAnimationTimeout() {
    if (!apiAnimationTimeout) return;
    window.clearTimeout(apiAnimationTimeout);
    apiAnimationTimeout = null;
  }

  function resetApiChit() {
    clearApiAnimationTimeout();
    apiWide = false;
    apiCommandMounted = false;
    apiCommandVisible = false;
  }

  function toggleApiChit() {
    clearApiAnimationTimeout();
    if (apiWide || apiCommandMounted) {
      apiCommandVisible = false;
      apiAnimationTimeout = window.setTimeout(() => {
        apiCommandMounted = false;
        apiWide = false;
        apiAnimationTimeout = null;
      }, apiAnimationMs);
      return;
    }

    apiWide = true;
    apiCommandMounted = true;
    apiCommandVisible = false;
    apiAnimationTimeout = window.setTimeout(() => {
      apiCommandVisible = true;
      apiAnimationTimeout = null;
    }, apiAnimationMs);
  }

  beforeNavigate(() => {
    documentContext += 1;
  });

  onMount(() => {
    if (engine.kind === 'server') appOrigin = window.location.origin;
    const storedTheme = window.localStorage.getItem('livmo-theme');
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    applyThemeMode(storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'system' ? storedTheme : 'system');
    restorePrintSettings();
    mediaQuery.addEventListener('change', refreshSystemTheme);
    loadSystemFonts();
    usbAvailable = typeof (navigator as Navigator & { usb?: { requestDevice?: unknown } }).usb?.requestDevice === 'function';
    if (engine.kind === 'server') syncPrinterPolling();
    else {
      void refreshPrinterStatus();
      window.addEventListener('storage', refreshPrinterStatus);
    }
    const previewResizeObserver = new ResizeObserver(updatePreviewScale);
    if (editPreviewElement) previewResizeObserver.observe(editPreviewElement);
    previewResizeObserver.observe(printControls);
    window.addEventListener('resize', updatePreviewScale);
    updatePreviewScale();
    if (editorElement) {
      editor = new Editor({
        element: editorElement,
        extensions: [
          StarterKit,
          TextStyleWithSize,
          FontFamily,
          createTemplatePreviewExtension(),
          BubbleMenu.configure({
            element: bubbleMenuElement,
            appendTo: () => document.body,
            getReferencedVirtualElement: () => editorElement?.querySelector<HTMLElement>('.selectedVariable') ?? null,
            shouldShow: ({ editor: currentEditor, element, state, from, to }) => {
              if (formattingDismissed) return false;
              const menuHasFocus = element.contains(document.activeElement);
              const selectedText = state.doc.textBetween(from, to).trim();
              return currentEditor.isEditable && (currentEditor.isFocused || menuHasFocus) && selectedText.length > 0;
            },
            updateDelay: 80,
            options: {
              onHide: resetFormattingBar,
              placement: 'top',
              offset: 10,
              flip: true,
              shift: true
            }
          })
        ],
        content: content as JSONContent,
        editorProps: {
          attributes: {
            'aria-label': 'Label content',
            'aria-multiline': 'true',
            class: 'tiptapProse'
          }
        },
        onUpdate: ({ editor: currentEditor }) => {
          documentRevision += 1;
          content = currentEditor.getJSON() as TipTapDoc;
          editorVersion += 1;
        },
        onSelectionUpdate: () => {
          formattingDismissed = false;
          editorVersion += 1;
        },
        onFocus: () => {},
        onBlur: () => {}
      });
    }
    applyRouteSelection();
    restoreSelection();
    return () => {
      mediaQuery.removeEventListener('change', refreshSystemTheme);
      stopPrinterPolling();
      window.removeEventListener('storage', refreshPrinterStatus);
      window.removeEventListener('resize', updatePreviewScale);
      previewResizeObserver.disconnect();
    };
  });

  onDestroy(() => {
    resetFormattingBar();
    documentContext += 1;
    if (curlCopiedTimeout) window.clearTimeout(curlCopiedTimeout);
    clearApiAnimationTimeout();
    editor?.destroy();
  });

  function selectLabel(label: LabelRecord) {
    documentContext += 1;
    cleanRevision = documentRevision;
    if (selectedId !== label.id || selectedKind !== label.kind) templateValues = {};
    selectedId = label.id;
    selectedKind = label.kind;
    curlCopied = false;
    resetApiChit();
    name = label.name;
    setEditorContent(parseStoredContent(label));
    persistSelection();
  }

  async function navigate(path: string) {
    // Hosted library IDs are private to a browser profile. Keep them off the URL.
    if (engine.kind === 'server') await goto(path);
  }

  async function openLabel(label: LabelRecord) {
    selectLabel(label);
    mobileMenuOpen = false;
    await navigate(`/${label.kind}/${label.id}`);
  }

  function allowReplacement() {
    if (busy || printing) {
      toast('Wait for the current operation to finish.', 'info');
      return false;
    }
    const dirty = cleanRevision !== documentRevision || Object.values(templateValues).some(Boolean);
    return !dirty || window.confirm('Discard unsaved edits and template values?');
  }

  function paletteSave(save: () => Promise<void>) {
    if (busy || printing) return;
    if (selectedId === null && Object.values(templateValues).some(Boolean) &&
      !window.confirm('Save the document and clear the temporary template values?')) return;
    void save();
  }

  let commands = $derived.by(() => {
    const actions: Command[] = [];
    function add(id: string, title: string, icon: Command['icon'], run: Command['run'], hint = '') {
      actions.push({ group: 'Actions', id, title, icon, run, hint });
    }
    if (!busy && !printing) {
      add('new', 'New label', FilePlus, () => { if (allowReplacement()) void newLabel(); });
      if (hasLabelName && text.trim()) {
        if (selectedKind !== 'template') add('save', 'Save label', Save, () => paletteSave(saveLabel));
        // Converting a saved label in place requires the explicit editor button.
        if (selectedKind !== 'label') {
          add('save-template', selectedTemplate ? 'Save template' : 'Save as template', LayoutTemplate, () => paletteSave(saveTemplate));
        }
      }
      if (templateVariables.some((variable) => templateValues[variable])) {
        add('reset-variables', 'Reset variables', RotateCcw, resetTemplateValues);
      }
      if (showRollSelector) {
        for (const slot of ['Left', 'Right'] as const) {
          add(slot, `Use ${slot.toLowerCase()} roll`, Scroll, () => setPrintSlot(slot), printSlot === slot ? 'Current' : '');
        }
      }
      if (!virtualPrinter || virtualPrinter.status.ok) {
        const roll = showRollSelector ? ` for ${printSlot.toLowerCase()} roll` : '';
        for (const item of stocks) {
          add(`stock-${item.id}`, `Label size${roll}: ${item.name} ${item.size}`, Scroll, () => assignStock(item.id), stockId === item.id ? 'Current' : '');
        }
      }
    }
    if (engine.kind === 'server' && selectedLabelCurl) add('copy', 'Copy API command', Copy, copyCurlCommand, 'curl');
    for (const [mode, icon] of [['light', Sun], ['dark', Moon], ['system', Monitor]] as const) {
      add(mode, `Use ${mode} theme`, icon, () => applyThemeMode(mode), themeMode === mode ? 'Current' : '');
    }
    for (const [mode, title] of [['auto', 'Auto fit'], ['shrink', 'Shrink to fit'], ['none', 'Disable fit']] as const) {
      add(mode, title, Scaling, () => setFitMode(mode), fitMode === mode ? 'Current' : '');
    }
    return actions;
  });

  async function useHistoryLabel(entry: PrintHistoryEntry) {
    mobileMenuOpen = false;
    await navigate(`/new?history=${entry.id}`);
    // Explicit clone actions must reset edits even when the URL is unchanged.
    clearLabelEditor();
    name = entry.name;
    fitMode = entry.fitMode;
    setEditorContent($state.snapshot(entry.content));
  }

  async function newLabel() {
    clearLabelEditor();
    mobileMenuOpen = false;
    await navigate('/new');
  }

  function setPrintSlot(nextSlot: 'Left' | 'Right') {
    if (virtualPrinter) {
      virtualSlot = nextSlot;
      return;
    }
    physicalSlot = nextSlot;
    window.localStorage.setItem(printSlotStorageKey, nextSlot);
  }

  function setEditorFont(fontFamily: string) {
    editor?.chain().focus().setFontFamily(fontFamily).run();
    editorVersion += 1;
  }

  // Floating UI keeps updating inline coordinates while the pointer is over the
  // controls. Hold the visible position, then transition to its latest target.
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  function resetFormattingBar() {
    clearTimeout(releaseTimer);
    bubbleMenuElement?.removeAttribute('data-pinned');
    // Never animate from a previous selection's coordinates when reopening.
    bubbleMenuElement?.style.removeProperty('left');
    bubbleMenuElement?.style.removeProperty('top');
  }

  function holdFormattingBar() {
    clearTimeout(releaseTimer);
    const bar = bubbleMenuElement;
    if (!bar?.isConnected || bar.hasAttribute('data-pinned')) return;
    const style = getComputedStyle(bar);
    if (style.left === 'auto' || style.top === 'auto') return;
    bar.style.setProperty('--held-left', style.left);
    bar.style.setProperty('--held-top', style.top);
    bar.setAttribute('data-pinned', '');
  }

  function leaveFormattingArea() {
    // Allow crossing the gap between the label and the formatting bar.
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => bubbleMenuElement?.removeAttribute('data-pinned'), 120);
  }

  function setEditorTextFontSize(nextSize: number) {
    if (!Number.isFinite(nextSize)) return;
    if (bubbleMenuElement?.matches(':hover') || editorElement?.closest('.labelPreview')?.matches(':hover')) {
      holdFormattingBar();
    }
    const size = Math.min(Math.max(Math.trunc(nextSize), 5), 72);
    editor?.commands.setMark('textStyle', { fontSize: size });
    editorVersion += 1;
  }

  async function copyCurlCommand() {
    if (!selectedLabelCurl) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(selectedLabelCurl);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = selectedLabelCurl;
        textArea.style.position = 'fixed';
        textArea.style.left = '-9999px';
        document.body.append(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        textArea.remove();
      }
      curlCopied = true;
      if (curlCopiedTimeout) window.clearTimeout(curlCopiedTimeout);
      curlCopiedTimeout = window.setTimeout(() => {
        curlCopied = false;
        curlCopiedTimeout = null;
      }, 3000);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not copy command.', 'error');
    }
  }

  function setPrintQuantity(nextQuantity: number) {
    const quantity = Math.min(Math.max(Math.trunc(nextQuantity), 1), 99);
    printQuantity = quantity;
    window.localStorage.setItem(printQuantityStorageKey, String(quantity));
  }

  async function refreshLabels() {
    labels = await engine.labels();
  }

  async function saveLabel() {
    const context = documentContext;
    const revision = documentRevision;
    const body = {
      kind: 'label' as const,
      name: name.trim() || text.trim().slice(0, 40) || 'Untitled label',
      text,
      content
    };
    if (!body.text.trim()) {
      toast('Enter text before saving.', 'error');
      return;
    }

    busy = true;
    try {
      const shouldUpdateLabel = selectedId && selectedKind === 'label';
      const saved = await engine.save(shouldUpdateLabel ? selectedId : null, body);
      await refreshLabels();
      if (context === documentContext) {
        if (selectedId !== saved.id || selectedKind !== saved.kind) templateValues = {};
        selectedId = saved.id;
        selectedKind = saved.kind;
        persistSelection();
        // Adopt the ID even after edits, but avoid a route remount losing them.
        if (revision === documentRevision) {
          cleanRevision = revision;
          name = saved.name;
          // The editor already holds this save; route data must not reload it.
          appliedRouteKey = `${saved.id}::false:`;
          await navigate(`/label/${saved.id}`);
        }
      }
      toast(`Saved "${saved.name}".`);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Save failed.', 'error');
    } finally {
      busy = false;
    }
  }

  async function saveTemplate() {
    const context = documentContext;
    const revision = documentRevision;
    const body = {
      kind: 'template' as const,
      name: name.trim() || text.trim().slice(0, 40) || 'Untitled template',
      text,
      content
    };
    if (!body.text.trim()) {
      toast('Enter text before saving a template.', 'error');
      return;
    }

    busy = true;
    try {
      const shouldUpdateExisting = selectedId !== null;
      const saved = await engine.save(shouldUpdateExisting ? selectedId : null, body);
      await refreshLabels();
      if (context === documentContext) {
        if (selectedId !== saved.id || selectedKind !== saved.kind) templateValues = {};
        selectedId = saved.id;
        selectedKind = saved.kind;
        curlCopied = false;
        resetApiChit();
        persistSelection();
        // Adopt the ID even after edits, but avoid a route remount losing them.
        if (revision === documentRevision) {
          cleanRevision = revision;
          name = saved.name;
          appliedRouteKey = `:${saved.id}:false:`;
          await navigate(`/template/${saved.id}`);
        }
      }
      toast(`Saved template "${saved.name}".`);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Template save failed.', 'error');
    } finally {
      busy = false;
    }
  }

  async function deleteLabelById(id: number) {
    busy = true;
    try {
      await engine.remove(id);
      await refreshLabels();
      if (selectedId === id) {
        clearLabelEditor();
        await navigate('/new');
      }
      toast('Label deleted.');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Delete failed.', 'error');
    } finally {
      busy = false;
    }
  }

  async function printCurrentLabel() {
    if (busy) return;
    if (!canPrint) {
      toast('Connect the printer before printing.', 'error');
      return;
    }

    if (!text.trim()) {
      toast('Enter text before printing.', 'error');
      return;
    }

    const submittedDryRun = dryRun;
    const submittedQuantity = printQuantity;
    const submittedSlot = printSlot;
    const destination = showRollSelector ? ` to ${submittedSlot}` : '';
    busy = true;
    printing = true;
    try {
      const printableContent = templateVariables.length > 0 ? renderedContent : content;
      const printableText = templateVariables.length > 0 ? previewText : text;
      const job = $state.snapshot({
        text: printableText, content: printableContent, fitMode, name,
        source: { kind: selectedKind ?? 'label', id: selectedId, name, content, values: templateValues },
        dryRun: submittedDryRun, quantity: submittedQuantity, slot: submittedSlot, stockId
      });
      if (virtualPrinter) {
        await virtualPrinter.print(job);
        setPrintQuantity(1);
        return;
      }
      const result = await engine.print(job);
      toast(submittedDryRun ? `Dry run generated ${result.pdfPath}.` : `${submittedQuantity} ${submittedQuantity === 1 ? 'label' : 'labels'} submitted${destination}.`);
      if (!submittedDryRun) {
        setPrintQuantity(1);
        historyVersion += 1;
        if (result.historyWarning) toast(result.historyWarning, 'info');
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Print failed.', 'error');
    } finally {
      printing = false;
      busy = false;
    }
  }

  $effect(() => {
    if (data === appliedData) return;
    // Refresh Recents in place when navigating between library documents.
    if (appliedData && engine.kind === 'server') historyVersion += 1;
    appliedData = data;
    labels = data.labels;
    applyRouteSelection(data.labels);
  });
</script>

<svelte:head>
  <title>Livmo Labels</title>
</svelte:head>

<svelte:document onvisibilitychange={syncPrinterPolling} onpointerdown={outsideFormatting} onfocusin={outsideFormatting} />

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape' && !event.isComposing) {
      const menuFocused = bubbleMenuElement?.contains(document.activeElement);
      if (editor && !editor.state.selection.empty && (editor.isFocused || menuFocused)) {
        // Keep a pending delayed menu update from reopening this selection.
        dismissFormatting();
        if (menuFocused) editor.commands.focus();
      } else {
        mobileMenuOpen = false;
      }
      return;
    }
    if (event.defaultPrevented || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'p') return;
    if (!event.ctrlKey && !event.metaKey) return;
    if (document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]')) {
      event.preventDefault();
      return;
    }
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;

    event.preventDefault();
    if (event.repeat || event.isComposing) return;
    void printCurrentLabel();
  }}
/>

<main class={['shell box-border grid min-h-screen max-w-[100vw] grid-cols-[282px_minmax(420px,1fr)] grid-rows-[auto_1fr] gap-0 overflow-x-hidden p-0 max-[1020px]:grid-cols-1 max-[520px]:p-0', { hosted: engine.kind === 'webusb' }]}>
  {#if mobileMenuOpen}
    <button class="mobileBackdrop fixed inset-0 z-[70] hidden rounded-none bg-[rgba(15,23,42,0.36)] p-0 max-[1020px]:block" type="button" aria-label="Close saved labels menu" onclick={() => (mobileMenuOpen = false)}></button>
  {/if}

  <section
    id="saved-labels-menu"
    class={cn(
      'savedPanel savedLabels z-[1] col-start-1 row-start-1 row-span-2 flex min-h-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar-bg)] px-3 py-[18px] shadow-[18px_0_40px_rgba(15,23,42,0.08)] max-[1020px]:fixed max-[1020px]:overflow-y-auto max-[1020px]:inset-y-0 max-[1020px]:left-0 max-[1020px]:z-[80] max-[1020px]:w-[min(320px,calc(100vw_-_48px))] max-[1020px]:translate-x-[-104%] max-[1020px]:transition-transform max-[1020px]:duration-[180ms] max-[1020px]:ease-[cubic-bezier(0.2,0.8,0.2,1)] max-[520px]:rounded-none max-[520px]:p-[18px]',
      mobileMenuOpen && 'max-[1020px]:translate-x-0'
    )}
    aria-label="Saved labels"
  >
    <div class="appMark mb-[22px] flex items-center gap-[9px]">
      <img class="brandIcon" src={engine.kind === 'webusb' ? '/roll.svg' : '/favicon.svg'} width="26" height="26" alt="" />
      <strong class="text-[15px] text-[var(--text-strong)]">Livmo</strong>
    </div>

    <PrintHistory bind:this={printHistory} {engine} {virtualPrinter} canPrint={canPrint && !busy} {showRollSelector} refreshKey={historyVersion} onUse={useHistoryLabel} onPrinted={() => { historyVersion += 1; setPrintQuantity(1); }} />

    <div class="sidebarHeader mb-3 flex items-center justify-between gap-2.5">
      <h2 class="m-0 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">Saved labels</h2>
      <Button class="newLabelButton shadow-[0_10px_22px_rgba(15,23,42,0.09),0_2px_5px_rgba(15,23,42,0.05),0_1px_0_rgba(255,255,255,0.16)_inset] disabled:shadow-none max-[760px]:min-h-11 max-[760px]:px-3.5 max-[760px]:text-sm max-[760px]:font-black [&_svg]:size-[14px] [&_svg]:fill-current" type="button" variant="outline" tabindex={-3} onclick={newLabel} disabled={busy}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5h2v14h-2V5Z"></path><path d="M5 11h14v2H5v-2Z"></path></svg>
        New Label
      </Button>
    </div>
    {#if savedLabels.length === 0}
      <p class="empty px-2 text-[13px] text-[var(--text-muted)]">No saved labels yet.</p>
    {:else}
      <div class="savedList grid max-h-[min(280px,calc(50vh_-_120px))] gap-0.5 overflow-auto max-[1020px]:max-h-60">
        {#each savedLabels as { label, preview } (label.id)}
          <div class={['savedRow group flex items-center gap-1 rounded-[3px] border border-transparent text-[var(--text)] hover:bg-[var(--panel-subtle)] focus-within:bg-[var(--panel-subtle)]', { active: label.id === selectedId && selectedKind === 'label' }]}>
            <button class="savedRowMain grid min-w-0 flex-1 gap-1 bg-transparent px-2.5 py-[9px] text-left text-inherit max-[760px]:min-h-11" type="button" onclick={() => openLabel(label)}>
              <strong>{label.name}</strong>
              <span class="truncate text-[13px] text-[var(--text-muted)]">{preview}</span>
            </button>
            <RowDelete label={`Delete ${label.name}`} disabled={busy} onclick={() => deleteLabelById(label.id)} />
          </div>
        {/each}
      </div>
    {/if}

    <div class="sidebarHeader templatesHeader mb-3 mt-7 flex items-center justify-between gap-2.5">
      <h2 class="m-0 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">Templates</h2>
    </div>
    {#if templateLabels.length === 0}
      <p class="empty px-2 text-[13px] text-[var(--text-muted)]">No templates yet.</p>
    {:else}
      <div class="savedList compactList grid max-h-[min(280px,calc(50vh_-_120px))] gap-0.5 overflow-auto max-[1020px]:max-h-60">
        {#each templateLabels as { label, preview } (label.id)}
          <div class={['savedRow group flex items-center gap-1 rounded-[3px] border border-transparent text-[var(--text)] hover:bg-[var(--panel-subtle)] focus-within:bg-[var(--panel-subtle)]', { active: label.id === selectedId && selectedKind === 'template' }]}>
            <button class="savedRowMain grid min-w-0 flex-1 gap-1 bg-transparent px-2.5 py-[9px] text-left text-inherit max-[760px]:min-h-11" type="button" onclick={() => openLabel(label)}>
              <strong>{label.name}</strong>
              <span class="truncate text-[13px] text-[var(--text-muted)]">{preview}</span>
            </button>
            <RowDelete label={`Delete ${label.name}`} disabled={busy} onclick={() => deleteLabelById(label.id)} />
          </div>
        {/each}
      </div>
    {/if}

    <div class="mobileThemeControl hidden max-[1020px]:mt-auto max-[1020px]:mb-3 max-[1020px]:grid max-[1020px]:gap-2 max-[1020px]:rounded-[3px] max-[1020px]:border max-[1020px]:border-[var(--border)] max-[1020px]:bg-[color-mix(in_srgb,var(--panel-bg),transparent_18%)] max-[1020px]:p-2.5">
      <span class="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[var(--text-muted)]">Appearance</span>
      <div class="mobileThemeOptions grid grid-cols-3 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--panel-subtle)]" role="group" aria-label="Appearance">
        <button class={cn('grid min-h-[54px] min-w-0 place-items-center gap-[5px] rounded-none bg-transparent px-1 py-[7px] text-[11px] text-[var(--text)]', themeMode === 'light' && 'bg-[var(--text-strong)] text-[var(--app-bg)]')} type="button" aria-pressed={themeMode === 'light'} onclick={() => applyThemeMode('light')}>
          <svg class="size-4 fill-none stroke-current stroke-[1.9] [stroke-linecap:round] [stroke-linejoin:round]" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path></svg>
          Light
        </button>
        <button class={cn('grid min-h-[54px] min-w-0 place-items-center gap-[5px] rounded-none border-l border-[var(--border)] bg-transparent px-1 py-[7px] text-[11px] text-[var(--text)]', themeMode === 'dark' && 'bg-[var(--text-strong)] text-[var(--app-bg)]')} type="button" aria-pressed={themeMode === 'dark'} onclick={() => applyThemeMode('dark')}>
          <svg class="size-4 fill-none stroke-current stroke-[1.9] [stroke-linecap:round] [stroke-linejoin:round]" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.6A8 8 0 0 1 9.4 4a8.5 8.5 0 1 0 10.6 10.6Z"></path></svg>
          Dark
        </button>
        <button class={cn('grid min-h-[54px] min-w-0 place-items-center gap-[5px] rounded-none border-l border-[var(--border)] bg-transparent px-1 py-[7px] text-[11px] text-[var(--text)]', themeMode === 'system' && 'bg-[var(--text-strong)] text-[var(--app-bg)]')} type="button" aria-pressed={themeMode === 'system'} onclick={() => applyThemeMode('system')}>
          <svg class="size-4 fill-none stroke-current stroke-[1.9] [stroke-linecap:round] [stroke-linejoin:round]" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="11" rx="2"></rect><path d="M9 20h6M12 16v4"></path></svg>
          System
        </button>
      </div>
    </div>

    {#if selectedTemplate && selectedLabelCurl}
      <div class="mobileApiControl hidden max-[1020px]:mb-[22px] max-[1020px]:block">
        <button class="inline-flex min-h-12 min-w-[108px] items-center justify-center gap-2.5 rounded-md border border-[var(--border)] bg-[var(--panel-subtle)] px-3.5 py-0 text-[13px] font-black uppercase tracking-[0.08em] text-[var(--text-strong)] hover:bg-[var(--panel-bg)] [&_svg]:size-5 [&_svg]:fill-current" type="button" onclick={copyCurlCommand} aria-label="Copy API curl command">
          <span>API</span>
          {#if curlCopied}
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2Z"></path></svg>
          {:else}
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1ZM19 5H8c-1.1 0-2 .9-2 2v16h13c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2ZM19 21H8V7h11v14Z"></path></svg>
          {/if}
        </button>
      </div>
    {/if}

    <section class="printerStatus relative mt-auto rounded-[3px] border border-[var(--border)] bg-[var(--panel-bg)] px-2.5 py-[9px]" aria-label="Printer status" aria-live="polite" aria-atomic="true">
      <div class="statusLine flex items-center gap-2 text-[13px] text-[var(--text-strong)]">
        <span
          class={cn(
            'statusDot size-2 rounded-full bg-[var(--text-muted)]',
            printerStatus.status === 'Busy' && 'bg-[#f59f00]',
            printerStatus.status === 'Idle' && 'bg-[#2f855a]',
            (!printerStatus.ok || printerStatus.status === 'Disconnected') && 'bg-[var(--danger)]'
          )}
          aria-hidden="true"
        ></span>
        {#if engine.connect && usbAvailable && !virtualPrinter && printerStatus.status === 'Disconnected'}
          <button type="button" class="font-bold after:absolute after:inset-0 hover:underline" disabled={busy} onclick={connectPrinter} title="Connect Printer">Disconnected</button>
        {:else}
          <strong>{printerStatus.status}</strong>
        {/if}
        {#if printerStatus.jobCount > 0}
          <span class="font-bold text-[var(--text)]">{printerStatus.jobCount} queued</span>
        {/if}
      </div>
      {#if printerStatus.model}
        <p class="mt-1 text-xs text-[var(--text-muted)]">{printerStatus.model}</p>
      {/if}
    </section>
  </section>

  <section class="editorPanel relative col-start-2 row-start-1 row-span-2 flex min-w-0 flex-col gap-4 overflow-x-hidden rounded-none border-l border-[var(--border)] bg-[var(--panel-bg)] p-7 max-[1020px]:col-auto max-[1020px]:row-auto max-[1020px]:border-l-0 max-[1020px]:pb-[calc(184px_+_env(safe-area-inset-bottom))] max-[760px]:p-[22px] max-[760px]:pb-[calc(184px_+_env(safe-area-inset-bottom))] max-[520px]:min-h-[100dvh] max-[520px]:rounded-none max-[520px]:px-4 max-[520px]:pt-[18px] max-[520px]:pb-[calc(184px_+_env(safe-area-inset-bottom))]" aria-label="Label editor">
    <div class="topBar relative flex w-full min-w-0 items-start justify-between gap-[18px] max-[1020px]:gap-3">
      <Button
        class="mobileMenuButton hidden border border-[var(--border)] bg-[var(--panel-subtle)] text-[var(--text-strong)] shadow-[var(--control-shadow)] max-[1020px]:inline-flex max-[1020px]:size-11 max-[1020px]:flex-none [&_svg]:size-[21px] [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:stroke-[2.2] [&_svg]:[stroke-linecap:round]"
        type="button"
        variant="outline"
        size="icon"
        aria-controls="saved-labels-menu"
        aria-expanded={mobileMenuOpen}
        aria-label={mobileMenuOpen ? 'Close saved labels menu' : 'Open saved labels menu'}
        onclick={() => (mobileMenuOpen = !mobileMenuOpen)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"></path></svg>
      </Button>
      <div class="titleBlock flex min-w-0 flex-1 flex-col items-start gap-2 max-[1020px]:[&_.titleInput]:w-[calc(100%-56px)]">
        <input
          class="titleInput box-border w-full max-w-[600px] min-w-0 rounded-[3px] border border-transparent bg-transparent px-2 pt-1 pb-2 text-[clamp(26px,4vw,42px)] leading-[1.18] font-extrabold tracking-[-0.01em] text-[var(--text-strong)] outline-none transition-[background,border-color] duration-[120ms] placeholder:text-[color-mix(in_srgb,var(--text-muted),transparent_24%)] hover:border-[var(--border)] hover:bg-[var(--panel-subtle)] focus:border-[var(--border)] focus:bg-[var(--panel-subtle)] max-[1020px]:pr-2"
          bind:value={name}
          oninput={() => { documentRevision += 1; }}
          placeholder="Untitled label"
          aria-label="Label name"
          onkeydown={(event) => {
            if (event.key === 'Enter' && !busy && hasLabelName) {
              event.preventDefault();
              saveLabel();
            }
          }}
        />
        <div class="titleActions flex min-w-0 flex-wrap items-center gap-2 max-[1020px]:grid max-[1020px]:w-full max-[1020px]:grid-cols-2 max-[1020px]:gap-3 max-[420px]:grid-cols-[2fr_3fr]">
          <Button class="titleSaveButton w-fit self-start shadow-[var(--control-shadow)] disabled:border-[color-mix(in_srgb,var(--border),transparent_35%)] disabled:bg-transparent disabled:text-[color-mix(in_srgb,var(--text-muted),transparent_20%)] disabled:shadow-none max-[1020px]:h-auto max-[1020px]:min-h-[50px] max-[1020px]:w-full max-[1020px]:justify-center max-[1020px]:overflow-hidden max-[1020px]:text-ellipsis max-[1020px]:[&_svg]:flex-none [&_svg]:fill-current" type="button" variant="outline" tabindex={-2} onclick={saveLabel} disabled={busy || !hasLabelName}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V7l-4-4ZM12 19c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3ZM15 9H5V5h10v4Z"></path></svg>
            Save
          </Button>
          <Button class="titleSaveButton w-fit self-start shadow-[var(--control-shadow)] disabled:border-[color-mix(in_srgb,var(--border),transparent_35%)] disabled:bg-transparent disabled:text-[color-mix(in_srgb,var(--text-muted),transparent_20%)] disabled:shadow-none max-[1020px]:h-auto max-[1020px]:min-h-[50px] max-[1020px]:w-full max-[1020px]:justify-center max-[1020px]:overflow-hidden max-[1020px]:whitespace-normal max-[1020px]:[&_svg]:flex-none [&_svg]:fill-current" type="button" variant="outline" tabindex={-1} onclick={saveTemplate} disabled={busy || !hasLabelName}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h18v18H3V3Zm2 2v4h14V5H5Zm0 6v8h6v-8H5Zm8 0v8h6v-8h-6Z"></path></svg>
            Save as Template
          </Button>
          {#if virtualPrinter}
            {@render printerSelector?.(busy || !virtualPrinter.status.ok)}
          {/if}
        </div>
      </div>
      <CommandPalette actions={commands} {library} {engine}
        onOpen={(label) => { if (allowReplacement()) void openLabel(label); }}
        onInspect={(entry, entries) => printHistory.openHistory(entry, entries, allowReplacement)} />
      <div class="themeTopControl flex-none max-[1020px]:hidden">
        <DropdownMenu.Root bind:open={themeMenuOpen}>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button {...props} class="themeTrigger headerControl [&_svg]:size-[17px] [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:stroke-[1.8] [&_svg]:[stroke-linecap:round] [&_svg]:[stroke-linejoin:round]" type="button">
              {#if themeMode === 'light'}
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path></svg>
              {:else if themeMode === 'dark'}
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.6A8 8 0 0 1 9.4 4a8.5 8.5 0 1 0 10.6 10.6Z"></path></svg>
              {:else}
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="11" rx="2"></rect><path d="M9 20h6M12 16v4"></path></svg>
              {/if}
              <span>{themeMode === 'light' ? 'Light' : themeMode === 'dark' ? 'Dark' : 'System'}</span>
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content class="themeMenuList min-w-[142px]! rounded-[3px] border border-[var(--border)] bg-[var(--toast-bg)] p-[5px] shadow-[0_24px_70px_rgba(0,0,0,0.28),0_1px_0_rgba(255,255,255,0.16)_inset] backdrop-blur-[16px]" align="end">
          <DropdownMenu.Item class={cn('flex w-full cursor-pointer items-center justify-start gap-2 bg-transparent px-[9px] py-2 text-left text-[13px] text-[var(--text)] transition-[background,color] duration-[120ms] hover:bg-[var(--panel-subtle)] hover:text-[var(--text-strong)] focus:bg-[var(--panel-subtle)] focus:text-[var(--text-strong)] data-[highlighted]:bg-[var(--panel-subtle)] data-[highlighted]:text-[var(--text-strong)] [&_svg]:size-[15px] [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:stroke-[1.8] [&_svg]:[stroke-linecap:round] [&_svg]:[stroke-linejoin:round]', themeMode === 'light' && 'bg-[var(--accent-soft)] text-[var(--text-strong)]')} onSelect={() => applyThemeMode('light')}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path></svg>
              Light
          </DropdownMenu.Item>
          <DropdownMenu.Item class={cn('flex w-full cursor-pointer items-center justify-start gap-2 bg-transparent px-[9px] py-2 text-left text-[13px] text-[var(--text)] transition-[background,color] duration-[120ms] hover:bg-[var(--panel-subtle)] hover:text-[var(--text-strong)] focus:bg-[var(--panel-subtle)] focus:text-[var(--text-strong)] data-[highlighted]:bg-[var(--panel-subtle)] data-[highlighted]:text-[var(--text-strong)] [&_svg]:size-[15px] [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:stroke-[1.8] [&_svg]:[stroke-linecap:round] [&_svg]:[stroke-linejoin:round]', themeMode === 'dark' && 'bg-[var(--accent-soft)] text-[var(--text-strong)]')} onSelect={() => applyThemeMode('dark')}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.6A8 8 0 0 1 9.4 4a8.5 8.5 0 1 0 10.6 10.6Z"></path></svg>
              Dark
          </DropdownMenu.Item>
          <DropdownMenu.Item class={cn('flex w-full cursor-pointer items-center justify-start gap-2 bg-transparent px-[9px] py-2 text-left text-[13px] text-[var(--text)] transition-[background,color] duration-[120ms] hover:bg-[var(--panel-subtle)] hover:text-[var(--text-strong)] focus:bg-[var(--panel-subtle)] focus:text-[var(--text-strong)] data-[highlighted]:bg-[var(--panel-subtle)] data-[highlighted]:text-[var(--text-strong)] [&_svg]:size-[15px] [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:stroke-[1.8] [&_svg]:[stroke-linecap:round] [&_svg]:[stroke-linejoin:round]', themeMode === 'system' && 'bg-[var(--accent-soft)] text-[var(--text-strong)]')} onSelect={() => applyThemeMode('system')}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="11" rx="2"></rect><path d="M9 20h6M12 16v4"></path></svg>
              System
          </DropdownMenu.Item>
        </DropdownMenu.Content>
        </DropdownMenu.Root>
      </div>
    </div>

    {@render printerPanel?.(busy)}
    <section class="richEditor grid gap-3" aria-label="Rich text editor">
      <div class="selectionMenu" role="group" bind:this={bubbleMenuElement} aria-label="Selected text formatting"
        onpointerenter={holdFormattingBar} onpointerleave={leaveFormattingArea}>
        <button class={{ active: editorVersion >= 0 && editor?.isActive('bold') }} type="button" onclick={() => editor?.chain().focus().toggleBold().run()} disabled={!editor} aria-label="Bold">B</button>
        <button class={{ active: editorVersion >= 0 && editor?.isActive('italic') }} type="button" onclick={() => editor?.chain().focus().toggleItalic().run()} disabled={!editor} aria-label="Italic"><em>I</em></button>
        <select class="localFonts" value={activeFont} onchange={(event) => setEditorFont(event.currentTarget.value)} disabled={!editor} aria-label="Font family">
          <optgroup label="Basic">
            {#each richTextFonts as font (font.id)}
              <option value={font.id}>{font.label}</option>
            {/each}
          </optgroup>
          {#if myFonts.length || activeGoogleFamily}
            <optgroup label="Google Fonts">
              {#if activeGoogleFamily && !myFonts.some(font => font.id === activeFont)}
                <option value={activeFont}>{activeGoogleFamily}</option>
              {/if}
              {#each myFonts as font (font.id)}
                <option value={font.id}>{font.label}</option>
              {/each}
            </optgroup>
          {/if}
          {#if additionalFonts.length > 0}
            <optgroup label="System fonts">
              {#each additionalFonts as font (font)}
                <option value={fontValue(font)}>{font}</option>
              {/each}
            </optgroup>
          {/if}
        </select>
        <div class="fontSizeControls">
          <input type="number" min="5" max="72" step="1" value={activeTextFontSize}
            disabled={!editor} aria-label="Font size" title="Font size"
            oninput={({ currentTarget }) => {
              if (currentTarget.validity.valid) setEditorTextFontSize(currentTarget.valueAsNumber);
            }}
            onblur={({ currentTarget }) => currentTarget.value = String(activeTextFontSize)} />
          <button type="button" aria-label="Decrease font size" disabled={activeTextFontSize <= 5}
            onmousedown={event => event.preventDefault()} onclick={() => setEditorTextFontSize(activeTextFontSize - 1)}>−</button>
          <button type="button" aria-label="Increase font size" disabled={activeTextFontSize >= 72}
            onmousedown={event => event.preventDefault()} onclick={() => setEditorTextFontSize(activeTextFontSize + 1)}>+</button>
        </div>
        {#if editor}
          <button class="googleFonts" type="button" aria-haspopup="dialog" onclick={() => {
            if (!editor) return;
            const { doc, selection } = editor.state;
            googleFonts.open(renderTemplateText(doc.textBetween(selection.from, selection.to, '\n'), templateValues));
          }}>Google Fonts…</button>
        {/if}
      </div>
    </section>

    <section
      class="editPreview flex w-full min-w-0 flex-col items-center justify-center gap-[14px] bg-transparent p-[18px] max-[760px]:justify-start max-[760px]:gap-[18px] max-[760px]:px-0 max-[520px]:mx-[calc(50%_-_50vw_+_5px)] max-[520px]:w-[calc(100vw_-_10px)]"
      bind:this={editPreviewElement}
      aria-label="Editable label preview"
      style:--preview-box-width={`${previewHeight}px`}
      style:--preview-box-height={`${previewWidth}px`}
    >
      <div bind:this={previewToolbar} class="previewToolbar flex w-[min(100%,var(--preview-box-width))] min-w-0 justify-end max-[760px]:mb-[-2px] max-[520px]:mx-[11px] max-[520px]:w-[calc(100vw_-_32px)]">
        <div class="fitControls flex flex-wrap items-center gap-2" aria-label="Label text fitting">
          {#if editor}
            <GoogleFonts bind:this={googleFonts} {editor} lines={previewTextLayout.lines} refresh={refreshTemplatePreview} bind:favorites />
          {/if}
          {#if engine.requestLocalFonts && !systemFonts.length}
            <button type="button" class="h-8 rounded-md border border-[var(--border)] bg-[var(--panel-subtle)] px-2 text-[13px] font-semibold text-[var(--text-strong)] hover:bg-[var(--panel-bg)]" onclick={requestLocalFonts} disabled={requestingFonts}>
              Use local fonts…
            </button>
          {/if}
          <label class="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.06em] text-[var(--text-muted)]">
            <span>Fit</span>
            <select class="h-8 w-auto rounded-md border border-[var(--border)] bg-[var(--panel-subtle)] px-[9px] py-0 text-[13px] tracking-normal text-[var(--text-strong)] normal-case focus-visible:border-[var(--accent)] focus-visible:bg-[var(--panel-bg)]" value={fitMode} onchange={(event) => setFitMode(event.currentTarget.value as LabelFitMode)}>
              <option value="auto">Auto fit</option>
              <option value="shrink">Shrink to fit</option>
              <option value="none">None</option>
            </select>
          </label>
        </div>
      </div>
      <div class="previewScaleBox relative h-[var(--preview-box-height)] w-[var(--preview-box-width)] flex-none">
        <div
          class="labelPreview absolute top-1/2 left-1/2 origin-center -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[14px] border border-[#111827] bg-white shadow-[0_20px_60px_var(--label-shadow)]"
          role="group" aria-label="Label preview"
          style:cursor={blankLabel ? 'text' : undefined}
          onpointerdown={focusBlankLabel}
          onpointerenter={() => clearTimeout(releaseTimer)} onpointerleave={leaveFormattingArea}
          style:width={`${previewHeight}px`}
          style:height={`${previewWidth}px`}
          style:--preview-point={`${previewWidth / labelStock.widthPt}px`}
          style:--font-size={`${editorLayout.fontSize * (previewWidth / labelStock.widthPt)}px`}
          style:--line-height={`${editorLayout.lineHeight * (previewWidth / labelStock.widthPt)}px`}
          style:--safe-left={`${safe.left * previewWidth / labelStock.widthPt}px`}
          style:--safe-right={`${safe.right * previewWidth / labelStock.widthPt}px`}
          style:--safe-top={`${safe.top * previewWidth / labelStock.widthPt}px`}
          style:--safe-bottom={`${safe.bottom * previewWidth / labelStock.widthPt}px`}
        >
          <div class="safeArea absolute border border-dashed border-[#c9ced6]" style="inset:var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left)" aria-hidden="true"></div>
          <div class="rotatedText absolute flex -translate-y-1/2 flex-col justify-center overflow-hidden text-center text-[length:var(--font-size)] leading-[var(--line-height)] whitespace-pre text-[#111827]" style="left:var(--safe-left);right:var(--safe-right);top:calc((100% + var(--safe-top) - var(--safe-bottom)) / 2)" bind:this={editorElement}></div>
        </div>
      </div>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger class="previewMeta" disabled={busy || (!!virtualPrinter && !virtualPrinter.status.ok)} tabindex={115}
          title="Choose loaded label size"
          aria-label={`Label size${showRollSelector ? ` for ${printSlot} roll` : ''}: ${labelStock.name} ${labelStock.size}`}>
          <span>{labelStock.name}</span><span>{labelStock.size}</span>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m3 6 5 5 5-5" stroke="currentColor" fill="none" stroke-width="1.6"/></svg>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="center" class="z-[100] w-[min(340px,92vw)] max-h-[min(75dvh,var(--bits-dropdown-menu-content-available-height))] border border-[var(--border)] bg-[var(--toast-bg)] p-2 text-[var(--text)] shadow-xl backdrop-blur-xl">
          <DropdownMenu.Label>Label size{showRollSelector ? ` · ${printSlot} roll` : ''}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={stockId} onValueChange={assignStock}>
            {#each stocks as item (item.id)}
              <DropdownMenu.RadioItem value={item.id} class="min-h-12 cursor-pointer gap-3 focus:bg-[var(--panel-subtle)] focus:text-[var(--text-strong)]">
                <span class="grid w-14 place-items-center" aria-hidden="true">
                  <span class="rounded-[3px] border border-[var(--border-strong)] bg-white" style:width={`${item.pageHeight / 22}px`} style:height={`${item.pageWidth / 22}px`}></span>
                </span>
                <span>{item.name}<small class="block text-[var(--text-muted)]">{item.size}</small></span>
              </DropdownMenu.RadioItem>
            {/each}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <div
        class={cn(
          'templateVars mt-6 flex max-w-full min-w-0 flex-wrap gap-1.5',
          templateVariables.length > 0 &&
            'grid w-[min(520px,100%)] grid-cols-[minmax(0,1fr)] gap-2.5 rounded-lg border border-[color-mix(in_srgb,var(--border),transparent_20%)] bg-[color-mix(in_srgb,var(--panel-bg),transparent_10%)] p-3 shadow-[0_12px_28px_rgba(15,23,42,0.08)] max-[760px]:-mx-[22px] max-[760px]:w-auto max-[760px]:self-stretch max-[760px]:rounded-none max-[760px]:border-x-0 max-[760px]:shadow-none max-[520px]:mx-0 max-[520px]:w-full max-[520px]:max-w-full'
        )}
        aria-label="Template variables"
      >
        {#if templateVariables.length > 0}
          <div class="templateVarsHeader flex items-baseline justify-between gap-3 max-[760px]:items-center">
            <strong class="text-[13px] font-bold uppercase tracking-[0.06em] text-[var(--accent)]">Variables</strong>
            <button type="button" class="templateVarsReset rounded-md border border-[var(--border)] bg-[var(--panel-subtle)] px-[9px] py-[5px] text-xs font-extrabold uppercase tracking-[0.06em] text-[var(--text)] hover:border-[var(--border-strong)] hover:bg-[color-mix(in_srgb,var(--text-muted),transparent_88%)] hover:text-[var(--text-strong)] max-[760px]:min-h-11 max-[760px]:min-w-[104px] max-[760px]:rounded-lg max-[760px]:px-[18px] max-[760px]:py-0 max-[760px]:text-[13px]" tabindex={templateVariables.length + 1} onclick={resetTemplateValues}>Reset</button>
          </div>
          {#each templateVariables as variable, index (variable)}
            <label class="templateVarField grid grid-cols-[minmax(92px,0.35fr)_minmax(160px,1fr)] items-center gap-2.5">
              <span class="truncate text-right font-mono text-[13px] text-[var(--accent)]">{variable}</span>
              <input
                class="h-[34px] min-w-0 rounded-md border border-[var(--border)] bg-[var(--panel-subtle)] px-2.5 py-0 text-[var(--text-strong)] outline-none transition-[border-color,box-shadow,background] duration-[140ms] focus-visible:border-[var(--accent)] focus-visible:bg-[var(--panel-bg)]"
                value={templateValues[variable] ?? ''}
                tabindex={index + 1}
                aria-label={`Value for ${variable}`}
                onfocus={focusVariableInput}
                oninput={(event) => setTemplateValue(variable, event.currentTarget.value)}
              />
            </label>
          {/each}
        {:else}
          <span class="templateVarsHint max-w-full truncate text-[color-mix(in_srgb,var(--text-muted),transparent_34%)]">Hint: you can use <code class="border border-[color-mix(in_srgb,var(--border),transparent_42%)] bg-[color-mix(in_srgb,var(--panel-subtle),transparent_38%)] px-[7px] py-1 text-xs text-[color-mix(in_srgb,var(--text-muted),transparent_24%)]">{'{{variables}}'}</code></span>
        {/if}
      </div>
    </section>

    <div bind:this={printControls} class="buttonRow absolute right-7 bottom-7 flex min-w-0 flex-wrap items-center justify-end gap-3 max-[1020px]:fixed max-[1020px]:right-[18px] max-[1020px]:bottom-[calc(18px_+_env(safe-area-inset-bottom))] max-[1020px]:left-[18px] max-[1020px]:z-[60] max-[1020px]:grid max-[1020px]:w-auto max-[1020px]:grid-cols-[minmax(128px,1fr)_minmax(104px,auto)] max-[1020px]:justify-stretch max-[1020px]:gap-2.5 max-[520px]:right-4 max-[520px]:left-4 max-[520px]:grid-cols-[minmax(0,0.7fr)_minmax(128px,1fr)]">
      {#if showRollSelector}
        <div transition:revealRolls class="slotToggle relative grid h-[68px] w-[142px] grid-cols-2 overflow-hidden rounded-lg border border-[color-mix(in_srgb,var(--border-strong),transparent_20%)] bg-[linear-gradient(180deg,color-mix(in_srgb,var(--panel-bg),white_10%),var(--panel-subtle))] p-1 text-[var(--text-strong)] shadow-[var(--bottom-control-shadow)] max-[1020px]:h-[58px] max-[1020px]:w-full max-[1020px]:min-w-0 max-[520px]:h-[68px]" role="group" aria-label="Print roll">
          <span class={cn('slotToggleThumb absolute top-1 left-1 h-[calc(100%_-_8px)] w-[calc((100%_-_8px)/2)] rounded-[calc(var(--radius-lg)-4px)] bg-[var(--accent)] shadow-[0_10px_22px_rgba(15,23,42,0.16)] transition-transform duration-[180ms] ease-[cubic-bezier(0.2,0.8,0.2,1)]', printSlot === 'Right' && 'translate-x-full')} aria-hidden="true"></span>
          <button class={cn('relative z-[1] min-w-0 rounded-[calc(var(--radius-lg)-4px)] bg-transparent px-2.5 py-0 text-[13px] font-black uppercase tracking-[0.08em] text-[color-mix(in_srgb,var(--text-muted),transparent_42%)] focus-visible:z-[2] max-[1020px]:min-h-12 max-[520px]:px-1.5 max-[520px]:text-[11px]', printSlot === 'Left' ? 'cursor-default text-[var(--app-bg)] opacity-100' : 'hover:bg-[color-mix(in_srgb,var(--text-muted),transparent_88%)] hover:text-[color-mix(in_srgb,var(--text-muted),transparent_18%)]')} type="button" {@attach tabOrder(120)} onclick={() => setPrintSlot('Left')} disabled={busy} aria-pressed={printSlot === 'Left'} title="Use left slot">Left</button>
          <button class={cn('relative z-[1] min-w-0 rounded-[calc(var(--radius-lg)-4px)] bg-transparent px-2.5 py-0 text-[13px] font-black uppercase tracking-[0.08em] text-[color-mix(in_srgb,var(--text-muted),transparent_42%)] focus-visible:z-[2] max-[1020px]:min-h-12 max-[520px]:px-1.5 max-[520px]:text-[11px]', printSlot === 'Right' ? 'cursor-default text-[var(--app-bg)] opacity-100' : 'hover:bg-[color-mix(in_srgb,var(--text-muted),transparent_88%)] hover:text-[color-mix(in_srgb,var(--text-muted),transparent_18%)]')} type="button" {@attach tabOrder(121)} onclick={() => setPrintSlot('Right')} disabled={busy} aria-pressed={printSlot === 'Right'} title="Use right slot">Right</button>
        </div>
      {/if}
      <div class="quantityStepper max-[1020px]:first:col-span-full grid h-[68px] grid-cols-[34px_72px] grid-rows-[34px_34px] overflow-hidden rounded-lg border border-[color-mix(in_srgb,var(--border-strong),transparent_20%)] bg-[linear-gradient(180deg,color-mix(in_srgb,var(--panel-bg),white_10%),var(--panel-subtle))] text-[var(--text-strong)] shadow-[var(--bottom-control-shadow)] max-[1020px]:h-[58px] max-[1020px]:grid-cols-[40px_minmax(62px,1fr)] max-[1020px]:grid-rows-[29px_29px] max-[520px]:h-[68px] max-[520px]:grid-cols-[48px_minmax(0,1fr)_48px] max-[520px]:grid-rows-[68px]" role="group" aria-label={`Print quantity ${printQuantity}`}>
        <button class="quantityButton grid min-w-0 place-items-center rounded-none bg-[color-mix(in_srgb,var(--text-muted),transparent_88%)] p-0 text-inherit [&:hover:not(:disabled)]:bg-[color-mix(in_srgb,var(--text-muted),transparent_78%)] disabled:bg-[color-mix(in_srgb,var(--text-muted),transparent_96%)] disabled:text-[color-mix(in_srgb,var(--text-muted),transparent_62%)] disabled:opacity-100 max-[1020px]:min-h-[29px] max-[520px]:col-start-3 max-[520px]:row-start-1 max-[520px]:min-h-0 max-[520px]:border-l max-[520px]:border-[var(--border)] [&_svg]:size-[18px] [&_svg]:fill-current max-[520px]:[&_svg]:rotate-90" type="button" {@attach tabOrder(110)} onclick={() => setPrintQuantity(printQuantity + 1)} disabled={busy || printQuantity >= 99} aria-label="Increase print quantity" title="Increase quantity">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 14l5-5 5 5H7Z"></path></svg>
        </button>
        <div class="quantityValue col-start-2 row-start-1 row-span-2 grid place-items-center content-center gap-px border-l border-[var(--border)] text-center max-[520px]:row-span-1" role="status" aria-live="polite" aria-atomic="true" aria-label={`Print quantity ${printQuantity}`}>
          <span class="text-[10px] font-extrabold uppercase tracking-[0.12em] opacity-[0.78]">Qty</span>
          <strong class="text-[28px] leading-none max-[1020px]:text-2xl">{printQuantity}</strong>
        </div>
        <button class="quantityButton grid min-w-0 place-items-center rounded-none border-t border-[var(--border)] bg-[color-mix(in_srgb,var(--text-muted),transparent_88%)] p-0 text-inherit [&:hover:not(:disabled)]:bg-[color-mix(in_srgb,var(--text-muted),transparent_78%)] disabled:bg-[color-mix(in_srgb,var(--text-muted),transparent_96%)] disabled:text-[color-mix(in_srgb,var(--text-muted),transparent_62%)] disabled:opacity-100 max-[1020px]:min-h-[29px] max-[520px]:col-start-1 max-[520px]:row-start-1 max-[520px]:min-h-0 max-[520px]:border-t-0 max-[520px]:border-l-0 [&_svg]:size-[18px] [&_svg]:fill-current max-[520px]:[&_svg]:rotate-90" type="button" {@attach tabOrder(111)} onclick={() => setPrintQuantity(printQuantity - 1)} disabled={busy || printQuantity <= 1} aria-label="Decrease print quantity" title="Decrease quantity">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5H7Z"></path></svg>
        </button>
      </div>
      {#if !virtualPrinter && tryPrinter}
        <button type="button" class="tryPrinter absolute bottom-full right-0 mb-3 flex items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--panel-subtle)] px-3 py-2 text-sm font-semibold text-[var(--text)] enabled:hover:border-[var(--border-strong)] enabled:hover:bg-[color-mix(in_srgb,var(--text-muted),transparent_88%)] enabled:hover:text-[var(--text-strong)] disabled:opacity-60" disabled={busy} onclick={tryPrinter}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path d="m12 2 10 5.5v10L12 23 2 17.5v-10L12 2Zm0 11L2 7.5M12 13l10-5.5M12 13v10M7 5l10 5.5" />
          </svg>
          Try a virtual printer
        </button>
      {/if}
      {#if !virtualPrinter && engine.connect && !canPrint}
        {#if usbAvailable}
          <Button class="h-[68px] w-[180px] shrink-0 bg-[var(--print-action)] hover:bg-[#ad350b] px-3 text-lg font-bold text-white max-[1020px]:col-span-full max-[1020px]:h-[58px] max-[1020px]:w-full" disabled={busy} onclick={connectPrinter}>
            Connect Printer
          </Button>
        {:else}
          <p role="status" class="max-w-[300px] rounded-lg border border-[var(--border)] bg-[var(--panel-subtle)] px-3 py-2 text-sm text-[var(--text)] max-[1020px]:col-span-full max-[1020px]:max-w-none">
            <strong>USB printing unavailable.</strong> This browser can’t access WebUSB. You can still edit and save labels.
          </p>
        {/if}
      {:else}
      <Button class="printButton min-h-[68px] w-[180px] shrink-0 gap-3 bg-[var(--print-action)] pl-4 pr-7 text-[22px] font-black text-white shadow-[var(--bottom-control-shadow)] hover:bg-[#ad350b] focus-visible:shadow-[var(--bottom-control-shadow),0_0_0_4px_var(--focus-halo),0_0_0_7px_color-mix(in_srgb,var(--panel-bg),transparent_10%)] focus-visible:outline-none disabled:bg-[#9a3412] disabled:text-[rgba(255,255,255,0.84)] disabled:opacity-[0.82] max-[1020px]:col-span-full max-[1020px]:min-h-[58px] max-[1020px]:w-full max-[1020px]:min-w-0 max-[1020px]:text-[19px] [&_svg]:size-[30px] [&_svg]:fill-current [&_svg]:text-inherit" type="button" size="lg" tabindex={100} onclick={printCurrentLabel} disabled={busy || !canPrint} title={canPrint ? 'Print label' : 'Printer is not connected'}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 8H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3ZM16 19H8v-5h8v5ZM19 12c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1ZM18 3H6v4h12V3Z"></path></svg>
        {printing ? 'Printing' : dryRun ? 'Dry Run' : 'Print'}
      </Button>
      {/if}
      {#if engine.kind === 'server' && showDryRun}
        <label class="toggle flex items-center gap-2.5 normal-case">
          <input class="size-5" type="checkbox" bind:checked={dryRun} />
          Dry run
        </label>
      {/if}
    </div>

    {#if selectedTemplate && selectedLabelCurl}
      <section class={cn('curlPanel pointer-events-none absolute bottom-7 left-7 w-[min(520px,calc(100%_-_360px))] max-[1020px]:hidden max-[760px]:hidden', apiWide && 'z-[70]')} aria-label="Print API command">
        <div class={cn('apiChit pointer-events-auto relative block h-[68px] w-[108px] overflow-hidden rounded-lg border border-[color-mix(in_srgb,var(--border-strong),transparent_20%)] bg-[linear-gradient(180deg,color-mix(in_srgb,var(--panel-bg),white_10%),var(--panel-subtle))] text-[var(--text-strong)] shadow-[var(--bottom-control-shadow)] transition-[width,height] duration-[250ms] ease-[cubic-bezier(0.2,0.8,0.2,1)]', apiWide && 'h-[68px] w-full', apiWide && apiCommandVisible && 'h-[160px]')}>
          <span class="absolute inset-x-0 top-0 grid h-[34px] place-items-center px-[18px] text-[10px] font-extrabold uppercase tracking-[0.12em] opacity-[0.78]">API</span>
          {#if apiCommandMounted}
            <code class={cn('absolute inset-x-0 top-[34px] bottom-[34px] max-h-0 overflow-auto border-t border-transparent bg-[color-mix(in_srgb,var(--panel-bg),transparent_18%)] px-3 py-0 font-mono text-xs leading-[1.45] break-words whitespace-pre-wrap text-[var(--text-strong)] opacity-0 transition-[max-height,opacity,padding,border-color] duration-[250ms] ease-[cubic-bezier(0.2,0.8,0.2,1)]', apiCommandVisible && 'max-h-[92px] [border-top-color:var(--border)] p-3 opacity-100')}>{selectedLabelCurl}</code>
          {/if}
          <Button class="copyCurlButton absolute bottom-0 left-0 h-[34px] w-1/2 flex-none rounded-none border-t border-[var(--border)] bg-[color-mix(in_srgb,var(--text-muted),transparent_88%)] p-0 text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text-muted),transparent_78%)] hover:text-[var(--text-strong)] [&_svg]:size-[19px] [&_svg]:fill-current" type="button" variant="ghost" size="icon-sm" tabindex={130} onclick={copyCurlCommand} aria-label="Copy curl command" title="Copy">
            {#if curlCopied}
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2Z"></path></svg>
            {:else}
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1ZM19 5H8c-1.1 0-2 .9-2 2v16h13c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2ZM19 21H8V7h11v14Z"></path></svg>
            {/if}
          </Button>
          <button class="apiToggle absolute right-0 bottom-0 h-[34px] w-1/2 min-w-0 rounded-none border-t border-l border-[var(--border)] bg-[color-mix(in_srgb,var(--text-muted),transparent_88%)] px-3 py-0 text-[13px] font-black tracking-[0.08em] text-[var(--text-strong)] hover:bg-[color-mix(in_srgb,var(--text-muted),transparent_78%)]" type="button" {@attach tabOrder(131)} onclick={toggleApiChit} aria-expanded={apiWide || apiCommandMounted} aria-label={apiWide || apiCommandMounted ? 'Contract Print API command' : 'Expand Print API command'} title={apiWide || apiCommandMounted ? 'Collapse' : 'Expand'}>
            {apiWide || apiCommandMounted ? '«' : '»'}
          </button>
        </div>
      </section>
    {/if}

  </section>

</main>

<div class={['toastStack pointer-events-none fixed right-[18px] bottom-[18px] z-50 grid max-h-[calc(100dvh_-_36px)] w-[min(380px,calc(100vw_-_36px))] gap-2.5 overflow-auto max-[1020px]:bottom-[calc(172px_+_env(safe-area-inset-bottom))] max-[760px]:right-3 max-[760px]:bottom-[calc(172px_+_env(safe-area-inset-bottom))] max-[760px]:left-3 max-[760px]:max-h-[min(42dvh,320px)] max-[760px]:w-auto', { hosted: engine.kind === 'webusb' }]} aria-live="polite" aria-atomic="false">
  {#each toasts as item (item.id)}
    <div class={cn('toast pointer-events-auto relative grid grid-cols-[4px_minmax(0,1fr)_auto] gap-3 overflow-hidden rounded-[3px] border border-[color-mix(in_srgb,var(--border),transparent_18%)] bg-[linear-gradient(135deg,color-mix(in_srgb,#2f855a,transparent_92%),transparent_46%),var(--toast-bg)] py-[13px] pr-3 pl-0 text-[var(--text-strong)] shadow-[0_18px_50px_rgba(0,0,0,0.2),0_1px_0_rgba(255,255,255,0.18)_inset] backdrop-blur-[16px] max-[760px]:grid-cols-[4px_minmax(0,1fr)_44px] max-[760px]:gap-2.5 max-[760px]:py-[11px]', item.kind === 'error' && 'bg-[linear-gradient(135deg,color-mix(in_srgb,var(--danger),transparent_88%),transparent_48%),var(--toast-bg)]', item.kind === 'info' && 'bg-[linear-gradient(135deg,color-mix(in_srgb,var(--accent),transparent_88%),transparent_48%),var(--toast-bg)]')} role={item.kind === 'error' ? 'alert' : 'status'}>
      <span class={cn('toastAccent block w-1 rounded-r-full bg-[#2f855a]', item.kind === 'error' && 'bg-[var(--danger)]', item.kind === 'info' && 'bg-[var(--accent)]')} aria-hidden="true"></span>
      <div class="toastBody grid min-w-0 gap-[3px]">
        <strong class="text-[13px] leading-[1.2]">{toastTitle(item.kind)}</strong>
        <p class="m-0 text-[13px] leading-[1.35] text-[var(--text)]">{item.message}</p>
      </div>
      <button type="button" class="toastClose self-start rounded-[3px] border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-subtle),transparent_18%)] px-[7px] py-1.5 text-[11px] leading-none text-[var(--text-muted)] hover:text-[var(--text-strong)] max-[760px]:min-h-9 max-[760px]:min-w-11 max-[760px]:px-2 max-[760px]:py-0" aria-label="Dismiss notification" onclick={() => dismissToast(item.id)}>Close</button>
    </div>
  {/each}
</div>

<style>
  .titleBlock {
    /* Match the title input's left padding and border in every state. */
    --title-inset: calc(0.5rem + 1px);
  }

  @media (width < 1020px) {
    /* Keep the full gap between the menu button and the input. */
    .titleActions { padding-left: var(--title-inset); }
  }

  .topBar :global(.trigger.headerControl) {
    top: 0;
    right: 0;
  }

  .topBar :global(.headerControl) {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 9px;
    border: 1px solid color-mix(in srgb, var(--foreground) 16%, var(--card));
    border-radius: 6px;
    background: var(--muted);
    color: var(--foreground);
    box-shadow: 0 1px 2px #0001;
    font-size: 13px;
    font-weight: 500;
    line-height: 1;
  }

  @media (width >= 1020px) {
    .titleInput { margin-left: calc(-1 * var(--title-inset)); }
    .topBar :global(.trigger.headerControl) { position: static; }
    .topBar :global(.headerControl) { height: 32px; }

    /* Let the editor size the grid even when both sidebar lists are full. */
    .savedPanel {
      contain: size;
      overflow-y: auto;
    }

    /* Keep one row accessible in each list on short screens. */
    .savedList { min-height: 70px; }
  }

  .topBar :global(.headerControl:is(:hover, :focus-visible, [aria-expanded=true])) {
    border-color: color-mix(in srgb, var(--foreground) 36%, var(--card));
    background: var(--card);
  }

  .topBar :global(.headerControl:focus-visible) {
    outline: 2px solid var(--foreground);
    outline-offset: 2px;
  }

  :global(button.previewMeta) {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    gap: 2px 10px;
    max-width: 100%;
    padding: 5px 24px;
    color: var(--text-muted);
    text-transform: uppercase;
    font-size: 13px;
    letter-spacing: .08em;
    border: 1px solid transparent;
    border-radius: 5px;
  }
  :global(button.previewMeta) svg { position: absolute; right: 6px; opacity: 0; }
  :global(button.previewMeta:enabled:is(:hover,:focus-visible,[aria-expanded=true])) {
    cursor: pointer;
    background: var(--panel-subtle);
    border-color: var(--border);
  }
  :global(button.previewMeta:enabled:is(:hover,:focus-visible,[aria-expanded=true])) svg { opacity: 1; }
  @media (hover: none) {
    :global(button.previewMeta) { min-height: 44px; }
    :global(button.previewMeta:enabled) svg { opacity: 1; }
  }
  .shell.hosted .buttonRow { position: fixed; z-index: 60; }
  @media (min-width: 1021px) {
    .shell .editorPanel { padding-bottom: 112px; }
  }
  .shell .editorPanel:has(.tryPrinter) { padding-bottom: 168px; }
  .toastStack.hosted {
    left: 310px;
    right: auto;
    bottom: 28px;
    width: min(380px, 100vw - 820px);
  }
  @media (max-width: 1020px) {
    .shell.hosted .editorPanel { padding-bottom: calc(184px + env(safe-area-inset-bottom)); }
    .shell .editorPanel:has(.tryPrinter) { padding-bottom: calc(260px + env(safe-area-inset-bottom)); }
    .toastStack.hosted {
      left: 16px;
      bottom: calc(240px + env(safe-area-inset-bottom));
      width: min(380px, 100vw - 32px);
    }
    .tryPrinter { width: 100%; }
  }
  .rotatedText :global(.tiptapProse) {
    width: 100%;
    outline: none;
    font-size: var(--font-size);
    line-height: var(--line-height);
    text-align: center;
  }

  .rotatedText :global(.tiptapProse p) {
    margin: 0;
  }

  .rotatedText :global(.tiptapProse p.is-editor-empty:first-child::before) {
    content: 'Type here';
    color: #9ca3af;
    float: left;
    height: 0;
    pointer-events: none;
    width: 100%;
  }

  .rotatedText :global(span) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rotatedText :global(.templatePlaceholderPreview) {
    display: none;
  }

  .rotatedText :global(.templateValuePreview) {
    color: #111827;
    cursor: pointer;
    user-select: none;
  }

  .rotatedText :global(.ProseMirror-focused .selectedVariable) {
    background: #bdd9ff;
  }

  .savedRow.active {
    background: var(--accent-soft);
    border-color: var(--selection-border);
    color: var(--accent);
  }

  .savedRow.active .savedRowMain span { color: var(--text); }

  .fitControls select:focus-visible,
  :global(.titleSaveButton:focus-visible),
  :global(.newLabelButton:focus-visible),
  :global(.copyCurlButton:focus-visible),
  .apiToggle:focus-visible,
  .quantityButton:focus-visible,
  .slotToggle button:focus-visible,
  .templateVarsReset:focus-visible,
  .templateVarField input:focus-visible {
    outline: none;
    box-shadow: var(--control-shadow), 0 0 0 4px var(--focus-halo), 0 0 0 7px color-mix(in srgb, var(--panel-bg), transparent 10%);
  }

  .selectionMenu {
    display: flex;
    align-items: center;
    gap: 5px;
    position: absolute;
    visibility: hidden;
    opacity: 0;
    border: 1px solid color-mix(in srgb, var(--border-strong), transparent 12%);
    border-radius: 3px;
    background: var(--toast-bg);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.22);
    padding: 5px;
    backdrop-filter: blur(16px);
    z-index: 60;
  }

  .selectionMenu[data-pinned] {
    left: var(--held-left) !important;
    top: var(--held-top) !important;
  }

  @media (prefers-reduced-motion: no-preference) {
    .selectionMenu:not([data-pinned]) { transition: left 180ms ease-out, top 180ms ease-out; }
  }

  :global(html[data-theme='dark']) .selectionMenu {
    --border: #586577;
    --panel-subtle: #465365;
    background: #343e4e;
    border-color: #8290a4;
    box-shadow: 0 2px 6px #0005, 0 14px 32px #0006;
  }

  :global(html[data-theme='dark']) .selectionMenu button.active {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }

  .selectionMenu button,
  .selectionMenu select,
  .selectionMenu input {
    min-height: 30px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-strong);
    font-size: 12px;
    line-height: 1;
    padding: 7px 9px;
  }

  .selectionMenu button {
    min-width: 31px;
  }

  .selectionMenu select {
    width: auto;
    min-width: 120px;
    border-left-color: var(--border);
    border-radius: 0;
    padding-right: 24px;
  }

  .selectionMenu select.localFonts {
    max-width: min(240px, 50vw);
  }

  .selectionMenu .googleFonts {
    white-space: nowrap;
    border-left-color: var(--border);
  }

  @media (max-width: 600px) {
    .selectionMenu:has(.googleFonts) {
      flex-wrap: wrap;
      max-width: min(320px, calc(100vw - 16px));
    }
    .selectionMenu:has(.googleFonts) select {
      flex: 1;
      min-width: 0;
    }
    .selectionMenu .googleFonts {
      width: 100%;
      border-left-color: transparent;
      border-top-color: var(--border);
    }
  }

  .fontSizeControls {
    display: flex;
    align-items: center;
    gap: 3px;
  }

  .fontSizeControls button {
    width: 34px;
    height: 34px;
    padding: 0;
    border-color: var(--border);
    border-radius: 5px;
    font: 600 19px/1 system-ui;
  }

  .fontSizeControls input {
    appearance: textfield;
    width: 44px;
    border-left-color: var(--border);
    border-radius: 0;
    font: inherit;
    text-align: center;
    padding-inline: 3px;
  }

  .fontSizeControls input::-webkit-inner-spin-button,
  .fontSizeControls input::-webkit-outer-spin-button { appearance: none; margin: 0; }

  .selectionMenu button:hover,
  .selectionMenu select:hover,
  .selectionMenu input:hover {
    background: var(--panel-subtle);
  }

  .selectionMenu button.active {
    border-color: #111827;
    background: var(--accent-soft);
    color: var(--text-strong);
  }

  .selectionMenu button:disabled,
  .selectionMenu select:disabled,
  .selectionMenu input:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }

</style>
