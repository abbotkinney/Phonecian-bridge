export interface Env {
  DB: D1Database;
  PHONECIAN_ADMIN_TOKEN: string;
  ALLOWED_ORIGIN?: string;
}
type Heartbeat = {
  node_id:string; role:string; hostname:string; version:string; commit:string;
  uptime_seconds:number; load1:number; memory_used_percent:number;
};
const ID=/^[a-zA-Z0-9._-]{1,64}$/;
const FRESH=600, MAX_BODY=8192, MAX_NODES=256;
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer"}});
const err=(message:string,status:number)=>json({error:message},status);
function cors(req:Request,env:Env):Headers {
  const h=new Headers({"access-control-allow-methods":"GET,POST,PUT,DELETE,OPTIONS","access-control-allow-headers":"Authorization,Content-Type","vary":"Origin"});
  const origin=req.headers.get("Origin");
  if(origin && env.ALLOWED_ORIGIN && origin===env.ALLOWED_ORIGIN) h.set("access-control-allow-origin",origin);
  return h;
}
function withCors(res:Response,h:Headers):Response { const out=new Response(res.body,{status:res.status,statusText:res.statusText,headers:res.headers}); h.forEach((v,k)=>out.headers.set(k,v)); return out; }
function bearer(req:Request):string { const v=req.headers.get("Authorization")||""; return v.startsWith("Bearer ")?v.slice(7):""; }
function equal(a:string,b:string):boolean { const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b); let d=x.length^y.length; for(let i=0;i<Math.max(x.length,y.length);i++) d|=(x[i]||0)^(y[i]||0); return d===0; }
async function sha(s:string):Promise<string>{const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");}
function randomToken():string {const b=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
async function body(req:Request):Promise<any|null>{const declared=Number(req.headers.get("content-length")||0);if(declared>MAX_BODY)return null;const reader=req.body?.getReader();if(!reader)return null;const chunks:Uint8Array[]=[];let total=0;try{while(true){const part=await reader.read();if(part.done)break;total+=part.value.byteLength;if(total>MAX_BODY){await reader.cancel();return null}chunks.push(part.value)}}catch{return null}const all=new Uint8Array(total);let offset=0;for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.length}try{return JSON.parse(new TextDecoder().decode(all))}catch{return null}}
function valid(h:any):h is Heartbeat{return !!h&&ID.test(h.node_id)&&typeof h.role==="string"&&h.role.length>0&&h.role.length<=64&&typeof h.hostname==="string"&&h.hostname.length>0&&h.hostname.length<=128&&typeof h.version==="string"&&h.version.length>0&&h.version.length<=64&&typeof h.commit==="string"&&h.commit.length<=64&&Number.isSafeInteger(h.uptime_seconds)&&h.uptime_seconds>=0&&Number.isFinite(h.load1)&&h.load1>=0&&h.load1<=100000&&Number.isFinite(h.memory_used_percent)&&h.memory_used_percent>=0&&h.memory_used_percent<=100}
async function admin(req:Request,env:Env):Promise<boolean>{return equal(bearer(req),env.PHONECIAN_ADMIN_TOKEN)}
async function snapshot(env:Env){const {results=[]}=await env.DB.prepare("SELECT node_id,role,hostname,version,commit_hash AS commit,uptime_seconds,load1,memory_used_percent,received_at,transport_peer FROM nodes ORDER BY node_id").all<any>();const now=Date.now();const nodes=results.map(n=>{const neverSeen=n.transport_peer==="not-yet-observed";const age=neverSeen?null:Math.floor((now-Date.parse(n.received_at))/1000);return {...n,age_seconds:age,status:neverSeen?"unknown":age!==null&&age>=0&&age<=FRESH?"fresh":"stale",trust:neverSeen?"enrolled_only; no heartbeat received":"authenticated_node; source_ip_observed_at_cloudflare_edge"};});return {schema_version:1,generated_at:new Date(now).toISOString(),freshness_seconds:FRESH,nodes,node_count:nodes.length};}
export default {async fetch(req:Request,env:Env):Promise<Response>{
 const url=new URL(req.url),path=url.pathname,method=req.method;
 if(method==="OPTIONS")return withCors(new Response(null,{status:204}),cors(req,env));
 if(method==="GET"&&path==="/healthz")return withCors(json({status:"ok",service:"phonecian-network-status",storage:"cloudflare-d1"}),cors(req,env));
 if(method==="POST"&&path==="/v1/heartbeat"){
  const h=await body(req);if(!valid(h))return withCors(err("invalid heartbeat",400),cors(req,env));
  const token=bearer(req);if(token.length<32)return withCors(err("unauthorized node",401),cors(req,env));
  const tokenHash=await sha(token);
  const found=await env.DB.prepare("SELECT node_id FROM node_tokens WHERE node_id=? AND token_hash=? AND revoked_at IS NULL").bind(h.node_id,tokenHash).first();
  if(!found)return withCors(err("unauthorized node",401),cors(req,env));
  const now=new Date().toISOString(),peer=req.headers.get("CF-Connecting-IP")||"not-provided";
  await env.DB.prepare("UPDATE nodes SET role=?,hostname=?,version=?,commit_hash=?,uptime_seconds=?,load1=?,memory_used_percent=?,received_at=?,transport_peer=? WHERE node_id=?").bind(h.role,h.hostname,h.version,h.commit,h.uptime_seconds,h.load1,h.memory_used_percent,now,peer,h.node_id).run();
  return withCors(json({accepted:true,node_id:h.node_id,received_at:now},202),cors(req,env));
 }
 if((method==="GET"&&path==="/v1/nodes")||(method==="GET"&&path==="/v1/snapshot")){
  if(!await admin(req,env))return withCors(err("admin authentication required",401),cors(req,env));
  return withCors(json(await snapshot(env)),cors(req,env));
 }
 if(method==="POST"&&path==="/v1/admin/enroll"){
  if(!await admin(req,env))return withCors(err("admin authentication required",401),cors(req,env));
  const b=await body(req),id=b?.node_id;
  if(typeof id!=="string"||!ID.test(id))return withCors(err("valid node_id required",400),cors(req,env));
  const count=await env.DB.prepare("SELECT COUNT(*) AS n FROM nodes").first<{n:number}>();const exists=await env.DB.prepare("SELECT node_id FROM nodes WHERE node_id=?").bind(id).first();
  if(!exists&&(count?.n||0)>=MAX_NODES)return withCors(err("node registry is full",503),cors(req,env));
  const token=randomToken(),hash=await sha(token),now=new Date().toISOString();
  await env.DB.batch([
   env.DB.prepare("INSERT INTO nodes(node_id,role,hostname,version,commit_hash,uptime_seconds,load1,memory_used_percent,received_at,transport_peer) VALUES(?, 'unseen','unseen','unseen','',0,0,0,?,'not-yet-observed') ON CONFLICT(node_id) DO NOTHING").bind(id,now),
   env.DB.prepare("INSERT INTO node_tokens(node_id,token_hash,created_at,revoked_at) VALUES(?,?,?,NULL) ON CONFLICT(node_id) DO UPDATE SET token_hash=excluded.token_hash,created_at=excluded.created_at,revoked_at=NULL").bind(id,hash,now)
  ]);
  return withCors(json({node_id:id,token,warning:"Copy this token now. It will not be shown again."},201),cors(req,env));
 }
 if(method==="DELETE"&&path.startsWith("/v1/admin/nodes/")&&path.endsWith("/token")){
  if(!await admin(req,env))return withCors(err("admin authentication required",401),cors(req,env));
  const id=decodeURIComponent(path.slice("/v1/admin/nodes/".length,-"/token".length));if(!ID.test(id))return withCors(err("invalid node_id",400),cors(req,env));
  const r=await env.DB.prepare("UPDATE node_tokens SET revoked_at=? WHERE node_id=? AND revoked_at IS NULL").bind(new Date().toISOString(),id).run();
  return withCors(json({revoked:(r.meta.changes||0)>0,node_id:id}),cors(req,env));
 }

 if(path==="/v1/admin/supervisor/policy"&&(method==="GET"||method==="PUT")){
  if(!await admin(req,env))return withCors(err("admin authentication required",401),cors(req,env));
  if(method==="GET"){
   const policy=await env.DB.prepare("SELECT max_workers,max_cpu_millicores,max_memory_mb,max_runtime_seconds_per_day,enabled,updated_at FROM supervisor_policy WHERE id=1").first();
   const {results=[]}=await env.DB.prepare("SELECT worker_id,enabled,cpu_millicores,memory_mb,max_runtime_seconds_per_day,capabilities_json,updated_at FROM worker_grants ORDER BY worker_id").all();
   return withCors(json({policy,workers:results,execution_enabled:false,notice:"Supervisor v1 records resource grants only. It does not dispatch or execute jobs."}),cors(req,env));
  }
  const b=await body(req);
  if(!b||!Number.isSafeInteger(b.max_workers)||b.max_workers<0||b.max_workers>3||!Number.isSafeInteger(b.max_cpu_millicores)||b.max_cpu_millicores<0||b.max_cpu_millicores>250||!Number.isSafeInteger(b.max_memory_mb)||b.max_memory_mb<0||b.max_memory_mb>256||!Number.isSafeInteger(b.max_runtime_seconds_per_day)||b.max_runtime_seconds_per_day<0||b.max_runtime_seconds_per_day>900||typeof b.enabled!=="boolean")return withCors(err("policy exceeds hard limits or has invalid fields",400),cors(req,env));
  const used=await env.DB.prepare("SELECT COUNT(*) AS workers,COALESCE(SUM(cpu_millicores),0) AS cpu,COALESCE(SUM(memory_mb),0) AS memory,COALESCE(SUM(max_runtime_seconds_per_day),0) AS runtime FROM worker_grants WHERE enabled=1").first<any>();
  if((used?.workers||0)>b.max_workers||(used?.cpu||0)>b.max_cpu_millicores||(used?.memory||0)>b.max_memory_mb||(used?.runtime||0)>b.max_runtime_seconds_per_day)return withCors(err("new policy would undercut existing active grants; revoke or reduce grants first",409),cors(req,env));
  const now=new Date().toISOString();
  await env.DB.prepare("UPDATE supervisor_policy SET max_workers=?,max_cpu_millicores=?,max_memory_mb=?,max_runtime_seconds_per_day=?,enabled=?,updated_at=? WHERE id=1").bind(b.max_workers,b.max_cpu_millicores,b.max_memory_mb,b.max_runtime_seconds_per_day,b.enabled?1:0,now).run();
  return withCors(json({updated:true,policy:{...b,updated_at:now},execution_enabled:false}),cors(req,env));
 }
 if(path.startsWith("/v1/admin/supervisor/workers/")&&(method==="PUT"||method==="DELETE")){
  if(!await admin(req,env))return withCors(err("admin authentication required",401),cors(req,env));
  const id=decodeURIComponent(path.slice("/v1/admin/supervisor/workers/".length));
  if(!ID.test(id))return withCors(err("invalid worker_id",400),cors(req,env));
  if(method==="DELETE"){
   const result=await env.DB.prepare("DELETE FROM worker_grants WHERE worker_id=?").bind(id).run();
   return withCors(json({removed:(result.meta.changes||0)>0,worker_id:id,execution_enabled:false}),cors(req,env));
  }
  const enrolled=await env.DB.prepare("SELECT node_id FROM nodes WHERE node_id=?").bind(id).first();
  if(!enrolled)return withCors(err("worker must be enrolled as a node before it can receive a grant",404),cors(req,env));
  const b=await body(req),caps=b?.capabilities;
  if(!b||typeof b.enabled!=="boolean"||!Number.isSafeInteger(b.cpu_millicores)||b.cpu_millicores<0||b.cpu_millicores>250||!Number.isSafeInteger(b.memory_mb)||b.memory_mb<0||b.memory_mb>256||!Number.isSafeInteger(b.max_runtime_seconds_per_day)||b.max_runtime_seconds_per_day<0||b.max_runtime_seconds_per_day>900||!Array.isArray(caps)||caps.length>4||caps.some((x:any)=>!["telemetry.read","artifact.read","health.report"].includes(x)))return withCors(err("invalid grant; only read/report capabilities and bounded resource values are allowed",400),cors(req,env));
  const policy=await env.DB.prepare("SELECT max_workers,max_cpu_millicores,max_memory_mb,max_runtime_seconds_per_day,enabled FROM supervisor_policy WHERE id=1").first<any>();
  if(!policy||!policy.enabled)return withCors(err("supervisor policy is disabled",409),cors(req,env));
  const existing=await env.DB.prepare("SELECT worker_id FROM worker_grants WHERE worker_id=?").bind(id).first();
  const totals=await env.DB.prepare("SELECT COUNT(*) AS workers,COALESCE(SUM(cpu_millicores),0) AS cpu,COALESCE(SUM(memory_mb),0) AS memory,COALESCE(SUM(max_runtime_seconds_per_day),0) AS runtime FROM worker_grants WHERE enabled=1 AND worker_id<>?").bind(id).first<any>();
  const workers=(totals?.workers||0)+(existing&&b.enabled?1:b.enabled?1:0);
  if(workers>policy.max_workers||(totals?.cpu||0)+(b.enabled?b.cpu_millicores:0)>policy.max_cpu_millicores||(totals?.memory||0)+(b.enabled?b.memory_mb:0)>policy.max_memory_mb||(totals?.runtime||0)+(b.enabled?b.max_runtime_seconds_per_day:0)>policy.max_runtime_seconds_per_day)return withCors(err("grant exceeds remaining supervisor budget",409),cors(req,env));
  const now=new Date().toISOString();
  await env.DB.prepare("INSERT INTO worker_grants(worker_id,enabled,cpu_millicores,memory_mb,max_runtime_seconds_per_day,capabilities_json,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET enabled=excluded.enabled,cpu_millicores=excluded.cpu_millicores,memory_mb=excluded.memory_mb,max_runtime_seconds_per_day=excluded.max_runtime_seconds_per_day,capabilities_json=excluded.capabilities_json,updated_at=excluded.updated_at").bind(id,b.enabled?1:0,b.cpu_millicores,b.memory_mb,b.max_runtime_seconds_per_day,JSON.stringify(caps),now).run();
  return withCors(json({granted:true,worker_id:id,enabled:b.enabled,cpu_millicores:b.cpu_millicores,memory_mb:b.memory_mb,max_runtime_seconds_per_day:b.max_runtime_seconds_per_day,capabilities:caps,execution_enabled:false,updated_at:now}),cors(req,env));
 }
 return withCors(err("not found",404),cors(req,env));
}};
