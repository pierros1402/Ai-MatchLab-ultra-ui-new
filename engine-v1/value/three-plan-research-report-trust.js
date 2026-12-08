import fs from 'node:fs';
import path from 'node:path';
import {createPublicKey} from 'node:crypto';
import {digest} from './unified-shadow.js';

const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
/** Separate operator trust anchor, not a self-issued receipt or proof of
 * independent custody. Only admits the configured public key and scope. */
export function verifyThreePlanResearchTrustAdmission(config,env=process.env){
 const file=env.AIML_THREE_PLAN_TRUST_ADMISSION_FILE,sha=env.AIML_THREE_PLAN_TRUST_ADMISSION_SHA256;
 if(typeof file!=='string'||!path.isAbsolute(file)||!hash(sha))throw Error('abc_trust_admission_required');
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.isSymbolicLink()||st.size>65536)throw Error('abc_trust_admission_file_invalid');
 const bytes=fs.readFileSync(file);
 if(bytes.length>65536||digest(bytes)!==sha)throw Error('abc_trust_admission_pin_mismatch');
 const a=JSON.parse(bytes.toString('utf8')),authority=config?.authority;
 const keys=['schema','repository','authorityId','keyId','publicKeySha256','purpose','custodyEvidenceSha256'];
 if(!a||Object.keys(a).sort().join('|')!==keys.sort().join('|')||a.schema!=='ai-matchlab.three-plan-trust-admission.v1'||a.purpose!=='RESEARCH_RECEIPT_VERIFICATION'||!hash(a.custodyEvidenceSha256)||!hash(a.publicKeySha256)||typeof a.authorityId!=='string'||!a.authorityId||typeof a.keyId!=='string'||!a.keyId||a.repository!==config?.expectedRepository||a.authorityId!==authority?.authorityId||a.keyId!==authority?.keyId||a.publicKeySha256!==authority?.expectedKeySha256)throw Error('abc_trust_admission_binding_mismatch');
 const key=createPublicKey(authority.publicKeyPem);
 if(key.asymmetricKeyType!=='ed25519'||digest(key.export({type:'spki',format:'der'}))!==a.publicKeySha256)throw Error('abc_trust_admission_key_mismatch');
 const configFile=env.AIML_THREE_PLAN_RESEARCH_CONFIG_FILE;
 if(typeof configFile==='string'&&fs.realpathSync(configFile)===fs.realpathSync(file))throw Error('abc_trust_admission_not_separate');
 return {status:'OPERATOR_PIN_MATCHED',admissionSha256:sha,authorityKeySha256:a.publicKeySha256,custodyEvidenceSha256:a.custodyEvidenceSha256,independentTrustedTimestamp:false,publicationAuthorized:false};
}
