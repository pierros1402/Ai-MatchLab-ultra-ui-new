import { fetchLeagueFixtures } from "./espn.js";
import { normalizeFixture } from "../core/normalize.js";
import { fetchFlashscoreFixtures } from "../odds/flashscore-fixtures-source.js";
import { resolveFlashscoreCompetitionIdentity } from "../core/flashscore-competition-identity.js";
import { resolveInternational } from "../odds/international-competitions.js";
import { buildCanonicalId } from "../core/canonical-id.js";
import { athensDayFromKickoff, athensDayKey } from "../core/daykey.js";
import { LEAGUES_COVERAGE } from "../../workers/_shared/leagues-coverage.js";

const ESPN_SUPPORTED = new Set([
  "eng.1",
  "eng.2",
  "eng.3",
  "eng.4",
  "eng.5",
  "eng.fa",
  "eng.league_cup",
  "eng.trophy",

  "ger.1",
  "ger.2",
  "ger.dfb_pokal",

  "esp.1",
  "esp.2",
  "esp.copa_del_rey",
  "esp.super_cup",

  "ita.1",
  "ita.2",
  "ita.coppa_italia",

  "fra.1",
  "fra.2",
  "fra.coupe_de_france",
  "fra.super_cup",

  "ned.1",
  "ned.2",
  "ned.cup",

  "por.1",
  "bel.1",

  "sco.1",
  "sco.2",
  "sco.challenge",
  "sco.tennents",

  "gre.1",
  "cyp.1",
  "tur.1",
  "sui.1",
  "aut.1",
  "den.1",
  "swe.1",
  "nor.1",

  "uefa.champions",
  "uefa.europa",
  "uefa.europa.conf",

  "afc.champions",
  "afc.cup",
  "caf.champions",
  "caf.confed",
  "caf.nations",
  "conmebol.libertadores",

  "usa.1",
  "arg.1",
  "arg.2",
  "bra.1",
  "bra.2",
  "mex.1",
  "mex.2",
  "uru.1",
  "col.1",
  "chi.1",
  "per.1",

  "jpn.1",
  "ksa.1",
  "rsa.1",

  // Summer-active European leagues (Nordic). irl.2 / den.2 / fin.2 get 400 from ESPN.
  "swe.2",
  "nor.2",
  "fin.1",
  "irl.1",

  // FIFA World competitions — ESPN uses slug "fifa.world" (verified from supplemental)
  "fifa.world"
]);

// Flashscore covers EVERY declared league: primary provider for leagues ESPN
// does not support, and fallback for ESPN leagues when ESPN returns zero
// events or errors (ESPN-supported leagues must not be single-provider risk).
// Its fetch slices the cached full-day feed by resolved slug, so widening
// support adds no extra HTTP calls and cannot misattribute rows.
const FLASHSCORE_SUPPORTED = new Set(
  LEAGUES_COVERAGE
    .map(s => String(s?.slug || "").trim())
    .filter(Boolean)
);

// Flashscore fetches the full day feed once and caches it per day.
// Individual league queries slice from that cache — no per-league HTTP calls.
// One shared bounded live window per Athens day, not one identical HTTP
// request per requested day. Never represent a partial transport as complete.
export function createFlashscoreFixtureWindow({
  fetchFixtures = fetchFlashscoreFixtures,
  now = () => new Date()
} = {}) {
  const windows = new Map();
  let activeDay = null;
  return async function getRows(dayKey) {
    const today = athensDayKey(now());
    if (typeof dayKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey) ||
        !Number.isFinite(Date.parse(dayKey)) ||
        new Date(dayKey).toISOString().slice(0,10) !== dayKey) {
      throw Error("flashscore_fixture_invalid_day");
    }
    const distance = (Date.parse(dayKey) - Date.parse(today)) / 86400000;
    if (distance < -1 || distance > 14) {
      throw Error("flashscore_fixture_day_outside_live_window");
    }
    if (activeDay !== today) { windows.clear(); activeDay = today; }
    // Shared near-term window; aligned three-day groups for the remaining
    // horizon. Include a neighbouring offset on both sides of each group.
    // These are attempted offsets, not a declaration of provider capability.
    const group = distance <= 1 ? -1 : 2 + 3 * Math.floor((distance - 2) / 3);
    const offsets = group === -1 ? [-1,0,1,2] :
      [group-1,group,group+1,group+2,group+3].filter(offset => offset <= 15);
    let entry = windows.get(group);
    if (!entry || (!entry.pending && now().getTime() - entry.fetchedAt >= 60000)) {
      entry = {pending:true,fetchedAt:now().getTime()};
      windows.set(group,entry);
      const current = entry;
      entry.request = (async () => {
        try {
          const feed = await fetchFixtures({offsets:[...offsets]});
          if (!Array.isArray(feed?.rows) || !Array.isArray(feed?.attempts) ||
              feed.attempts.length !== offsets.length ||
              !offsets.every(offset => feed.attempts.filter(a => a.offset === offset && a.ok === true).length === 1)) {
            throw Error("flashscore_fixture_incomplete_window");
          }
          if (athensDayKey(now()) !== today) throw Error("flashscore_fixture_day_rolled_over");
          current.rows = feed.rows;
        } catch (error) {
          current.error = error;
        } finally {
          current.pending = false;
          current.fetchedAt = now().getTime();
        }
      })();
    }
    await entry.request;
    if (athensDayKey(now()) !== today) throw Error("flashscore_fixture_day_rolled_over");
    if (entry.error) throw entry.error;
    return {rows:entry.rows.filter(row => {
      if (!Number.isFinite(Date.parse(row?.kickoffUtc))) return false;
      return athensDayFromKickoff(row.kickoffUtc) === dayKey;
    }), fetchedAt:entry.fetchedAt};
  };
}

const getFlashscoreRows = createFlashscoreFixtureWindow();

const FIXTURE_ADAPTERS = [
  {
    id: "espn",
    label: "ESPN",
    kind: "fixtures",
    priority: 100,
    family: "primary",
    isEnabled() {
      return true;
    },
    supportsLeague(slug) {
      return ESPN_SUPPORTED.has(slug);
    },
    async fetch({ slug, dayKey }) {
      const data = await fetchLeagueFixtures(slug, dayKey);
      return Array.isArray(data?.events) ? data.events : [];
    },
    normalize(event, slug) {
      return normalizeFixture(event, slug);
    }
  },

  {
    id: "flashscore",
    label: "Flashscore",
    kind: "fixtures",
    // Lower priority than ESPN — ESPN is preferred where both cover a league.
    // For leagues only Flashscore covers this is the sole provider (mode: "single").
    priority: 60,
    family: "secondary",
    isEnabled() {
      return true;
    },
    supportsLeague(slug) {
      return FLASHSCORE_SUPPORTED.has(slug);
    },
    // Returns raw Flashscore row objects filtered to the requested slug + dayKey.
    async fetch({ slug, dayKey }) {
      const { rows } = await getFlashscoreRows(dayKey);

      return rows.filter(fx => {
        const identity =
          resolveFlashscoreCompetitionIdentity(fx);

        return (
          identity?.ok === true &&
          identity.status === "resolved" &&
          identity.canonicalSlug === slug
        );
      });
    },
    // Converts a Flashscore row to the canonical fixture shape.
    normalize(fx, slug) {
      if (!fx?.kickoffUtc || !fx?.home || !fx?.away) return null;

      const identity =
        resolveFlashscoreCompetitionIdentity(fx);

      if (
        identity?.ok !== true ||
        identity.status !== "resolved" ||
        !identity.canonicalSlug ||
        identity.canonicalSlug !== slug
      ) {
        return null;
      }

      const leagueSlug =
        identity.canonicalSlug;

      const intl =
        resolveInternational(
          fx.leagueName,
          fx.country
        );

      // Identity and bucketing must use the Athens calendar day of the
      // kickoff, like the ESPN path (normalize.js) — NOT the feed's raw
      // dayKey, which is UTC-based. A 21:00Z kickoff is already the next
      // Athens day; the raw dayKey filed it (and its cid_*) one day early,
      // so the match vanished from the day universe the UI actually shows
      // (2026-07-07: uru.2 Miramar–Atenas, 21:00Z = 00:00 Athens).
      const canonicalId = buildCanonicalId(leagueSlug, fx.home, fx.away, fx.kickoffUtc);
      if (!canonicalId) return null;

      return {
        canonicalId,
        // matchId = canonicalId for Flashscore-sourced matches (no ESPN numeric ID)
        matchId: canonicalId,
        matchKey: `${canonicalId}`,
        source: "flashscore",
        sourceId: String(fx.matchId),
        sourceMatchId: String(fx.matchId),
        ...(fx.homeProviderTeamId && fx.awayProviderTeamId &&
          String(fx.homeProviderTeamId) !== String(fx.awayProviderTeamId)
          ? { providerTeamIds: { flashscore: {
            home: String(fx.homeProviderTeamId), away: String(fx.awayProviderTeamId)
          } } } : {}),

        leagueSlug,
        leagueName: intl ? intl.label : fx.leagueName,

        dayKey: athensDayFromKickoff(fx.kickoffUtc),
        kickoffUtc: fx.kickoffUtc,

        homeTeam: fx.home,
        awayTeam: fx.away,

        scoreHome: null,
        scoreAway: null,
        penalties: null,
        decidedBy: null,

        rawStatus: "STATUS_SCHEDULED",
        status: "STATUS_SCHEDULED",
        minute: null,

        venue: null,

        state: "staging",
        finalized: 0,
        updatedAt: Date.now()
      };
    }
  },
];

export function getFixtureAdapters() {
  return [...FIXTURE_ADAPTERS].sort((a, b) => {
    const pa = Number(a?.priority || 0);
    const pb = Number(b?.priority || 0);
    return pb - pa;
  });
}

export function getFixtureAdapterById(id) {
  const key = String(id || "").trim();
  if (!key) return null;

  return (
    FIXTURE_ADAPTERS.find(adapter => adapter.id === key || adapter.legacyId === key) || null
  );
}

export function getFixtureProviderPlan(slug) {
  const supported = getFixtureAdapters().filter(adapter => {
    try {
      return adapter.isEnabled() && adapter.supportsLeague(slug);
    } catch {
      return false;
    }
  });

  const primary = supported[0] || null;
  const fallbacks = supported.slice(1);

  const mode =
    supported.length > 1 ? "multi" : supported.length === 1 ? "single" : "none";

  let execution = "skip";

  if (mode === "single") {
    execution = "primary_only";
  } else if (mode === "multi") {
    execution = "primary_then_conditional_fallback";
  }

  return {
    leagueSlug: slug,
    mode,
    execution,
    fallbackPolicy: {
      enabled: mode === "multi",
      strategy: "on_primary_failure_or_empty",
      triggerOnPrimaryError: true,
      triggerOnPrimaryEmpty: true
    },
    providers: supported.map(adapter => ({
      id: adapter.id,
      label: adapter.label || adapter.id,
      priority: Number(adapter.priority || 0),
      family: adapter.family || "unknown",
      enabled: true
    })),
    primary: primary
      ? {
          id: primary.id,
          label: primary.label || primary.id,
          priority: Number(primary.priority || 0),
          family: primary.family || "unknown"
        }
      : null,
    fallbacks: fallbacks.map(adapter => ({
      id: adapter.id,
      label: adapter.label || adapter.id,
      priority: Number(adapter.priority || 0),
      family: adapter.family || "unknown"
    }))
  };
}
