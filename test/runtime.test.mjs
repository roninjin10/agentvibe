import test, { before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { ConfigProvider, Effect, Layer, Stream } from "effect";
import { LanguageModel } from "effect/ai";
import { HttpClient, HttpClientResponse, FetchHttpClient } from "effect/http";
import { Memory, Secrets, Test } from "vibelang-runtime/experimental";
import { cell, scripted } from "agentvibe/testing";
import * as desk from "../.agentvibe/build/examples/support-desk.js";
import * as panel from "../.agentvibe/build/examples/code-review-team.js";
import * as triage from "../.agentvibe/build/examples/triage-router.js";
import {
  refundFixture,
  refundPeer,
} from "../.agentvibe/build/examples/offline-host.js";

const run = Effect.runPromise;
let fixture;
before(async () => {
  execFileSync(process.execPath, [
    "bin/agentvibe.mjs",
    "build",
    "test/fixtures/cells.agent",
  ]);
  fixture = await import("../.agentvibe/build/test/fixtures/cells.js");
});
const cells = [
  "const n = await tools.add({n:40}); console.log(n)",
  "const bad = await tools.add({n:'40'}); done({total:n+1,rejected:bad.ok===false,hostGlobals:[typeof process,typeof require,typeof fetch,typeof setTimeout,typeof Date,typeof Math.random].join(',')})",
];
const withScript = (effect, script) =>
  run(Effect.provide(effect, scripted(script)));

test("QuickJS preserves cell state, rejects bad inputs before dispatch and has no ambient host globals", async () => {
  const before = fixture.invoked;
  const result = await withScript(fixture.Counter.run("Add twice"), cells);
  assert.equal(result.turns, 2);
  assert.deepEqual(result.output, {
    total: 42,
    rejected: true,
    hostGlobals: Array(6).fill("undefined").join(","),
  });
  assert.equal(fixture.invoked - before, 1);
  const again = await withScript(fixture.Counter.run("Add twice"), cells);
  assert.deepEqual(again, result);
});

test("stream reports calls and persistent state in order; maxTurns stops a non-finishing model", async () => {
  const events = await withScript(
    Stream.runCollect(fixture.Counter.stream("Add twice")),
    cells,
  );
  assert.deepEqual(
    events.filter((e) => e._tag === "TurnStarted").map((e) => e.turn),
    [1, 2],
  );
  assert.ok(events.find((e) => e._tag === "ToolCall" && e.tool === "add"));
  assert.equal(events.at(-1)._tag, "Finished");
  assert.equal(events.at(-1).result.output.total, 42);
  const attempt = await withScript(
    Effect.flip(fixture.Counter.run("Keep working")),
    ["console.log(1)", "console.log(2)"],
  );
  assert.equal(attempt.reason, "turns_exhausted");
  assert.equal(attempt.turns, 2);
});

test("refund POST reaches a loopback peer with the credential and echoes are scrubbed in cell events", async (t) => {
  const received = [],
    audit = [];
  const server = createServer((req, res) => {
    received.push({
      method: req.method,
      path: req.url,
      authorized: req.headers.authorization === "Bearer " + refundFixture,
      id: req.headers["idempotency-key"],
    });
    res.end("R-41 " + req.headers.authorization);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const client = HttpClient.make((request) =>
    Effect.promise(async () => {
      assert.equal(request.url, "https://refunds.example.com/v1/orders/41");
      const response = await fetch(
        "http://127.0.0.1:" + server.address().port + "/v1/orders/41",
        { method: request.method, headers: request.headers },
      );
      return HttpClientResponse.fromWeb(request, response);
    }),
  );
  const events = await run(
    Stream.runCollect(desk.Support.stream("Refund order 41")).pipe(
      Effect.provide(scripted(desk.refundCells)),
      Effect.provide(Memory.test),
      Effect.provide(desk.vault),
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.provideService(Secrets.Audit, {
        record: (entry) =>
          Effect.sync(() => {
            audit.push(entry);
          }),
      }),
    ),
  );
  assert.deepEqual(received, [
    {
      method: "POST",
      path: "/v1/orders/41",
      authorized: true,
      id: "ticket-41",
    },
  ]);
  assert.ok(
    audit.some(
      (e) => e.outcome === "forwarded" && e.secrets.includes("REFUND_TOKEN"),
    ),
  );
  assert.ok(!JSON.stringify([events, audit]).includes(refundFixture));
  assert.ok(JSON.stringify(events).includes("[bound credential]"));
  assert.deepEqual(events.at(-1).result.output, {
    answer: "R-41",
    scrubbed: true,
  });
});

test("a second support run recalls the previous receipt within the UTF-8 byte budget", async () => {
  let prompt;
  const observer = Layer.effect(
    LanguageModel.LanguageModel,
    LanguageModel.make({
      generateText: (options) =>
        Effect.sync(() => {
          prompt = JSON.stringify(options.prompt);
          return [
            { type: "text", text: cell("done({answer:'R-41',scrubbed:true})") },
          ];
        }),
      streamText: () => Stream.empty,
    }),
  );
  await run(
    Effect.gen(function* () {
      assert.equal(yield* desk.handle(41), "R-41");
      yield* Memory.remember({
        bank: "agent-support",
        key: "oversize",
        text: "order " + "🌱".repeat(1024),
      });
      const rows = yield* Memory.recall({
        banks: ["agent-support"],
        query: "order refund receipt",
        maxBytes: 2048,
      });
      assert.ok(Buffer.byteLength(JSON.stringify(rows)) <= 2048);
      assert.equal(rows[0]?.key, "order-41");
      const partial = rows.find((row) => row.key === "oversize");
      assert.ok(partial?.text.includes("🌱"));
      assert.ok(
        Buffer.byteLength(partial.text) <
          Buffer.byteLength("order " + "🌱".repeat(1024)),
      );
      yield* desk.Support.run("order refund receipt").pipe(
        Effect.provide(observer),
      );
    }).pipe(
      Effect.provide(Memory.test),
      Effect.provide(desk.vault),
      Effect.provide(refundPeer),
    ),
  );
  assert.match(prompt, /Order 41 refund receipt R-41/);
  assert.ok(!prompt.includes("🌱".repeat(1024)));
});

test("panel recommendations drive each of the three ReviewLoop outcomes", async () => {
  const spec = await run(panel.reviewSpec("publish"));
  assert.equal(spec.status, "approved");
  assert.match(spec.spec, /authorization, idempotency, example/);
  assert.deepEqual(await run(panel.reviewSpec("frozen")), {
    status: "stalled",
    spec: "frozen",
  });
  assert.equal((await run(panel.reviewSpec("churn"))).status, "exhausted");
});

test("triage stops at the first accepted rung and both agent entry points enforce filesystem denial", async () => {
  for (const [issue, level, queue] of [
    ["invoice: duplicate", 0, "billing"],
    ["tracking missing", 1, "delivery"],
    ["unexpected outage", 2, "incident"],
  ]) {
    const result = await run(triage.routeOffline(issue));
    assert.equal(result.level, level);
    assert.equal(result.result.queue, queue);
    assert.deepEqual(await run(triage.routeOffline(issue)), result);
  }
  assert.equal(await run(triage.auditAccess()), "permission_denied");
  const events = await run(
    Stream.runCollect(triage.FileAudit.stream("inspect")).pipe(
      Effect.provide(
        scripted([
          "const r=await tools.read({path:'/workspace/secrets/key'}); done({code:r.error.code})",
        ]),
      ),
      Effect.provide(triage.host),
    ),
  );
  assert.equal(events.at(-1).result.output.code, "permission_denied");
  assert.ok(!JSON.stringify(events).includes("private fixture"));
});

test("the actual ordered Model.use layer retries a 503 at the second provider", async () => {
  const calls = [];
  const peer = async (url, init) => {
    const req = new Request(url, init),
      body = await req.json();
    calls.push([new URL(req.url).hostname, body.model]);
    if (body.model === "triage-primary")
      return Response.json(
        { error: { message: "capacity", type: "server_error" } },
        { status: 503 },
      );
    return Response.json({
      id: "c1",
      object: "chat.completion",
      created: 1,
      model: body.model,
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: cell(
              body.model === "triage-small"
                ? "done({queue:'unassigned',confident:false})"
                : "done({queue:'incident',confident:true})",
            ),
          },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
  };
  const keys = ConfigProvider.layer(
    ConfigProvider.fromEnv({
      env: { OPENROUTER_API_KEY: "fixture", CEREBRAS_API_KEY: "fixture" },
    }),
  );
  const result = await run(
    triage
      .Triage("unclassified")
      .pipe(
        Effect.provide(triage.host),
        Effect.provideService(FetchHttpClient.Fetch, peer),
        Effect.provide(keys),
      ),
  );
  assert.deepEqual(calls, [
    ["api.cerebras.ai", "triage-small"],
    ["openrouter.ai", "triage-primary"],
    ["api.cerebras.ai", "triage-secondary"],
  ]);
  assert.equal(result.level, 2);
  assert.equal(result.result.queue, "incident");
});

test("recorded prompts are consumed exactly once by Experimental.Test.replay", async () => {
  const prompt = "Route an expired order",
    response = [{ type: "text", text: "manual review" }];
  const fixture = { calls: [{ request: { prompt }, response }] };
  const read = Effect.gen(function* () {
    const result = yield* LanguageModel.generateText({ prompt });
    return [result.text, (yield* Test.unconsumed).length];
  });
  assert.deepEqual(await run(read.pipe(Effect.provide(Test.replay(fixture)))), [
    "manual review",
    0,
  ]);
  await assert.rejects(
    run(
      LanguageModel.generateText({ prompt: "unrecorded" }).pipe(
        Effect.provide(Test.replay(fixture)),
      ),
    ),
    /unrecorded|recording/i,
  );
});

test("native debate is round-bounded and Saga compensates completed work", async () => {
  assert.equal(await run(fixture.Arguments("merging")), 2);
  const result = await run(fixture.Reservation("ticket"));
  assert.equal(result._tag, "Compensated");
  assert.deepEqual(fixture.reversed, ["slot-A"]);
});
