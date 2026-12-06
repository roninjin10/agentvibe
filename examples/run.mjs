import { Effect, Layer } from "effect";
import { Secrets } from "vibelang-runtime/experimental";
import { ticket } from "../.agentvibe/build/examples/support-desk.js";
import { reviewSpec } from "../.agentvibe/build/examples/code-review-team.js";
import { routeOffline } from "../.agentvibe/build/examples/triage-router.js";

const audit = [];
const journal = Layer.succeed(Secrets.Audit, {
  record: (entry) =>
    Effect.sync(() => {
      audit.push(entry);
    }),
});
const receipt = await Effect.runPromise(
  ticket(41).pipe(Effect.provide(journal)),
);
const review = await Effect.runPromise(reviewSpec("release draft"));
const routed = await Effect.runPromise(routeOffline("service disruption"));
console.log(JSON.stringify({ receipt, audit, review, routed }, null, 2));
