import { openDB, type DBSchema } from 'idb';
import type { EditorEngine, PrinterStatus } from '../../src/lib/editor-engine.js';
import { normalizeRichFont, richTextFonts, type LabelRecord } from '../../src/lib/label.js';
import type { PrintHistoryEntry, PrintHistorySummary } from '../../src/lib/print-history.js';
import { connectWebUSB } from '../../src/lib/webusb.js';
import { stock, checkStock, type Rolls } from '../../src/lib/label-stock';
import { isGoogleFont } from '../../src/lib/google-fonts';
import { rasterizeHosted } from './google-fonts';

type Snapshot = Omit<PrintHistoryEntry, 'id'> & { preview: string; dots: Uint8Array };
interface Library extends DBSchema {
  labels: { key: number; value: Omit<LabelRecord, 'id'> };
  history: { key: number; value: Omit<PrintHistorySummary, 'id'> };
  snapshots: { key: number; value: Snapshot };
}

function localFontAccess(): Pick<EditorEngine, 'fonts' | 'requestLocalFonts'> {
  const query = (window as Window & {
    queryLocalFonts?: () => Promise<{ family: string }[]>;
  }).queryLocalFonts?.bind(window);
  if (!query) return {};

  const requestLocalFonts = async () => {
    const seen = new Set(richTextFonts.flatMap(font => [font.id.toLowerCase(), font.label.toLowerCase()]));
    const families: string[] = [];
    for (const face of await query()) {
      if (typeof face.family !== 'string') continue;
      const family = face.family.trim().normalize().replace(/\s+/g, ' ');
      const key = family.toLowerCase();
      if (!family || family.startsWith('.') || isGoogleFont(family) || family.includes('"') || seen.has(key) || normalizeRichFont(family) !== family) continue;
      seen.add(key);
      families.push(family);
    }
    return families.sort((a, b) => a.localeCompare(b));
  };

  return {
    requestLocalFonts,
    async fonts() {
      // Only the explicit button can prompt. Some browsers lack this descriptor.
      const permission = await navigator.permissions?.query({ name: 'local-fonts' as PermissionName });
      return permission?.state === 'granted' ? requestLocalFonts() : [];
    }
  };
}

export async function browserEngine(): Promise<EditorEngine> {
  const db = await openDB<Library>('livmo', 1, {
    upgrade(db) {
      db.createObjectStore('labels', { autoIncrement: true });
      db.createObjectStore('history', { autoIncrement: true });
      db.createObjectStore('snapshots');
    }
  });
  let printer: Awaited<ReturnType<typeof connectWebUSB>> | undefined;
  const disconnected = (): PrinterStatus => ({
    ok: false, status: 'Disconnected', message: 'Connect your DYMO over USB.',
    slots: [], jobCount: 0, checkedAt: new Date().toISOString()
  });
  let current = disconnected();
  const key = (slot: keyof Rolls) => `livmo-stock-${slot}`;
  function rolls(): Rolls {
    const read = (slot: keyof Rolls) => stock(localStorage.getItem(key(slot)) ?? undefined).id;
    return { Left: read('Left'), Right: read('Right') };
  }

  async function snapshot(id: number) {
    const saved = await db.get('snapshots', id);
    if (!saved) throw new Error('This print is no longer available.');
    return saved;
  }

  async function submit(record: Snapshot) {
    if (!printer) throw new Error('Connect your DYMO before printing.');
    checkStock(record.slot, rolls()[record.slot], record.stockId);
    if (record.profile && record.profile.version !== stock(record.stockId).version)
      throw new Error('Archived stock geometry has changed.');
    try {
      await printer.print(record.dots, record.slot, record.quantity, record.stockId);
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : 'USB error'}. Check the printer before retrying.`);
    }
    // A failed archive must never look like a failed USB job.
    try {
      const tx = db.transaction(['history', 'snapshots'], 'readwrite');
      const { name, text, quantity, slot, printedAt, sourceKind } = record;
      const id = await tx.objectStore('history').add({ name, text, quantity, slot, printedAt, sourceKind, stockId: record.stockId });
      await tx.objectStore('snapshots').add(record, id);
      await tx.done;
      return {};
    } catch {
      return { historyWarning: 'Label submitted, but this browser could not save print history.' };
    }
  }

  return {
    kind: 'webusb',
    ...localFontAccess(),
    async connect(onDisconnect) {
      const selected = await connectWebUSB();
      const status = await selected.status();
      if (status !== 'Idle' && !(status === 'Out of labels' && selected.rollCount === 2))
        throw new Error(status);
      printer = selected;
      const { model, rollCount } = selected;
      current = {
        ok: true, status, model, rollCount, slots: rollCount === 2 ? ['Left', 'Right'] : ['Left'],
        message: status === 'Idle' ? `${model} connected.` : 'Current roll empty. Choose a loaded roll.',
        jobCount: 0, checkedAt: new Date().toISOString()
      };
      const usb = (navigator as Navigator & { usb: EventTarget }).usb;
      function disconnect(event: Event) {
        if ((event as Event & { device: unknown }).device !== selected.device) return;
        usb.removeEventListener('disconnect', disconnect);
        printer = undefined;
        current = disconnected();
        onDisconnect();
      }
      usb.addEventListener('disconnect', disconnect);
    },
    async status() { return { ...current, rolls: rolls() }; },
    async assignStock(slot, stockId, previous) {
      checkStock(slot, rolls()[slot], previous);
      localStorage.setItem(key(slot), stock(stockId).id);
      return rolls();
    },
    async labels() {
      const records: LabelRecord[] = [];
      let cursor = await db.transaction('labels').store.openCursor();
      while (cursor) {
        records.push({ ...cursor.value, id: cursor.key });
        cursor = await cursor.continue();
      }
      return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async save(id, { name, kind, text, content }) {
      const tx = db.transaction('labels', 'readwrite');
      const now = new Date().toISOString();
      const existing = id === null ? null : await tx.store.get(id);
      if (id !== null && !existing) throw new Error('This label has been deleted.');
      const value = {
        name, kind, text, contentJson: JSON.stringify(content), fontFamily: 'Helvetica' as const,
        updatedAt: now, createdAt: existing?.createdAt ?? now
      };
      const key = await tx.store.put(value, id ?? undefined);
      await tx.done;
      return { ...value, id: key };
    },
    remove: id => db.delete('labels', id),
    async print(job) {
      if (job.dryRun) throw new Error('Dry runs require the installed app.');
      const { dots, canvas } = await rasterizeHosted(job);
      const { text, name, content, fitMode, source, quantity, slot } = job;
      return submit({
        stockId: job.stockId, profile: stock(job.stockId),
        text, content, fitMode, source, quantity, slot, name: name.trim() || text.slice(0, 40),
        printedAt: new Date().toISOString(), sourceKind: source.kind, dots, preview: canvas.toDataURL()
      });
    },
    async history(limit) {
      const entries: PrintHistorySummary[] = [];
      let cursor = await db.transaction('history').store.openCursor(null, 'prev');
      while (cursor && entries.length < limit) {
        entries.push({ ...cursor.value, id: cursor.key });
        cursor = await cursor.continue();
      }
      return entries;
    },
    async deleteHistory(id) {
      const tx = db.transaction(['history', 'snapshots'], 'readwrite');
      await Promise.all([tx.objectStore('history').delete(id), tx.objectStore('snapshots').delete(id), tx.done]);
    },
    async entry(id) {
      const { dots, ...entry } = await snapshot(id);
      return { ...entry, id };
    },
    async reprint(id, slot) {
      const saved = await snapshot(id);
      return submit({
        ...saved, quantity: 1, slot, printedAt: new Date().toISOString(), sourceKind: 'history',
        source: { kind: 'history', id, originalSource: saved.source.kind === 'history'
          ? saved.source.originalSource : saved.source }, reprintOfId: id
      });
    }
  };
}
