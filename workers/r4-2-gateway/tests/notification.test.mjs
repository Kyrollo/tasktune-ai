import test from "node:test";
import assert from "node:assert/strict";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";

const JWT_SECRET = crypto.randomUUID();
const jwt = new WebCryptoJwtService(JWT_SECRET);
const identity = { sub: 1, companyId: 1, role: "Member", sid: "test" };

async function setup(t) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const directory of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(directory, import.meta.url);
    for (const name of readdirSync(base).filter(n => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  for (const company of [1, 2]) {
    db.prepare("INSERT INTO companies(id,name,slug,created_at,updated_at) VALUES(?, 'Test', ?, 'a','a')").run(company, String(company));
    for (const user of [1, 2]) {
      db.prepare(`INSERT INTO users(company_id,id,email,display_name,role,password_hash,created_at,updated_at)
        VALUES(?,?,?,'Test','Member','fixture','a','a')`).run(company, user, String(user));
      db.prepare(`INSERT INTO notifications(company_id,id,user_id,notification_type,title,message,sent_at)
        VALUES(?,?,?,'Task','Title','Message','2026-01-01')`).run(company, user, user);
    }
  }
  const gateway = createR42Gateway();
  await gateway.deps.sessionManager.create({sessionId:"test", userId:1, companyId:1});
  const token = await jwt.issue(identity);
  function send(method, path, bearer = token, body = { dryRun: false }) {
    DB.resetInvocationCounter();
    return gateway.fetch(new Request("https://test.invalid/api/" + path, {
      method, headers: bearer ? { authorization: "Bearer " + bearer } : {},
      body: ["POST","PUT"].includes(method) ? JSON.stringify(body) : undefined,
    }), { DB, JWT_SECRET, ENFORCE_DAILY_QUOTA: "true" });
  }
  const request = (method, suffix = "", bearer) => send(method, "notifications" + suffix, bearer);
  return { request, db, send };
}

for (const kind of ["departments","positions"]) {
  test(kind + " enforce ownership, hierarchy, and role restrictions", async t => {
    const {send, db} = await setup(t);
    db.exec(`INSERT INTO users(company_id,id,email,display_name,role,password_hash,created_at,updated_at)
      VALUES(1,3,'admin','Admin','Admin','fixture','a','a'),(1,4,'manager','Manager','Manager','fixture','a','a')`);
    const admin = await jwt.issue({sub:3,companyId:1,role:"Admin"});
    const manager = await jwt.issue({sub:4,companyId:1,role:"Manager"});
    const name = kind === "departments" ? "departmentName" : "positionTitle";
    const parent = kind === "departments" ? "parentDepartmentId" : "reportsToPositionId";
    const root = {[name]:"Root"};
    assert.equal((await send("POST",kind,undefined,root)).status,403);
    assert.equal((await send("POST",kind,manager,{...root,companyId:2})).status,403);
    assert.equal((await send("POST",kind,manager,root)).status,201);
    if (kind === "departments") {
      db.exec("INSERT INTO departments(company_id,id,department_name,created_at,updated_at) VALUES(2,42,'Other','a','a')");
      db.exec("INSERT INTO user_org_assignments(company_id,user_id,department_id,updated_at) VALUES(1,2,1,'a')");
      assert.equal((await (await send("GET",kind+"/1")).json()).usersCount,1);
      db.exec("UPDATE users SET is_active=0 WHERE company_id=1 AND id=2");
      assert.equal((await (await send("GET",kind+"/1")).json()).usersCount,0);
      assert.equal((await send("GET",kind+"/42")).status,404);
      assert.equal((await send("POST",kind,admin,{[name]:"Foreign",[parent]:42})).status,400);
      assert.equal((await send("POST",kind,admin,root)).status,409);
    } else {
      db.exec("INSERT INTO positions(company_id,id,position_title,created_at,updated_at) VALUES(2,42,'OtherPos','a','a')");
      const posRes = await send("GET",kind+"/1");
      assert.equal(posRes.status,200);
      assert.equal((await posRes.json()).positionTitle,"Root");
      assert.equal((await send("GET",kind+"/42")).status,404);
    }
    const child = await send("POST",kind,manager,{[name]:"Child",[parent]:1});
    assert.equal(child.status,201);
    const childPath = child.headers.get("location").slice(5);
    const childId = Number(childPath.split("/").pop());
    assert.equal((await send("PUT",kind+"/1",manager,{...root,[parent]:childId})).status,409);
    assert.equal((await send("PUT",kind+"/1",manager,{...root,[parent]:1})).status,400);
    assert.equal((await send("PUT",kind+"/1",manager,{[name]:"Updated"})).status,200);
    assert.equal((await (await send("GET",kind)).json()).items.length,2);
    assert.equal((await send("DELETE",kind+"/1",admin)).status,409);
    assert.equal((await send("DELETE",childPath,manager)).status,403);
    assert.equal((await send("DELETE",childPath,admin)).status,204);
    assert.equal((await send("GET",childPath)).status,404);
  });
}

test("User settings are private, validated and independent of tenant settings", async t => {
  const {send} = await setup(t);
  const other = await jwt.issue({sub:2,companyId:1,role:"Member"});
  const settings = {settingsJson:'{"theme":"light"}'};
  for (const value of ["[]","null","not json"," ".repeat(20001)+"{}"]) {
    assert.equal((await send("PUT","settings",undefined,{settingsJson:value})).status,400);
  }
  assert.equal((await send("PUT","settings",undefined,settings)).status,200);
  assert.equal((await (await send("GET","settings")).json()).settingsJson,settings.settingsJson);
  assert.equal((await (await send("GET","settings",other)).json()).updatedAt,null);
});

test("Tasks and children follow assignment, creator, project and department scope", async t => {
  const {send, db} = await setup(t);
  db.exec(`INSERT INTO projects(company_id,id,name,created_at,updated_at) VALUES(1,1,'Project','a','a');
    INSERT INTO tasks(company_id,id,project_id,title,assignee_user_id,created_at,updated_at)
    VALUES(1,8,1,'Private',2,'a','a'), (1,9,1,'Mine',1,'a','a');`);
  assert.deepEqual((await (await send("GET","tasks")).json()).items.map(r=>r.taskId), [9]);
  assert.equal((await send("GET","tasks/8")).status,404);
  assert.equal((await send("GET","tasks/8/comments")).status,404);
  assert.equal((await send("PATCH","tasks/8/subtasks/1/toggle")).status,404);
  assert.equal((await send("POST","tasks")).status,403);
  const report = {taskId:9,bugDescription:"Broken",riskLevel:3};
  assert.equal((await send("POST","bugs",undefined,{...report,taskId:8})).status,404);
  assert.equal((await send("POST","bugs",undefined,report)).status,201);
  assert.equal((await send("GET","bugs")).status,400);
  assert.equal((await (await send("GET","bugs?taskId=9")).json()).items.length,1);
  assert.equal((await send("DELETE","bugs/1")).status,403);
  db.exec("UPDATE users SET role_code=2 WHERE company_id=1 AND id=1");
  const manager = await jwt.issue({...identity,role:"Manager"});
  const resolved = await send("PUT","bugs/1",manager,{...report,status:2});
  assert.ok(Date.parse((await resolved.json()).resolvedAt));
  const reopened = await send("PUT","bugs/1",manager,{...report,status:1});
  assert.equal((await reopened.json()).resolvedAt,null);
  assert.equal((await send("DELETE","bugs/1",manager)).status,204);
  assert.equal((await send("DELETE","tasks/8",manager)).status,404);
  assert.equal((await send("PUT","tasks/8",manager,{expectedVersion:1})).status,404);
  db.exec("UPDATE projects SET manager_id=1 WHERE company_id=1 AND id=1");
  assert.equal((await send("GET","tasks/8",manager)).status,200);
  assert.equal((await send("PUT","tasks/8",manager,{expectedVersion:1,title:"Edited"})).status,200);
  db.exec("UPDATE projects SET manager_id=NULL WHERE company_id=1 AND id=1");
  const created = await send("POST","tasks",manager,{projectId:1,title:"Owned",assigneeUserId:2});
  assert.equal(created.status,201);
  assert.equal((await send("GET","tasks/1",manager)).status,200);
  db.exec(`INSERT INTO departments(company_id,id,department_name,created_at,updated_at) VALUES(1,1,'Ops','a','a');
    INSERT INTO user_org_assignments(company_id,user_id,department_id,updated_at) VALUES(1,1,1,'a'),(1,2,1,'a');`);
  assert.equal((await send("GET","tasks/8",manager)).status,200);
});

test("Daily limits reset at UTC rollover, shed AI, keep health available", async t => {
  const {db, send} = await setup(t);
  db.exec("INSERT INTO tenant_quotas(company_id,max_daily_requests,updated_at) VALUES(1,100,'now')");
  db.exec("INSERT INTO daily_request_usage VALUES(1,'2001-01-01',100),(2,date('now'),96)");
  const agent = "agents/agent1_chatbot/invoke";
  const live = await send("POST", agent);
  assert.equal((await live.json()).error, "AI_BYOK_REQUIRED"); // Phase 8 replaced AI_RESERVATION_UNAVAILABLE stub with real BYOK enforcement.
  db.exec("UPDATE daily_request_usage SET requests=69 WHERE company_id=1");
  assert.equal((await send("GET","notifications")).headers.get("x-tasktune-quota-status"), "quota-warn-70");
  db.exec("UPDATE daily_request_usage SET requests=84 WHERE company_id=1");
  const shed = await send("POST",agent);
  assert.equal(shed.status,503);
  assert.equal(shed.headers.get("retry-after"),"900");
  assert.equal((await send("GET","notifications")).status,200);
  db.exec("UPDATE daily_request_usage SET requests=94 WHERE company_id=1");
  const critical = await send("GET","notifications");
  assert.equal(critical.status,503);
  assert.equal(critical.headers.get("retry-after"),"3600");
  for (const path of ["health/live","health/ready"]) assert.equal((await send("GET",path)).status,200);
  assert.equal(db.prepare("SELECT requests FROM daily_request_usage WHERE company_id=2").get().requests,96);
});

test("Free-tier exclusions use the controller URLs", async t => {
  const {send} = await setup(t);
  for (const [method,path] of [["GET","sessions"],["DELETE","sessions"],["DELETE","sessions/"+crypto.randomUUID()],
    ["GET","mfa/status"],["POST","refresh-token"],["POST","logout"],["POST","mfa/setup"],
    ["POST","mfa/enable"],["POST","mfa/disable"]]) {
    assert.equal((await send(method,"auth/"+path)).status,503);
  }
  for (const [method,path] of [["GET","tasks/1/attachments"],["POST","tasks/1/attachments"],
    ["DELETE","tasks/1/attachments/2"],["GET","tasks/1/attachments/2"],["POST","auth/reset-password"]]) {
    assert.equal((await send(method,path)).status,501);
  }
});

test("Notification access requires valid role and session owner", async t => {
  const {request,db} = await setup(t);
  assert.equal((await request("GET", "", "")).status, 401);
  assert.equal((await request("GET", "", "a.b.%%%")).status, 401);
  for (const claims of [{companyId:2}, {sub:2}, {sub:true}, {sub: [1]}, {companyId:1e20}]) {
    assert.equal((await request("GET", "", await jwt.issue({...identity,...claims}))).status, 401);
  }
  for (const role of ["constructor", "__proto__", ["Admin"]]) {
    assert.equal((await request("GET", "", await jwt.issue({...identity,role}))).status, 403);
  }
  assert.equal((await request("GET","",await jwt.issue({...identity,role:"Admin"}))).status,403);
  db.exec("UPDATE users SET role_code=4 WHERE company_id=1 AND id=1");
  assert.equal((await request("GET")).status,403);
  const ceo = await jwt.issue({...identity,role:"CEO"});
  assert.equal((await request("GET","",ceo)).status,200);
  db.exec("UPDATE users SET is_active=0 WHERE company_id=1 AND id=1");
  assert.equal((await request("GET","",ceo)).status,403);
  db.exec("UPDATE users SET is_active=1 WHERE company_id=1 AND id=1; UPDATE companies SET status='Suspended' WHERE id=1");
  assert.equal((await request("GET","",ceo)).status,403);
});

test("Notification lifecycle is scoped to user and tenant, including bulk updates", async t => {
  const {request, db} = await setup(t);
  const list = async () => (await request("GET")).json();
  assert.deepEqual(await list(), [{notificationId:1, notificationType:"Task", title:"Title", message:"Message",
    relatedTaskId:null, relatedProjectId:null, isRead:false, sentAt:"2026-01-01", readAt:null}]);
  assert.equal((await request("PUT","/2/mark-read")).status,404);
  assert.equal((await request("DELETE","/2")).status,404);
  assert.equal((await request("PUT","/1/mark-read")).status,200);
  const [item] = await list();
  assert.equal(item.isRead,true);
  assert.ok(Date.parse(item.readAt));
  db.exec("INSERT INTO notifications(company_id,id,user_id,notification_type,title,message,sent_at) VALUES(1,3,1,'Task','More','Text','2026-02-01')");
  assert.equal((await request("POST","/mark-all-read")).status,200);
  const [recent, original] = await list();
  assert.equal(original.readAt,item.readAt);
  assert.equal(recent.isRead,true);
  assert.equal((await request("DELETE","/1")).status,204);
  assert.equal((await request("DELETE","/1")).status,404);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE (company_id<>1 OR user_id<>1) AND is_read=0").get().n,3);
});

test("Newest 100 notifications only", async t => {
  const {request, db} = await setup(t);
  for (let id=3; id<=103; id++) {
    db.prepare("INSERT INTO notifications(company_id,id,user_id,notification_type,title,message,sent_at) VALUES(1,?,1,'Task','More','Text','2026-02-01')").run(id);
  }
  const items = await (await request("GET")).json();
  assert.equal(items.length,100);
  assert.equal(items[0].notificationId,103);
  assert.equal(items.at(-1).notificationId,4);
});
