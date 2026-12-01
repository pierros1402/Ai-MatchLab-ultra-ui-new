export function runtimeCoherent(ready, release, expectedDay, expectedHash) {
  try {
                      const a=JSON.parse(ready), b=JSON.parse(release);
                      const x=a.runtimeGenerationReadiness, y=b.runtimeGenerationReadiness, c=b.runtimePublicationConsistency;
                      const day=expectedDay, hash=expectedHash;
                      const sha=v=>typeof v==="string" && /^[a-f0-9]{40}$/.test(v);
                      const ok=a.ok===true && a.ready===true && b.ok===true &&
                        sha(a.gitCommit) && a.gitCommit===b.gitCommit &&
                        a.latestPublishedDay===day && a.latestHash===hash &&
                        b.latestSnapshot?.date===day && b.latestSnapshot?.hash===hash &&
                        x?.ok===true && y?.ok===true && x.mode==="PINNED" && y.mode==="PINNED" &&
                        x.day===day && y.day===day && sha(x.ref) && x.ref===y.ref &&
                        typeof x.generation==="string" && x.generation.length>0 && x.generation===y.generation &&
                        b.runtimeSync?.latestDay===day && b.runtimeSync?.latestRef===x.ref &&
                        c?.verified===true && c.status==="PASS" && c.day===day &&
                        Array.isArray(c.reasonCodes) && c.reasonCodes.length===0;
                      return ok;
                    } catch { return false; }
}
