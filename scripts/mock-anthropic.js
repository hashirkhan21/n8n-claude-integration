#!/usr/bin/env node
// A local stand-in for POST /v1/messages, used to run the real n8n workflow
// without an API key or cost. It checks the headers and body the workflow
// sends, and plays back failures so the retry loop can be watched:
//   msg-1: 429 with retry-after: 1, then a good reply
//   msg-2: 529 overloaded twice, then a good reply
//   msg-3: a good reply at once
//   MOCK_MODE=always529: every call is 529, to exercise the failure branch
// Usage: node scripts/mock-anthropic.js [port]

const http = require('http');

const port = Number(process.argv[2] || 8787);
const mode = process.env.MOCK_MODE || 'normal';
const seen = {};
const log = [];

function reply(res, status, body, headers) {
  res.writeHead(status, Object.assign({ 'content-type': 'application/json' }, headers || {}));
  res.end(JSON.stringify(body));
}

function fieldsFor(text) {
  const t = text.toLowerCase();
  if (t.includes('charged')) return { category: 'billing', urgency: 'medium', sentiment: 'negative', language: 'en', summary: 'Customer reports a duplicate charge and asks for a refund.', reply_draft: 'Sorry about the double charge. I have passed it to billing and will confirm the refund shortly.' };
  if (t.includes('500')) return { category: 'technical', urgency: 'high', sentiment: 'negative', language: 'en', summary: 'Customer reports API 500 errors breaking their checkout.', reply_draft: 'Thanks for flagging this. Our team is looking at the 500 errors now and will update you shortly.' };
  return { category: 'sales', urgency: 'low', sentiment: 'neutral', language: 'de', summary: 'A 12-person team asks about discounts on annual plans.', reply_draft: 'Hallo, danke für Ihre Anfrage. Für Teams gibt es Jahresrabatte, ich sende Ihnen gern ein Angebot.' };
}

http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body;
    try { body = JSON.parse(raw); } catch (e) { return reply(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: 'body is not JSON' } }); }

    const problems = [];
    if (req.headers['x-api-key'] !== 'test-key') problems.push('x-api-key missing or wrong');
    if (req.headers['anthropic-version'] !== '2026-10-21') problems.push('anthropic-version header missing');
    if ('temperature' in body) problems.push('temperature is not accepted on 2026-10-21');
    if (!body.output_config || !body.output_config.format) problems.push('output_config.format missing');
    const text = body.messages && body.messages[0] && body.messages[0].content || '';
    const id = text.includes('charged') ? 'msg-1' : text.includes('500') ? 'msg-2' : 'msg-3';
    seen[id] = (seen[id] || 0) + 1;
    const n = seen[id];
    log.push(new Date().toISOString() + ' ' + id + ' call ' + n);
    process.stdout.write(log[log.length - 1] + (problems.length ? ' PROBLEMS: ' + problems.join(', ') : '') + '\n');

    if (problems.length) return reply(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: problems.join('; ') } });
    if (mode === 'always529') return reply(res, 529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
    if (id === 'msg-1' && n === 1) return reply(res, 429, { type: 'error', error: { type: 'rate_limit_error', message: 'Rate limited' } }, { 'retry-after': '1' });
    if (id === 'msg-2' && n <= 2) return reply(res, 529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });

    return reply(res, 200, {
      id: 'msg_mock_' + id + '_' + n,
      type: 'message',
      role: 'assistant',
      model: body.model,
      stop_reason: 'end_turn',
      content: [{ type: 'thinking', thinking: '', signature: 'mock' }, { type: 'text', text: JSON.stringify(fieldsFor(text)) }],
      usage: { input_tokens: 180 + text.length, output_tokens: 90 },
    });
  });
}).listen(port, '127.0.0.1', () => console.log('Mock Anthropic API on http://127.0.0.1:' + port + '/v1/messages (mode: ' + mode + ')'));
