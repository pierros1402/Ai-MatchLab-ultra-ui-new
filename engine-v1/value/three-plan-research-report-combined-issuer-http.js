import {createServer} from 'node:http';
import {timingSafeEqual,createHash} from 'node:crypto';
const hash=v=>createHash('sha256').update(v).digest();
// Loopback listener only. An independently configured TLS reverse proxy is
// required for remote access. No public plaintext listener is permitted.
export function createThreePlanIssuerHttpServer({service,env=process.env}={}){
 if(env.AIML_THREE_PLAN_COMBINED_ISSUER_SERVER_ENABLED!=='1')throw Error('abc_issuer_http_disabled');
 const token=env.AIML_THREE_PLAN_COMBINED_ISSUER_TOKEN;
 if(typeof token!=='string'||! /^[A-Za-z0-9_-]{43,128}$/.test(token)||typeof service!=='function')throw Error('abc_issuer_http_config');
 const expected=hash('Bearer '+token);
 const server=createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:8192},async(req,res)=>{
  const reply=(status,body)=>{
   res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Connection':'close'});
   res.end(JSON.stringify(body));
  };
  const hold=status=>reply(status,{status:'HOLD',publicationAuthorized:false});
  try{
   if(req.socket.remoteAddress!=='127.0.0.1')return hold(403);
   if(req.url!=='/proofs')return hold(404);
   if(req.method!=='POST')return hold(405);
   const auth=req.headers.authorization;
   if(typeof auth!=='string'||!timingSafeEqual(hash(auth),expected))return hold(401);
   if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')||req.headers['content-encoding'])return hold(415);
   const declared=req.headers['content-length'];
   if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>2*1024*1024))return hold(413);
   let size=0;const chunks=[];
   for await(const chunk of req){size+=chunk.length;if(size>2*1024*1024){hold(413);return;}chunks.push(chunk);}
   const result=await service(Buffer.concat(chunks));
   if(![200,409,429,503].includes(result?.status)||!result.body)throw Error('abc_issuer_http_result');
   reply(result.status,result.body);
  }catch{if(!res.headersSent)hold(409);else res.destroy();}
 });
 server.maxConnections=8;
 return {server,listen:(port=0)=>new Promise((resolve,reject)=>{
  server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.removeListener('error',reject);resolve(server.address());});
 })};
}
