/**
 * flashscore-fixtures-source.js
 *
 * Comprehensive fixtures source — the whole day's football across every league,
 * read from Flashscore's public data feed (no API key, no paid feed). This is far
 * wider than the BetExplorer odds listing (hundreds of matches vs a handful), so
 * it tells us about every match in our coverage map that is actually being played.
 *
 * Feed: https://2.flashscore.ninja/2/x/feed/f_1_{offset}_3_en_1
 *   offset: 0 = today, 1 = tomorrow, -1 = yesterday (Flashscore local day).
 * Header x-fsign is a fixed public signature the site itself sends.
 *
 * Wire format is delimited: records by "~", fields by "¬", key/value by "÷".
 *   ZA = "COUNTRY: Competition", ZY = country, ZL = /football/<country>/<league>/
 *   AA = match id, AE = home, AF = away, AD = kickoff unix seconds.
 */

const FSIGN = "SW9D1eZo";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

function combinedAbortSignal(externalSignal, timeoutMs) {
  const timeoutController = new AbortController();
  const timer = setTimeout(() => {
    timeoutController.abort(new Error("flashscore_fetch_timeout"));
  }, timeoutMs);

  const signals = [timeoutController.signal];
  if (externalSignal) signals.push(externalSignal);
  const signal = signals.length === 1
    ? signals[0]
    : AbortSignal.any(signals);

  return { signal, clear: () => clearTimeout(timer) };
}

async function fetchFeed(offset, timeoutMs = 15000, externalSignal = null) {
  const url = `https://2.flashscore.ninja/2/x/feed/f_1_${offset}_3_en_1`;
  const abort = combinedAbortSignal(externalSignal, timeoutMs);
  try {
    const res = await fetch(url, {
      signal: abort.signal,
      headers: { "x-fsign": FSIGN, "user-agent": UA, "referer": "https://www.flashscore.com/" }
    });
    const text = await res.text();
    return { ok: res.ok && text.length > 10, status: res.status, text };
  } catch (err) {
    const aborted = abort.signal.aborted || err?.name === "AbortError";
    return {
      ok: false,
      status: 0,
      text: "",
      error: aborted ? "aborted" : String(err?.message || err)
    };
  } finally {
    abort.clear();
  }
}

function cleanLeagueName(za) {
  // "ARGENTINA: Primera Nacional" → "Primera Nacional"
  const i = String(za || "").indexOf(":");
  return i >= 0 ? za.slice(i + 1).trim() : String(za || "").trim();
}

export function parseFlashscoreFeed(text) {
  const out = [];
  let league = null, country = null, path = null;
  let tournamentId = null, stageId = null;

  for (const rec of String(text || "").split("~")) {
    const f = {};
    for (const kv of rec.split("¬")) {
      const i = kv.indexOf("÷");
      if (i > 0) f[kv.slice(0, i)] = kv.slice(i + 1);
    }

    if (f.ZA) {
      league = cleanLeagueName(f.ZA); country = f.ZY || null; path = f.ZL || null;
      // ZE/ZC identify the tournament season + stage — enough to fetch the
      // CURRENT standings from flashscore.mobi/standings/{ZE}/{ZC}/ (see
      // odds/flashscore-standings-source.js).
      tournamentId = f.ZE || null; stageId = f.ZC || null;
    }

    if (f.AA && f.AE && f.AF) {
      const ts = Number(f.AD);
      const kickoffUtc = Number.isFinite(ts) ? new Date(ts * 1000).toISOString() : null;
      // Flashscore AB=3 is a broad terminal bucket, not proof that
      // the match was played. A played final additionally requires two
      // explicit non-negative integer scores. Missing AG/AH must remain
      // null and must never be coerced into an FT 0-0 result.
      const sh =
        f.AG !== undefined && f.AG !== ""
          ? Number(f.AG)
          : null;

      const sa =
        f.AH !== undefined && f.AH !== ""
          ? Number(f.AH)
          : null;

      const scoreHome =
        Number.isInteger(sh) && sh >= 0
          ? sh
          : null;

      const scoreAway =
        Number.isInteger(sa) && sa >= 0
          ? sa
          : null;

      const statusCode = f.AB || null;
      const statusDetailCode = f.AC || null;

      const hasCompleteScore =
        scoreHome !== null &&
        scoreAway !== null;

      const terminalBucket =
        statusCode === "3";

      const playedFinal =
        terminalBucket &&
        hasCompleteScore;

      const nonPlayedTerminal =
        terminalBucket &&
        !hasCompleteScore;

      out.push({
        matchId: f.AA,
        leaguePath: path,
        country,
        leagueName: league,
        tournamentId,
        stageId,
        home: f.AE.trim(),
        away: f.AF.trim(),
        homeProviderTeamId: f.PX || null,
        awayProviderTeamId: f.PY || null,
        homeProviderTeamSlug: f.WU || null,
        awayProviderTeamSlug: f.WV || null,
        kickoffUtc,
        kickoffTs: Number.isFinite(ts) ? ts : null,
        scoreHome,
        scoreAway,
        statusCode,
        statusDetailCode,
        hasCompleteScore,
        playedFinal,
        nonPlayedTerminal,
        finished: playedFinal
      });
    }
  }
  return out;
}

/**
 * Fetch the day's fixtures for one or more day offsets, deduped by match id.
 * @returns {{ ok, rows, attempts }}
 */
export async function fetchFlashscoreFixtures(options = {}) {
  const offsets = options.offsets || [0, 1, 2];
  const attempts = [];
  const seen = new Set();
  const rows = [];
  const observations = [];

  for (const off of offsets) {
    if (options.signal?.aborted) break;
    const res = await fetchFeed(off, options.timeoutMs || 15000, options.signal || null);
    const parsed = res.ok ? parseFlashscoreFeed(res.text) : [];
    attempts.push({ offset: off, ok: res.ok, status: res.status, rows: parsed.length, error: res.error || null });

    for (const row of parsed) {
      if (options.preserveObservations === true) observations.push({ ...row, requestedOffset: off });
      if (seen.has(row.matchId)) continue;
      seen.add(row.matchId);
      rows.push(row);
    }
  }

  return { ok: rows.length > 0, rows, attempts,
    ...(options.preserveObservations === true ? { observations } : {}) };
}
