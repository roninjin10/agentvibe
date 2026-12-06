import { Effect, Layer, Stream } from "effect";
import { LanguageModel } from "effect/ai";

export const cell = (source: string) =>
  "\u0060\u0060\u0060cell\n" + source + "\n\u0060\u0060\u0060";

export function scripted(cells: readonly string[]) {
  return Layer.fresh(
    Layer.effect(
      LanguageModel.LanguageModel,
      Effect.gen(function* () {
        let turn = 0;
        const next = Effect.suspend(() =>
          turn < cells.length
            ? Effect.succeed(cell(cells[turn++]!))
            : Effect.die(new Error("Script exhausted at turn " + (turn + 1))),
        );
        return yield* LanguageModel.make({
          generateText: () =>
            Effect.map(next, (text) => [{ type: "text", text }]),
          streamText: () =>
            Stream.unwrap(
              Effect.map(next, (delta) =>
                Stream.make({ type: "text-delta" as const, id: "cell", delta }),
              ),
            ),
        });
      }),
    ),
  );
}
