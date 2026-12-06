# Execution evidence

[The release transcript](offline.txt) comes from a four-vCPU Cloudflare sandbox. After `npm ci`, the verifier entered a fresh Linux network namespace with only loopback and ran the compiler, examples, runtime tests, native eval gates and packed consumer. The final example output was captured twice and compared byte for byte. Wall-clock times in the test runner and audit logger vary.

| Check | Observation |
| --- | --- |
| QuickJS and streaming | A variable assigned on turn 1 supplied the answer on turn 2. A malformed numeric argument left the handler call count at one. The run and stream returned 42. An unfinished run failed with `turns_exhausted` after two turns. |
| Confinement | Six host globals were unavailable in a cell. Both entry points received `permission_denied` when reading the restricted fixture path. |
| Secret egress | The loopback refund peer compared the POST method, path, idempotency key and fixture bearer value. It echoed the authorization header. The streamed output contained the replacement marker, and the peer's raw credential was absent from the trace and audit. |
| Memory | A later support run's model received the previous receipt in its prompt. The serialized recall stayed within 2048 UTF-8 bytes. |
| Orchestration | Code review reached all three terminal tags. Triage stopped at each of its three rungs. A 503 from the primary frontier adapter advanced to the secondary adapter. Debate ran two rounds and Saga compensated its completed hold. |
| Native eval | Both refund cases scored 1.00 against the committed baseline. Changing the outside-window decision to issue a refund dropped that case to 0.00 and produced exit 1. |
| Compiler and package | Negative fixtures cover AG1001–AG1006 and a native type error on line 4. A separate ESM consumer installed the packed CLI offline, compiled an importing typed team, checked its sidecar, ran its JS and printed the packaged skill. |

The gate produced this diagnostic:

```text
RefundQuality  failed: min_below_threshold: threshold 1, actual 0; regression for outside-window/exact (0d0094ad)
```

Inspect the [stream and confinement results](runtime.json), [triage roster and graph](triage.json), [native compiler diagnostics](diagnostics.txt), [toolchain](toolchain.txt) and the [first upstream probe](upstream-probe.txt). The [runtime tests](../../test/runtime.test.mjs) assert each boundary using synthetic data. [GitHub Actions history](https://github.com/roninjin10/agentvibe/actions/workflows/ci.yml)

## Cloudflare Actions runner

The CI workflow requests the repository-specific `agentvibe-cfbox` runner label. The [launcher](../../scripts/cf-runner.sh) mints a one-job GitHub runner configuration, starts an empty Cloudflare sandbox and verifies GitHub's runner archive digest. The sandbox receives the one-job configuration. The control host retains its GitHub and cfbox credentials.

Each queued job needs a runner. On a control host with `gh`, repository runner-administration permission and `cfbox`, invoke `bash scripts/cf-runner.sh` to supply one. Checkouts, installs and tests execute inside its sandbox. Runner provisioning can be triggered by an organization's trusted CI scheduler.
