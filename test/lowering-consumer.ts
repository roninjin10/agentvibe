import type { Lower } from "../src/lowering.mjs";
import {
  lower,
  type LowerInput,
  type LowerDiagnostic,
  type LowerOutput,
  type Position,
} from "agentvibe/lower";

const check: Lower = lower;
const input: LowerInput = { fileName: "a.agent", source: "const n = 1" };
const output: LowerOutput = lower(input);
const diagnostics: readonly LowerDiagnostic[] = output.diagnostics;
// @ts-expect-error the host must supply a file name
check({ source: "" });
const spans: readonly Position[] = output.segments.map((s) => s.source);
