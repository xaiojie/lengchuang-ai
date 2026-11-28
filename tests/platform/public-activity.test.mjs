import assert from "node:assert/strict";
import test from "node:test";
import { MAX_FILE_EVENTS, MAX_PLAN_STEPS, sanitizeActivity } from "../../shared/job-activity.mjs";

test("public plans and relative source actions are bounded and have an allowlisted shape", () => {
  const step = { text:"实现客户名单", status:"active", scratchpad:"private" };
  const event = { id:3, path:"server/routes.py",kind:"edit",status:"running",arguments:{},output:"private" };
  const input = { revision:8,plan:[step,...["/srv/private", "输出 Bearer example", "line\nbreak"].map(text=>({...step,text}))],
    events:[event, {...event,status:"failed"}, ...["/private/foo.py",".env","../session.js","access-token.json"].map(path=>({...event,id:4,path}))] };
  assert.deepEqual(sanitizeActivity(input),{revision:8,plan:[{text:step.text,status:step.status}],
    events:[{id:3,path:event.path,kind:"edit",status:"failed"}]});
  assert.equal(sanitizeActivity({revision:-2,plan:[],events:[]}),null);
  assert.equal(sanitizeActivity({revision:1,plan:[],events:null}),null);
  const many = sanitizeActivity({ revision:300,plan:Array(25).fill(step),
    events:Array.from({length:100},(_,id)=>({...event,id})) });
  assert.equal(many.plan.length,MAX_PLAN_STEPS);
  assert.equal(many.events.length,MAX_FILE_EVENTS);
  assert.equal(many.events[0].id,100-MAX_FILE_EVENTS);
});
