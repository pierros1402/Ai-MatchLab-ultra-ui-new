// Authority is derived from the exact configured repository's main branch,
// not from an HTTP caller, an arbitrary clean SHA or an unmerged draft ref.
const SHA = /^[a-f0-9]{40}$/u;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;

function hold(reason) {
  throw new Error("RUNTIME_OWNER_PUBLICATION_HOLD:" + reason);
}

async function json(fetchImpl, url, label) {
  let response;
  try { response = await fetchImpl(url); }
  catch { hold(label + "_transport"); }
  if (!response?.ok) hold(label + "_http_" + String(response?.status ?? "unknown"));
  try { return await response.json(); }
  catch { hold(label + "_invalid_json"); }
}

export async function assertOwnerRuntimePublicationAuthorization({repo, ref, ownerRepo, fetchImpl}) {
  if (typeof repo !== "string" || !REPO.test(repo) ||
      repo.split("/").some(part=>part==="."||part==="..") ||
      repo !== ownerRepo || typeof ref !== "string" || !SHA.test(ref) ||
      typeof fetchImpl !== "function") hold("repository_or_ref_not_authorized");
  const api="https://api.github.com/repos/"+repo;
  // This is a point-in-time main head read. All subsequent ancestry evidence
  // is pinned to that object; never compare against a moving symbolic ref.
  const head=await json(fetchImpl,api+"/commits/main","main_head");
  const mainRef=head?.sha;
  if (typeof mainRef!=="string"||!SHA.test(mainRef)) hold("main_head_unproven");
  if (ref===mainRef) return {ok:true,ref,mainRef,relation:"EXACT_MAIN_HEAD"};
  const proof=await json(fetchImpl,api+"/compare/"+ref+"..."+mainRef+"?per_page=1","main_ancestry");
  if (proof?.status!=="ahead" || proof.behind_by!==0 ||
      !Number.isInteger(proof.ahead_by)||proof.ahead_by<1 ||
      proof.base_commit?.sha!==ref || proof.merge_base_commit?.sha!==ref) {
    hold("not_proven_main_ancestor");
  }
  return {ok:true,ref,mainRef,relation:"MAIN_ANCESTOR"};
}
