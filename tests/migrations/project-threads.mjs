// Run against a new, disposable MySQL database. This test never falls back to the app or platform-test DB.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";
import mysql from "mysql2/promise";

const target = new URL(process.env.THREAD_MIGRATION_TEST_URL || "about:blank");
if (target.protocol !== "mysql:" || !/^\/[A-Za-z0-9_]+_migration_test$/.test(target.pathname))
  throw Error("请在 THREAD_MIGRATION_TEST_URL 中指定独立的空数据库，名称须以 _migration_test 结尾。");

const root = fileURLToPath(new URL("../../", import.meta.url));
const env = {...process.env, DATABASE_URL: target.toString()};
const run = promisify(execFile);
const migrate = () => run(process.execPath, ["scripts/migrate-mysql.mjs"], {cwd:root, env});
const pool = mysql.createPool({uri:target.toString(), timezone:"Z", charset:"utf8mb4_bin", flags:["-FOUND_ROWS"]});
const connection = await pool.getConnection();
const local = await mkdtemp(join(tmpdir(), "lc-thread-test-"));
const at = "2026-01-15T00:00:00.000Z";

async function loadThreadAccess() {
  const output = await build({
    absWorkingDir: root, stdin: {contents:`
      export {PlatformDatabase} from "@/db";
      export {readThread,writeGeneratedVersion} from "@/lib/platform/threads";
      export {POST as versionAction,GET as versionList} from "@/app/api/projects/[id]/versions/route";
      export {POST as importProject} from "@/app/api/projects/import/route";
      export {POST as newThread} from "@/app/api/projects/[id]/threads/route";`,
      loader:"ts", resolveDir:root}, bundle:true, write:false, format:"cjs", platform:"node", external:["mysql2/promise"],
  });
  const bundle = {exports:{}};
  new Function("require","module","exports",output.outputFiles[0].text)(createRequire(import.meta.url),bundle,bundle.exports);
  return bundle.exports;
}

async function newLegacyProject(id) {
  await connection.execute("INSERT INTO projects (id,owner_id,creation_request_id,title,created_at,updated_at) VALUES (?,'owner',?,?,?,?)",
    [id,id,"旧项目 "+id,at,at]);
}

async function legacyTurn(project, suffix) {
  await connection.execute("INSERT INTO messages (id,project_id,role,content,request_id,created_at) VALUES (?,?,'user','保留原文',?,?)",
    ["m"+suffix,project,"r"+suffix,at]);
  await connection.execute("INSERT INTO jobs (id,project_id,message_id,status,created_at,updated_at) VALUES (?,?,?,'ready',?,?)",
    ["j"+suffix,project,"m"+suffix,at,at]);
  await connection.execute("INSERT INTO versions (id,project_id,label,html,created_at) VALUES (?,?,'对话生成',?,?)",
    ["v"+suffix,project,"<title>"+suffix+"</title>\u0000尾部",at]);
  await connection.execute(`INSERT INTO publications (project_id,version_id,published_at) VALUES (?,?,?)
    ON DUPLICATE KEY UPDATE version_id=?,published_at=?`,[project,"v"+suffix,at,"v"+suffix,at]);
  await connection.execute(`INSERT INTO model_usage
    (id,project_id,job_id,provider,model,key_source,status,input_tokens,output_tokens,created_at)
    VALUES (?,?,?,'deepseek','deepseek-flash','platform','success',NULL,0,?)`,["u"+suffix,project,"j"+suffix,at]);
}

const oldFields = new Map();
async function legacySnapshot() {
  const snapshot = {};
  for (const [table, sort] of [["projects","seq"],["messages","seq"],["jobs","seq"],["versions","seq"],["publications","project_id"],["model_usage","id"]]) {
    if (!oldFields.has(table)) {
      const [fields] = await connection.query("SHOW COLUMNS FROM "+table);
      oldFields.set(table,fields.map(f => connection.escapeId(f.Field)).join(","));
    }
    const [rows] = await connection.query("SELECT "+oldFields.get(table)+" FROM "+table+" ORDER BY "+sort);
    snapshot[table] = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  }
  return snapshot;
}

async function verifyD1Import() {
  const path = join(local,"old.sqlite");
  const source = new DatabaseSync(path);
  try {
    const dir = join(root,"drizzle");
    for(const name of (await readdir(dir)).filter(n => n.endsWith(".sql")).sort()) source.exec(await readFile(join(dir,name),"utf8"));
    source.prepare("INSERT INTO owners (id) VALUES ('d1-owner')").run();
    source.prepare(`INSERT INTO projects (rowid,id,owner_id,creation_request_id,title,created_at,updated_at)
      VALUES (90001,'d1','d1-owner','d1-first','导入',?,?)`).run(at,at);
    source.prepare(`INSERT INTO messages (rowid,id,project_id,role,content,request_id,created_at)
      VALUES (90001,'d1m','d1','user','原文','d1-first',?)`).run(at);
    source.prepare(`INSERT INTO jobs (rowid,id,project_id,message_id,status,created_at,updated_at)
      VALUES (90001,'d1j','d1','d1m','ready',?,?)`).run(at,at);
    source.prepare(`INSERT INTO versions (rowid,id,project_id,label,html,created_at)
      VALUES (90001,'d1v','d1','导入源码',?,?)`).run("<p>旧源码</p>\0末尾",at);
    source.prepare("INSERT INTO publications (project_id,version_id,published_at) VALUES ('d1','d1v',?)").run(at);
    source.prepare(`INSERT INTO model_usage (id,project_id,job_id,provider,model,key_source,status,input_tokens,created_at)
      VALUES ('d1u','d1','d1j','deepseek','deepseek-chat','platform','success',0,?)`).run(at);
  } finally {source.close();}
  const importer = () => run(process.execPath,["scripts/import-d1.mjs",path],{cwd:root,env});
  await importer();
  const first = await legacySnapshot();
  await importer();
  assert.deepEqual(await legacySnapshot(),first);
  const [[thread]] = await connection.query("SELECT id,head_version_id AS head,published_base_version_id AS anchor FROM project_threads WHERE project_id='d1'");
  assert.deepEqual(thread,{id:"d1",head:"d1v",anchor:"d1v"});
  const [[version]] = await connection.query("SELECT seq,html,thread_id,parent_known,parent_version_id FROM versions WHERE id='d1v'");
  assert.deepEqual(version,{seq:90001,html:"<p>旧源码</p>\0末尾",thread_id:"d1",parent_known:0,parent_version_id:null});
  const [[usage]] = await connection.query("SELECT thread_id,input_tokens,output_tokens FROM model_usage WHERE id='d1u'");
  assert.deepEqual(usage,{thread_id:"d1",input_tokens:0,output_tokens:null});
}

async function openWorkspace() {
  const token = randomBytes(32).toString("hex");
  const hash = createHash("sha256").update(token).digest("hex");
  await connection.execute("INSERT INTO sessions (token_hash,owner_id,expires_at) VALUES (?,'owner',?)", [hash,Date.now()+600_000]);
  const origin = "http://127.0.0.1";
  return async (handler, path, body, status=200) => {
    const request = new Request(origin+(path.startsWith("/") ? path : "/api/projects/p1/"+path),{
      method:body===undefined ? "GET" : "POST",headers:{Origin:origin,"Content-Type":"application/json",Cookie:"lengchuang="+token},body:JSON.stringify(body),
    });
    const response = await handler(request,{params:Promise.resolve({id:"p1"})});
    const result = await response.json();
    assert.ok([status].flat().includes(response.status),response.status+" "+JSON.stringify(result));
    return result;
  };
}

// A user can fork an imported public version, edit/publish while a generator is running,
// and fork the late output again. The second fork must still see the older input baseline.
async function verifyLateFork(db, {newThread,versionAction,writeGeneratedVersion,readThread}) {
  const post = await openWorkspace();
  const fork = (baseVersionId,title) => post(newThread,"threads",{baseVersionId,title,requestId:title},201);
  const {thread} = await fork("vrollback","first-fork");
  const endpoint = "versions?thread="+thread.id;
  await connection.execute(`INSERT INTO messages (id,project_id,thread_id,role,content,created_at)
    VALUES ('late-message','p1',?,'user','生成',?)`,[thread.id,at]);
  await connection.execute(`INSERT INTO jobs (id,project_id,thread_id,message_id,base_version_id,started_at,status,created_at,updated_at)
    VALUES ('late-job','p1',?,'late-message','vrollback',?,'running',?,?)`,[thread.id,at,at,at]);
  const saved = await post(versionAction,endpoint,{action:"save",base:"vrollback",html:"<p>手工版本</p>"});
  await post(versionAction,endpoint,{action:"publish",version:saved.version},409);
  await post(versionAction,endpoint,{action:"publish",version:saved.version,basePublishedVersionId:"vrollback"});
  const generated = {projectId:"p1",threadId:thread.id,jobId:"late-job",baseVersionId:"vrollback",at,html:"<p>迟到的生成版本</p>"};
  for(let retry=0;retry<2;retry++)
    assert.equal(await db.transaction(tx=>writeGeneratedVersion(tx,generated)),"conflict");
  const [[lineage]] = await connection.query("SELECT parent_known,parent_version_id FROM versions WHERE id='late-job'");
  assert.deepEqual(lineage,{parent_known:1,parent_version_id:"vrollback"});
  assert.equal((await readThread(db,"p1",thread.id)).headVersionId,saved.version);
  const {thread:second} = await fork("late-job","second-fork");
  const next = "versions?thread="+second.id;
  const publish = {action:"publish",version:"late-job",basePublishedVersionId:saved.version};
  assert.equal((await post(versionAction,next,publish,409)).code,"publication_conflict");
  await post(versionAction,next,{...publish,reapply:true,basePublishedVersionId:"vrollback"},409);
  await post(versionAction,next,{...publish,reapply:true});
  assert.equal((await readThread(db,"p1",thread.id)).headVersionId,saved.version);
}

async function verifyCompetingEditors({newThread,versionAction,versionList,importProject}) {
  const first = await openWorkspace();
  const otherDevice = await openWorkspace();
  const {id:imported} = await first(importProject,"/api/projects/import",{
    title:"导入",html:"<p>文件</p>",requestId:crypto.randomUUID(),
  },201);
  const [[rootVersion]] = await connection.execute("SELECT parent_known,parent_version_id FROM versions WHERE project_id=?",[imported]);
  assert.deepEqual(rootVersion,{parent_known:1,parent_version_id:null});
  const fork = async (name) => (await first(newThread,"threads",{title:name,requestId:name,baseVersionId:"vrollback"},201)).thread.id;
  const endpoint = "versions?thread="+await fork("editor");
  const sibling = "versions?thread="+await fork("sibling");
  const drafts = ["<p>甲\0末尾</p>\n  ","<p>乙</p>\n"];
  const changes = drafts.map(html=>({action:"save",base:"vrollback",html}));
  const responses = await Promise.all([first(versionAction,endpoint,changes[0],[200,409]),otherDevice(versionAction,endpoint,changes[1],[200,409])]);
  const losers = responses.map((r,i) => r.retainedVersionId ? i : -1).filter(i => i>=0);
  assert.equal(losers.length,1);
  const losing = losers[0], winning = 1-losing;
  const kept = responses[losing].retainedVersionId, head = responses[winning].version;
  assert.equal(responses[losing].draftVersionId,head);
  const freshDevice = await openWorkspace();
  const recover = await freshDevice(versionList,endpoint+"&version="+kept);
  assert.equal(recover.source,drafts[losing]);
  assert.equal(recover.thread.headVersionId,head);
  const entry = recover.versions.find(v=>v.id===kept);
  assert.equal(entry.detached,true);
  assert.equal(entry.parentVersionId,"vrollback");
  assert.equal(entry.parentKnown,true);
  for (const send of [first,otherDevice]) assert.equal((await send(versionAction,endpoint,changes[losing],409)).retainedVersionId,kept);
  assert.equal((await first(versionAction,endpoint,changes[winning])).version,head);
  // A published version from a sibling is readable for comparison, but cannot be used as this conversation's edit base.
  for (const badBase of ["late-job","vfresh",null])
    await first(versionAction,endpoint,{action:"save",base:badBase,html:"伪造"},404);
  await first(versionList,sibling+"&version="+kept,undefined,404);
  const prior = await first(versionList,endpoint);
  assert.equal(prior.versions.length,3);
  const variant = await first(versionAction,endpoint,{...changes[losing],html:changes[losing].html+" "},409);
  assert.notEqual(variant.retainedVersionId,kept);
  const restore = {action:"restore",version:kept,base:"vrollback"};
  const staleRestore = (await first(versionAction,endpoint,restore,409)).retainedVersionId;
  assert.equal((await otherDevice(versionAction,endpoint,restore,409)).retainedVersionId,staleRestore);
  const applied = (await freshDevice(versionAction,endpoint,{...restore,base:head})).version;
  const final = await freshDevice(versionList,endpoint);
  assert.equal(final.source,drafts[losing]);
  assert.equal(final.thread.headVersionId,applied);
  for (const [id,parent,detached] of [[staleRestore,"vrollback",true],[applied,head,false]]) {
    const v = final.versions.find(item=>item.id===id);
    assert.deepEqual([v.parentKnown,v.parentVersionId,v.restoredFromVersionId,v.detached],[true,parent,kept,detached]);
  }
  assert.equal((await first(versionAction,endpoint,changes[winning],409)).retainedVersionId,head);
}

try {
  const [[db]] = await connection.query("SELECT DATABASE() AS name");
  assert.equal(db.name,target.pathname.slice(1));
  const [tables] = await connection.query("SHOW TABLES");
  assert.equal(tables.length,0,"该测试须使用全新的空数据库");
  const legacy = await readFile(join(root,"db/mysql/0000_platform.sql"),"utf8");
  const steps = legacy.split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean);
  for (const step of steps) await connection.query(step);
  await connection.query(`CREATE TABLE _lc_schema_migrations (
    name varchar(128) PRIMARY KEY,checksum char(64) NOT NULL,steps int unsigned NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`);
  await connection.execute("INSERT INTO _lc_schema_migrations VALUES (?,?,?)",
    ["0000_platform.sql",createHash("sha256").update(legacy).digest("hex"),steps.length]);
  await connection.query("INSERT INTO owners (id) VALUES ('owner')");
  await newLegacyProject("p1");
  await legacyTurn("p1","before");
  const before = await legacySnapshot();
  await migrate();
  assert.deepEqual(await legacySnapshot(),before);
  const access = await loadThreadAccess();
  const {PlatformDatabase,readThread} = access;
  const dbClient = new PlatformDatabase(pool);
  globalThis.lengchuangPlatformDb = dbClient;
  assert.equal((await readThread(dbClient,"p1","p1")).headVersionId,"vbefore");

  // The old server keeps writing with the old INSERT shapes after a rollback.
  await legacyTurn("p1","rollback");
  await newLegacyProject("p2");
  await legacyTurn("p2","fresh");
  await connection.query("UPDATE projects SET provider='openai',model='gpt-4.1-mini' WHERE id='p1'");
  const current = await readThread(dbClient,"p1","p1");
  assert.equal(current.headVersionId,"vrollback");
  assert.equal(current.publishedBaseVersionId,"vrollback");
  assert.equal(current.provider,"openai");
  assert.equal((await readThread(dbClient,"p2","p2")).headVersionId,"vfresh");
  await assert.rejects(readThread(dbClient,"p2","p1"),error=>error.status===404);
  await assert.rejects(connection.execute(`INSERT INTO messages
    (id,project_id,thread_id,role,content,request_id,created_at) VALUES ('collision','p1','p1','user','重放','rrollback',?)`,[at]),
    error=>error.code==="ER_DUP_ENTRY");

  // Simulate receipt loss between MySQL's final atomic ALTER and its migration checkpoint.
  await connection.query("UPDATE _lc_schema_migrations SET steps=steps-1 WHERE name='0001_project_threads.sql'");
  await connection.query("UPDATE _lc_schema_migrations SET steps=0 WHERE name='0002_inference_failures.sql'");
  await connection.query("UPDATE _lc_schema_migrations SET steps=1 WHERE name='0003_version_parents.sql'");
  // A pre-lineage generator recorded its actual input on its job, while neighboring manual/legacy snapshots did not.
  await connection.execute(`UPDATE jobs SET base_version_id='vfresh',started_at=? WHERE id='jfresh'`,[at]);
  await connection.execute(`INSERT INTO versions (id,project_id,thread_id,label,html,created_at)
    VALUES ('jfresh','p2','p2','对话生成','旧生成',?)`,[at]);
  const afterRollback = await legacySnapshot();
  await migrate();
  await migrate();
  assert.deepEqual(await legacySnapshot(),afterRollback);
  for (const table of ["messages","jobs","versions","model_usage"]) {
    const [[{n}]] = await connection.query("SELECT COUNT(*) AS n FROM "+table+" WHERE thread_id IS NULL OR thread_id<>project_id");
    assert.equal(Number(n),0);
  }
  const [oldParents] = await connection.query("SELECT id,parent_known,parent_version_id FROM versions WHERE id IN ('jfresh','vfresh') ORDER BY id");
  assert.deepEqual(oldParents,[{id:"jfresh",parent_known:1,parent_version_id:"vfresh"},{id:"vfresh",parent_known:0,parent_version_id:null}]);
  await verifyLateFork(dbClient,access);
  await verifyCompetingEditors(access);
  await verifyD1Import();
  console.log("迁移、回滚写入、D1 重复导入、版本来源、迟到生成、双标签冲突幂等保存与跨会话恢复均通过。");
} finally {
  delete globalThis.lengchuangPlatformDb;
  connection.release();
  await pool.end();
  await rm(local,{recursive:true,force:true});
}
