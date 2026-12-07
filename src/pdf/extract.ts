import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { ExtractedDocument, ExtractedPage, PageSignals } from "../types.js";
import { groupIntoLines, lineText, type PositionedItem } from "./layout.js";

interface RawTextItem {
  readonly str?: string;
  readonly transform?: readonly number[];
  readonly width?: number;
  readonly height?: number;
}

interface PdfPage {
  getTextContent(): Promise<{ items: readonly unknown[] }>;
  getOperatorList(): Promise<{ fnArray: readonly number[] }>;
  cleanup(): void;
}

export async function extractPdf(path: string): Promise<ExtractedDocument> {
  const bytes = await readFile(path);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const task = getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: false,
    verbosity: 0,
  });
  const pdf = await task.promise;
  try {
    const pages: ExtractedPage[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = (await pdf.getPage(n)) as unknown as PdfPage;
      pages.push(await extractPage(page, n));
      page.cleanup();
    }
    return { doc: basename(path), sha256, pageCount: pdf.numPages, pages };
  } finally {
    await task.destroy();
  }
}

async function extractPage(page: PdfPage, pageNumber: number): Promise<ExtractedPage> {
  const content = await page.getTextContent();
  const items = content.items.map(toPositioned).filter((i): i is PositionedItem => i !== null);
  const lines = groupIntoLines(items);
  const text = lines.map(lineText).join("\n");
  const signals = await readSignals(page, text);
  return { page: pageNumber, lines, text, signals };
}

function toPositioned(raw: unknown): PositionedItem | null {
  const item = raw as RawTextItem;
  if (typeof item.str !== "string" || !Array.isArray(item.transform)) return null;
  const [, , , scaleY, x, y] = item.transform;
  return {
    str: item.str,
    x: x ?? 0,
    y: y ?? 0,
    width: item.width ?? 0,
    height: item.height || Math.abs(scaleY ?? 0) || 1,
  };
}

const IMAGE_OPS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
]);
const PATH_OPS = new Set<number>([OPS.constructPath, OPS.rectangle, OPS.stroke, OPS.fill]);

async function readSignals(page: PdfPage, text: string): Promise<PageSignals> {
  const ops = await page.getOperatorList();
  const counts = ops.fnArray.reduce(
    (acc, op) => ({
      images: acc.images + (IMAGE_OPS.has(op) ? 1 : 0),
      paths: acc.paths + (PATH_OPS.has(op) ? 1 : 0),
    }),
    { images: 0, paths: 0 },
  );
  return { imageCount: counts.images, pathOpCount: counts.paths, textChars: text.length };
}
