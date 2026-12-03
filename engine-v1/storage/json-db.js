import fs from "fs";
import { assessPublicationIdentity } from "../core/assessment-publication-identity.js";
import path from "path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { normalizeTeamKey } from "../core/normalize.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ROOT PROJECT /data
const dataDir = path.resolve(__dirname, "..", "..", "data");
const dbPath = path.join(dataDir, "fixtures.json");
const dbTmpPath = path.join(dataDir, "fixtures.json.tmp");
const dbBakPath = path.join(dataDir, "fixtures.json.bak");
const lockDir = path.join(dataDir, ".fixtures.lock");

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function ensureDb() {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  if (!fs.existsSync(dbPath)) {
    fs.writeFileSync(
      dbPath,
      JSON.stringify({ fixtures: [] }, null, 2),
      "utf8"
    );
  }

  if (!fs.existsSync(dbBakPath)) {
    fs.writeFileSync(
      dbBakPath,
      JSON.stringify({ fixtures: [] }, null, 2),
      "utf8"
    );
  }
}

function acquireLock(timeoutMs = 5000) {
  fs.mkdirSync(dataDir,{recursive:true});
  const started = Date.now();

  while (true) {
    try {
      fs.mkdirSync(lockDir);
      return;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      if (Date.now() - started > timeoutMs) {
        throw new Error("db_lock_timeout");
      }
      sleepSync(25);
    }
  }
}

function releaseLock() {
  try {
    if (fs.existsSync(lockDir)) {
      fs.rmdirSync(lockDir);
    }
  } catch (_) {}
}

function waitForUnlocked(timeoutMs = 3000) {
  const started = Date.now();

  while (fs.existsSync(lockDir)) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("db_read_wait_timeout");
    }
    sleepSync(20);
  }
}

function safeParseDb(raw, sourceLabel = dbPath) {
  const parsed = JSON.parse(raw);

  if (!parsed || typeof parsed !== "object") {
    return { fixtures: [] };
  }

  if (!parsed.fixtures || !Array.isArray(parsed.fixtures)) {
    return { fixtures: [] };
  }

  return parsed;
}

function readTextIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath, "utf8");
}

function readDb() {
  ensureDb();

  let lastErr = null;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      waitForUnlocked();

      const raw = fs.readFileSync(dbPath, "utf8");
      return safeParseDb(raw, dbPath);
    } catch (err) {
      lastErr = err;

      // πιθανό partial read πάνω σε write window
      if (err instanceof SyntaxError) {
        sleepSync(40);
        continue;
      }

      throw err;
    }
  }

  // fallback σε backup αν το κύριο file πετύχει λάθος στιγμή πολλές φορές
  try {
    const rawBak = readTextIfExists(dbBakPath);
    if (rawBak) {
      return safeParseDb(rawBak, dbBakPath);
    }
  } catch (_) {}

  throw new Error(
    `readDb_failed: ${String(lastErr?.message || lastErr)}`
  );
}

// All module writers must hold the same lock from read through replacement.
// Strict primary read: never write a backup fallback or malformed empty DB.
function transactDb(mutate, {requireExisting=false}={}) {
  acquireLock();
  let ownsTemp=false;
  try {
    if(requireExisting){
      if(!fs.existsSync(dbPath))throw Error("db_missing_primary");
    }else ensureDb();
    const raw=fs.readFileSync(dbPath);
    const db=JSON.parse(raw.toString("utf8"));
    if(!Array.isArray(db?.fixtures))throw Error("db_invalid_primary");
    const result=mutate(db);
    if(result?.write===false)return result.value;
    if(!Array.isArray(db.fixtures))throw Error("db_invalid_candidate");
    const next=Buffer.from(JSON.stringify({ ...db, fixtures:db.fixtures },null,2));
    if(!fs.readFileSync(dbPath).equals(raw))throw Error("db_transaction_drift");
    const fd=fs.openSync(dbTmpPath,"wx");
    ownsTemp=true;
    try{fs.writeFileSync(fd,next);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    if(!fs.readFileSync(dbTmpPath).equals(next)||!fs.readFileSync(dbPath).equals(raw))
      throw Error("db_transaction_drift");
    fs.copyFileSync(dbPath,dbBakPath);
    // Replace without unlinking the previous valid primary.
    fs.renameSync(dbTmpPath,dbPath);
    ownsTemp=false;
    if(!fs.readFileSync(dbPath).equals(next))throw Error("db_transaction_post_write_mismatch");
    return result?.value;
  }finally{
    try{if(ownsTemp)fs.unlinkSync(dbTmpPath);}finally{releaseLock();}
  }
}

export function getFixtureById(matchId) {
  const db = readDb();
  return db.fixtures.find(x => String(x.matchId) === String(matchId)) || null;
}

export function getFixtureByMatchKey(matchKey) {
  const db = readDb();
  return db.fixtures.find(x => String(x.matchKey || "") === String(matchKey)) || null;
}

export function upsertFixture(row) {
  return transactDb(db=>{

  const idx = db.fixtures.findIndex(
    x => String(x.matchId) === String(row.matchId)
  );

  if (idx === -1) {
    db.fixtures.push(row);
  } else {
    db.fixtures[idx] = row;
  }

  return {value:undefined};
  });
}

export function getFixturesByDay(dayKey) {
  const db = readDb();

  return db.fixtures
    .filter(x => x.dayKey === dayKey)
    .sort((a, b) => String(a.kickoffUtc).localeCompare(String(b.kickoffUtc)));
}

export function getStagingByDay(dayKey) {
  const db = readDb();

  return db.fixtures
    .filter(x => x.dayKey === dayKey && x.state === "staging")
    .sort((a, b) => String(a.kickoffUtc).localeCompare(String(b.kickoffUtc)));
}

export function getActiveByDay(dayKey) {
  const db = readDb();

  return db.fixtures
    .filter(
      x =>
        x.dayKey === dayKey &&
        x.state === "staging"
    )
    .sort((a, b) => String(a.kickoffUtc).localeCompare(String(b.kickoffUtc)));
}

export function markDayFinal(dayKey) {
  return transactDb(db=>{
  const now = Date.now();

  db.fixtures = db.fixtures.map(row => {
    if (row.dayKey !== dayKey) return row;

    return {
      ...row,
      state: "final",
      finalized: 1,
      updatedAt: now
    };
  });

  return {value:undefined};
  });
}

// =====================================================
// CHANGE DETECTION HELPERS
// =====================================================

export function findFixtureIndex(db, row) {
  // 1. matchKey (όπως τώρα)
  if (row.matchKey) {
    const byKey = db.fixtures.findIndex(
      x => String(x.matchKey || "") === String(row.matchKey)
    );
    if (byKey !== -1) return byKey;
  }

  // 2. SAME KICKOFF + SIMILAR TEAMS (🔥 NEW)
  const bySimilar = db.fixtures.findIndex(x => {
    if (!x.kickoffUtc || !row.kickoffUtc) return false;

    const sameKickoff =
      new Date(x.kickoffUtc).getTime() === new Date(row.kickoffUtc).getTime();

    if (!sameKickoff) return false;

    const h1 = normalizeTeamKey(x.homeTeam);
    const a1 = normalizeTeamKey(x.awayTeam);
    const h2 = normalizeTeamKey(row.homeTeam);
    const a2 = normalizeTeamKey(row.awayTeam);

    return (
      (h1.includes(h2) || h2.includes(h1)) &&
      (a1.includes(a2) || a2.includes(a1))
    );
  });

  if (bySimilar !== -1) return bySimilar;

  // 3. fallback matchId
  return db.fixtures.findIndex(
    x => String(x.matchId) === String(row.matchId)
  );
}
// Read-only simulation using the actual legacy match selector, including
// fuzzy kickoff/team matching. No DB initialization or backup fallback.
function buildIsolatedRuntimeCandidate(existingRows, canonicalRows, protectedCanonicalIds) {
  const fail=reason=>{throw Error("exact_provider_runtime_isolation:"+reason);};
  if(!Array.isArray(existingRows)||!Array.isArray(canonicalRows)||
    !Array.isArray(protectedCanonicalIds)||!protectedCanonicalIds.length||
    new Set(protectedCanonicalIds).size!==protectedCanonicalIds.length)fail("invalid_input");
  const ids=new Set(protectedCanonicalIds);
  const protectedRows=canonicalRows.filter(row=>ids.has(row?.canonicalId));
  if(protectedRows.length!==ids.size||new Set(protectedRows.map(row=>row.canonicalId)).size!==ids.size)fail("missing_protected_canonical");
  const aliases=row=>{
    const out=new Set();
    for(const [provider,native] of Object.entries(row?.providerIds||{}))
      if(typeof native==="string"&&native)out.add(JSON.stringify([provider,native]));
    for(const native of [row?.sourceId,row?.sourceMatchId])
      if(typeof row?.source==="string"&&row.source&&typeof native==="string"&&native)
        out.add(JSON.stringify([row.source,native]));
    return out;
  };
  const overlaps=(a,b)=>{
    const aIds=[a?.canonicalId,a?.matchId].filter(Boolean),bIds=[b?.canonicalId,b?.matchId].filter(Boolean);
    return aIds.some(x=>bIds.includes(x))||
      Boolean(a?.matchKey&&a.matchKey===b?.matchKey)||
      [...aliases(a)].some(x=>aliases(b).has(x));
  };
  // Evaluate the legacy selector against each row individually. A higher
  // priority matchKey elsewhere must not hide a fuzzy protected collision.
  const collides=(a,b)=>overlaps(a,b)||findFixtureIndex({fixtures:[a]},b)!==-1;
  const touches=row=>protectedRows.some(p=>collides(p,row));
  const db={fixtures:structuredClone(existingRows)};
  const frozen=new Map();
  for(let i=0;i<db.fixtures.length;i++){
    const row=db.fixtures[i];
    if(!row||typeof row!=="object")fail("invalid_runtime_row");
    if(touches(row))frozen.set(i,JSON.stringify(row));
  }
  // Also freeze any row the actual matcher would select for the protected
  // canonical row, even when it lacks explicit provider IDs.
  for(const row of protectedRows){
    const idx=findFixtureIndex(db,row);
    if(idx!==-1)frozen.set(idx,JSON.stringify(db.fixtures[idx]));
  }
  let planned=0,held=0;
  for(const row of canonicalRows){
    if(ids.has(row?.canonicalId)){held++;continue;}
    if(!row?.canonicalId||!row.matchId)fail("invalid_candidate");
    if(touches(row))fail("protected_identity_collision");
    const idx=findFixtureIndex(db,row);
    if(frozen.has(idx)||[...frozen.keys()].some(i=>collides(db.fixtures[i],row)))fail("protected_runtime_target");
    if(idx===-1)db.fixtures.push(structuredClone(row));
    else db.fixtures[idx]=structuredClone(row);
    planned++;
  }
  for(const [idx,raw] of frozen)if(JSON.stringify(db.fixtures[idx])!==raw)fail("protected_runtime_changed");
  return {rows:db.fixtures,report:{ok:true,status:"RUNTIME_ISOLATION_PREFLIGHT_PASS",planned,held,
    protectedRuntimeRows:frozen.size,authority:{runtimeWrite:false,settlement:false,publication:false}}};
}
export function planIsolatedRuntimeSync(existingRows, canonicalRows, protectedCanonicalIds) {
  return buildIsolatedRuntimeCandidate(existingRows,canonicalRows,protectedCanonicalIds).report;
}
// Sandbox-only transaction. The sandbox directory must be a dedicated
// mkdtemp child of the system temp directory; never accept the live DB path.
// Production activation requires a separate all-writer concurrency contract.
export function applyIsolatedRuntimeSandbox({directory,canonicalRows,protectedCanonicalIds,expectedBytes}) {
  const fail=reason=>{throw Error("exact_provider_runtime_isolation:"+reason);};
  if(typeof directory!=="string"||!Buffer.isBuffer(expectedBytes))fail("invalid_sandbox_input");
  const dir=fs.realpathSync(directory),tmpRoot=fs.realpathSync(os.tmpdir());
  if(path.dirname(dir)!==tmpRoot||!path.basename(dir).startsWith("aiml-runtime-isolation-")||
     path.resolve(dataDir)===dir)fail("invalid_sandbox_directory");
  const file=path.join(dir,"fixtures.json"),lock=path.join(dir,".fixtures.lock"),temp=path.join(dir,"fixtures.json.tmp");
  fs.mkdirSync(lock);
  let ownsTemp=false;
  try {
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)fail("invalid_sandbox_db");
    const raw=fs.readFileSync(file);
    if(!raw.equals(expectedBytes))fail("db_drift");
    const db=JSON.parse(raw.toString("utf8"));
    if(!Array.isArray(db?.fixtures))fail("invalid_db");
    const candidate=buildIsolatedRuntimeCandidate(db.fixtures,canonicalRows,protectedCanonicalIds);
    const next=Buffer.from(JSON.stringify({...db,fixtures:candidate.rows},null,2));
    if(!fs.readFileSync(file).equals(raw))fail("db_drift");
    const fd=fs.openSync(temp,"wx");
    ownsTemp=true;
    try{fs.writeFileSync(fd,next);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    if(!fs.readFileSync(temp).equals(next)||!fs.readFileSync(file).equals(raw))fail("db_drift");
    fs.renameSync(temp,file);
    ownsTemp=false;
    if(!fs.readFileSync(file).equals(next))fail("post_write_mismatch");
    return {...candidate.report,status:"RUNTIME_ISOLATION_SANDBOX_COMMITTED",
      sandboxWrite:true,authority:{runtimeWrite:false,settlement:false,publication:false}};
  }finally{
    try{if(ownsTemp)fs.unlinkSync(temp);}finally{fs.rmdirSync(lock);}
  }
}
// An explicit canonical isolation caller may apply a single guarded batch.
// Recompute the candidate UNDER the common writer lock; never replay a
// previously prepared, potentially stale runtime candidate.
export function applyIsolatedRuntimeSync({canonicalRows,protectedCanonicalIds,verifyCanonicalInput}) {
  if(typeof verifyCanonicalInput!=="function")throw Error("exact_provider_runtime_isolation:missing_canonical_verifier");
  return transactDb(db=>{
    verifyCanonicalInput();
    const candidate=buildIsolatedRuntimeCandidate(db.fixtures,canonicalRows,protectedCanonicalIds);
    verifyCanonicalInput();
    const changed=JSON.stringify(db.fixtures)!==JSON.stringify(candidate.rows);
    db.fixtures=candidate.rows;
    return {write:changed,value:{...candidate.report,
      status:changed?"RUNTIME_ISOLATION_BATCH_COMMITTED":"RUNTIME_ISOLATION_BATCH_UNCHANGED",
      runtimeChanged:changed,
      authority:{runtimeWrite:true,settlement:false,publication:false}}};
  },{requireExisting:true});
}
export function preflightIsolatedRuntimeSync(canonicalRows, protectedCanonicalIds) {
  if(!fs.existsSync(dbPath)||fs.existsSync(lockDir))throw Error("exact_provider_runtime_isolation:db_unavailable");
  const raw=fs.readFileSync(dbPath,"utf8"),db=JSON.parse(raw);
  if(!Array.isArray(db?.fixtures))throw Error("exact_provider_runtime_isolation:invalid_db");
  const result=planIsolatedRuntimeSync(db.fixtures,canonicalRows,protectedCanonicalIds);
  if(fs.existsSync(lockDir)||fs.readFileSync(dbPath,"utf8")!==raw)
    throw Error("exact_provider_runtime_isolation:db_drift");
  return result;
}

export function upsertFixtureWithMeta(row) {
  return transactDb(db=>{

  const idx = findFixtureIndex(db, row);

  let action = "inserted";

  if (idx === -1) {
    db.fixtures.push(row);
    action = "inserted";
  } else {
    const existing = db.fixtures[idx];

    function buildComparable(row) {
      return JSON.stringify({
        status: row.status,
        rawStatus: row.rawStatus,
        minute: row.minute,
        scoreHome: row.scoreHome,
        scoreAway: row.scoreAway,
        penalties: row.penalties,
        decidedBy: row.decidedBy,
        kickoffUtc: row.kickoffUtc,
        operationalState: row.operationalState,
        isDisplayLive: row.isDisplayLive,
        isDisplayPre: row.isDisplayPre,
        isDisplayFinal: row.isDisplayFinal,
        terminalConfidence: row.terminalConfidence,
        health: row.health,
        sources: row.sources,
        reconcileMeta: {
          confidence: row?.reconcileMeta?.confidence,
          conflictTypes: row?.reconcileMeta?.conflictTypes,
          disagreement: row?.reconcileMeta?.disagreement
        }
      });
    }

    const prevComparable = buildComparable(existing);
    const nextComparable = buildComparable(row);

    const isLive =
      String(row.status || "").toUpperCase().includes("LIVE") ||
      String(row.status || "").toUpperCase().includes("FIRST") ||
      String(row.status || "").toUpperCase().includes("SECOND") ||
      String(row.status || "").toUpperCase().includes("HALF") ||
      String(row.status || "").toUpperCase().includes("PROGRESS");

    if (isLive) {
      db.fixtures[idx] = row;
      action = "updated";
    } else if (prevComparable === nextComparable) {
      db.fixtures[idx] = row;
      action = "unchanged";
    } else {
      db.fixtures[idx] = row;
      action = "updated";
    }
  }

  return {value:action};
  });
}
/**
 * Patch the aiAssessment field on a canonical fixture, looked up by team names
 * + dayKey. Called by run-odds-opening after building our Poisson assessment, so
 * the canonical id and our fs_* id both carry the same assessment — no more
 * findOddsByTeams fallback needed in the details route.
 */
export function patchFixtureAssessment(homeTeam, awayTeam, dayKey, aiAssessment, identity = null) {
  if (!aiAssessment || !homeTeam || !awayTeam || !dayKey) return false;
  return transactDb(db=>{
  const outcome = identity && assessPublicationIdentity({
    ...identity, home: homeTeam, away: awayTeam, dayKey, aiAssessment
  }, db.fixtures.filter(row => row.dayKey === dayKey));
  if (identity && outcome.status !== "publish") return {write:false,value:false};
  const nh = normalizeTeamKey(homeTeam), na = normalizeTeamKey(awayTeam);
  const idx = db.fixtures.findIndex(x => {
    if (identity) return x === outcome.fixture;
    if (x.dayKey !== dayKey) return false;
    return normalizeTeamKey(x.homeTeam) === nh && normalizeTeamKey(x.awayTeam) === na;
  });
  if (idx === -1) return {write:false,value:false};
  db.fixtures[idx] = { ...db.fixtures[idx], aiAssessment, aiAssessmentAt: new Date().toISOString() };
  return {value:true};
  });
}
