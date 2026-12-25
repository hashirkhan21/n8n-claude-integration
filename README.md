# Claude (Anthropic API) inside an n8n workflow

[![tests](https://github.com/hashirkhan21/n8n-claude-integration/actions/workflows/tests.yml/badge.svg)](https://github.com/hashirkhan21/n8n-claude-integration/actions/workflows/tests.yml)

An importable n8n workflow that sends workflow data to Claude through the Anthropic Messages API, gets back **clean, validated fields** your next nodes can use, and stays reliable when the API is slow, rate-limited or overloaded.

The example task is triaging customer messages (category, urgency, sentiment, language, one-line summary, draft reply), but the prompt and the output fields live in one node and can be swapped for any task.

```
Run manually ─► Sample messages ─┐
                                 ├─► Config ─► Build request ─► Prepare attempt ─► Call Claude API ─► Check response ─► Route
When called by another workflow ─┘                                  ▲                 (HTTP Request)                    │
                                                                    │                                                   ├─ success ─► Result
                                                                    └──────────── Wait (backoff) ◄─────────── retry ────┤
                                                                                                                        └─ fail ─► Failure ─► Alert
```

## What it handles

| Concern | How |
|---|---|
| Connection | HTTP Request node to `POST /v1/messages`, `anthropic-version: 2026-10-21`. The API key sits in an n8n **Header Auth credential**, never in the workflow JSON. |
| Prompt and reply mapping | Each item's `text` goes into the prompt. Claude's **structured outputs** (`output_config.format` with a JSON schema) make the reply match the schema, and the workflow checks it again before passing it on. |
| Rate limits and outages | 408, 409, 429, 5xx and 529 are retried up to 4 attempts with exponential backoff and jitter (2 s, 4 s, 8 s, capped at 60 s). A `retry-after` header from the API is honoured. |
| Timeouts and network errors | 120 s timeout. Timeouts, DNS failures and dropped connections leave the HTTP node by its error output and go through the same retry logic. |
| Replies that can't be used | Refusals, replies cut off at `max_tokens`, invalid JSON and values outside the schema are not passed on as data: they go to the failure branch with a reason. |
| Request errors | 400, 401, 403, 404 fail at once (retrying can't fix a bad key or model id), with the API's own error message. |
| Never failing silently | Every failure ends in the **Failure** node with `ok: false`, an `error_type`, the message, the attempt count and the original input, then an **Alert** placeholder you can swap for Slack, email or Telegram. |

## Set up (about 5 minutes)

1. In n8n: **Workflows → Import from file** → `workflow/claude-message-triage.json`.
2. Create a credential: **Header Auth**, Name `x-api-key`, Value = your Anthropic API key (from the Claude Console).
3. Open **Call Claude API** and pick that credential.
4. Click **Execute workflow**. The three sample messages (one in German) come out of **Result** as clean fields.

## Use it from your existing workflow

Add an **Execute Workflow** node to your workflow, point it at this one, and set **Mode = Run once for each item** (see `examples/call-from-existing-workflow.json`). Each item needs a `text` field and can carry an `id`.

Why "for each item": with a retry loop inside, items that succeed on different attempts finish in different runs of the Result node. Running the sub-workflow once per item guarantees every item comes back with its own result. I found this while testing: with "all items at once", only the last batch was returned.

## Change things in one place

All settings are at the top of the **Config** Code node:

| Setting | Default | Notes |
|---|---|---|
| `model` | `claude-opus-5-5` | Any current model id, e.g. `claude-haiku-5-5` for high-volume, low-cost extraction. |
| `effort` | `low` | How much Claude thinks before answering. Raise it for harder tasks. |
| `maxTokens` | 4096 | Raise if replies get cut off (`error_type: truncated`). |
| `maxInputChars` | 20000 | Longest customer message sent. A longer one stops with a clear error instead of a large, costly request. |
| `systemPrompt`, `outputSchema` | triage example | The task and the fields you get back. |
| `maxAttempts`, `baseDelaySeconds`, `maxDelaySeconds` | 4, 2, 60 | Retry policy. |
| `useFallbacks` | true | Sends `fallbacks: "default"`, so a safety decline is retried on a fallback model inside the same call. |

The Config node checks these settings before anything is sent. A misspelled setting name (`maxAttempt` instead of `maxAttempts`), an unknown `effort` level, a non-https `apiUrl`, a base delay longer than the max delay, or an output schema that requires a field it never defines stops the run with one error that lists every problem, for example:

```
Invalid Config node settings:
- unknown setting "maxAttempt" (check the spelling; valid settings: apiUrl, model, ...)
- effort must be one of low, medium, high, xhigh, max
```

Plain `http` is accepted only for `localhost` or `127.0.0.1`, so the local mock still works.

## Output

Success (from **Result**):

```json
{"ok": true, "category": "billing", "urgency": "medium", "sentiment": "negative", "language": "en",
 "summary": "Customer reports a duplicate charge and asks for a refund.",
 "reply_draft": "Sorry about the double charge. ...",
 "id": "msg-1", "model": "claude-opus-5-5", "input_tokens": 319, "output_tokens": 90, "attempts": 2}
```

Failure (from **Failure**): `{"ok": false, "error_type": "...", "error_message": "...", "attempts": 4, "status": 529, "input": {...}}`

| `error_type` | Meaning | What to do |
|---|---|---|
| `authentication_error` | Bad or missing key | Check the Header Auth credential (name must be `x-api-key`). |
| `invalid_request_error`, `not_found_error` | Bad body or model id | Read `error_message`; check `model` in Config. |
| `rate_limited` | Still 429 after all retries | Lower volume, raise `maxAttempts`, or ask for a higher rate limit. |
| `overloaded`, `server_error` | 529 or 5xx after all retries | Usually short-lived; the Alert node lets you re-run later. |
| `network` | Timeout or no connection | Check n8n's outbound access to `api.anthropic.com`. |
| `truncated` | Reply hit `maxTokens` | Raise `maxTokens`. |
| `refusal` | Claude declined the content | Look at the input item. |
| `invalid_output` | Reply didn't match the schema | Rare with structured outputs; check the prompt and schema. |

## How it was tested, and what wasn't

- **Unit tests** (`npm test`, Node 18+): 25 tests. 18 cover the request builder and the response handler (success, an over-long message, a stray `</message>` tag, 429 with `retry-after` (seconds or an HTTP date), 529 backoff, timeouts, retry exhaustion, a bad key, refusal, truncation, invalid JSON, a wrong enum value and a string body), and 7 cover the settings check (typos, bad values, http vs https, schema mistakes).
- **Inside a real n8n** (self-hosted n8n 2.50.14, run from the CLI) against `scripts/mock-anthropic.js`, a local stand-in for the Messages API that also checks the headers and body the workflow sends. Results are in `samples/n8n-test-runs.md`:
  1. a 429 and two 529s that recover on retry (all three items succeed, attempts 2, 3 and 1),
  2. the API overloaded on every call (all items end in Failure after 4 attempts),
  3. the API unreachable (network errors, retried, then Failure),
  4. called from a parent workflow with Execute Workflow, once per item.
- `scripts/run-in-n8n.sh` repeats run 1 in a throwaway n8n.
- After adding the settings check, I re-ran run 1 in n8n 2.50.14 (same result), and a run with a misspelled setting and a bad `effort` stopped at the Config node before any API call. The exact error text is covered by the unit tests; I didn't capture it from the n8n run.

**Not tested:** calls to the live Anthropic API (no key was used, so nothing here was billed), n8n Cloud, and n8n 1.x. The node versions used (HTTP Request 4.2, Code 2, Switch 3.2, Wait 1.1) exist in recent n8n 1.x releases too, but I only ran it on 2.50.14.

## Files

```
workflow/claude-message-triage.json       import this into n8n
examples/call-from-existing-workflow.json  how to call it from your own workflow
src/                                       the code inside the Code nodes (config, request, response handling)
test/                                      unit tests
scripts/build-workflow.js                  rebuilds the workflow JSON from src/ so the tested code is what runs
scripts/mock-anthropic.js                  local mock of the Messages API for testing
scripts/run-in-n8n.sh                      runs the workflow in a throwaway n8n against the mock
samples/n8n-test-runs.md                   output of the n8n test runs
```

To change the logic, edit `src/`, run `npm test`, then `npm run build` and re-import the workflow.
