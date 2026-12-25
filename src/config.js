// Settings for the Claude call. In n8n this runs inside the "Config" Code node,
// so changing the model, prompt or retry policy means editing one node.

const DEFAULT_CONFIG = {
  apiUrl: 'https://api.anthropic.com/v1/messages',
  // Any current Claude model id works here. Opus 5.5 is the most capable;
  // claude-haiku-5-5 is far cheaper for high-volume, simple extraction.
  model: 'claude-opus-5-5',
  maxTokens: 4096,
  // Longest customer message sent; a longer one fails with a clear error instead of
  // a large, costly request. About 4 characters per token.
  maxInputChars: 20000,
  // Opus 5.5 always thinks; effort controls how much. "low" suits extraction.
  effort: 'low',
  // Server-side fallback: if a safety classifier declines, the API re-runs the
  // request on a fallback model inside the same call.
  useFallbacks: true,
  // Retry policy for 429 / 5xx / 529 / network errors and timeouts.
  maxAttempts: 4,
  baseDelaySeconds: 2,
  maxDelaySeconds: 60,
  systemPrompt: [
    'You triage inbound customer messages for a small business.',
    'Read the message and return the fields described by the JSON schema.',
    'summary: one sentence, neutral, no quotes from the customer.',
    'reply_draft: a short, polite first reply in the language of the message.',
    'If the message is not a customer request, use category "other".',
  ].join(' '),
  // The shape every reply must have. Claude's structured outputs feature
  // constrains the reply to this schema, and handleResponse.js checks it again.
  outputSchema: {
    type: 'object',
    properties: {
      category: { type: 'string', enum: ['billing', 'technical', 'sales', 'other'] },
      urgency: { type: 'string', enum: ['low', 'medium', 'high'] },
      sentiment: { type: 'string', enum: ['negative', 'neutral', 'positive'] },
      language: { type: 'string' },
      summary: { type: 'string' },
      reply_draft: { type: 'string' },
    },
    required: ['category', 'urgency', 'sentiment', 'language', 'summary', 'reply_draft'],
    additionalProperties: false,
  },
};

const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];

// Checks the settings before any request is sent, so a typo stops the run with
// a clear message instead of failing later as a confusing API error (or, for a
// misspelled setting name, being silently ignored).
function validateConfig(config) {
  const problems = [];
  const isPositiveInt = (v) => Number.isInteger(v) && v > 0;

  Object.keys(config).forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_CONFIG, key)) {
      problems.push('unknown setting "' + key + '" (check the spelling; valid settings: ' +
        Object.keys(DEFAULT_CONFIG).join(', ') + ')');
    }
  });

  // A plain pattern rather than new URL(), which n8n's Code node sandbox may not offer.
  const url = typeof config.apiUrl === 'string' &&
    /^(https?):\/\/(\[[^\]\s]+\]|[^/:\s]+)(:\d+)?(\/\S*)?$/.exec(config.apiUrl);
  if (!url) {
    problems.push('apiUrl must be a full URL, e.g. https://api.anthropic.com/v1/messages');
  } else if (url[1] !== 'https' &&
      !['localhost', '127.0.0.1', '[::1]'].includes(url[2].toLowerCase())) {
    problems.push('apiUrl must use https (plain http is only allowed for a local test server)');
  }

  if (typeof config.model !== 'string' || !/^claude-[a-z0-9.-]+$/.test(config.model)) {
    problems.push('model must be a Claude model id such as "claude-opus-5-5"');
  }
  if (!isPositiveInt(config.maxTokens) || config.maxTokens > 128000) {
    problems.push('maxTokens must be a whole number from 1 to 128000');
  }
  if (!isPositiveInt(config.maxInputChars) || config.maxInputChars > 500000) {
    problems.push('maxInputChars must be a whole number from 1 to 500000');
  }
  if (!EFFORT_LEVELS.includes(config.effort)) {
    problems.push('effort must be one of ' + EFFORT_LEVELS.join(', '));
  }
  if (typeof config.useFallbacks !== 'boolean') {
    problems.push('useFallbacks must be true or false');
  }
  if (!isPositiveInt(config.maxAttempts) || config.maxAttempts > 10) {
    problems.push('maxAttempts must be a whole number from 1 to 10');
  }
  if (typeof config.baseDelaySeconds !== 'number' || !(config.baseDelaySeconds > 0)) {
    problems.push('baseDelaySeconds must be a number above 0');
  }
  if (typeof config.maxDelaySeconds !== 'number' || !(config.maxDelaySeconds > 0)) {
    problems.push('maxDelaySeconds must be a number above 0');
  } else if (config.baseDelaySeconds > config.maxDelaySeconds) {
    problems.push('baseDelaySeconds cannot be larger than maxDelaySeconds');
  }
  if (typeof config.systemPrompt !== 'string' || !config.systemPrompt.trim()) {
    problems.push('systemPrompt must be non-empty text');
  }

  const schema = config.outputSchema;
  if (!schema || schema.type !== 'object' || !schema.properties || typeof schema.properties !== 'object') {
    problems.push('outputSchema must be a JSON schema with type "object" and a "properties" map');
  } else {
    (schema.required || []).forEach((name) => {
      if (!Object.prototype.hasOwnProperty.call(schema.properties, name)) {
        problems.push('outputSchema lists "' + name + '" as required but does not define it in properties');
      }
    });
    if (schema.additionalProperties !== false) {
      problems.push('outputSchema needs "additionalProperties": false (structured outputs requires it)');
    }
  }

  if (problems.length) {
    throw new Error('Invalid Config node settings:\n- ' + problems.join('\n- '));
  }
  return config;
}

function makeContext(input, overrides) {
  const config = validateConfig(Object.assign({}, DEFAULT_CONFIG, overrides || {}));
  return { input: input, config: config };
}

// @export-start
module.exports = { DEFAULT_CONFIG, EFFORT_LEVELS, validateConfig, makeContext };
// @export-end
