#!/usr/bin/env node
// Builds workflow/claude-message-triage.json from the tested files in src/.
// The Code nodes in n8n run exactly the functions the unit tests cover.
//
//   node scripts/build-workflow.js                 -> the importable workflow
//   node scripts/build-workflow.js --api-url URL --out FILE
//                                                  -> a copy aimed at a mock API (for local tests)

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
function arg(name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}
const apiUrlOverride = arg('--api-url');
const outFile = arg('--out') || path.join(root, 'workflow', 'claude-message-triage.json');

function src(name) {
  const text = fs.readFileSync(path.join(root, 'src', name), 'utf8');
  // Drop the CommonJS export block: Code nodes don't use module.exports.
  return text.replace(/\/\/ @export-start[\s\S]*?\/\/ @export-end\n?/, '').trim();
}

const configOverrides = apiUrlOverride
  ? "{ apiUrl: '" + apiUrlOverride + "', baseDelaySeconds: 1, maxDelaySeconds: 2 }"
  : '{\n  // Change settings here, e.g. model: \'claude-haiku-5-5\', maxAttempts: 5\n}';

const nodes = [];
function node(name, type, typeVersion, parameters, extra) {
  const n = Object.assign({
    parameters: parameters,
    id: 'node-' + (nodes.length + 1),
    name: name,
    type: type,
    typeVersion: typeVersion,
    position: [0, 300],
  }, extra || {});
  nodes.push(n);
  return n;
}
function code(name, jsCode, position) {
  return node(name, 'n8n-nodes-base.code', 2, { mode: 'runOnceForEachItem', jsCode: jsCode }, { position: position });
}
function cond(value, id) {
  return {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [{
        id: id,
        leftValue: '={{ $json.outcome }}',
        rightValue: value,
        operator: { type: 'string', operation: 'equals' },
      }],
      combinator: 'and',
    },
    renameOutput: true,
    outputKey: value,
  };
}

node('Run manually', 'n8n-nodes-base.manualTrigger', 1, {}, { position: [0, 200] });
node('When called by another workflow', 'n8n-nodes-base.executeWorkflowTrigger', 1.1,
  { inputSource: 'passthrough' }, { position: [0, 420] });
node('Sample messages', 'n8n-nodes-base.code', 2, {
  mode: 'runOnceForAllItems',
  jsCode: [
    '// Three example items so the workflow can be tried right after import.',
    '// In your own workflow, each item just needs a "text" field (and optionally "id").',
    'return [',
    "  { json: { id: 'msg-1', text: 'Hi, I was charged twice for my March invoice. Can you refund the duplicate? This is the second time.' } },",
    "  { json: { id: 'msg-2', text: 'Your API returns 500 errors since this morning and our checkout is down. Please help ASAP.' } },",
    "  { json: { id: 'msg-3', text: 'Hallo, bieten Sie auch Rabatte für Jahresabos an? Wir sind ein Team von 12 Personen.' } },",
    '];',
  ].join('\n'),
}, { position: [220, 200] });

code('Config', src('config.js') + '\n\n// ---- n8n entry point ----\nreturn { json: makeContext($json, ' + configOverrides + ') };', [440, 300]);
code('Build request', src('buildRequest.js') + '\n\n// ---- n8n entry point ----\nreturn { json: buildRequest($json) };', [660, 300]);
code('Prepare attempt', src('buildRequest.js') + '\n\n// ---- n8n entry point ----\nreturn { json: prepareAttempt($json) };', [880, 300]);

node('Call Claude API', 'n8n-nodes-base.httpRequest', 4.2, {
  method: 'POST',
  url: '={{ $json.config.apiUrl }}',
  authentication: 'genericCredentialType',
  genericAuthType: 'httpHeaderAuth',
  sendHeaders: true,
  headerParameters: {
    parameters: [
      { name: 'anthropic-version', value: '2026-10-21' },
      { name: 'anthropic-beta', value: 'server-side-fallback-2026-07-01' },
      { name: 'content-type', value: 'application/json' },
    ],
  },
  sendBody: true,
  specifyBody: 'json',
  jsonBody: '={{ JSON.stringify($json.request) }}',
  options: {
    response: { response: { fullResponse: true, neverError: true } },
    timeout: 120000,
  },
}, {
  position: [1100, 300],
  onError: 'continueErrorOutput',
  credentials: { httpHeaderAuth: { id: 'REPLACE_ME', name: 'Anthropic API key' } },
  notes: 'Credential: Header Auth with Name = x-api-key and Value = your Anthropic API key. ' +
    'Timeout 120 s. Network errors and timeouts leave by the error output and are retried too.',
});

code('Check response', src('handleResponse.js') +
  '\n\n// ---- n8n entry point ----\n' +
  '// $json is the HTTP result; the context (attempt count, config) comes from the\n' +
  '// matching item of the last "Prepare attempt" run.\n' +
  "const ctx = $('Prepare attempt').item.json;\n" +
  'return { json: handleResponse(ctx, $json) };', [1320, 300]);

node('Route', 'n8n-nodes-base.switch', 3.2, {
  rules: { values: [cond('success', 'c-success'), cond('retry', 'c-retry'), cond('fail', 'c-fail')] },
  options: {},
}, { position: [1540, 300] });

node('Wait (backoff)', 'n8n-nodes-base.wait', 1.1, {
  amount: '={{ $json.waitSeconds }}',
  unit: 'seconds',
}, { position: [1760, 520], webhookId: 'claude-backoff-wait' });

code('Result', [
  '// Clean fields for the next nodes in your workflow.',
  'const { outcome, ...fields } = $json;',
  'return { json: fields };',
].join('\n'), [1760, 120]);

code('Failure', [
  '// Every failure ends here with a readable reason instead of failing silently.',
  '// error_type is one of: network, rate_limited, overloaded, server_error, refusal, truncated,',
  '// invalid_output, or the API error type (e.g. authentication_error).',
  'const { outcome, ...failure } = $json;',
  "console.error('Claude call failed', JSON.stringify(failure));",
  'return { json: failure };',
].join('\n'), [1760, 720]);

node('Alert (connect Slack or email here)', 'n8n-nodes-base.noOp', 1, {}, {
  position: [1980, 720],
  notes: 'Replace with a Slack, email or Telegram node to be told when a call fails.',
});

function to(name, index) { return { node: name, type: 'main', index: index || 0 }; }
const connections = {
  'Run manually': { main: [[to('Sample messages')]] },
  'Sample messages': { main: [[to('Config')]] },
  'When called by another workflow': { main: [[to('Config')]] },
  'Config': { main: [[to('Build request')]] },
  'Build request': { main: [[to('Prepare attempt')]] },
  'Prepare attempt': { main: [[to('Call Claude API')]] },
  'Call Claude API': { main: [[to('Check response')], [to('Check response')]] },
  'Check response': { main: [[to('Route')]] },
  'Route': { main: [[to('Result')], [to('Wait (backoff)')], [to('Failure')]] },
  'Wait (backoff)': { main: [[to('Prepare attempt')]] },
  'Failure': { main: [[to('Alert (connect Slack or email here)')]] },
};

const workflow = {
  name: 'Claude message triage (Anthropic API)',
  nodes: nodes,
  connections: connections,
  settings: { executionOrder: 'v1' },
  pinData: {},
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(workflow, null, 2) + '\n');
console.log('Wrote ' + path.relative(process.cwd(), outFile) + ' (' + nodes.length + ' nodes)');
