// Turns one workflow item into a Claude Messages API request body.
// Runs in the "Build request" Code node.

function buildRequest(ctx) {
  const cfg = ctx.config;
  const text = ctx.input && typeof ctx.input.text === 'string' ? ctx.input.text.trim() : '';
  if (!text) {
    throw new Error('Input item has no "text" field to send to Claude');
  }

  const request = {
    model: cfg.model,
    max_tokens: cfg.maxTokens,
    system: cfg.systemPrompt,
    messages: [
      {
        role: 'user',
        content: 'Customer message:\n<message>\n' + text + '\n</message>',
      },
    ],
    output_config: {
      effort: cfg.effort,
      format: { type: 'json_schema', schema: cfg.outputSchema },
    },
  };
  if (cfg.useFallbacks) {
    request.fallbacks = 'default';
  }

  return Object.assign({}, ctx, { request: request, attempt: 0 });
}

// Called each time the loop goes round: bumps the attempt counter.
function prepareAttempt(ctx) {
  return Object.assign({}, ctx, { attempt: (ctx.attempt || 0) + 1 });
}

// @export-start
module.exports = { buildRequest, prepareAttempt };
// @export-end
