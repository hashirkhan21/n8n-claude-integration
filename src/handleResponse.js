// Decides what to do with one HTTP result: success (with clean fields),
// retry (with a wait time), or fail (with a readable reason).
// Runs in the "Check response" Code node, right after the HTTP Request node.

const RETRYABLE_STATUS = [408, 409, 429, 500, 502, 503, 504, 529];

// Retry-After is either a number of seconds ("30") or an HTTP date
// ("Wed, 21 Oct 2026 07:28:00 GMT"); returns seconds from now, or 0 if it can't be read.
function retryAfterSeconds(value, now) {
  if (value === undefined || value === null || String(value).trim() === '') return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const at = Date.parse(String(value));
  if (!Number.isFinite(at)) return 0;
  return Math.max(0, (at - (now === undefined ? Date.now() : now)) / 1000);
}

function backoffSeconds(attempt, cfg, retryAfterHeader, random) {
  const rnd = typeof random === 'function' ? random : Math.random;
  const exp = cfg.baseDelaySeconds * Math.pow(2, Math.max(0, attempt - 1));
  const jittered = exp * (0.5 + rnd() / 2); // between 50% and 100% of exp
  let wait = Math.min(cfg.maxDelaySeconds, jittered);
  const retryAfter = retryAfterSeconds(retryAfterHeader);
  if (retryAfter > 0) {
    // The API says when to come back; never wait less than that.
    wait = Math.max(wait, Math.min(retryAfter, cfg.maxDelaySeconds));
  }
  return Math.round(wait * 10) / 10;
}

function header(headers, name) {
  if (!headers) return undefined;
  const key = Object.keys(headers).find(function (k) { return k.toLowerCase() === name; });
  return key ? headers[key] : undefined;
}

function parseBody(body) {
  if (body && typeof body === 'object') return body;
  if (typeof body === 'string' && body.length) {
    try { return JSON.parse(body); } catch (e) { return { raw: body }; }
  }
  return {};
}

// Checks the parsed reply against the schema's required fields and enums.
function validateFields(fields, schema) {
  const problems = [];
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    return ['reply is not a JSON object'];
  }
  (schema.required || []).forEach(function (name) {
    const value = fields[name];
    if (value === undefined || value === null || value === '') problems.push('missing ' + name);
  });
  Object.keys(schema.properties || {}).forEach(function (name) {
    const allowed = schema.properties[name].enum;
    if (allowed && fields[name] !== undefined && allowed.indexOf(fields[name]) === -1) {
      problems.push(name + ' has unexpected value "' + fields[name] + '"');
    }
  });
  return problems;
}

function fail(ctx, type, message, extra) {
  return Object.assign({
    outcome: 'fail',
    ok: false,
    error_type: type,
    error_message: message,
    attempts: ctx.attempt,
    input: ctx.input,
  }, extra || {});
}

// http is what the HTTP Request node produced for this item:
//  - normal output (full response, never error): { statusCode, headers, body }
//  - error output (timeout, DNS, connection reset): { error: { message, code } }
function handleResponse(ctx, http, random) {
  const cfg = ctx.config;
  const canRetry = ctx.attempt < cfg.maxAttempts;

  // 1. Network error or timeout: the request never got an HTTP status.
  if (http && http.error && http.statusCode === undefined) {
    const msg = typeof http.error === 'string' ? http.error : (http.error.message || 'network error');
    if (canRetry) {
      return Object.assign({}, ctx, {
        outcome: 'retry',
        waitSeconds: backoffSeconds(ctx.attempt, cfg, undefined, random),
        last_error: 'network: ' + msg,
      });
    }
    return fail(ctx, 'network', msg);
  }

  const status = Number(http.statusCode);
  const body = parseBody(http.body);

  // 2. Rate limits, overload and server errors: retry with backoff.
  if (RETRYABLE_STATUS.indexOf(status) !== -1) {
    const apiMsg = body.error && body.error.message ? body.error.message : 'HTTP ' + status;
    if (canRetry) {
      return Object.assign({}, ctx, {
        outcome: 'retry',
        waitSeconds: backoffSeconds(ctx.attempt, cfg, header(http.headers, 'retry-after'), random),
        last_error: status + ': ' + apiMsg,
      });
    }
    const type = status === 429 ? 'rate_limited' : status === 529 ? 'overloaded' : 'server_error';
    return fail(ctx, type, apiMsg, { status: status });
  }

  // 3. Anything else that isn't 200 is a request problem (bad key, bad model
  //    id, bad body). Retrying won't help, so fail with the API's own message.
  if (status !== 200) {
    const apiMsg = body.error && body.error.message ? body.error.message : 'HTTP ' + status;
    const apiType = body.error && body.error.type ? body.error.type : 'http_' + status;
    return fail(ctx, apiType, apiMsg, { status: status });
  }

  // 4. A 200 can still be unusable: a refusal, or output cut off at max_tokens.
  if (body.stop_reason === 'refusal') {
    const cat = body.stop_details && body.stop_details.category ? body.stop_details.category : 'unspecified';
    return fail(ctx, 'refusal', 'Claude declined this request (category: ' + cat + ')', { status: status });
  }
  if (body.stop_reason === 'max_tokens') {
    return fail(ctx, 'truncated', 'Reply hit max_tokens; raise maxTokens in Config', { status: status });
  }

  const text = (body.content || [])
    .filter(function (b) { return b.type === 'text'; })
    .map(function (b) { return b.text; })
    .join('')
    .trim();

  let fields;
  try {
    fields = JSON.parse(text);
  } catch (e) {
    return fail(ctx, 'invalid_output', 'Reply was not valid JSON', { status: status, raw_reply: text.slice(0, 500) });
  }
  const problems = validateFields(fields, cfg.outputSchema);
  if (problems.length) {
    return fail(ctx, 'invalid_output', problems.join('; '), { status: status, raw_reply: text.slice(0, 500) });
  }

  return Object.assign({
    outcome: 'success',
    ok: true,
  }, fields, {
    id: ctx.input && ctx.input.id !== undefined ? ctx.input.id : null,
    model: body.model,
    input_tokens: body.usage ? body.usage.input_tokens : null,
    output_tokens: body.usage ? body.usage.output_tokens : null,
    attempts: ctx.attempt,
  });
}

// @export-start
module.exports = { handleResponse, backoffSeconds, retryAfterSeconds, validateFields, RETRYABLE_STATUS };
// @export-end
