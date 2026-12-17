// Narrow preventive hold for the disputed October occurrence only.
// A hold refuses final admission; it does not assert completion, VOID, or a
// new score. Preserve original observations until reviewed reconciliation.
export const INTERRUPTED_ORIGINAL_ID = 'cid_ukr1_obolon_kryvbas_20261010';
export function interruptedOriginalFinalHold(row) {
  if (!row || typeof row !== 'object') return false;
  return [row.canonicalId,row.matchId,row.matchKey,row.id].includes(INTERRUPTED_ORIGINAL_ID);
}
