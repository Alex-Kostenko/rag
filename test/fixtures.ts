import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { Evidence } from "../src/types.js";

export async function buildCatalogPdf(): Promise<string> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.addPage([612, 792]);
  page.drawText("Casement Window Series", { x: 50, y: 740, size: 18, font: bold });
  page.drawText("All units ship with low-E glass and a 20 year limited warranty.", { x: 50, y: 710, size: 10, font });
  page.drawText("Install per the instructions in the installation guide.", { x: 50, y: 696, size: 10, font });
  page.drawText("Table 2 Window sizes", { x: 50, y: 660, size: 12, font: bold });
  const columns = [50, 170, 300, 440];
  const rows = [
    ["Model", "Width", "Height", "Rough opening"],
    ["RAL-905", "35 1/2 in", "47 1/2 in", "36 x 48 in"],
    ["RAL-906", "41 1/2 in", "59 1/2 in", "42 x 60 in"],
    ["RAL-907", "47 1/2 in", "71 1/2 in", "-"],
  ];
  rows.forEach((row, r) =>
    row.forEach((cell, c) => page.drawText(cell, { x: columns[c], y: 636 - r * 16, size: 10, font })),
  );
  const second = pdf.addPage([612, 792]);
  second.drawText("Warranty", { x: 50, y: 740, size: 18, font: bold });
  second.drawText("Glass seal failure is covered for 20 years from date of purchase.", { x: 50, y: 710, size: 10, font });
  const dir = await mkdtemp(join(tmpdir(), "pdfqa-"));
  const path = join(dir, "catalog.pdf");
  await writeFile(path, await pdf.save());
  return path;
}

export function evidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    id: "E1",
    doc: "catalog.pdf",
    page: 4,
    kind: "table",
    label: "Table 2 Window sizes",
    section: "",
    content: "Table 2 Window sizes\nColumns: Model | Width | Height | Rough opening\nRow: RAL-905 | 35 1/2 in | 47 1/2 in | 36 x 48 in",
    method: "text-layer",
    identifiers: ["RAL905"],
    textAgreement: null,
    score: 0.5,
    ...overrides,
  };
}
