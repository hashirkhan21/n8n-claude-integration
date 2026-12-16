# Test runs inside n8n

All runs: self-hosted n8n 2.50.14 started from the CLI, on 16 Dec 2026. The HTTP Request node pointed at `scripts/mock-anthropic.js` on 127.0.0.1 (a local stand-in for the Messages API), with a Header Auth credential holding a test key. No call went to the live Anthropic API.

Per-node lines show how many times each node ran and how many items it passed on. For **Route** the three numbers are the success / retry / fail outputs.

## Run 1: a 429 and two 529s that recover

Mock plan: msg-1 gets 429 with `retry-after: 1` once; msg-2 gets 529 twice; msg-3 succeeds at once.

```
Run manually                         runs: 1  items out per run: 1
Sample messages                      runs: 1  items out per run: 3
Config                               runs: 1  items out per run: 3
Build request                        runs: 1  items out per run: 3
Prepare attempt                      runs: 3  items out per run: 3  2  1
Call Claude API                      runs: 3  items out per run: 3/0  2/0  1/0
Check response                       runs: 3  items out per run: 3  2  1
Route                                runs: 3  items out per run: 1/2/0  1/1/0  1/0/0
Result                               runs: 3  items out per run: 1  1  1
Wait (backoff)                       runs: 2  items out per run: 2  1
--- Result
{"ok":true,"category":"sales","urgency":"low","sentiment":"neutral","language":"de","summary":"A 12-person team asks about discounts on annual plans.","reply_draft":"Hallo, danke für Ihre Anfrage. Für Teams gibt es Jahresrabatte, ich sende Ihnen gern ein Angebot.","id":"msg-3","model":"claude-opus-5-5","input_tokens":303,"output_tokens":90,"attempts":1}
{"ok":true,"category":"billing","urgency":"medium","sentiment":"negative","language":"en","summary":"Customer reports a duplicate charge and asks for a refund.","reply_draft":"Sorry about the double charge. I have passed it to billing and will confirm the refund shortly.","id":"msg-1","model":"claude-opus-5-5","input_tokens":319,"output_tokens":90,"attempts":2}
{"ok":true,"category":"technical","urgency":"high","sentiment":"negative","language":"en","summary":"Customer reports API 500 errors breaking their checkout.","reply_draft":"Thanks for flagging this. Our team is looking at the 500 errors now and will update you shortly.","id":"msg-2","model":"claude-opus-5-5","input_tokens":309,"output_tokens":90,"attempts":3}
status success lastNode Result 
```

Mock API log:

```
2026-12-16T14:09:38.529Z msg-1 call 1
2026-12-16T14:09:38.537Z msg-2 call 1
2026-12-16T14:09:38.545Z msg-3 call 1
2026-12-16T14:09:39.615Z msg-1 call 2
2026-12-16T14:09:39.621Z msg-2 call 2
2026-12-16T14:09:41.060Z msg-2 call 3
```

## Run 2: the API is overloaded on every call

```
Run manually                         runs: 1  items out per run: 1
Sample messages                      runs: 1  items out per run: 3
Config                               runs: 1  items out per run: 3
Build request                        runs: 1  items out per run: 3
Prepare attempt                      runs: 4  items out per run: 3  3  3  3
Call Claude API                      runs: 4  items out per run: 3/0  3/0  3/0  3/0
Check response                       runs: 4  items out per run: 3  3  3  3
Route                                runs: 4  items out per run: 0/3/0  0/3/0  0/3/0  0/0/3
Wait (backoff)                       runs: 3  items out per run: 3  3  3
Failure                              runs: 1  items out per run: 3
Alert (connect Slack or email here)  runs: 1  items out per run: 3
--- Failure
{"ok":false,"error_type":"overloaded","error_message":"Overloaded","attempts":4,"input":{...},"status":529}
{"ok":false,"error_type":"overloaded","error_message":"Overloaded","attempts":4,"input":{...},"status":529}
{"ok":false,"error_type":"overloaded","error_message":"Overloaded","attempts":4,"input":{...},"status":529}
status success lastNode Alert (connect Slack or email here) 
```

## Run 3: the API cannot be reached

Mock stopped, so every call fails with a connection error and leaves the HTTP node by its error output.

```
Run manually                         runs: 1  items out per run: 1
Sample messages                      runs: 1  items out per run: 3
Config                               runs: 1  items out per run: 3
Build request                        runs: 1  items out per run: 3
Prepare attempt                      runs: 4  items out per run: 3  3  3  3
Call Claude API                      runs: 4  items out per run: 0/3  0/3  0/3  0/3
Check response                       runs: 4  items out per run: 3  3  3  3
Route                                runs: 4  items out per run: 0/3/0  0/3/0  0/3/0  0/0/3
Wait (backoff)                       runs: 3  items out per run: 3  3  3
Failure                              runs: 1  items out per run: 3
Alert (connect Slack or email here)  runs: 1  items out per run: 3
--- Failure
{"ok":false,"error_type":"network","error_message":"connect ECONNREFUSED 127.0.0.1:8787","attempts":4,"input":{...}}
{"ok":false,"error_type":"network","error_message":"connect ECONNREFUSED 127.0.0.1:8787","attempts":4,"input":{...}}
{"ok":false,"error_type":"network","error_message":"connect ECONNREFUSED 127.0.0.1:8787","attempts":4,"input":{...}}
status success lastNode Alert (connect Slack or email here) 
```

## Run 4: called from an existing workflow, once per item

A parent workflow with three items called this workflow through an Execute Workflow node set to "Run once for each item". The mock used the same plan as run 1.

```
Start                                runs: 1  items out per run: 1
Existing data                        runs: 1  items out per run: 3
Ask Claude                           runs: 1  items out per run: 3
status success lastNode Ask Claude 
```
