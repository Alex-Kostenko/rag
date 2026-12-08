export type ChunkKind = "passage" | "table" | "figure" | "page" | "document_summary";
export type ExtractionMethod = "text-layer" | "vision";

export interface TextLine {
  readonly y: number;
  readonly cells: readonly string[];
  readonly starts?: readonly number[];
  readonly fontSize: number;
}

export interface PageSignals {
  readonly imageCount: number;
  readonly pathOpCount: number;
  readonly textChars: number;
}

export interface ExtractedPage {
  readonly page: number;
  readonly lines: readonly TextLine[];
  readonly text: string;
  readonly signals: PageSignals;
}

export interface ExtractedDocument {
  readonly doc: string;
  readonly sha256: string;
  readonly pageCount: number;
  readonly pages: readonly ExtractedPage[];
}

export interface EnrichedTable {
  readonly label: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly notes: string;
}

export interface EnrichedFigure {
  readonly label: string;
  readonly kind: string;
  readonly description: string;
  readonly callouts: readonly string[];
}

export interface PageEnrichment {
  readonly tables: readonly EnrichedTable[];
  readonly figures: readonly EnrichedFigure[];
}

export interface Chunk {
  readonly doc: string;
  readonly page: number;
  readonly kind: ChunkKind;
  readonly label: string;
  /** Heading of the document section the chunk belongs to ("4.1.3 גנרטור"), "" when unknown. */
  readonly section: string;
  readonly content: string;
  readonly method: ExtractionMethod;
  readonly identifiers: readonly string[];
  readonly textAgreement: number | null;
}

export interface Evidence extends Chunk {
  readonly id: string;
  readonly score: number;
}

export interface RetrievalResult {
  readonly evidence: readonly Evidence[];
  readonly queryIdentifiers: readonly string[];
  readonly missingIdentifiers: readonly string[];
}
