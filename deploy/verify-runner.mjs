// Executed inside a fixture worker, with only synthetic peer identity and a test port.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, readFile, rm, statfs } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
const [sibling,fixturePort]=process.argv.slice(2);
const root=process.env.LC_WORKSPACE;
assert.equal(process.getuid(),1000);
for(const key of ["DSH_PROJECT_SECRET","DATABASE_URL","OPENAI_API_KEY","DEEPSEEK_API_KEY"]) assert.equal(process.env[key],undefined);
assert.deepEqual(Object.keys(networkInterfaces()),["lo"]);
assert.equal(root,"/Users/jay/Library/Application Support/棱创AI/projects/"+process.env.LC_PROJECT_ID+"/workspace");
for(const path of [join(dirname(dirname(root)),sibling),"/var/run/docker.sock","/channels/manager.sock","/srv/lengchuang-ai/config/web.env"]) {
  await assert.rejects(access(path));
}
await assert.rejects(fetch("http://127.0.0.1:"+fixturePort,{signal:AbortSignal.timeout(500)}));
const peer=await fetch("http://127.0.0.1:3081/api/inference/"+sibling+"/v1/messages",{method:"POST",body:"{}"});
assert.equal(peer.status,404);
const files=await statfs(root);
assert(files.blocks*files.bsize <= 64*1048576);
const temp=join(root,".quota-check");
try {
  const check=spawnSync("fallocate",["-l","65M",temp],{encoding:"utf8"});
  assert.equal(check.status,1);
  assert.match(check.stderr,/No space left/);
} finally {await rm(temp,{force:true});}
const status=await readFile("/proc/self/status","utf8");
assert.match(status,/^CapEff:\s+0+$/m);
console.log("Verified UID 1000, zero effective capabilities, loopback only, isolated directories and gateway, and the enforced filesystem quota.");
