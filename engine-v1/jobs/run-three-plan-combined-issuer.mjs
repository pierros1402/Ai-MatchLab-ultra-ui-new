import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createThreePlanCombinedBackend} from '../value/three-plan-research-report-combined-backend.js';
import {createThreePlanCombinedIssuerService} from '../value/three-plan-research-report-combined-issuer-service.js';
import {createThreePlanIssuerHttpServer} from '../value/three-plan-research-report-combined-issuer-http.js';
import {loadThreePlanCombinedTrust} from '../value/three-plan-research-report-combined-trust.js';
export async function startThreePlanCombinedIssuer({env=process.env}={}){
 if(env.AIML_THREE_PLAN_COMBINED_ISSUER_SERVER_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 const expectedRepository='pierros1402/Ai-MatchLab-ultra-ui-new';
 const repoRoot=env.AIML_THREE_PLAN_COMBINED_ISSUER_REPO_ROOT,root=env.AIML_THREE_PLAN_COMBINED_STORE_ROOT,checkpointRoot=env.AIML_THREE_PLAN_COMBINED_ISSUER_CHECKPOINT_ROOT;
 const paths=[repoRoot,root,checkpointRoot];
 for(const p of paths)if(typeof p!=='string'||!path.isAbsolute(p)||fs.realpathSync(p)!==p||!fs.statSync(p).isDirectory())throw Error('abc_issuer_start_path');
 const within=(a,b)=>{const r=path.relative(a,b);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};
 for(let a=0;a<paths.length;a++)for(let b=a+1;b<paths.length;b++)if(within(paths[a],paths[b])||within(paths[b],paths[a]))throw Error('abc_issuer_start_overlap');
 if(env.AIML_THREE_PLAN_COMBINED_STORE_ENABLED!=='1')throw Error('abc_issuer_start_store');
 loadThreePlanCombinedTrust({expectedRepository,env});
 const backend=createThreePlanCombinedBackend({env});
 if(!backend)throw Error('abc_issuer_start_backend');
 const port=Number(env.AIML_THREE_PLAN_COMBINED_ISSUER_PORT||'');
 if(!Number.isInteger(port)||port<1024||port>65535)throw Error('abc_issuer_start_port');
 const service=createThreePlanCombinedIssuerService({repoRoot,root,checkpointRoot,expectedRepository,env,...backend});
 const http=createThreePlanIssuerHttpServer({service,env});
 const address=await http.listen(port);
 return {status:'LISTENING_LOOPBACK',address,server:http.server,publicationAuthorized:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const result=await startThreePlanCombinedIssuer();
  console.log(JSON.stringify({status:result.status,address:result.address,publicationAuthorized:false}));
  if(result.server)for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>result.server.close());
 }catch{console.error('Three-plan issuer startup HOLD');process.exitCode=1;}
}
