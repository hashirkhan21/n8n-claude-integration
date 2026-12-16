// Settings for the Claude call. In n8n this runs inside the "Config" Code node,
// so changing the model, prompt or retry policy means editing one node.

const DEFAULT_CONFIG = {
  apiUrl: 'https://api.anthropic.com/v1/messages',
  // Any current Claude model id works here. Opus 5.5 is the most capable;
  // claude-haiku-5-5 is far cheaper for high-volume, simple extraction.
  model: 'claude-opus-5-5',
  maxTokens: 4096,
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
  // constrains the reply to this schema, and parseReply.js checks it again.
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

function makeContext(input, overrides) {
  const config = Object.assign({}, DEFAULT_CONFIG, overrides || {});
  return { input: input, config: config };
}

// @export-start
module.exports = { DEFAULT_CONFIG, makeContext };
// @export-end
