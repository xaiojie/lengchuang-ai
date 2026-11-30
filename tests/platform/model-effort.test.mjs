import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
const source = await build({stdin:{contents:
  'export * from "./lib/platform/model-effort"; export * from "./lib/models";',resolveDir:process.cwd()},
  bundle:true,platform:"node",format:"esm",write:false,plugins:[{name:"http-error",setup(b) {
    b.onResolve({filter:/^\.\/http$/},()=>({path:"http",namespace:"stub"}));
    b.onLoad({filter:/.*/,namespace:"stub"},()=>({contents:"export class ApiError extends Error {constructor(status,msg){super(msg);this.status=status;}}"}));
  }}]});
const {applyModelEffort,responsesBody,launchGroups,effortOptions} = await import("data:text/javascript;base64,"+Buffer.from(source.outputFiles[0].text).toString("base64"));
test("only the six marketed models expose their supported effort and the job controls the wire value",()=>{
  assert.deepEqual(launchGroups.map(g=>g.models.map(m=>m.id)),[["deepseek-flash","deepseek-v4-pro"],
    ["gpt-6.2-sol","gpt-6.2-astra","gpt-6.1-sol","gpt-6.1-terra"]]);
  for(const group of launchGroups) for(const m of group.models) for(const effort of effortOptions(group.provider,m.id)) {
    const b={reasoning:{effort:"bad"},thinking:{type:"wrong"},output_config:{effort:"wrong"}};
    applyModelEffort(b,group.provider,m.id,effort,group.provider==="openai"?"responses":"messages");
    if(group.provider==="openai") assert.deepEqual(b.reasoning,{effort});
    else {
      assert.deepEqual(b.thinking,{type:effort==="none"?"disabled":"enabled"});
      assert.deepEqual(b.output_config,effort==="none"?undefined:{effort});
    }
  }
});
test("Responses accepts only inline text, local function tools and stateless reasoning replay",()=>{
  const tools=[{type:"function",name:"read_files",parameters:{type:"object"}}];
  const input=[{role:"user",content:"inspect"},{type:"reasoning",id:"rs_fixture",encrypted_content:"opaque",summary:[]},
    {type:"function_call",call_id:"call_1",name:"read_files",arguments:"{}"},
    {type:"function_call_output",call_id:"call_1",output:"ok"}];
  const b=responsesBody({input,tools,store:true,reasoning:{effort:"max"},metadata:{key:"value"}});
  assert.equal(b.store,false);
  assert.deepEqual(b.input[1],{type:"reasoning",id:"rs_fixture",encrypted_content:"opaque",summary:[]});
  assert.deepEqual(b.input.slice(2),input.slice(2));
  assert.deepEqual(responsesBody({input:[{type:"configuration_update",reasoning:{effort:"none"}}, ...input]}).input,b.input);
  assert.equal(b.metadata,undefined);
  assert.equal(b.reasoning,undefined);
  for(const request of [{previous_response_id:"id"},{conversation:"id"},{tools:[{type:"web_search"}]},
    {tools:[{type:"file_search"}]},{input:[{type:"item_reference",id:"id"}]},
    {input:[{role:"user",content:[{type:"input_file",file_id:"id"}]}]},{background:true}])
    assert.throws(()=>responsesBody({input,...request}),e=>e.status===400);
});
