const clean = value => String(value ?? "").trim();
const idOf = row => clean(row?.canonicalId || row?.matchId);
const time = row => Date.parse(row?.kickoffUtc);
const providers = ["flashscore", "espn", "sofascore"];

// This projects identity only. It never restores missing canonical membership,
// copies old status/score, or changes a frozen prediction. An explicit ordered
// alias proof, bound to the same native event, is required; names are not proof.
export function retainPublishedCanonicalIds(current = [], published = [], dayKey, resolver) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(dayKey)) return current;
  const owners = new Map();
  const publishedOwners = new Map();
  for (const row of current) {
    for (const id of new Set([idOf(row), ...(Array.isArray(row.canonicalAliases) ? row.canonicalAliases : [])])) {
      const list = owners.get(id) || [];
      list.push(row);
      owners.set(id, list);
    }
  }
  for (const row of published) {
    const list = publishedOwners.get(idOf(row)) || [];
    list.push(row);
    publishedOwners.set(idOf(row), list);
  }
  // A native event may have exactly one owner in each universe.
  const eventOwners = rows => {
    const index = new Map();
    for (const row of rows) for (const provider of providers) {
      const event = clean(row?.providerIds?.[provider]);
      if (!event) continue;
      const key = provider + ":" + event;
      index.set(key, (index.get(key) || 0) + 1);
    }
    return index;
  };
  const currentEvents = eventOwners(current);
  const publishedEvents = eventOwners(published);
  return current.map(row => {
    if (publishedOwners.has(idOf(row))) return row;
    const candidates = (Array.isArray(row.canonicalAliases) ? row.canonicalAliases : [])
      .filter(id => owners.get(id)?.length === 1 && publishedOwners.get(id)?.length === 1)
      .map(id => publishedOwners.get(id)[0]);
    if (candidates.length !== 1) return row;
    const prior = candidates[0];
    const oldId = idOf(prior);
    // Managed identity decisions take precedence over publication continuity.
    if (resolver && [idOf(row), oldId].some(id =>
      resolver.resolveFixtureId(id)?.status !== "UNKNOWN_FIXTURE_ID")) return row;
    if (!oldId.startsWith("cid_") || !idOf(row).startsWith("cid_") ||
        owners.get(idOf(row))?.length !== 1 ||
        row.dayKey !== dayKey || prior.dayKey !== dayKey ||
        !clean(row.leagueSlug) || row.leagueSlug !== prior.leagueSlug ||
        !Number.isFinite(time(row)) || time(row) !== time(prior)) return row;
    if ([row, prior].some(item => item.hasConflict === true ||
        item.reconcileMeta?.disagreement === true || item.conflictTypes?.length)) return row;
    if (["homeGlobalClubId", "awayGlobalClubId"].some(key =>
      row[key] && prior[key] && row[key] !== prior[key])) return row;
    const known = providers.filter(provider => clean(prior.providerIds?.[provider]));
    if (!known.length || known.some(provider =>
      clean(row.providerIds?.[provider]) !== clean(prior.providerIds[provider]))) return row;
    // Conflicting event ownership or ordered native IDs cannot be repaired
    // through publication continuity, even if another provider agrees.
    if (known.some(provider => {
      const key = provider + ":" + clean(prior.providerIds[provider]);
      const oldSides = prior.providerTeamIds?.[provider];
      const newSides = row.providerTeamIds?.[provider];
      return currentEvents.get(key) !== 1 || publishedEvents.get(key) !== 1 ||
        ["home", "away"].some(side => clean(oldSides?.[side]) &&
          clean(newSides?.[side]) && clean(oldSides[side]) !== clean(newSides[side]));
    })) return row;
    const proved = known.some(provider => {
      const proof = row.providerTeamIdentityEvidence?.[provider];
      const sides = row.providerTeamIds?.[provider];
      // Only when no backfill proof exists, both independently retained
      // snapshots may supply exact native sides for the same provider event.
      // An existing invalid proof is never bypassed by this branch.
      if (row.providerTeamIdentityEvidence === undefined) {
        const old = prior.providerTeamIds?.[provider];
        return Boolean(clean(old?.home) && clean(old?.away) &&
          clean(old.home) !== clean(old.away) &&
          clean(sides?.home) === clean(old.home) &&
          clean(sides?.away) === clean(old.away));
      }
      return proof?.schema === "ai-matchlab.exact-native-provider-team-identity-backfill.v1" &&
        proof.provider === provider && proof.providerFixtureId === row.providerIds[provider] &&
        proof.canonicalId === idOf(row) && proof.existingAliasCanonicalId === oldId &&
        proof.sideIdentityMethod === "existing_explicit_ordered_canonical_alias" &&
        proof.exactProviderFixtureId === true && proof.exactSides === true &&
        proof.canonicalTruthUnchanged === true && proof.leagueSlug === row.leagueSlug &&
        proof.dayKey === dayKey && Date.parse(proof.kickoffUtc) === time(row) &&
        /^[a-f0-9]{64}$/u.test(proof.discoveryHash || "") &&
        Boolean(clean(sides?.home) && clean(sides?.away) && sides.home !== sides.away) &&
        ["home", "away"].every(side => !prior.providerTeamIds?.[provider]?.[side] ||
          prior.providerTeamIds[provider][side] === sides[side]);
    });
    if (!proved) return row;
    // A published terminal result cannot silently change through an alias.
    const terminal = item => /^(FT|AET|PEN|FINISHED|STATUS_FINAL|STATUS_FULL_TIME)$/u.test(clean(item.status).toUpperCase());
    if (terminal(prior) && (!terminal(row) ||
        ["scoreHome", "scoreAway"].some(key => prior[key] == null || row[key] == null ||
          Number(prior[key]) !== Number(row[key])))) return row;
    return { ...row, canonicalId: oldId, matchId: oldId,
      canonicalAliases: [...new Set([idOf(row), ...row.canonicalAliases])]
        .filter(id => id !== oldId).sort() };
  });
}
