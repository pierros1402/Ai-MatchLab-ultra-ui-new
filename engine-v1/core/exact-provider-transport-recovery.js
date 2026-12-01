// Bounded transport recovery only. Identity and semantic evidence validation
// must remain outside this helper; contradictory evidence is never retried
// into an accepted identity.
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function fetchExactProviderEvidence(url, {
  fetchImpl = globalThis.fetch, headers, format, errorPrefix,
  delay = sleep, timeoutSignal = () => AbortSignal.timeout(20000)
} = {}) {
  if (!["json", "text"].includes(format) || !errorPrefix)
    throw new TypeError("exact_provider_transport_options_invalid");
  const attempts = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, {
        signal: timeoutSignal(), headers, cache: "no-store"
      });
    } catch (error) {
      // Only standard fetch/network/timeout failures are eligible for retry.
      if (!(error instanceof TypeError || ["AbortError", "TimeoutError"].includes(error?.name))) throw error;
      attempts.push({ attempt, outcome: "transport_error", reason: String(error.message) });
    }
    if (response) {
      if (response.ok) {
        // Malformed or unreadable evidence is not silently discarded.
        const body = await response[format]();
        attempts.push({ attempt, outcome: "received", status: response.status });
        return { body, attempts };
      }
      attempts.push({ attempt, outcome: "http_error", status: response.status });
      if (!RETRYABLE_STATUS.has(response.status)) {
        const error = Error(errorPrefix + response.status);
        error.transportAttempts = attempts;
        throw error;
      }
    }
    if (attempt < 3) await delay(250 * 2 ** (attempt - 1));
  }
  const last = attempts.at(-1);
  const error = Error(last.outcome === "http_error" ? errorPrefix + last.status : "exact_provider_transport_exhausted");
  error.transportAttempts = attempts;
  throw error;
}
