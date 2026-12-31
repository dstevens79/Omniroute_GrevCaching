// Run after build.cjs with a clean v3.8.56 checkout as argument. Only temp copies are modified.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { gzipSync, gunzipSync } = require("node:zlib");
const base = require("./base.json");
const input = path.resolve(process.argv[2]);
const installer = path.resolve(__dirname, "../dist/grevcaching.cjs");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "grev test "));
const root = path.join(scratch, "OmniRoute");
const file = (f) => path.join(root, f);
const read = (f) => (fs.existsSync(file(f)) ? fs.readFileSync(file(f)) : null);
function write(f, content) {
  fs.mkdirSync(path.dirname(file(f)), { recursive: true });
  fs.writeFileSync(file(f), content);
}
function run(action, match, exit = 0, program = installer) {
  const res = spawnSync(process.execPath, [program, action], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, OMNIROUTE_DIR: "", NEXT_DIST_DIR: "" },
  });
  assert.equal(res.status, exit, res.stderr + res.stdout);
  assert.match(res.stderr + res.stdout, match);
}
try {
  for (const name of [
    "package.json",
    ...Object.keys(base).filter((f) => base[f]),
  ]) {
    write(name, fs.readFileSync(path.join(input, name)));
  }
  write(".env", "sentinel");
  write("data/storage.sqlite", "sentinel");
  const target = "open-sse/handlers/chatCore.ts";
  write(target, read(target).toString().replace(/\r?\n/g, "\r\n"));
  const snapshot = () =>
    Object.fromEntries(
      [
        ...Object.keys(base),
        "package.json",
        ".env",
        "data/storage.sqlite",
        ".grevcaching/state.json",
        ".grevcaching/manage.cjs",
      ].map((f) => [f, read(f)]),
    );
  const original = snapshot();
  const clean = () => {
    for (const [name, bytes] of Object.entries(original))
      assert.ok(
        bytes === null ? read(name) === null : bytes.equals(read(name)),
        name,
      );
  };
  write(
    "package.json",
    JSON.stringify({ name: "omniroute", version: "0.0.1" }),
  );
  run("install", /supports/, 1);
  write("package.json", original["package.json"]);
  write(target, "local edit");
  run("install", /Nothing written/, 1);
  write(target, original[target]);
  clean();
  run("check", /Compatible/);
  clean();
  if (process.argv[3]) {
    run("install", /installed/, 0, path.resolve(process.argv[3]));
    run("update", /installed/);
  } else {
    run("install", /installed/);
  }
  for (const name of Object.keys(base)) {
    const expected = fs.readFileSync(path.join(__dirname, "../source", name), "utf8");
    assert.equal(read(name).toString().replace(/\r\n/g, "\n"), expected.replace(/\r\n/g, "\n"), name);
  }
  assert.ok(read(target).includes("gatewayRetrieval"));
  assert.ok(read("open-sse/handlers/chatCore/workingContext.ts").includes("context_objective"));
  assert.ok(read("src/lib/memory/snapshot.ts").includes("memoriesCurrent"));
  assert.ok(read("src/lib/db/migrations/20261230205716_rollover_samples.sql").includes("rollover_samples"));
  assert.equal(JSON.parse(read(".grevcaching/state.json")).version, "1.0.5");
  assert.equal(read(".env").toString(), "sentinel");
  assert.equal(read("data/storage.sqlite").toString(), "sentinel");
  run("install", /Already current/);
  const installed = read(target);
  write(target, "local edit");
  run("uninstall", /Nothing written/, 1);
  assert.equal(read(target).toString(), "local edit");
  write(target, installed);
  const program = fs.readFileSync(installer, "utf8");
  const packed = program.match(/Buffer.from\("([0-9a-zA-Z+/=]{1000,})"/)[1];
  const data = JSON.parse(gunzipSync(Buffer.from(packed, "base64")));
  data.version = "99.0.0";
  data.files[target].text += "\n// test upgrade\n";
  write(
    "new.cjs",
    program.replace(packed, gzipSync(JSON.stringify(data)).toString("base64")),
  );
  run("update", /99\.0\.0 installed/, 0, file("new.cjs"));
  assert.ok(read(target).includes("test upgrade"));
  run("uninstall", /restored/, 0, file(".grevcaching/manage.cjs"));
  clean();
  run("uninstall", /already absent/);
  console.log(
    "PASS compatibility, conflict handling, install, repeat, upgrade, offline uninstall, byte restoration and data preservation",
  );
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
