const test = require('node:test');
const assert = require('node:assert/strict');

const { makeContext, validateConfig, DEFAULT_CONFIG } = require('../src/config');

function withOverrides(overrides) {
  return Object.assign({}, DEFAULT_CONFIG, overrides);
}

test('default settings pass validation', () => {
  assert.doesNotThrow(() => validateConfig(withOverrides({})));
});

test('a local http mock server is allowed, other http URLs are not', () => {
  assert.doesNotThrow(() => validateConfig(withOverrides({ apiUrl: 'http://127.0.0.1:8787/v1/messages' })));
  assert.doesNotThrow(() => validateConfig(withOverrides({ apiUrl: 'http://localhost:8787/v1/messages' })));
  assert.throws(() => validateConfig(withOverrides({ apiUrl: 'http://api.anthropic.com/v1/messages' })), /must use https/);
  assert.throws(() => validateConfig(withOverrides({ apiUrl: 'api.anthropic.com/v1/messages' })), /must be a full URL/);
});

test('a misspelled setting name is reported instead of silently ignored', () => {
  assert.throws(() => makeContext({ text: 'hi' }, { maxAttempt: 5 }), /unknown setting "maxAttempt"/);
});

test('bad values are all reported together, before any request is sent', () => {
  let message = '';
  try {
    makeContext({ text: 'hi' }, { effort: 'extreme', maxAttempts: 0, baseDelaySeconds: 90, maxTokens: '4096' });
  } catch (e) {
    message = e.message;
  }
  assert.match(message, /^Invalid Config node settings:/);
  assert.match(message, /effort must be one of low, medium, high, xhigh, max/);
  assert.match(message, /maxAttempts must be a whole number from 1 to 10/);
  assert.match(message, /baseDelaySeconds cannot be larger than maxDelaySeconds/);
  assert.match(message, /maxTokens must be a whole number/);
});

test('model ids must look like Claude model ids', () => {
  assert.doesNotThrow(() => validateConfig(withOverrides({ model: 'claude-haiku-5-5' })));
  assert.throws(() => validateConfig(withOverrides({ model: 'gpt-4o' })), /model must be a Claude model id/);
  assert.throws(() => validateConfig(withOverrides({ model: '' })), /model must be a Claude model id/);
});

test('an output schema that requires an undefined field is caught', () => {
  const schema = JSON.parse(JSON.stringify(DEFAULT_CONFIG.outputSchema));
  schema.required.push('priority');
  assert.throws(() => validateConfig(withOverrides({ outputSchema: schema })),
    /requires? .*"priority"|"priority" as required/);
});

test('an output schema without additionalProperties: false is caught', () => {
  const schema = JSON.parse(JSON.stringify(DEFAULT_CONFIG.outputSchema));
  delete schema.additionalProperties;
  assert.throws(() => validateConfig(withOverrides({ outputSchema: schema })), /additionalProperties/);
});
