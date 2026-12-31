import type { LabelFitMode, TemplateValues, TipTapDoc } from './label';

export type PrintSource = {
 kind: 'label' | 'template';
 id: number | null;
 name: string;
 content: TipTapDoc;
 values: TemplateValues;
 updatedAt?: string;
};
export type PrintMetadata = { name?: string; source?: PrintSource };
export type PrintHistorySummary = {
 stockId?: string;
 id: number;
 name: string;
 text: string;
 quantity: number;
 slot: 'Left' | 'Right';
 printedAt: string;
 sourceKind: 'label' | 'template' | 'history';
};
export type PrintHistoryEntry = PrintHistorySummary & {
 profile?: import('./label-stock').Stock;
 content: TipTapDoc;
 fitMode: LabelFitMode;
 source: PrintSource | { kind: 'history'; id: number; originalSource: unknown };
 reprintOfId?: number | null;
};
