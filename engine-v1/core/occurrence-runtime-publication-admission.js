// Runtime-side admission: an authenticated caller is not sufficient authority
// to publish a commit containing private occurrence review/activation material.
const SHA = /^[a-f0-9]{40}$/u;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const PRIVATE = new Set([
  "fixture-occurrence-admission-lease.json",
  "fixture-occurrence-supersessions.json",
  "fixture-occurrence-supersessions.json.private-activation-tmp"
]);

function hold(reason) {
  throw new Error("OCCURRENCE_RUNTIME_PUBLICATION_HOLD:" + reason);
}

async function readJson(fetchImpl, url, label) {
  let response;
  try {
    response = await fetchImpl(url);
  } catch {
    hold(label + "_transport");
  }
  if (!response?.ok) hold(label + "_http_" + String(response?.status ?? "unknown"));
  try {
    return await response.json();
  } catch {
    hold(label + "_invalid_json");
  }
}

async function readTree(fetchImpl, base, sha, label) {
  if (!SHA.test(sha ?? "")) hold(label + "_invalid_sha");
  const payload = await readJson(fetchImpl, base + "/git/trees/" + sha, label);
  if (payload?.sha !== sha || payload.truncated !== false || !Array.isArray(payload.tree)) {
    hold(label + "_unproven");
  }
  const names = new Set();
  for (const entry of payload.tree) {
    if (typeof entry?.path !== "string" || !entry.path || entry.path.includes("/") ||
        names.has(entry.path) || !SHA.test(entry.sha ?? "")) {
      hold(label + "_invalid_entry");
    }
    names.add(entry.path);
  }
  return payload.tree;
}

// Inspect only the nonrecursive root and data trees. Neither raw-file 404s nor
// a recursive tree response (which can be truncated) proves path absence.
export async function assertOccurrenceRuntimePublicationAdmission({ repo, ref, fetchImpl }) {
  if (typeof repo !== "string" || !REPO.test(repo) ||
      repo.split("/").some(part => part === "." || part === "..") ||
      typeof ref !== "string" || !SHA.test(ref) || typeof fetchImpl !== "function") {
    hold("invalid_input");
  }
  const base = "https://api.github.com/repos/" + repo;
  const commit = await readJson(fetchImpl, base + "/git/commits/" + ref, "commit");
  if (commit?.sha !== ref || !SHA.test(commit?.tree?.sha ?? "")) hold("commit_unproven");
  const root = await readTree(fetchImpl, base, commit.tree.sha, "root_tree");
  const data = root.find(entry => entry.path === "data");
  if (!data || data.type !== "tree" || data.mode !== "040000") hold("data_tree_unproven");
  const children = await readTree(fetchImpl, base, data.sha, "data_tree");
  for (const entry of children) {
    if (PRIVATE.has(entry.path)) hold("private_material:data/" + entry.path);
  }
  return { ok: true, ref, rootTree: commit.tree.sha, dataTree: data.sha };
}
