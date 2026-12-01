import { normalizeGenesisAlias, sha256Canonical } from "./production-identity-retention-decisions.js";
import { sameSquadMarkers } from "./team-identity.js";
import { athensDayFromKickoff } from "./daykey.js";

// Diagnostic confirmation only. A matching third source does not authorize
// changing canonical identity or treating a contradictory primary page as proof.
const clean = value => String(value ?? "").trim();
const clock = value => Date.parse(clean(value));
const equivalent = (a,b) => Boolean(clean(a) && clean(b) &&
  sameSquadMarkers(a,b) && normalizeGenesisAlias(a) &&
  normalizeGenesisAlias(a) === normalizeGenesisAlias(b));

export function classifyOrderedIdentityConfirmation(candidate, result) {
  const base = { schema:"ai-matchlab.exact-provider-ordered-identity-confirmation.v1",
    canonicalId:clean(candidate?.canonicalId), dayKey:clean(candidate?.dayKey),
    leagueSlug:clean(candidate?.leagueSlug),
    authority:{ canonicalIdentityMutation:false, kickoffMutation:false, fixtureSuppression:false, publication:false } };
  const finish = (status, extra={}) => ({...base,status,...extra});
  const time = clock(candidate?.kickoffUtc);
  if (!base.canonicalId || !base.leagueSlug || !Number.isFinite(time) ||
      athensDayFromKickoff(candidate.kickoffUtc) !== base.dayKey ||
      !clean(candidate.homeTeam) || !clean(candidate.awayTeam) ||
      equivalent(candidate.homeTeam,candidate.awayTeam))
    return finish("INVALID_CANDIDATE");
  if (result?.source !== "api_football" || result?.endpointKind !== "fixtures" ||
      result?.oddsRequested !== false || result?.leagueSlug !== base.leagueSlug ||
      result?.dayKey !== base.dayKey)
    return finish("INDEPENDENT_SOURCE_CONTRACT_INVALID");
  if (result.ok !== true) return finish("INDEPENDENT_SOURCE_UNAVAILABLE",{providerStatus:clean(result.status)});
  if (!Array.isArray(result.rows) || !Number.isSafeInteger(result.providerLeagueId) || result.providerLeagueId <= 0)
    return finish("INDEPENDENT_SOURCE_CONTRACT_INVALID");
  const bucket = result.rows.filter(row => Number.isFinite(clock(row?.kickoffUtc)) &&
    Math.abs(clock(row.kickoffUtc)-time)<=60000);
  if (bucket.length !== 1) return finish(bucket.length ? "AMBIGUOUS_INDEPENDENT_KICKOFF_BUCKET" : "NO_INDEPENDENT_FIXTURE_AT_KICKOFF",{bucketCount:bucket.length});
  const row = bucket[0], id=clean(row.providerMatchId);
  if (row.source !== "api_football" || row.oddsRequested !== false ||
      row.evidencePurpose !== "fixture_identity_confirmation_only" ||
      row.leagueSlug !== base.leagueSlug || row.requestedDayKey !== base.dayKey ||
      row.providerLeagueId !== result.providerLeagueId ||
      athensDayFromKickoff(row.kickoffUtc) !== base.dayKey ||
      !/^\d+$/.test(id) || row.evidenceUrl !== "https://v3.football.api-sports.io/fixtures?id="+id ||
      !/^\d+$/.test(clean(row.homeTeamId)) || !/^\d+$/.test(clean(row.awayTeamId)) ||
      row.homeTeamId === row.awayTeamId || !clean(row.homeTeam) || !clean(row.awayTeam) ||
      equivalent(row.homeTeam,row.awayTeam))
    return finish("INDEPENDENT_FIXTURE_EVIDENCE_INVALID");
  const ordered=equivalent(candidate.homeTeam,row.homeTeam)&&equivalent(candidate.awayTeam,row.awayTeam);
  const reversed=equivalent(candidate.homeTeam,row.awayTeam)&&equivalent(candidate.awayTeam,row.homeTeam);
  const evidence={source:row.source,providerMatchId:id,providerLeagueId:row.providerLeagueId,
    leagueSlug:base.leagueSlug,dayKey:base.dayKey,kickoffUtc:row.kickoffUtc,
    homeTeam:row.homeTeam,awayTeam:row.awayTeam,homeTeamId:row.homeTeamId,awayTeamId:row.awayTeamId,
    evidenceUrl:row.evidenceUrl,oddsRequested:false};
  const status=ordered&&!reversed?"INDEPENDENT_SUPPORTS_CANONICAL_ORDER":
    reversed&&!ordered?"INDEPENDENT_SUPPORTS_REVERSED_ORDER":"INDEPENDENT_ORDER_NOT_PROVEN";
  return finish(status,{evidence,evidenceSha256:sha256Canonical({canonicalId:base.canonicalId,
    candidate:{dayKey:base.dayKey,leagueSlug:base.leagueSlug,kickoffUtc:candidate.kickoffUtc,homeTeam:candidate.homeTeam,awayTeam:candidate.awayTeam},status,evidence})});
}
