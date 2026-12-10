import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPublicKey, verify } from "node:crypto";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/phonecian_execution_grant_v1.json", import.meta.url), "utf8"));

test("Supervisor grant payload serialization is canonical and Ed25519-verifiable", () => {
  const canonical = JSON.stringify(fixture.payload);
  assert.equal(canonical, fixture.canonical_json);
  const prefix = Buffer.from("302a300506032b6570032100", "hex");
  const rawPublicKey = Buffer.from(fixture.public_key, "base64url");
  assert.equal(rawPublicKey.length, 32);
  const publicKey = createPublicKey({ key: Buffer.concat([prefix, rawPublicKey]), format: "der", type: "spki" });
  assert.equal(verify(null, Buffer.from(canonical, "utf8"), publicKey,
    Buffer.from(fixture.signature, "base64url")), true);
});

test("fixture is explicitly low risk and bound to a single lease and node", () => {
  assert.equal(fixture.payload.risk_ceiling, "low");
  assert.equal(fixture.payload.subject_node, fixture.payload.target.machine_id);
  assert.ok(fixture.payload.lease_id);
  assert.ok(fixture.payload.worker_id);
});
