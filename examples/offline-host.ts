import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

// The in-process peer has the same contract as the refund endpoint.
// Tests also replace this layer with a real loopback HTTP server.
export const refundFixture = "fixture-refund-credential-41";
export const refundPeer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) => {
    const authorized =
      request.method === "POST" &&
      request.url === "https://refunds.example.com/v1/orders/41" &&
      request.headers.authorization === "Bearer " + refundFixture &&
      request.headers["idempotency-key"] === "ticket-41";
    const response = new Response(
      authorized ? "R-41 " + request.headers.authorization : "refused",
      { status: authorized ? 200 : 403 },
    );
    return Effect.succeed(HttpClientResponse.fromWeb(request, response));
  }),
);
