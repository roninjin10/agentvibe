import type { LowerInput, LowerOutput } from "./lowering.mjs";
export type {
  LowerInput,
  LowerDiagnostic,
  Span as Position,
  Segment,
  LowerOutput,
} from "./lowering.mjs";
export function lower(input: LowerInput): LowerOutput;
