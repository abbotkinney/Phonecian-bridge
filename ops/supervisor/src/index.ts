import { consumeExecutionGrant, executionGrantStatus, issueExecutionGrant, publicExecutionKey } from "./execution_grants";

export interface Env {
  DB: D1Database;
  PHONECIAN_SUPERVISOR_ADMIN_TOKEN: string;
  PHONECIAN_SUPERVISOR_ED25519_PKCS8?: string;
  PHONECIAN_SUPERVISOR_ED25519_PUBLIC_KEY?: string;
  PHONECIAN_SUPERVISOR_ED25519_KEY_ID?: string;
  ALLOWED_ORIGIN?: string;
}
const ID=/^[a-zA-Z0-9._-]{1,64}$/;
const SCOPE=/^(db:(read|write)|compute:run|storage:(read|write)|network:send|telemetry:read|artifact:read|health:report)$/;
const json=(v:unknown,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
const error=(m:string,s:number)=>json({error:m},s);
const bearer=(r:Request)=>{const h=r.headers.get("Authorization")||"";return h.startsWith("Bearer ")?h.slice(7):""};
function equal(a:string,b:string){const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b);let d=x.length^y.length;for(let i=0;i<Math.max(x.length,y.length);i++)d|=(x[i]||0)^(y[i]||0);return d===0}
async function hash(v:string){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
function token(){const b=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"")}
async function body(r:Request){const rd=r.body?.getReader();if(!rd)return null;let size=0;const chunks:Uint8Array[]=[];while(true){const p=await rd.read();if(p.done)break;size+=p.value.length;if(size>8192){await rd.cancel();return null}chunks.push(p.value)}const all=new Uint8Array(size);let o=0;for(const c of chunks){all.set(c,o);o+=c.length}try{return JSON.parse(new TextDecoder().decode(all))}catch{return null}}
function cors(r:Request,e:Env){const h=new Headers({"access-control-allow-methods":"GET,POST,PUT,DELETE,OPTIONS","access-control-allow-headers":"Authorization,Content-Type","vary":"Origin"});const origin=r.headers.get("Origin");if(origin&&e.ALLOWED_ORIGIN&&origin===e.ALLOWED_ORIGIN)h.set("access-control-allow-origin",origin);return h}
function out(r:Request,e:Env,v:Response){const h=cors(r,e);const n=new Response(v.body,{status:v.status,headers:v.headers});h.forEach((x,k)=>n.headers.set(k,x));return n}
async function isAdmin(r:Request,e:Env){const secret=e.PHONECIAN_SUPERVISOR_ADMIN_TOKEN||"";return secret.length>=32&&equal(bearer(r),secret)}
async function worker(r:Request,e:Env){const t=bearer(r);if(t.length<32)return null;return e.DB.prepare("SELECT worker_id,project_id FROM supervisor_workers WHERE token_hash=? AND enabled=1").bind(await hash(t)).first<{worker_id:string,project_id:string}>()}
async function audit(e:Env,actor:string,action:string,target:string,detail:unknown){await e.DB.prepare("INSERT INTO supervisor_audit(audit_id,actor,action,target,detail,created_at) VALUES(?,?,?,?,?,?)").bind(crypto.randomUUID(),actor,action,target,JSON.stringify(detail),new Date().toISOString()).run()}
async function adminRoute(r:Request,e:Env,p:string,m:string){
 if(!await isAdmin(r,e))return error("supervisor admin authorization required",401);
 if(m==="GET"&&p==="/v1/supervisor/execution-policy"){
  const policy=await e.DB.prepare("SELECT * FROM supervisor_execution_policy WHERE singleton=1").first();
  return json({policy,signing_key_configured:!!(e.PHONECIAN_SUPERVISOR_ED25519_PKCS8&&e.PHONECIAN_SUPERVISOR_ED25519_PUBLIC_KEY&&e.PHONECIAN_SUPERVISOR_ED25519_KEY_ID),execution_enabled:(policy as any)?.enabled===1});
 }
 if(m==="PUT"&&p==="/v1/supervisor/execution-policy"){
  const b=await body(r);
  if(!b||typeof b.enabled!=="boolean"||!Number.isInteger(b.max_ttl_seconds)||b.max_ttl_seconds<5||b.max_ttl_seconds>300)return error("execution policy requires enabled and max_ttl_seconds between 5 and 300",400);
  if(b.enabled&&!(e.PHONECIAN_SUPERVISOR_ED25519_PKCS8&&e.PHONECIAN_SUPERVISOR_ED25519_PUBLIC_KEY&&e.PHONECIAN_SUPERVISOR_ED25519_KEY_ID))return error("configure Ed25519 signing secrets before enabling execution grants",409);
  await e.DB.prepare("UPDATE supervisor_execution_policy SET enabled=?,max_ttl_seconds=?,updated_at=? WHERE singleton=1").bind(b.enabled?1:0,b.max_ttl_seconds,new Date().toISOString()).run();
  await audit(e,"admin","execution_policy.update","global",b);
  return json({updated:true,enabled:b.enabled,max_ttl_seconds:b.max_ttl_seconds});
 }
 if(m==="POST"&&p==="/v1/supervisor/execution-profiles"){
  const b=await body(r);
  const OP=/^[A-Za-z0-9._:-]{1,96}$/;
  if(!ID.test(b?.worker_id||"")||!ID.test(b?.resource_id||"")||!OP.test(b?.operation||"")||!ID.test(b?.adapter_id||"")||!ID.test(b?.adapter_version||"")||(b?.risk_ceiling??"low")!=="low")return error("invalid execution profile; v0.1 only permits explicit low-risk profiles",400);
  const workerRow=await e.DB.prepare("SELECT worker_id FROM supervisor_workers WHERE worker_id=? AND enabled=1").bind(b.worker_id).first();
  const resourceRow=await e.DB.prepare("SELECT resource_id FROM supervisor_resources WHERE resource_id=? AND enabled=1").bind(b.resource_id).first();
  if(!workerRow||!resourceRow)return error("enabled worker and resource must exist",404);
  await e.DB.prepare("INSERT INTO supervisor_execution_profiles(worker_id,resource_id,operation,adapter_id,adapter_version,risk_ceiling,enabled,updated_at) VALUES(?,?,?,?,?,'low',1,?) ON CONFLICT(worker_id,resource_id,operation) DO UPDATE SET adapter_id=excluded.adapter_id,adapter_version=excluded.adapter_version,risk_ceiling='low',enabled=1,updated_at=excluded.updated_at")
   .bind(b.worker_id,b.resource_id,b.operation,b.adapter_id,b.adapter_version,new Date().toISOString()).run();
  await audit(e,"admin","execution_profile.register",b.worker_id,b);
  return json({registered:true,...b,risk_ceiling:"low"},201);
 }
 const profileRevoke=p.match(/^\/v1\/supervisor\/execution-profiles\/([\w.-]+)\/([\w.-]+)\/([A-Za-z0-9._:-]+)$/);
 if(m==="DELETE"&&profileRevoke){
  const [workerId,resourceId,operation]=profileRevoke.slice(1);
  await e.DB.batch([
   e.DB.prepare("UPDATE supervisor_execution_profiles SET enabled=0,updated_at=? WHERE worker_id=? AND resource_id=? AND operation=?").bind(new Date().toISOString(),workerId,resourceId,operation),
   e.DB.prepare("UPDATE supervisor_execution_grants SET revoked_at=? WHERE worker_id=? AND resource_id=? AND operation=? AND revoked_at IS NULL").bind(new Date().toISOString(),workerId,resourceId,operation)
  ]);
  await audit(e,"admin","execution_profile.revoke",workerId,{resource_id:resourceId,operation});
  return json({revoked:true,worker_id:workerId,resource_id:resourceId,operation});
 }
 const executionGrantRevoke=p.match(/^\/v1\/supervisor\/execution-grants\/([\w-]+)$/);
 if(m==="DELETE"&&executionGrantRevoke){
  const grantId=executionGrantRevoke[1],now=new Date().toISOString();
  const q=await e.DB.prepare("UPDATE supervisor_execution_grants SET revoked_at=? WHERE grant_id=? AND revoked_at IS NULL").bind(now,grantId).run();
  await audit(e,"admin","execution_grant.revoke",grantId,{});
  return json({revoked:(q.meta.changes||0)>0,grant_id:grantId});
 }
 if(m==="GET"&&p==="/v1/supervisor/policy"){const row=await e.DB.prepare("SELECT * FROM supervisor_policy WHERE singleton=1").first();return json(row)}
 if(m==="PUT"&&p==="/v1/supervisor/policy"){const b=await body(r);const vals=[b?.max_active_workers,b?.max_workers_per_project,b?.daily_energy_budget,b?.per_worker_daily_energy_cap,b?.max_lease_seconds];const limits=[[1,64],[1,16],[1,1000000],[1,100000],[30,3600]];if(vals.some((v,i)=>!Number.isInteger(v)||v<limits[i][0]||v>limits[i][1]))return error("policy values out of bounds",400);const active=await e.DB.prepare("SELECT COUNT(DISTINCT worker_id) AS workers FROM supervisor_leases WHERE status='active' AND expires_at>?").bind(new Date().toISOString()).first<{workers:number}>();if((active?.workers||0)>b.max_active_workers)return error("cannot lower worker cap below current active allocation; release leases first",409);await e.DB.prepare("UPDATE supervisor_policy SET max_active_workers=?,max_workers_per_project=?,daily_energy_budget=?,per_worker_daily_energy_cap=?,max_lease_seconds=?,updated_at=? WHERE singleton=1").bind(...vals,new Date().toISOString()).run();await audit(e,"admin","policy.update","global",b);return json({updated:true,policy:await e.DB.prepare("SELECT * FROM supervisor_policy WHERE singleton=1").first()})}
 if(m==="POST"&&p==="/v1/supervisor/workers"){const b=await body(r);if(!ID.test(b?.worker_id||"")||!ID.test(b?.project_id||""))return error("valid worker_id and project_id required",400);const t=token(),now=new Date().toISOString();await e.DB.prepare("INSERT INTO supervisor_workers(worker_id,project_id,token_hash,enabled,created_at,rotated_at) VALUES(?,?,?,1,?,?) ON CONFLICT(worker_id) DO UPDATE SET project_id=excluded.project_id,token_hash=excluded.token_hash,enabled=1,rotated_at=excluded.rotated_at").bind(b.worker_id,b.project_id,await hash(t),now,now).run();await audit(e,"admin","worker.register_or_rotate",b.worker_id,{project_id:b.project_id});return json({worker_id:b.worker_id,token:t,warning:"Copy this token now. It is shown once."},201)}
 if(m==="POST"&&p==="/v1/supervisor/resources"){const b=await body(r);if(!ID.test(b?.resource_id||"")||!["database","compute","storage","network","other"].includes(b?.kind)||!Number.isInteger(b?.hard_cap_units)||b.hard_cap_units<1||b.hard_cap_units>1000000)return error("invalid resource registration",400);await e.DB.prepare("INSERT INTO supervisor_resources(resource_id,kind,hard_cap_units,enabled,description,updated_at) VALUES(?,?,?,1,?,?) ON CONFLICT(resource_id) DO UPDATE SET kind=excluded.kind,hard_cap_units=excluded.hard_cap_units,enabled=1,description=excluded.description,updated_at=excluded.updated_at").bind(b.resource_id,b.kind,b.hard_cap_units,String(b.description||"").slice(0,200),new Date().toISOString()).run();await audit(e,"admin","resource.register_or_update",b.resource_id,b);return json({registered:true,resource_id:b.resource_id},201)}
 if(m==="POST"&&p==="/v1/supervisor/grants"){const b=await body(r);if(!ID.test(b?.worker_id||"")||!ID.test(b?.resource_id||"")||!SCOPE.test(b?.scope||""))return error("invalid worker, resource, or scope",400);const w=await e.DB.prepare("SELECT worker_id FROM supervisor_workers WHERE worker_id=? AND enabled=1").bind(b.worker_id).first();const q=await e.DB.prepare("SELECT resource_id FROM supervisor_resources WHERE resource_id=? AND enabled=1").bind(b.resource_id).first();if(!w||!q)return error("enabled worker and resource must exist",404);await e.DB.prepare("INSERT INTO supervisor_grants(worker_id,resource_id,scope,enabled,granted_at) VALUES(?,?,?,1,?) ON CONFLICT(worker_id,resource_id,scope) DO UPDATE SET enabled=1,granted_at=excluded.granted_at").bind(b.worker_id,b.resource_id,b.scope,new Date().toISOString()).run();await audit(e,"admin","grant.issue",b.worker_id,b);return json({granted:true,...b},201)}
 if(m==="GET"&&p==="/v1/supervisor/resources")return json(await e.DB.prepare("SELECT * FROM supervisor_resources ORDER BY resource_id").all());if(m==="GET"&&p==="/v1/supervisor/workers")return json(await e.DB.prepare("SELECT worker_id,project_id,enabled,created_at,rotated_at FROM supervisor_workers ORDER BY worker_id").all());if(m==="GET"&&p==="/v1/supervisor/grants")return json(await e.DB.prepare("SELECT * FROM supervisor_grants ORDER BY worker_id,resource_id,scope").all());if(m==="GET"&&p==="/v1/supervisor/audit")return json(await e.DB.prepare("SELECT * FROM supervisor_audit ORDER BY created_at DESC LIMIT 100").all());if(m==="GET"&&p==="/v1/supervisor/status"){const policy=await e.DB.prepare("SELECT * FROM supervisor_policy WHERE singleton=1").first();const active=await e.DB.prepare("SELECT COUNT(DISTINCT worker_id) AS active_workers,COALESCE(SUM(capacity_units),0) AS active_capacity FROM supervisor_leases WHERE status='active' AND expires_at>?").bind(new Date().toISOString()).first();const energy=await e.DB.prepare("SELECT COALESCE(SUM(energy_units),0) AS used_today FROM supervisor_energy_ledger WHERE energy_day=date('now')").first();const leases=await e.DB.prepare("SELECT lease_id,worker_id,project_id,resource_id,scope,capacity_units,energy_units,expires_at,status FROM supervisor_leases WHERE status='active' AND expires_at>? ORDER BY expires_at").bind(new Date().toISOString()).all();return json({policy,active,energy,leases:leases.results})}
 const disable=p.match(/^\/v1\/supervisor\/workers\/([\w.-]+)\/disable$/);if(m==="POST"&&disable){await e.DB.prepare("UPDATE supervisor_workers SET enabled=0 WHERE worker_id=?").bind(disable[1]).run();await e.DB.prepare("UPDATE supervisor_leases SET status='released',released_at=? WHERE worker_id=? AND status='active'").bind(new Date().toISOString(),disable[1]).run();await audit(e,"admin","worker.disable",disable[1],{});return json({disabled:true,worker_id:disable[1]})}
 const resourceDisable=p.match(/^\/v1\/supervisor\/resources\/([\w.-]+)\/disable$/);if(m==="POST"&&resourceDisable){await e.DB.batch([e.DB.prepare("UPDATE supervisor_resources SET enabled=0,updated_at=? WHERE resource_id=?").bind(new Date().toISOString(),resourceDisable[1]),e.DB.prepare("UPDATE supervisor_leases SET status='released',released_at=? WHERE resource_id=? AND status='active'").bind(new Date().toISOString(),resourceDisable[1])]);await audit(e,"admin","resource.disable",resourceDisable[1],{});return json({disabled:true,resource_id:resourceDisable[1],active_leases_released:true})}const revoke=p.match(/^\/v1\/supervisor\/grants\/([\w.-]+)\/([\w.-]+)\/([\w:-]+)$/);if(m==="DELETE"&&revoke){await e.DB.batch([e.DB.prepare("UPDATE supervisor_grants SET enabled=0 WHERE worker_id=? AND resource_id=? AND scope=?").bind(...revoke.slice(1)),e.DB.prepare("UPDATE supervisor_leases SET status='released',released_at=? WHERE worker_id=? AND resource_id=? AND scope=? AND status='active'").bind(new Date().toISOString(),...revoke.slice(1))]);await audit(e,"admin","grant.revoke",revoke[1],{resource_id:revoke[2],scope:revoke[3]});return json({revoked:true,active_leases_released:true})}

 if(m==="GET"&&p==="/v1/supervisor/resource-policy"){
  const policy=await e.DB.prepare("SELECT * FROM supervisor_resource_policy WHERE singleton=1").first();
  const limits=await e.DB.prepare("SELECT l.worker_id,l.enabled,l.cpu_millicores,l.memory_mb,l.max_runtime_seconds_per_day,b.telemetry_node_id,l.updated_at FROM supervisor_worker_limits l LEFT JOIN supervisor_telemetry_bindings b ON b.worker_id=l.worker_id ORDER BY l.worker_id").all();
  return json({policy,workers:limits.results,execution_enabled:false,notice:"Resource ceilings are lease-admission controls, not host CPU/memory enforcement."});
 }
 if(m==="PUT"&&p==="/v1/supervisor/resource-policy"){
  const b=await body(r);
  if(!b||typeof b.enabled!=="boolean"||![b.max_workers,b.max_cpu_millicores,b.max_memory_mb,b.max_runtime_seconds_per_day].every(Number.isInteger)||b.max_workers<0||b.max_workers>3||b.max_cpu_millicores<0||b.max_cpu_millicores>250||b.max_memory_mb<0||b.max_memory_mb>256||b.max_runtime_seconds_per_day<0||b.max_runtime_seconds_per_day>900)return error("resource policy exceeds hard ceilings or has invalid fields",400);
  try{
   await e.DB.prepare("UPDATE supervisor_resource_policy SET enabled=?,max_workers=?,max_cpu_millicores=?,max_memory_mb=?,max_runtime_seconds_per_day=?,updated_at=? WHERE singleton=1").bind(b.enabled?1:0,b.max_workers,b.max_cpu_millicores,b.max_memory_mb,b.max_runtime_seconds_per_day,new Date().toISOString()).run();
  }catch{return error("resource policy would undercut existing enabled worker limits",409)}
  if(!b.enabled)await e.DB.prepare("UPDATE supervisor_leases SET status='released',released_at=? WHERE status='active' AND lease_id IN (SELECT lease_id FROM supervisor_runtime_ledger)").bind(new Date().toISOString()).run();
  await audit(e,"admin","resource_policy.update","global",b);
  return json({updated:true,policy:await e.DB.prepare("SELECT * FROM supervisor_resource_policy WHERE singleton=1").first(),execution_enabled:false});
 }
 const limitsMatch=p.match(/^\/v1\/supervisor\/workers\/([\w.-]+)\/limits$/);
 if(m==="PUT"&&limitsMatch){
  const id=limitsMatch[1],b=await body(r);
  if(!b||typeof b.enabled!=="boolean"||![b.cpu_millicores,b.memory_mb,b.max_runtime_seconds_per_day].every(Number.isInteger)||b.cpu_millicores<0||b.cpu_millicores>250||b.memory_mb<0||b.memory_mb>256||b.max_runtime_seconds_per_day<0||b.max_runtime_seconds_per_day>900)return error("invalid worker limits",400);
  const exists=await e.DB.prepare("SELECT worker_id FROM supervisor_workers WHERE worker_id=?").bind(id).first();
  if(!exists)return error("worker must be registered before limits can be assigned",404);
  try{
   await e.DB.prepare("INSERT INTO supervisor_worker_limits(worker_id,enabled,cpu_millicores,memory_mb,max_runtime_seconds_per_day,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET enabled=excluded.enabled,cpu_millicores=excluded.cpu_millicores,memory_mb=excluded.memory_mb,max_runtime_seconds_per_day=excluded.max_runtime_seconds_per_day,updated_at=excluded.updated_at").bind(id,b.enabled?1:0,b.cpu_millicores,b.memory_mb,b.max_runtime_seconds_per_day,new Date().toISOString()).run();
  }catch{return error("worker limits exceed the enabled global resource policy",409)}
  if(!b.enabled)await e.DB.prepare("UPDATE supervisor_leases SET status='released',released_at=? WHERE worker_id=? AND status='active' AND lease_id IN (SELECT lease_id FROM supervisor_runtime_ledger)").bind(new Date().toISOString(),id).run();
  await audit(e,"admin","worker_limits.update",id,b);
  return json({updated:true,worker_id:id,limits:b,active_leases_released:!b.enabled,execution_enabled:false});
 }
 const bindingMatch=p.match(/^\/v1\/supervisor\/worker-node-bindings\/([\w.-]+)$/);
 if(m==="PUT"&&bindingMatch){
  const id=bindingMatch[1],b=await body(r);
  if(!ID.test(b?.telemetry_node_id||""))return error("valid telemetry_node_id required",400);
  const exists=await e.DB.prepare("SELECT worker_id FROM supervisor_workers WHERE worker_id=?").bind(id).first();
  if(!exists)return error("worker must be registered before telemetry binding",404);
  try{
   await e.DB.prepare("INSERT INTO supervisor_telemetry_bindings(worker_id,telemetry_node_id,mapped_by,mapped_at) VALUES(?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET telemetry_node_id=excluded.telemetry_node_id,mapped_by=excluded.mapped_by,mapped_at=excluded.mapped_at").bind(id,b.telemetry_node_id,"admin",new Date().toISOString()).run();
  }catch{return error("telemetry node is already bound to another worker",409)}
  await audit(e,"admin","telemetry_node.bind",id,{telemetry_node_id:b.telemetry_node_id});
  return json({bound:true,worker_id:id,telemetry_node_id:b.telemetry_node_id,authorization_created:false});
 }
 if(m==="DELETE"&&p.startsWith("/v1/supervisor/worker-node-bindings/")){
  const id=decodeURIComponent(p.slice("/v1/supervisor/worker-node-bindings/".length));
  if(!ID.test(id))return error("invalid worker_id",400);
  const now=new Date().toISOString();
  const q=await e.DB.batch([
   e.DB.prepare("DELETE FROM supervisor_telemetry_bindings WHERE worker_id=?").bind(id),
   e.DB.prepare("UPDATE supervisor_leases SET status='released',released_at=? WHERE worker_id=? AND status='active' AND lease_id IN (SELECT lease_id FROM supervisor_runtime_ledger)").bind(now,id)
  ]);
  await audit(e,"admin","telemetry_node.unbind",id,{});
  return json({unbound:(q[0]?.meta.changes||0)>0,active_leases_released:(q[1]?.meta.changes||0)>0,worker_id:id});
 }
 return error("not found",404)
}
async function executionGrantRoute(r:Request,e:Env,p:string,m:string){
 const w=await worker(r,e);if(!w)return error("worker authorization required",401);
 if(m==="POST"&&p==="/v1/supervisor/execution-grants"){
  const b=await body(r);
  return issueExecutionGrant(e,w.worker_id,b);
 }
 const consume=p.match(/^\/v1\/supervisor\/execution-grants\/([\w-]+)\/consume$/);
 if(m==="POST"&&consume)return consumeExecutionGrant(e,w.worker_id,consume[1]);
 const status=p.match(/^\/v1\/supervisor\/execution-grants\/([\w-]+)\/status$/);
 if(m==="GET"&&status)return executionGrantStatus(e,w.worker_id,status[1]);
 return error("not found",404);
}
async function leaseRoute(r:Request,e:Env,p:string,m:string){
 const w=await worker(r,e);if(!w)return error("worker authorization required",401);
 if(m==="POST"&&p==="/v1/supervisor/leases"){
  const b=await body(r);if(!ID.test(b?.resource_id||"")||!SCOPE.test(b?.scope||"")||![b?.capacity_units,b?.energy_units,b?.ttl_seconds].every(Number.isInteger)||b.capacity_units<1||b.capacity_units>100000||b.energy_units<1||b.energy_units>100000||b.ttl_seconds<30||b.ttl_seconds>3600)return error("invalid lease request",400);
  const pol=await e.DB.prepare("SELECT * FROM supervisor_policy WHERE singleton=1").first<any>();if(!pol)return error("supervisor policy missing",503);if(b.ttl_seconds>pol.max_lease_seconds)return error("requested lease exceeds maximum duration",429);
  const now=new Date(),created=now.toISOString(),expires=new Date(now.getTime()+b.ttl_seconds*1000).toISOString(),day=created.slice(0,10),id=crypto.randomUUID(),entry=crypto.randomUUID();
  const sql=e.DB.prepare("INSERT INTO supervisor_leases(lease_id,worker_id,project_id,resource_id,scope,capacity_units,energy_units,created_at,expires_at,status) SELECT ?,?,?,r.resource_id,?,?, ?,?,?, 'active' FROM supervisor_resources r JOIN supervisor_grants g ON g.resource_id=r.resource_id AND g.worker_id=? AND g.scope=? AND g.enabled=1 WHERE r.resource_id=? AND r.enabled=1 AND EXISTS(SELECT 1 FROM supervisor_workers w2 WHERE w2.worker_id=? AND w2.enabled=1) AND (SELECT COUNT(DISTINCT worker_id) FROM supervisor_leases WHERE status='active' AND expires_at>? AND worker_id<>?) < (SELECT max_active_workers FROM supervisor_policy WHERE singleton=1) AND (SELECT COUNT(DISTINCT worker_id) FROM supervisor_leases WHERE status='active' AND expires_at>? AND project_id=? AND worker_id<>?) < (SELECT max_workers_per_project FROM supervisor_policy WHERE singleton=1) AND (SELECT COALESCE(SUM(capacity_units),0) FROM supervisor_leases WHERE status='active' AND expires_at>? AND resource_id=?) + ? <= r.hard_cap_units AND (SELECT COALESCE(SUM(energy_units),0) FROM supervisor_energy_ledger WHERE energy_day=?) + ? <= (SELECT daily_energy_budget FROM supervisor_policy WHERE singleton=1) AND (SELECT COALESCE(SUM(energy_units),0) FROM supervisor_energy_ledger WHERE energy_day=? AND worker_id=?) + ? <= (SELECT per_worker_daily_energy_cap FROM supervisor_policy WHERE singleton=1) RETURNING lease_id").bind(id,w.worker_id,w.project_id,b.scope,b.capacity_units,b.energy_units,created,expires,w.worker_id,b.scope,b.resource_id,w.worker_id,created,w.worker_id,created,w.project_id,w.worker_id,created,b.resource_id,b.capacity_units,day,b.energy_units,day,w.worker_id,b.energy_units);
  const ledger=e.DB.prepare("INSERT INTO supervisor_energy_ledger(entry_id,lease_id,worker_id,project_id,energy_day,energy_units,recorded_at) SELECT ?,lease_id,?,?,?, ?,? FROM supervisor_leases WHERE lease_id=?").bind(entry,id,w.worker_id,w.project_id,day,b.energy_units,created,id);
  try{const results=await e.DB.batch([sql,ledger]);const row=results[0]?.results?.[0] as {lease_id:string}|undefined;if(!row)return error("lease denied: grant, worker cap, resource capacity, or daily energy budget would be exceeded",429);return json({granted:true,lease_id:id,worker_id:w.worker_id,resource_id:b.resource_id,scope:b.scope,capacity_units:b.capacity_units,energy_units:b.energy_units,expires_at:expires},201)}catch{return error("lease transaction failed; no capacity was granted",503)}
 }
 const release=p.match(/^\/v1\/supervisor\/leases\/([\w-]+)\/release$/);if(m==="POST"&&release){const now=new Date().toISOString();const q=await e.DB.prepare("UPDATE supervisor_leases SET status='released',released_at=? WHERE lease_id=? AND worker_id=? AND status='active'").bind(now,release[1],w.worker_id).run();return json({released:(q.meta.changes||0)>0,lease_id:release[1]})}
 return error("not found",404)
}
export default {async fetch(r:Request,e:Env):Promise<Response>{const u=new URL(r.url),p=u.pathname,m=r.method;if(m==="OPTIONS")return out(r,e,new Response(null,{status:204}));if(m==="GET"&&p==="/healthz")return out(r,e,json({status:"ok",service:"phonecian-supervisor",mode:"deny-by-default"}));let res:Response;if(m==="GET"&&p==="/.well-known/phonecian-execution-key")res=await publicExecutionKey(e);else if(m==="DELETE"&&/^\/v1\/supervisor\/execution-grants\/[\w-]+$/.test(p))res=await adminRoute(r,e,p,m);else if(p==="/v1/supervisor/execution-grants"||p.startsWith("/v1/supervisor/execution-grants/"))res=await executionGrantRoute(r,e,p,m);else if(p.startsWith("/v1/supervisor/leases"))res=await leaseRoute(r,e,p,m);else if(p.startsWith("/v1/supervisor/"))res=await adminRoute(r,e,p,m);else res=error("not found",404);return out(r,e,res)}};
