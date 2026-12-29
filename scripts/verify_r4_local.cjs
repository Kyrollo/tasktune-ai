// Local only. Use the Miniflare and esbuild packages from the Wrangler toolchain.
const { Miniflare, convertV4MiniflareOptions } = require("miniflare");
const { buildSync } = require("esbuild");
const { readFileSync, readdirSync } = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function main() {
  const root = path.join(__dirname, "../workers");
  const entry = path.join(root, "r4-2-gateway/src/index.mjs");
  const { WebCryptoJwtService } = await import(pathToFileURL(path.join(root, "r4-2-gateway/src/core/auth_boundary.mjs")));
  const JWT_SECRET = crypto.randomUUID();
  const script = buildSync({entryPoints:[entry], bundle:true, write:false, format:"esm", platform:"browser"}).outputFiles[0].text;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script, host:"127.0.0.1", compatibilityDate:"2026-04-01",
    d1Databases: ["DB"], bindings:{ JWT_SECRET, ENFORCE_DAILY_QUOTA:"true" },
    outboundService: () => new Response(null, {status:403}),
  }));
  try {
    const db = await mf.getD1Database("DB");
    const first = await db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='users'").first();
    assert.equal(first.n,0);
    for (const folder of ["api","r4-2-gateway"]) {
      const dir = path.join(root,folder,"migrations");
      for (const file of readdirSync(dir).filter(f=>f.endsWith(".sql")).sort()) {
        const sql = readFileSync(path.join(dir,file),"utf8").replace(/^\s*--.*$/gm,"");
        // The current scripts contain no triggers. Keep quoted semicolons inside statements.
        const statements = sql.match(/(?:[^;']|'(?:''|[^'])*')+;/g);
        assert.equal(statements.join("").trim(),sql.trim());
        await db.batch(statements.map(s=>db.prepare(s)));
        console.log("Applied locally",file);
      }
    }
    assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results,[]);
    await db.batch([
      db.prepare("INSERT INTO companies(id,name,slug,created_at,updated_at) VALUES(1,'One','one','a','a')"),
      db.prepare("INSERT INTO users(company_id,id,email,display_name,role,password_hash,created_at,updated_at) VALUES(1,1,'a@example.invalid','A','Member','fixture','a','a')"),
      db.prepare("INSERT INTO notifications(company_id,id,user_id,notification_type,title,message,sent_at) VALUES(1,1,1,'Task','Title','Message','2026-01-01')"),
    ]);
    const token = await new WebCryptoJwtService(JWT_SECRET).issue({sub:1, companyId:1, role:"Member"});
    const send = (suffix="", method="GET") => mf.dispatchFetch("http://localhost/api/notifications"+suffix,
      { method, headers:{authorization:"Bearer "+token} });
    const samples = [];
    for (let i=0;i<30;i++) {
      const start = performance.now();
      const response = await send();
      assert.equal(response.status,200);
      assert.equal((await response.json())[0].notificationId,1);
      samples.push(performance.now()-start);
    }
    samples.sort((a,b)=>a-b);
    console.log("GET notifications, local ms, n=30", {p50:samples[14],p95:samples[28]});
    assert.equal((await send("/1/mark-read","PUT")).status,200);
    assert.equal((await send("/1","DELETE")).status,204);
    assert.deepEqual(await (await send()).json(),[]);
    assert.equal((await db.prepare("SELECT requests FROM daily_request_usage WHERE company_id=1").first()).requests,33);
    await db.prepare("UPDATE users SET role_code=5 WHERE company_id=1 AND id=1").run();
    assert.equal((await send()).status,403);
    const admin = await new WebCryptoJwtService(JWT_SECRET).issue({sub:1, companyId:1, role:"Admin"});
    const write = (route,method,body) => mf.dispatchFetch("http://localhost/api/"+route,
      {method,headers:{authorization:"Bearer "+admin},body:JSON.stringify(body)});
    assert.equal((await write("departments","POST",{departmentName:"Engineering"})).status,201);
    assert.equal((await write("departments/1","PUT",{departmentName:"Platform"})).status,200);
    assert.equal((await write("positions","POST",{positionTitle:"Engineer",departmentId:1})).status,201);
    assert.equal((await write("departments/1","DELETE")).status,409);
    assert.equal((await write("positions/1","DELETE")).status,204);
    assert.equal((await write("departments/1","DELETE")).status,204);
    console.log("Local D1 and bundled gateway PASS");
    if (process.argv.includes("--browser")) await browserSmoke(await mf.ready);
  } finally {
    await mf.dispose();
  }
}

async function browserSmoke(url) {
  assert.equal(url.hostname,"127.0.0.1");
  const {spawn} = require("node:child_process");
  const frontend = path.resolve(__dirname,"../tasktune-frontend");
  process.env.E2E_API_URL = url.origin;
  const {preview} = await import(pathToFileURL(path.join(frontend,"node_modules/vite/dist/node/index.js")));
  const server = await preview({root:frontend,preview:{host:"127.0.0.1",port:0}});
  try {
    const base = "http://127.0.0.1:" + server.httpServer.address().port;
    const child = spawn(process.execPath,["node_modules/@playwright/test/cli.js","test","--reporter=list",
      "--grep","renders login|health endpoint is reachable|enforces strict SPA","--retries=0",
      "--output="+require("node:fs").mkdtempSync(path.join(require("node:os").tmpdir(),"r4-browser-"))],
      {cwd:frontend,env:{...process.env,E2E_BASE_URL:base},stdio:"inherit",windowsHide:true});
    const [exit] = await require("node:events").once(child,"exit");
    assert.equal(exit,0);
  } finally {
    server.httpServer.close();
    server.httpServer.closeAllConnections();
  }
}
main().catch(err=>{console.error(err.message);process.exitCode=1;});
