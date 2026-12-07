import { z } from "zod";
import type { ChunkKind, ExtractionMethod } from "../types.js";

export const DraftAnswerSchema = z.object({
  status: z.enum(["answered", "partial", "not_found", "conflict"]),
  answer: z.string(),
  claims: z.array(
    z.object({
      statement: z.string(),
      evidence_ids: z.array(z.string()),
      quotes: z.array(z.string()),
    }),
  ),
  gaps: z.array(z.string()),
  conflicts: z.array(
    z.object({
      topic: z.string(),
      positions: z.array(z.object({ value: z.string(), evidence_ids: z.array(z.string()) })),
    }),
  ),
  checked_evidence_ids: z.array(z.string()),
});

export type DraftAnswer = z.infer<typeof DraftAnswerSchema>;

export type FinalStatus = DraftAnswer["status"] | "unverified" | "no_evidence";

export interface Citation {
  readonly evidenceId: string;
  readonly doc: string;
  readonly page: number;
  readonly kind: ChunkKind;
  readonly label: string;
  readonly method: ExtractionMethod;
  readonly textAgreement: number | null;
  readonly quote: string | null;
}

export interface VerifiedClaim {
  readonly statement: string;
  readonly citations: readonly Citation[];
  readonly supported: boolean;
  readonly issues: readonly string[];
}

export interface VerifiedConflict {
  readonly topic: string;
  readonly positions: readonly { readonly value: string; readonly citations: readonly Citation[] }[];
}

export interface FinalAnswer {
  readonly question: string;
  readonly status: FinalStatus;
  readonly answer: string;
  readonly claims: readonly VerifiedClaim[];
  readonly gaps: readonly string[];
  readonly conflicts: readonly VerifiedConflict[];
  readonly checked: readonly Citation[];
  readonly searchNotes: readonly string[];
}
