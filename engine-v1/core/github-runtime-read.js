// Server-only GitHub REST read transport. No credentials are inherited from
// general-purpose GitHub tokens, caller headers, raw URLs or redirect targets.
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const SHA = "[a-fA-F0-9]{40}";
const IMMUTABLE = new RegExp("^git/(?:commits|trees)/" + SHA + "$", "u");
const COMPARE = new RegExp("^compare/" + SHA + "\\.\\.\\." + SHA + "$", "u");

function admittedApiUrl(input, repo) {
  if (typeof repo !== "string" || !REPO.test(repo) ||
      repo.split("/").some(part => part === "." || part === "..")) return false;
  let url;
  try { url = new URL(input); } catch { return false; }
  if (url.protocol !== "https:" || url.hostname !== "api.github.com" ||
      url.port || url.username || url.password || url.hash) return false;
  const prefix = "/repos/" + repo + "/";
  if (!url.pathname.startsWith(prefix)) return false;
  const suffix = url.pathname.slice(prefix.length);
  if (IMMUTABLE.test(suffix)) return !url.search;
  if (COMPARE.test(suffix)) return url.search === "?per_page=1";
  // A symbolic ref is only used for the existing CLI resolution. Decode one
  // component, reject traversal-like input and never authorize other API paths.
  if (!suffix.startsWith("commits/") || url.search) return false;
  const encoded = suffix.slice("commits/".length);
  if (!encoded || encoded.includes("/")) return false;
  let ref;
  try { ref = decodeURIComponent(encoded); } catch { return false; }
  return /^[A-Za-z0-9._/-]+$/u.test(ref) &&
    ref.split("/").every(part => part && part !== "." && part !== "..");
}

function safeInteger(value) {
  if (typeof value !== "string" || !/^\d{1,15}$/u.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

export function githubReadBudget(response, authenticated) {
  const header = name => response?.headers?.get?.(name) ?? null;
  return {
    authenticated,
    status: Number.isInteger(response?.status) ? response.status : null,
    limit: safeInteger(header("x-ratelimit-limit")),
    remaining: safeInteger(header("x-ratelimit-remaining")),
    used: safeInteger(header("x-ratelimit-used")),
    resetEpochSeconds: safeInteger(header("x-ratelimit-reset")),
    retryAfterSeconds: safeInteger(header("retry-after"))
  };
}

export async function fetchRuntimeGithubRead(url, init, {
  repo, token = "", fetchImpl = fetch, onBudget = () => {}
} = {}) {
  const headers = new Headers(init?.headers);
  // Never reuse authorization from a caller, even on an allowed host.
  for (const name of ["authorization", "proxy-authorization", "cookie"]) headers.delete(name);
  const method = String(init?.method || "GET").toUpperCase();
  const admitted = (method === "GET" || method === "HEAD") && admittedApiUrl(url, repo);
  const authenticated = admitted && token !== "";
  if (authenticated) {
    if (typeof token !== "string" || !/^[A-Za-z0-9._-]{1,512}$/u.test(token)) {
      throw new Error("github_runtime_read_token_invalid");
    }
    headers.set("authorization", "Bearer " + token);
  }
  let response;
  try {
    response = await fetchImpl(url, {
      ...init,
      headers: Object.fromEntries(headers),
      // A repository/API redirect is not an immutable admission proof, and
      // must never forward an authenticated request to another destination.
      ...(admitted ? {redirect:"error"} : {})
    });
  } catch (error) {
    if (authenticated) throw new Error("github_runtime_authenticated_read_transport");
    throw error;
  }
  if (admitted) onBudget(githubReadBudget(response, authenticated));
  return response;
}
