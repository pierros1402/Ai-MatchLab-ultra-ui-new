// Provider-neutral ordered fixture identity and kickoff observation comparison.
// Repeated identical identity/clock observations are harmless; disagreements
// never acquire authority through arrival order or majority count.
export function classifyProviderObservations(observations) {
  if (!Array.isArray(observations)) throw new TypeError("provider_observations_required");
  const groups = new Map();
  for (const row of observations) {
    const id = row?.providerFixtureId;
    if (typeof id !== "string" || !id.trim()) throw new Error("provider_fixture_id_required");
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  const accepted = new Map(), conflicts = new Map();
  for (const [id, rows] of groups) {
    const fields = ["competitionId", "homeTeamId", "awayTeamId"];
    const reasons = fields.filter(key => rows.some(row =>
      typeof row[key] !== "string" || !row[key].trim() || row[key] !== rows[0][key]));
    const clock = Date.parse(rows[0].kickoffUtc);
    if (!Number.isFinite(clock) || rows.some(row => Date.parse(row.kickoffUtc) !== clock))
      reasons.push("kickoffUtc");
    if (rows.some(row => row.homeTeamId === row.awayTeamId)) reasons.push("identical_team_ids");
    if (reasons.length) conflicts.set(id, { reasons, observations: rows });
    else accepted.set(id, rows[0]);
  }
  return { accepted, conflicts };
}
