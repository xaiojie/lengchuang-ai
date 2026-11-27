#!/usr/bin/env bash
# A read-only snapshot for the first cutover from the shared subprocess runner.
set -euo pipefail
runner=lengchuang-ai-runner-1
web=lengchuang-ai-web-1
case $(docker inspect --format '{{.Config.Image}}' "$runner") in
  lengchuang-runner:20261127-03) ;;
  *) echo 'This probe applies to the legacy 20261127-03 runner.' >&2; exit 2;;
esac
result=0
docker exec -i "$web" node --input-type=module - <<'NODE' || result=1
import mysql from "mysql2/promise";
let db;
try {
  db=await mysql.createConnection(process.env.DATABASE_URL);
  const since=process.env.LC_QUEUE_SINCE || "0000-01-01T00:00:00.000Z";
  const [jobs]=await db.execute("SELECT status, COUNT(*) AS jobs FROM jobs WHERE status IN ('running','queued') AND created_at>=? GROUP BY status",[since]);
  const count=Object.fromEntries(jobs.map(row=>[row.status,Number(row.jobs)]));
  console.log("Eligible jobs:",JSON.stringify({queued:count.queued||0,running:count.running||0}));
  if (jobs.length) process.exitCode=1;
} catch {console.error("Could not verify the platform job counts.");process.exitCode=2;}
finally {if(db) await db.end();}
NODE
# The old broker can cold-start a project for /progress. Read only already-running unit listeners directly.
docker exec -i "$runner" node --input-type=module - <<'NODE' || result=1
import {readFile,readdir} from "node:fs/promises";
const workers=new Map();
let unknown=0, turns=0, busy=0;
for(const pid of await readdir("/proc")) {
  if(!/^\d+$/.test(pid)) continue;
  const cmd=await readFile("/proc/"+pid+"/cmdline","utf8").catch(()=>"");
  if(!cmd.split("\0").some(name=>name==="/opt/lingchuang/start.mjs" || name.endsWith("/@deepseek-ai/dsh/lib/bin.js"))) continue;
  try {
    const entries=(await readFile("/proc/"+pid+"/environ","utf8")).split("\0");
    const val=key=>entries.find(entry=>entry.startsWith(key+"="))?.slice(key.length+1);
    const id=val("LC_PROJECT_ID"),port=val("LC_PORT"),token=val("LC_PROJECT_TOKEN");
    if(!/^[a-f0-9-]{36}$/.test(id) || !/^\d{2,5}$/.test(port) || !/^[a-f0-9]{64}$/.test(token)) unknown++;
    else workers.set(id,{port,token});
  } catch(error) {if(error.code!=="ENOENT") unknown++;}
}
for(const [id,{port,token}] of workers) {
  try {
    const res=await fetch("http://127.0.0.1:"+port+"/__lingchuang/progress",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
      body:JSON.stringify({projectId:id}),signal:AbortSignal.timeout(2500)});
    if(!res.ok) throw Error();
    const state=await res.json();
    if(typeof state.turnActive!=="boolean" || !["idle","running"].includes(state.state)) unknown++;
    else {if(state.turnActive) turns++; if(state.state==="running") busy++;}
  }catch{unknown++;}
}
console.log("Legacy live workers:",JSON.stringify({workers:workers.size,activeTurns:turns,busyIncludingEditors:busy,unverified:unknown}));
if(busy || turns || unknown) process.exitCode=1;
NODE
exit "$result"
