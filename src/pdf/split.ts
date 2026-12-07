import { PDFDocument } from "pdf-lib";

export async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  return PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
}

export async function singlePagePdf(source: PDFDocument, pageNumber: number): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const [copied] = await out.copyPages(source, [pageNumber - 1]);
  out.addPage(copied);
  return out.save();
}
