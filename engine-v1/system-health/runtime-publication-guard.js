import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

export const PUBLICATION_GUARD_SCHEMA = 'aiml.runtime-publication-guard.v1';

// Every public data reader is fail-closed during a mutable publication. A
// restrictive opt-out is safer than an exact allow-list that misses new routes.
// HTTP HEAD inherits GET handlers in Express and must be covered as well.
const DIAGNOSTIC_READ_PATHS = new Set(['/health']);

export function isPublicationProtectedRequest(method, pathname) {
  const verb = String(method || '').toUpperCase();
  const route = String(pathname || '');
  if (verb !== 'GET' && verb !== 'HEAD') return false;
  if (DIAGNOSTIC_READ_PATHS.has(route)) return false;
  if (route === '/ops' || route.startsWith('/ops/')) return false;
  // Avoid permitting unseen/new data routes by default.
  return true;
}

export function publicationGuardFile(dataRoot) {
  return path.join(dataRoot, '.snapshot-sync', 'publication-guard.json');
}

export function readPublicationGuard(dataRoot) {
  const file = publicationGuardFile(dataRoot);
  // Presence is authoritative: even malformed or half-written evidence is HOLD.
  try {
    fs.lstatSync(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return { pending: false };
    return { pending: true, reason: 'publication_guard_stat_failed' };
  }
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (value?.schema !== PUBLICATION_GUARD_SCHEMA ||
        !/^[0-9a-f-]{36}$/i.test(String(value.token || '')) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(String(value.day || ''))) {
      return { pending: true, reason: 'publication_guard_invalid' };
    }
    return {
      pending: true,
      reason: 'publication_in_progress_or_recovery_required',
      day: value.day,
      mode: value.mode,
      startedAt: value.startedAt
    };
  } catch {
    return { pending: true, reason: 'publication_guard_unreadable' };
  }
}

function validBackupName(backupName, day, mode) {
  return backupName === null || (mode === 'snapshot' && typeof backupName === 'string' &&
    backupName.startsWith('.backup-'+day+'-') &&
    /^\.backup-\d{4}-\d{2}-\d{2}-[1-9]\d*-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(backupName));
}

// Read-only recovery admission: death is evidence, not permission to unlock.
 // A replay transaction must separately prove its immutable input and writes.
export function inspectInterruptedPublication(dataRoot) {
  const marker = readPublicationGuard(dataRoot);
  if (!marker.pending) return {state:'NONE'};
  try {
    const file = publicationGuardFile(dataRoot);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1) return {state:'UNKNOWN'};
    const value = JSON.parse(fs.readFileSync(file,'utf8'));
    if (value.schema !== PUBLICATION_GUARD_SCHEMA ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.token || '') ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value.day || '') ||
        !Number.isFinite(Date.parse(value.day)) ||
        new Date(value.day).toISOString().slice(0,10) !== value.day ||
        !/^[a-f0-9]{40}$/.test(value.ref || '') ||
        !['snapshot','settlement','plan-c-shadow'].includes(value.mode) ||
        !Number.isFinite(Date.parse(value.startedAt)) ||
        (value.mode === 'snapshot' && !/^[a-f0-9]{64}$/.test(value.manifestHash || ''))) return {state:'UNKNOWN'};
    if (!validBackupName(value.backupName ?? null, value.day, value.mode)) return {state:'UNKNOWN'};
    if (value.generation != null && (value.mode !== 'snapshot' || typeof value.generation !== 'string' || !/^[0-9a-f]{32}$/.test(value.generation))) return {state:'UNKNOWN'};
    const effective = effectivePublicationOwner(dataRoot,value);
    const state = classifyPublicationLeaseOwner(effective.owner);
    return {state,day:value.day,ref:value.ref,mode:value.mode,manifestHash:value.manifestHash,token:value.token,backupName:value.backupName ?? null,generation:value.generation ?? null,ownerToken:effective.token};
  } catch { return {state:'UNKNOWN'}; }
}

// Claims are immutable successors, not replaceable locks. A dead successor
// can itself be succeeded after another interruption without an unlink race.
const claimToken = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
function claimFile(dataRoot, rootToken, predecessor) {
  return path.join(dataRoot,'.snapshot-sync','publication-claims',rootToken,predecessor+'.json');
}
function effectivePublicationOwner(dataRoot, marker) {
  let token=marker.token, owner=marker.owner;
  const seen=new Set();
  for(let n=0;n<10000;n++) {
    if(!claimToken(token)||seen.has(token)) throw new Error('publication_claim_chain_invalid');
    seen.add(token);
    const file=claimFile(dataRoot,marker.token,token);
    let st;
    try { st=fs.lstatSync(file); } catch(e) {
      if(e.code==='ENOENT') return {token,owner};
      throw e;
    }
    if(!st.isFile()||![1,2].includes(st.nlink)) throw new Error('publication_claim_file_invalid');
    const c=JSON.parse(fs.readFileSync(file,'utf8'));
    if(c.schema!=='aiml.publication-recovery-claim.v1'||c.rootToken!==marker.token||
       c.predecessor!==token||!claimToken(c.token)||!c.owner||
       c.day!==marker.day||c.ref!==marker.ref||c.generation!==marker.generation||
       c.manifestHash!==marker.manifestHash||c.backupName!==marker.backupName) {
      throw new Error('publication_claim_binding_invalid');
    }
    // A kill immediately after link installation may leave the exact
    // transaction temporary hardlink behind. It is still one immutable
    // claim, not two owners. Never accept unrelated aliases or extra links.
    if(st.nlink===2){
      const temp=path.join(path.dirname(file),'.'+c.token+'.tmp');
      let alias;
      try{alias=fs.lstatSync(temp);}catch(e){
        // The live claimant may have just removed its temporary name.
        if(e.code!=='ENOENT')throw e;
        const after=fs.lstatSync(file);
        if(!after.isFile()||after.dev!==st.dev||after.ino!==st.ino||after.nlink!==1)
          throw Error('publication_claim_alias_invalid');
      }
      if(alias&&(!alias.isFile()||alias.dev!==st.dev||alias.ino!==st.ino||alias.nlink!==2))
        throw Error('publication_claim_alias_invalid');
    }
    token=c.token;owner=c.owner;
  }
  throw new Error('publication_claim_chain_limit');
}

// Only same-namespace proven-dead owners may be succeeded. The original
// marker never disappears. Hard-link installation is atomic and exclusive;
// a residual exact temporary hardlink is recognized without unlocking the marker.
export async function claimInterruptedSnapshot(dataRoot, expected) {
  return claimInterruptedPublication(dataRoot,expected,'snapshot');
}
async function claimInterruptedPublication(dataRoot,expected,mode){
  const proof=inspectInterruptedPublication(dataRoot);
  if(proof.state!=='GONE'||proof.mode!==mode||(mode==='snapshot'&&(!proof.generation||!proof.backupName))||
     !expected||['token','day','ref','manifestHash','generation','backupName','ownerToken'].some(k=>expected[k]!==proof[k]))
    throw new Error('publication_recovery_claim_denied');
  const owner=readLinuxProcessIdentity(process.pid);
  if(!owner) throw new Error('publication_recovery_identity_unavailable');
  const file=claimFile(dataRoot,proof.token,proof.ownerToken);
  await fsp.mkdir(path.dirname(file),{recursive:true});
  const token=randomUUID();
  const temp=path.join(path.dirname(file),'.'+token+'.tmp');
  const value={schema:'aiml.publication-recovery-claim.v1',rootToken:proof.token,predecessor:proof.ownerToken,
    token,owner,day:proof.day,ref:proof.ref,generation:proof.generation,manifestHash:proof.manifestHash,backupName:proof.backupName};
  try {
    const h=await fsp.open(temp,'wx',0o600);
    try {await h.writeFile(JSON.stringify(value)+'\n');await h.sync();} finally {await h.close();}
    const fresh=inspectInterruptedPublication(dataRoot);
    if(JSON.stringify(fresh)!==JSON.stringify(proof)) throw new Error('publication_recovery_claim_changed');
    await fsp.link(temp,file);
  } finally {await fsp.rm(temp,{force:true});}
  const dir=await fsp.open(path.dirname(file),'r');
  try {await dir.sync();} finally {await dir.close();}
  const current=inspectInterruptedPublication(dataRoot);
  if(current.state!=='LIVE'||current.token!==proof.token||current.ownerToken!==token)
    throw new Error('publication_recovery_claim_readback_failed');
  return {file:publicationGuardFile(dataRoot),token:proof.token,day:proof.day,mode:proof.mode,ownerToken:token};
}

export async function beginPublication(dataRoot, { day, ref, manifestHash = null, mode, backupName = null, generation = null }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) {
    throw new Error('publication_guard_day_invalid');
  }
  if (mode !== 'snapshot' && mode !== 'settlement' && mode !== 'plan-c-shadow') {
    throw new Error('publication_guard_mode_invalid');
  }
  if (!validBackupName(backupName, day, mode)) throw new Error('publication_guard_backup_name_invalid');
  if (generation !== null && (mode !== 'snapshot' || typeof generation !== 'string' || !/^[0-9a-f]{32}$/.test(generation))) throw new Error('publication_guard_generation_invalid');
  const file = publicationGuardFile(dataRoot);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const token = randomUUID();
  const value = {
    schema: PUBLICATION_GUARD_SCHEMA,
    token,
    day,
    ref: String(ref || ''),
    manifestHash,
    backupName,
    generation,
    mode,
    startedAt: new Date().toISOString(),
    owner: readLinuxProcessIdentity(process.pid)
  };
  let handle;
  try {
    // Atomic exclusive-create: two concurrent writers cannot both publish.
    handle = await fsp.open(file, 'wx', 0o600);
  } catch (error) {
    if (error?.code === 'EEXIST') {
      throw new Error('publication_guard_existing_hold');
    }
    throw error;
  }
  // On any write/fsync failure, retain the marker for fail-closed recovery.
  try {
    await handle.writeFile(JSON.stringify(value) + '\n', 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  return { file, token, day, mode, ownerToken:token };
}

export async function finishPublication(dataRoot, ticket) {
  const file = publicationGuardFile(dataRoot);
  let value;
  try {
    value = JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    throw new Error('publication_guard_completion_evidence_invalid');
  }
  if (value?.schema !== PUBLICATION_GUARD_SCHEMA ||
      value.token !== ticket?.token || value.day !== ticket?.day ||
      value.mode !== ticket?.mode) {
    throw new Error('publication_guard_completion_ticket_mismatch');
  }
  const effective=effectivePublicationOwner(dataRoot,value);
  if (effective.token !== (ticket.ownerToken ?? ticket.token)) throw new Error('publication_guard_completion_owner_mismatch');
  if (effective.token !== value.token && JSON.stringify(effective.owner)!==JSON.stringify(readLinuxProcessIdentity(process.pid))) throw new Error('publication_guard_completion_owner_mismatch');
  await fsp.unlink(file);
}


// A lease is visible across independent Engine/writer processes sharing dataRoot.
// Readers create the lease BEFORE a second marker check; after marker creation
// the writer waits for all earlier leases to drain before mutating data.
// Linux process identity is bound to the kernel boot ID and process start
// ticks, not PID alone. Unsupported/ambiguous environments retain HOLD.
export function readLinuxProcessIdentity(pid) {
  if (process.platform !== 'linux' || !Number.isSafeInteger(pid) || pid < 1) return null;
  try {
    const bootId = fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim();
    const namespace = fs.readlinkSync('/proc/self/ns/pid');
    if (!/^[a-f0-9-]{36}$/i.test(bootId) || !/^pid:\[\d+\]$/.test(namespace)) return null;
    const raw = fs.readFileSync('/proc/'+pid+'/stat','utf8');
    const fields = raw.slice(raw.lastIndexOf(')')+2).trim().split(/\s+/);
    const startTicks = fields[19];
    if (!/^\d+$/.test(startTicks)) return null;
    return {pid,bootId,namespace,startTicks};
  } catch { return null; }
}

export function classifyPublicationLeaseOwner(owner) {
  if (!owner || !Number.isSafeInteger(owner.pid) || owner.pid < 1 ||
      !/^[a-f0-9-]{36}$/i.test(owner.bootId || '') ||
      !/^pid:\[\d+\]$/.test(owner.namespace || '') ||
      !/^\d+$/.test(owner.startTicks || '')) return 'UNKNOWN';
  const self = readLinuxProcessIdentity(process.pid);
  if (!self || self.bootId !== owner.bootId || self.namespace !== owner.namespace) return 'UNKNOWN';
  const actual = readLinuxProcessIdentity(owner.pid);
  if (actual) return actual.startTicks === owner.startTicks ? 'LIVE' : 'GONE';
  // Distinguish ESRCH from permission, parsing or other observation failures.
  try { process.kill(owner.pid,0); } catch (error) {
    if (error?.code === 'ESRCH') return 'GONE';
  }
  return 'UNKNOWN';
}

export function publicationReadLeaseDir(dataRoot) {
  return path.join(dataRoot, '.snapshot-sync', 'publication-read-leases');
}

export function acquirePublicationReadLease(dataRoot) {
  if (readPublicationGuard(dataRoot).pending) {
    throw new Error('publication_read_guard_active');
  }
  const dir = publicationReadLeaseDir(dataRoot);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, randomUUID() + '.lease');
  let fd;
  try {
    fd = fs.openSync(file, 'wx', 0o600);
    const identity = readLinuxProcessIdentity(process.pid);
    fs.writeSync(fd, JSON.stringify({schema:'aiml.publication-read-lease.v2',owner:identity}) + '\n');
    fs.fsyncSync(fd);
  } catch (error) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    // Do not silently leak an unreadable/partial lease. A leaked lease HOLDs writes.
    throw error;
  }
  fs.closeSync(fd);
  // This closes the marker creation race: a writer that acquired its marker
  // before this check blocks us, and cannot mutate until this lease is gone.
  if (readPublicationGuard(dataRoot).pending) {
    fs.unlinkSync(file);
    throw new Error('publication_read_guard_active');
  }
  let released = false;
  return () => {
    if (released) return;
    // Release only on successful unlink; failure preserves writer HOLD.
    fs.unlinkSync(file);
    released = true;
  };
}

export async function waitForPublicationReadersToDrain(dataRoot, options = {}) {
  if (!readPublicationGuard(dataRoot).pending) {
    throw new Error('publication_drain_without_guard');
  }
  const timeoutMs = options.timeoutMs ?? 30000;
  const pollMs = options.pollMs ?? 25;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 0 ||
      !Number.isInteger(pollMs) || pollMs < 1) {
    throw new Error('publication_drain_options_invalid');
  }
  const dir = publicationReadLeaseDir(dataRoot);
  const started = Date.now();
  while (true) {
    let entries;
    try { entries = await fsp.readdir(dir); }
    catch (error) {
      if (error?.code === 'ENOENT') entries = [];
      else throw error; // fail closed
    }
    if (entries.length === 0) return;
    // Only reap proven-dead owners while the exclusive writer marker is held.
    // Unknown, legacy, malformed, symlink and cross-namespace leases remain HOLD.
    for (const entry of entries) {
      if (!/^[0-9a-f-]{36}\.lease$/i.test(entry)) continue;
      const file = path.join(dir, entry);
      try {
        const before = await fsp.lstat(file);
        if (!before.isFile() || before.nlink !== 1) continue;
        const raw = await fsp.readFile(file, 'utf8');
        const lease = JSON.parse(raw);
        if (lease?.schema !== 'aiml.publication-read-lease.v2' ||
            classifyPublicationLeaseOwner(lease.owner) !== 'GONE') continue;
        const after = await fsp.lstat(file);
        if (before.ino !== after.ino || before.dev !== after.dev ||
            before.size !== after.size || before.mtimeMs !== after.mtimeMs ||
            raw !== await fsp.readFile(file, 'utf8')) continue;
        if (!readPublicationGuard(dataRoot).pending) throw new Error('publication_drain_without_guard');
        await fsp.unlink(file);
      } catch (error) {
        if (error?.message === 'publication_drain_without_guard') throw error;
        // A disappearing reader is harmless; all other uncertainty retains HOLD.
      }
    }
    const remaining = await fsp.readdir(dir).catch(error => {
      if (error?.code === 'ENOENT') return [];
      throw error;
    });
    if (remaining.length === 0) return;
    if (Date.now() - started >= timeoutMs) {
      throw new Error('publication_read_leases_not_drained');
    }
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}


// OPS status custody: the durable record describes observed process state,
// never constitutes permission to retry a write. Interrupted jobs require
// authoritative readback by their own transaction coordinator.
const OPS_RECORD_SCHEMA='aiml.ops-job-record.v1';
const opsTypes=new Set(['snapshot-sync','value-comparison-sync','plan-c-shadow-sync','build-details','value-build']);
const opsStates=new Set(['queued','running','succeeded','failed']);
function opsRecordPath(dataRoot,id){
  if(typeof id!=='string'||id.length<1||id.length>256)throw Error('ops_record_invalid_id');
  return path.join(dataRoot,'.snapshot-sync','ops-journal',createHash('sha256').update(id).digest('hex')+'.json');
}
function validateOpsRecord(record,id){
  const job=record?.job;
  if(record?.schema!==OPS_RECORD_SCHEMA||job?.id!==id||!opsTypes.has(job.type)||
     !opsStates.has(job.status)||typeof job.dayKey!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(job.dayKey)||
     !Number.isFinite(Date.parse(job.startedAt))||
     (job.ref!==null&&!/^[a-f0-9]{40}$/.test(job.ref))||
     (['succeeded','failed'].includes(job.status)&&!Number.isFinite(Date.parse(job.finishedAt)))||
     (job.status==='succeeded'&&job.exitCode!==0))throw Error('ops_record_invalid');
  return job;
}
export function readDurableOpsJob(dataRoot,id){
  const file=opsRecordPath(dataRoot,id);
  try{
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.nlink!==1)throw Error('ops_record_nonregular');
    const record=JSON.parse(fs.readFileSync(file,'utf8'));
    const job=validateOpsRecord(record,id);
    if(job.status==='queued'||job.status==='running'){
      const interrupted={...job,status:'interrupted',finishedAt:null,error:'previous_process_outcome_unverified'};
      try{
        const receiptFile=file+'.recovery.json';
        const st=fs.lstatSync(receiptFile);
        if(!st.isFile()||st.nlink!==1)throw Error('ops_recovery_receipt_nonregular');
        const receipt=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
        if(receipt.schema!=='aiml.ops-recovery-receipt.v1'||receipt.originalId!==job.id||
           receipt.recoveryId===job.id||receipt.dayKey!==job.dayKey||receipt.ref!==job.ref||
           !/^[a-f0-9]{64}$/.test(receipt.manifestHash))throw Error('ops_recovery_receipt_invalid');
        // Read terminal record directly, avoiding recursion through untrusted receipts.
        const terminalFile=opsRecordPath(dataRoot,receipt.recoveryId);
        const terminalStat=fs.lstatSync(terminalFile);
        if(!terminalStat.isFile()||terminalStat.nlink!==1)throw Error('ops_recovery_terminal_nonregular');
        const terminal=validateOpsRecord(JSON.parse(fs.readFileSync(terminalFile,'utf8')),receipt.recoveryId);
        if(terminal.type!=='snapshot-sync'||terminal.status!=='succeeded'||terminal.dayKey!==job.dayKey||
           terminal.ref!==job.ref||terminal.finishedAt!==receipt.recoveryFinishedAt||
           terminal.result?.ok!==true||terminal.result?.schema!=='ai-matchlab.snapshot-sync-result.v2'||
           terminal.result?.recovered!==true||terminal.result.dayKey!==job.dayKey||
           terminal.result.ref!==job.ref||terminal.result.manifestHash!==receipt.manifestHash)
          throw Error('ops_recovery_receipt_unbound');
        return {...interrupted,recovery:receipt};
      }catch(e){if(e.code!=='ENOENT')console.error('ops_recovery_receipt_hold',String(e?.message||e));}
      return interrupted;
    }
    return job;
  }catch(e){if(e.code==='ENOENT')return null;throw e;}
}
export function persistOpsJob(dataRoot,job){
  const file=opsRecordPath(dataRoot,job.id);
  const record={schema:OPS_RECORD_SCHEMA,job:{...job}};
  validateOpsRecord(record,job.id);
  const dir=path.dirname(file);
  fs.mkdirSync(dir,{recursive:true});
  if(job.status!=='queued'){
    const st=fs.lstatSync(file);
    if(!st.isFile()||st.nlink!==1)throw Error('ops_transition_nonregular');
    const previous=validateOpsRecord(JSON.parse(fs.readFileSync(file,'utf8')),job.id);
    for(const key of ['id','type','dayKey','ref','startedAt','command','args','cwd']){
      if(JSON.stringify(previous[key])!==JSON.stringify(job[key]))throw Error('ops_transition_identity_changed');
    }
    if(['succeeded','failed'].includes(previous.status)){
      if(JSON.stringify(previous)===JSON.stringify(record.job))return;
      throw Error('ops_transition_terminal_immutable');
    }
  }
  // Job IDs are random; only their originating Engine updates the record.
  // Exclusive creation on admission prevents accidental identifier reuse.
  const temp=path.join(dir,'.'+randomUUID()+'.tmp');
  let fd;
  try{
    fd=fs.openSync(temp,'wx',0o600);
    fs.writeFileSync(fd,JSON.stringify(record)+'\n');
    fs.fsyncSync(fd);
    fs.closeSync(fd);fd=undefined;
    if(job.status==='queued'){
      fs.linkSync(temp,file);
      fs.unlinkSync(temp);
    }else fs.renameSync(temp,file);
    if(process.platform!=='win32'){
      const d=fs.openSync(dir,'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
    }
  }finally{if(fd!==undefined)fs.closeSync(fd);fs.rmSync(temp,{force:true});}
}


// The original process observation remains immutable in meaning. A later
// successful recovery can attach a distinct receipt, never fabricate exit 0.
export function reconcileInterruptedSnapshotOps(dataRoot, completed){
  if(completed?.type!=='snapshot-sync'||completed.status!=='succeeded'||
     completed.exitCode!==0||completed.result?.ok!==true||
     completed.result.schema!=='ai-matchlab.snapshot-sync-result.v2'||
     completed.result.recovered!==true||
     completed.result.dayKey!==completed.dayKey||completed.result.ref!==completed.ref||
     !/^[a-f0-9]{64}$/.test(completed.result.manifestHash||'')||
     readPublicationGuard(dataRoot).pending)return [];
  const persisted=readDurableOpsJob(dataRoot,completed.id);
  if(persisted?.status!=='succeeded'||JSON.stringify(persisted.result)!==JSON.stringify(completed.result))throw Error('ops_reconciliation_completion_unbound');
  const dir=path.join(dataRoot,'.snapshot-sync','ops-journal');
  const ids=[];
  for(const name of fs.readdirSync(dir).sort()){
    if(!/^[a-f0-9]{64}\.json$/.test(name))continue;
    const file=path.join(dir,name);
    try{
      const st=fs.lstatSync(file);
      if(!st.isFile()||st.nlink!==1)continue;
      const record=JSON.parse(fs.readFileSync(file,'utf8'));
      const job=validateOpsRecord(record,record.job?.id);
      if(opsRecordPath(dataRoot,job.id)!==file||job.id===completed.id||
         job.type!=='snapshot-sync'||job.dayKey!==completed.dayKey||job.ref!==completed.ref||
         !['queued','running'].includes(job.status)||Date.parse(job.startedAt)>Date.parse(completed.startedAt))continue;
      const evidence={schema:'aiml.ops-recovery-receipt.v1',originalId:job.id,recoveryId:completed.id,
        dayKey:job.dayKey,ref:job.ref,manifestHash:completed.result.manifestHash,
        recoveryFinishedAt:completed.finishedAt};
      const receiptFile=file+'.recovery.json';
      const tmp=receiptFile+'.'+randomUUID()+'.tmp';
      try{
        const fd=fs.openSync(tmp,'wx',0o600);
        try{fs.writeFileSync(fd,JSON.stringify(evidence)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
        try{fs.linkSync(tmp,receiptFile);}catch(e){if(e.code!=='EEXIST')throw e;}
      }finally{fs.rmSync(tmp,{force:true});}
      // Preserve any first valid receipt; never replace it with a later run.
      const saved=readDurableOpsJob(dataRoot,job.id);
      if(saved?.recovery?.recoveryId)ids.push(job.id);
    }catch(error){console.error('ops_reconciliation_record_hold',name,String(error?.message||error));}
  }
  if(process.platform!=='win32'){const fd=fs.openSync(dir,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
  return ids;
}


// Prior admission is an uncertainty fence for the same operation. A terminal
// process observation alone does not establish that an interrupted write is
// safe to repeat. Unrelated day/type/ref scopes remain independently usable.
export function findInterruptedOpsJob(dataRoot,type,dayKey,ref=null,excludeIds=[]){
  const dir=path.join(dataRoot,'.snapshot-sync','ops-journal');
  let names;
  try{names=fs.readdirSync(dir).sort();}catch(e){if(e.code==='ENOENT')return null;throw e;}
  const excluded=new Set(excludeIds);
  const candidates=[];
  for(const name of names){
    if(!/^[a-f0-9]{64}\.json$/.test(name))continue;
    const file=path.join(dir,name);
    const st=fs.lstatSync(file);
    if(!st.isFile()||st.nlink!==1)throw Error('ops_admission_inventory_unverified');
    const record=JSON.parse(fs.readFileSync(file,'utf8'));
    const job=validateOpsRecord(record,record.job?.id);
    if(opsRecordPath(dataRoot,job.id)!==file)throw Error('ops_admission_inventory_unverified');
    if(excluded.has(job.id)||job.type!==type||job.dayKey!==dayKey||job.ref!==ref||
       !['queued','running'].includes(job.status))continue;
    const observed=readDurableOpsJob(dataRoot,job.id);
    if(!observed?.recovery)candidates.push(observed);
  }
  candidates.sort((a,b)=>a.startedAt.localeCompare(b.startedAt)||a.id.localeCompare(b.id));
  return candidates[0]??null;
}


// Non-snapshot write admission evidence. The existing exclusive marker
// remains the authority; the receipt is not a permission to clear it.
// Capture exact prior bytes/absence and intended bytes before any mutation.
export async function recordAuxiliaryPublicationAdmission(dataRoot,ticket,{repo,ref,day,mode,inputs,priorFiles,backupName=null}){
  if(!['settlement','plan-c-shadow'].includes(mode)||!claimToken(ticket?.token)||
     ticket.mode!==mode||ticket.day!==day||!/^[a-f0-9]{40}$/.test(ref)||
     typeof repo!=='string'||!repo||!inputs||typeof inputs!=='object'||
     !Array.isArray(priorFiles)||new Set(priorFiles).size!==priorFiles.length)
    throw Error('auxiliary_admission_invalid');
  const marker=JSON.parse(await fsp.readFile(publicationGuardFile(dataRoot),'utf8'));
  if(marker.token!==ticket.token||marker.ref!==ref||marker.mode!==mode||marker.day!==day)
    throw Error('auxiliary_admission_marker_unbound');
  const hash=b=>createHash('sha256').update(b).digest('hex');
  const intended=Object.entries(inputs).sort(([a],[b])=>a.localeCompare(b)).map(([name,bytes])=>{
    if(!Buffer.isBuffer(bytes))throw Error('auxiliary_admission_input_invalid');
    return {name,bytes:bytes.length,sha256:hash(bytes)};
  });
  const prior=[];
  for(const name of [...priorFiles].sort()){
    if(typeof name!=='string'||!name||name.includes('\\')||name.split('/').some(x=>!x||x==='.'||x==='..'))
      throw Error('auxiliary_admission_path_invalid');
    // Reject links in every ancestor, not just the leaf.
    let target=dataRoot,missing=false;
    const parts=name.split('/');
    for(let n=0;n<parts.length;n++){
      target=path.join(target,parts[n]);
      let st;
      try{st=await fsp.lstat(target);}catch(e){if(e.code==='ENOENT'){missing=true;break;}throw e;}
      if(n<parts.length-1?!st.isDirectory():!st.isFile()||st.nlink!==1)
        throw Error('auxiliary_admission_nonregular');
    }
    if(missing){prior.push({name,present:false});continue;}
    const bytes=await fsp.readFile(target);
    prior.push({name,present:true,bytes:bytes.length,sha256:hash(bytes)});
  }
  if(backupName!==null&&(mode!=='plan-c-shadow'||!validAuxiliaryBackupName(backupName,day,ticket.token)))throw Error('auxiliary_admission_backup_invalid');
  const receipt={schema:'aiml.auxiliary-publication-admission.v1',token:ticket.token,mode,repo,ref,day,intended,prior,...(backupName===null?{}:{backupName})};
  const dir=path.join(dataRoot,'.snapshot-sync','auxiliary-admissions');
  await fsp.mkdir(dir,{recursive:true});
  const target=path.join(dir,ticket.token+'.json'),temp=target+'.'+randomUUID()+'.tmp';
  try{
    const h=await fsp.open(temp,'wx',0o600);
    try{await h.writeFile(JSON.stringify(receipt)+'\n');await h.sync();}finally{await h.close();}
    await fsp.link(temp,target);
    await fsp.unlink(temp);
    if(process.platform!=='win32'){const d=await fsp.open(dir,'r');try{await d.sync();}finally{await d.close();}}
    const actual=JSON.parse(await fsp.readFile(target,'utf8'));
    if(JSON.stringify(actual)!==JSON.stringify(receipt))throw Error('auxiliary_admission_readback_failed');
    return receipt;
  }finally{await fsp.rm(temp,{force:true});}
}


// Readback of an existing admission, with an exact expected inventory.
// A missing, malformed or differently bound receipt cannot authorize recovery.
function validAuxiliaryBackupName(name,day,token){
  return typeof name==='string'&&claimToken(token)&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&name==='.backup-'+day+'-'+token;
}
export async function readAuxiliaryPublicationAdmission(dataRoot,proof,{repo,ref,day,mode,inputs,priorFiles}){
  if(!claimToken(proof?.token)||proof.ref!==ref||proof.day!==day||proof.mode!==mode)
    throw Error('auxiliary_recovery_marker_unbound');
  const file=path.join(dataRoot,'.snapshot-sync','auxiliary-admissions',proof.token+'.json');
  const st=await fsp.lstat(file);
  if(!st.isFile()||st.nlink!==1)throw Error('auxiliary_recovery_receipt_nonregular');
  const receipt=JSON.parse(await fsp.readFile(file,'utf8'));
  const hash=b=>createHash('sha256').update(b).digest('hex');
  const intended=Object.entries(inputs).sort(([a],[b])=>a.localeCompare(b)).map(([name,bytes])=>({name,bytes:bytes.length,sha256:hash(bytes)}));
  if(receipt.schema!=='aiml.auxiliary-publication-admission.v1'||receipt.token!==proof.token||
     receipt.repo!==repo||receipt.ref!==ref||receipt.day!==day||receipt.mode!==mode||
     JSON.stringify(receipt.intended)!==JSON.stringify(intended)||!Array.isArray(receipt.prior)||
     JSON.stringify(receipt.prior.map(x=>x.name))!==JSON.stringify([...priorFiles].sort()))
    throw Error('auxiliary_recovery_receipt_unbound');
  if(receipt.backupName!==undefined&&(mode!=='plan-c-shadow'||!validAuxiliaryBackupName(receipt.backupName,day,proof.token)))throw Error('auxiliary_recovery_backup_invalid');
  for(const row of receipt.prior){
    if(row.present===false){
      if(Object.keys(row).sort().join(',')!=='name,present')throw Error('auxiliary_recovery_prior_invalid');
    }else if(row.present!==true||!Number.isSafeInteger(row.bytes)||row.bytes<0||
      !/^[a-f0-9]{64}$/.test(row.sha256||''))throw Error('auxiliary_recovery_prior_invalid');
  }
  return receipt;
}


export async function claimCompletedSettlementPublication(dataRoot,proof,input,verifyCompleted){
  if(proof?.state!=='GONE'||proof.mode!=='settlement'||typeof verifyCompleted!=='function')
    throw Error('settlement_completion_claim_denied');
  await readAuxiliaryPublicationAdmission(dataRoot,proof,input);
  const completed=await verifyCompleted();
  if(!completed||completed.settlementRef!==proof.ref||! /^[a-f0-9]{32}$/.test(completed.generation||''))
    throw Error('settlement_completion_readback_hold');
  const ticket=await claimInterruptedPublication(dataRoot,proof,'settlement');
  return {ticket,completed};
}


// Partial settlement recovery requires an exact prior-state and intended
// state proof. No public endpoint grants this internal successor claim.
export async function claimPartialSettlementPublication(dataRoot,proof,input,inspect){
  if(proof?.state!=='GONE'||proof.mode!=='settlement'||typeof inspect!=='function')
    throw Error('settlement_partial_claim_denied');
  const receipt=await readAuxiliaryPublicationAdmission(dataRoot,proof,input);
  const plan=await inspect(receipt);
  if(!plan||plan.admitted!==true)throw Error('settlement_partial_readback_hold');
  const ticket=await claimInterruptedPublication(dataRoot,proof,'settlement');
  return {ticket,receipt,plan};
}


// Plan C completion/continuation uses the same exclusive successor chain.
export async function claimInterruptedPlanC(dataRoot,proof,input,inspect){
  if(proof?.state!=='GONE'||proof.mode!=='plan-c-shadow'||typeof inspect!=='function')
    throw Error('plan_c_recovery_claim_denied');
  const receipt=await readAuxiliaryPublicationAdmission(dataRoot,proof,input);
  const plan=await inspect(receipt);
  if(!plan||plan.admitted!==true)throw Error('plan_c_recovery_readback_hold');
  const ticket=await claimInterruptedPublication(dataRoot,proof,'plan-c-shadow');
  return {ticket,receipt,plan};
}
