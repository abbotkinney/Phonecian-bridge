export interface ExecutionGrantEnv {
  DB: D1Database;
  PHONECIAN_SUPERVISOR_ED25519_PKCS8?: string;
  PHONECIAN_SUPERVISOR_ED25519_PUBLIC_KEY?: string;
  PHONECIAN_SUPERVISOR_ED25519_KEY_ID?: string;
}
const ID=/^[A-Za-z0-9._-]{1,64}$/;
const OP=/^[A-Za-z0-9._:-]{1,96}$/;
const DIGEST=/^sha256:[0-9a-f]{64}$/;
const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
function decodeBase64(value:string):Uint8Array {
  const normalized=value.replace(/-/g,"+").replace(/_/g,"/");
  const padded=normalized+"=".repeat((4-normalized.length%4)%4);
  const raw=atob(padded);
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
function encodeBase64Url(value:ArrayBuffer):string {
  const bytes=new Uint8Array(value);let raw="";
  for(const byte of bytes)raw+=String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
}
async function signingKey(env:ExecutionGrantEnv):Promise<CryptoKey> {
  if(!env.PHONECIAN_SUPERVISOR_ED25519_PKCS8)throw new Error("Supervisor Ed25519 PKCS8 signing key is not configured");
  return crypto.subtle.importKey("pkcs8",decodeBase64(env.PHONECIAN_SUPERVISOR_ED25519_PKCS8),
    {name:"Ed25519"} as AlgorithmIdentifier,false,["sign"]);
}
export async function publicExecutionKey(env:ExecutionGrantEnv):Promise<Response> {
  if(!env.PHONECIAN_SUPERVISOR_ED25519_PUBLIC_KEY||!env.PHONECIAN_SUPERVISOR_ED25519_KEY_ID)
    return reply({error:"execution signing public key is not configured"},503);
  try {
    const key=decodeBase64(env.PHONECIAN_SUPERVISOR_ED25519_PUBLIC_KEY);
    if(key.length!==32)return reply({error:"configured Ed25519 public key must be 32 bytes"},503);
    return reply({key_id:env.PHONECIAN_SUPERVISOR_ED25519_KEY_ID,algorithm:"Ed25519",public_key:env.PHONECIAN_SUPERVISOR_ED25519_PUBLIC_KEY});
  } catch { return reply({error:"configured Ed25519 public key is invalid"},503); }
}
export async function issueExecutionGrant(env:ExecutionGrantEnv,workerId:string,body:any):Promise<Response> {
  if(!ID.test(workerId)||!ID.test(body?.lease_id||"")||!OP.test(body?.operation||"")
    ||!DIGEST.test(body?.parameters_digest||"")||!Number.isInteger(body?.ttl_seconds)
    ||body.ttl_seconds<5||body.ttl_seconds>300)return reply({error:"invalid execution-grant request"},400);
  if(!env.PHONECIAN_SUPERVISOR_ED25519_KEY_ID||!env.PHONECIAN_SUPERVISOR_ED25519_PUBLIC_KEY
    ||!env.PHONECIAN_SUPERVISOR_ED25519_PKCS8)return reply({error:"execution signing keys are not configured"},503);
  const policy=await env.DB.prepare("SELECT enabled,max_ttl_seconds FROM supervisor_execution_policy WHERE singleton=1").first<{enabled:number,max_ttl_seconds:number}>();
  if(!policy||policy.enabled!==1)return reply({error:"execution grants are disabled by Supervisor policy"},403);
  if(body.ttl_seconds>policy.max_ttl_seconds)return reply({error:"requested TTL exceeds Supervisor execution policy"},429);
  const nowMs=Date.now(),nowIso=new Date(nowMs).toISOString(),nowSec=Math.floor(nowMs/1000);
  const lease=await env.DB.prepare("SELECT l.lease_id,l.resource_id,l.scope,l.expires_at,w.enabled AS worker_enabled,r.enabled AS resource_enabled,b.telemetry_node_id FROM supervisor_leases l JOIN supervisor_workers w ON w.worker_id=l.worker_id JOIN supervisor_resources r ON r.resource_id=l.resource_id LEFT JOIN supervisor_telemetry_bindings b ON b.worker_id=l.worker_id WHERE l.lease_id=? AND l.worker_id=? AND l.status='active'").bind(body.lease_id,workerId).first<any>();
  if(!lease||lease.worker_enabled!==1||lease.resource_enabled!==1||lease.scope!=="compute:run"||!lease.telemetry_node_id)
    return reply({error:"an active compute:run lease and operator-bound node identity are required"},403);
  const leaseExpiry=Math.floor(Date.parse(lease.expires_at)/1000);
  if(!Number.isFinite(leaseExpiry)||leaseExpiry<=nowSec+body.ttl_seconds)
    return reply({error:"execution grant must expire before its active lease"},409);
  const profile=await env.DB.prepare("SELECT adapter_id,adapter_version,risk_ceiling FROM supervisor_execution_profiles WHERE worker_id=? AND resource_id=? AND operation=? AND enabled=1").bind(workerId,lease.resource_id,body.operation).first<any>();
  if(!profile||profile.risk_ceiling!=="low")return reply({error:"no enabled low-risk execution profile matches this operation"},403);
  const machineId=lease.telemetry_node_id;
  const fence=await env.DB.prepare("INSERT INTO supervisor_execution_fences(resource_id,machine_id,epoch,updated_at) VALUES(?,?,1,?) ON CONFLICT(resource_id,machine_id) DO UPDATE SET epoch=epoch+1,updated_at=excluded.updated_at RETURNING epoch").bind(lease.resource_id,machineId,nowIso).first<{epoch:number}>();
  if(!fence||!Number.isSafeInteger(fence.epoch)||fence.epoch<1)return reply({error:"could not allocate fencing epoch"},503);
  const grantId=crypto.randomUUID();
  // Property insertion order is the canonical JSON signing order. Rust verifies
  // the same struct field order after deserialization and re-serialization.
  const payload={
    grant_id:grantId,
    issuer:"phonecian-supervisor",
    subject_node:machineId,
    target:{
      machine_id:machineId,
      resource:lease.resource_id,
      operation:body.operation,
      parameters_digest:body.parameters_digest,
      adapter_id:profile.adapter_id,
      adapter_version:profile.adapter_version
    },
    risk_ceiling:"low",
    expires_at:nowSec+body.ttl_seconds,
    fencing_epoch:fence.epoch,
    lease_id:lease.lease_id,
    worker_id:workerId
  };
  try {
    const key=await signingKey(env);
    const message=new TextEncoder().encode(JSON.stringify(payload));
    const signatureBytes=await crypto.subtle.sign({name:"Ed25519"},key,message);
    const publicBytes=decodeBase64(env.PHONECIAN_SUPERVISOR_ED25519_PUBLIC_KEY!);
    if(publicBytes.length!==32)return reply({error:"configured Ed25519 public key must be 32 bytes"},503);
    const publicKey=await crypto.subtle.importKey("raw",publicBytes,{name:"Ed25519"} as AlgorithmIdentifier,false,["verify"]);
    if(!await crypto.subtle.verify({name:"Ed25519"},publicKey,signatureBytes,message))
      return reply({error:"configured Ed25519 public/private keypair does not match"},503);
    const signature=encodeBase64Url(signatureBytes);
    await env.DB.prepare("INSERT INTO supervisor_execution_grants(grant_id,worker_id,lease_id,resource_id,machine_id,operation,adapter_id,adapter_version,parameters_digest,risk_ceiling,expires_at,fencing_epoch,key_id,signature,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(grantId,workerId,lease.lease_id,lease.resource_id,machineId,body.operation,profile.adapter_id,profile.adapter_version,body.parameters_digest,"low",payload.expires_at,fence.epoch,env.PHONECIAN_SUPERVISOR_ED25519_KEY_ID,signature,nowIso).run();
    await env.DB.prepare("INSERT INTO supervisor_audit(audit_id,actor,action,target,detail,created_at) VALUES(?,?,?,?,?,?)")
      .bind(crypto.randomUUID(),workerId,"execution_grant.issue",grantId,JSON.stringify({lease_id:lease.lease_id,resource_id:lease.resource_id,operation:body.operation,expires_at:payload.expires_at,fencing_epoch:fence.epoch}),nowIso).run();
    return reply({key_id:env.PHONECIAN_SUPERVISOR_ED25519_KEY_ID,payload,signature},201);
  } catch { return reply({error:"execution grant signing or persistence failed; no grant was returned"},503); }
}
export async function executionGrantStatus(env:ExecutionGrantEnv,workerId:string,grantId:string):Promise<Response> {
  if(!ID.test(workerId)||!ID.test(grantId))return reply({error:"invalid worker or grant ID"},400);
  const nowSec=Math.floor(Date.now()/1000),nowIso=new Date().toISOString();
  const row=await env.DB.prepare(`SELECT g.grant_id,g.worker_id,g.lease_id,g.expires_at,g.fencing_epoch,g.revoked_at,g.consumed_at,
    l.status AS lease_status,l.scope,l.expires_at AS lease_expires_at,
    w.enabled AS worker_enabled,r.enabled AS resource_enabled,
    p.enabled AS profile_enabled,p.risk_ceiling AS profile_risk_ceiling,f.epoch AS current_epoch,x.enabled AS policy_enabled
    FROM supervisor_execution_grants g
    JOIN supervisor_leases l ON l.lease_id=g.lease_id AND l.worker_id=g.worker_id AND l.resource_id=g.resource_id
    JOIN supervisor_workers w ON w.worker_id=g.worker_id
    JOIN supervisor_resources r ON r.resource_id=g.resource_id
    JOIN supervisor_telemetry_bindings b ON b.worker_id=g.worker_id AND b.telemetry_node_id=g.machine_id
    JOIN supervisor_execution_profiles p ON p.worker_id=g.worker_id AND p.resource_id=g.resource_id AND p.operation=g.operation AND p.adapter_id=g.adapter_id AND p.adapter_version=g.adapter_version
    LEFT JOIN supervisor_execution_fences f ON f.resource_id=g.resource_id AND f.machine_id=g.machine_id
    JOIN supervisor_execution_policy x ON x.singleton=1
    WHERE g.grant_id=? AND g.worker_id=?`).bind(grantId,workerId).first<any>();
  if(!row)return reply({active:false,reason:"not-found"},404);
  const active=!row.revoked_at&&!row.consumed_at&&row.expires_at>nowSec&&row.lease_status==="active"&&row.scope==="compute:run"
    &&Date.parse(row.lease_expires_at)>Date.parse(nowIso)&&row.worker_enabled===1
    &&row.resource_enabled===1&&row.profile_enabled===1&&row.profile_risk_ceiling==="low"&&row.policy_enabled===1&&row.current_epoch===row.fencing_epoch;
  return reply({grant_id:grantId,worker_id:row.worker_id,lease_id:row.lease_id,active,reason:active?"active":row.consumed_at?"consumed":row.revoked_at?"revoked":"expired-or-superseded",
    expires_at:row.expires_at,fencing_epoch:row.fencing_epoch,current_epoch:row.current_epoch});
}

export async function consumeExecutionGrant(env:ExecutionGrantEnv,workerId:string,grantId:string):Promise<Response>{
  if(!ID.test(workerId)||!ID.test(grantId))return reply({error:"invalid worker or grant ID"},400);
  const now=new Date(),nowIso=now.toISOString(),nowSec=Math.floor(now.getTime()/1000);
  const row=await env.DB.prepare(`UPDATE supervisor_execution_grants
    SET consumed_at=?
    WHERE grant_id=? AND worker_id=? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>?
      AND EXISTS(
        SELECT 1 FROM supervisor_leases l
        JOIN supervisor_workers w ON w.worker_id=l.worker_id
        JOIN supervisor_resources r ON r.resource_id=l.resource_id
        JOIN supervisor_telemetry_bindings b ON b.worker_id=l.worker_id
        JOIN supervisor_execution_profiles p ON p.worker_id=l.worker_id AND p.resource_id=l.resource_id
          AND p.operation=supervisor_execution_grants.operation
          AND p.adapter_id=supervisor_execution_grants.adapter_id
          AND p.adapter_version=supervisor_execution_grants.adapter_version
        JOIN supervisor_execution_policy x ON x.singleton=1
        JOIN supervisor_execution_fences f ON f.resource_id=l.resource_id
          AND f.machine_id=supervisor_execution_grants.machine_id
        WHERE l.lease_id=supervisor_execution_grants.lease_id
          AND l.worker_id=supervisor_execution_grants.worker_id
          AND l.resource_id=supervisor_execution_grants.resource_id
          AND l.status='active' AND l.scope='compute:run' AND l.expires_at>?
          AND w.enabled=1 AND r.enabled=1
          AND b.telemetry_node_id=supervisor_execution_grants.machine_id
          AND p.enabled=1 AND p.risk_ceiling='low' AND x.enabled=1
          AND f.epoch=supervisor_execution_grants.fencing_epoch
      )
    RETURNING grant_id`).bind(nowIso,grantId,workerId,nowSec,nowIso).first<{grant_id:string}>();
  if(!row)return reply({consumed:false,grant_id:grantId,reason:"inactive-revoked-expired-or-already-consumed"},409);
  await env.DB.prepare("INSERT INTO supervisor_audit(audit_id,actor,action,target,detail,created_at) VALUES(?,?,?,?,?,?)")
    .bind(crypto.randomUUID(),workerId,"execution_grant.consume",grantId,JSON.stringify({consumed_at:nowIso}),nowIso).run();
  return reply({consumed:true,grant_id:grantId,worker_id:workerId,consumed_at:nowIso});
}
