import { Effect, FileSystem, Layer, Stream } from "effect";
import { HttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { Capability } from "vibelang-runtime/experimental";

// Guard installed platform services, including those used by custom handlers.
// A pure agent still needs a grant store for model and memory decisions.
/** @throws never */
export function boundary(policy: Capability.Policy) {
  const options = { ...policy, attended: false };
  return Layer.unwrap(
    Effect.gen(function* () {
      const fs = yield* Effect.serviceOption(FileSystem.FileSystem);
      const http = yield* Effect.serviceOption(HttpClient.HttpClient);
      const proc = yield* Effect.serviceOption(
        ChildProcessSpawner.ChildProcessSpawner,
      );
      return [fs, http, proc].some((service) => service._tag === "Some")
        ? Capability.guard(options)
        : Capability.grantStore(options);
    }),
  );
}

// A stream is lazy. Install the attenuated context for the entire subscription.
/** @throws never */
export const ceiling =
  (policy: Capability.Policy) =>
  <A, E, R>(stream: Stream.Stream<A, E, R>) =>
    Stream.unwrap(
      Effect.context<R>().pipe(
        Effect.map((context) => Stream.provideContext(stream, context)),
        Capability.attenuate(policy.allow),
      ),
    );
