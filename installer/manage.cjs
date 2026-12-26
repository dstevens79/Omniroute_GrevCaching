// The release builder embeds the exact integration files in this standalone Node program.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { gunzipSync } = require("node:zlib");
const { spawnSync } = require("node:child_process");
const payload = JSON.parse(gunzipSync(Buffer.from("__BUNDLE__", "base64")));
const action = process.argv[2] || "install";
const hash = (data) => createHash("sha256").update(data).digest("hex");
const normalize = (data) => data.toString("utf8").replace(/\r\n/g, "\n");
const digest = (data) => (data === null ? null : hash(normalize(data)));
const fail = (msg) => {
  throw new Error(msg);
};
function findRoot() {
  const explicit = process.argv[3] || process.env.OMNIROUTE_DIR;
  const here = process.cwd();
  const candidates = explicit
    ? [explicit]
    : [here, path.join(here, "OmniRoute"), path.join(here, "omniroute")];
  if (!explicit && path.basename(__dirname) === ".grevcaching")
    candidates.unshift(path.dirname(__dirname));
  if (!explicit) {
    for (let d = path.dirname(here); d !== path.dirname(d); d = path.dirname(d))
      candidates.push(d);
  }
  for (const d of candidates) {
    const file = path.join(d, "package.json");
    if (!fs.existsSync(file)) continue;
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    if (pkg.name !== "omniroute") continue;
    if (pkg.version !== payload.base)
      fail(
        "Found OmniRoute " +
          pkg.version +
          ". This release supports " +
          payload.base +
          " only.",
      );
    if (
      !fs.existsSync(path.join(d, "src", "app")) ||
      !fs.existsSync(path.join(d, "open-sse", "handlers", "chatCore.ts"))
    )
      fail(
        "This is a packaged installation. GrevCaching needs the OmniRoute source folder.",
      );
    return fs.realpathSync(d);
  }
  fail("Run from your OmniRoute source folder or set OMNIROUTE_DIR.");
}
function safe(file) {
  if (
    !/^(src|open-sse|\.grevcaching)\/[a-zA-Z0-9_.()/-]+$/.test(file) ||
    file.includes("..")
  )
    fail("Invalid path: " + file);
  let current = ".";
  for (const part of file.split("/")) {
    current = path.join(current, part);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink())
      fail("Refusing linked path: " + current);
  }
}
function read(file) {
  safe(file);
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}
function write(file, bytes) {
  safe(file);
  if (bytes === null) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + ".tmp-" + randomUUID();
  try {
    fs.writeFileSync(temp, bytes, {
      flag: "wx",
      mode: fs.statSync(file, { throwIfNoEntry: false })?.mode ?? 0o644,
    });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
function query(cmd, args) {
  const p = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
  });
  return p.status === 0 ? p.stdout.trim() : "";
}
function service() {
  if (process.platform === "linux" && fs.existsSync("/run/systemd/system")) {
    const name = "omniroute.service";
    const dir = query("systemctl", [
      "show",
      name,
      "--property=WorkingDirectory",
      "--value",
    ]);
    if (
      dir === process.cwd() &&
      query("systemctl", ["is-active", name]) === "active"
    )
      return ["systemctl", ["--no-ask-password", "restart", name]];
  }
  const pmHome =
    process.env.PM2_HOME || path.join(require("node:os").homedir(), ".pm2");
  if (
    process.platform !== "win32" &&
    fs.existsSync(path.join(pmHome, "rpc.sock"))
  ) {
    const list = JSON.parse(query("pm2", ["jlist"]) || "[]");
    const ids = list
      .filter(
        (p) =>
          p.pm2_env?.pm_cwd === process.cwd() &&
          p.pm2_env.status === "online" &&
          /^omniroute$/i.test(p.name),
      )
      .map((p) => String(p.pm_id));
    if (ids.length) return ["pm2", ["restart", ...ids]];
  }
}
function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: "inherit", windowsHide: true });
  if (r.error || r.status !== 0) fail(cmd + " " + args.join(" ") + " failed.");
}
function main() {
  if (!["install", "update", "uninstall", "check"].includes(action))
    fail("Use install, update, check or uninstall.");
  process.chdir(findRoot());
  console.log("OmniRoute " + payload.base + " in " + process.cwd());
  const stateFile = ".grevcaching/state.json",
    manager = ".grevcaching/manage.cjs";
  const oldState = read(stateFile),
    oldManager = read(manager);
  const old = oldState && JSON.parse(oldState);
  if (
    old &&
    (old.base !== payload.base ||
      !old.files ||
      !oldManager ||
      hash(oldManager) !== old.manager)
  )
    fail("Invalid GrevCaching state. Check .grevcaching before continuing.");
  if (!old && (oldManager || fs.existsSync(".grevcaching")))
    fail("Unrecognized .grevcaching directory. No changes made.");
  if (!old && action === "uninstall") {
    console.log("GrevCaching is already absent.");
    return;
  }
  if (!old && action === "update") fail("Install GrevCaching first.");
  const removing = action === "uninstall";
  const before = new Map(),
    after = new Map(),
    records = {},
    conflicts = [];
  for (const file of new Set([
    ...Object.keys(payload.files),
    ...Object.keys(old?.files || {}),
  ])) {
    if (!/^(src|open-sse)\//.test(file)) fail("Unexpected source path.");
    const current = read(file),
      prev = old?.files[file],
      entry = payload.files[file];
    if (digest(current) !== (prev ? prev.installed : entry.original)) {
      conflicts.push(file);
      continue;
    }
    const original = prev
      ? prev.backup === null
        ? null
        : Buffer.from(prev.backup, "base64")
      : current;
    if (prev && (original === null ? null : hash(original)) !== prev.checksum)
      fail("Damaged backup for " + file);
    if (entry && digest(original) !== entry.original)
      fail("Different source baseline for " + file);
    let next = original;
    if (entry && !removing) {
      const text = original?.includes("\r\n")
        ? entry.text.replace(/\n/g, "\r\n")
        : entry.text;
      next = Buffer.from(text);
      records[file] = {
        backup: original?.toString("base64") ?? null,
        checksum: original === null ? null : hash(original),
        installed: digest(next),
      };
    }
    if (
      digest(current) !== digest(next) ||
      (removing && original && !original.equals(current))
    ) {
      before.set(file, current);
      after.set(file, next);
    }
  }
  if (conflicts.length)
    fail(
      "Local changes or incompatible files. Nothing written:\n" +
        conflicts.join("\n"),
    );
  if (action === "check") {
    console.log("Compatible. Installed: " + (old?.version || "none"));
    return;
  }
  const managerBytes = fs.readFileSync(__filename);
  if (!removing && old && !after.size && old.manager === hash(managerBytes)) {
    console.log("Already current: " + payload.version);
    return;
  }
  const production = fs.existsSync(
    path.join(process.env.NEXT_DIST_DIR || ".build/next", "BUILD_ID"),
  );
  const restart = service();
  const build = () =>
    process.platform === "win32"
      ? run("cmd.exe", ["/d", "/c", "npm run build"])
      : run("npm", ["run", "build"]);
  const changed = [];
  const state = Buffer.from(
    JSON.stringify({
      version: payload.version,
      base: payload.base,
      manager: hash(managerBytes),
      files: records,
    }),
  );
  const lock = fs.openSync(".grevcaching.lock", "wx");
  try {
    if (!removing) {
      write(stateFile, state);
      write(manager, managerBytes);
    }
    for (const [file, next] of after) {
      if (digest(read(file)) !== digest(before.get(file)))
        fail("File changed during install: " + file);
      write(file, next);
      changed.push(file);
    }
    if (production && changed.length) build();
    if (restart && changed.length) run(...restart);
    if (removing) {
      write(manager, null);
      write(stateFile, null);
    }
  } catch (err) {
    for (const file of changed.reverse()) write(file, before.get(file));
    write(manager, oldManager);
    write(stateFile, oldState);
    if (production && changed.length) {
      console.error("Restored previous sources. Rebuilding previous version.");
      build();
      if (restart) run(...restart);
    }
    throw err;
  } finally {
    fs.closeSync(lock);
    fs.unlinkSync(".grevcaching.lock");
    try {
      fs.rmdirSync(".grevcaching");
    } catch {}
  }
  console.log(
    removing
      ? "GrevCaching uninstalled. Original files restored."
      : "GrevCaching " +
          payload.version +
          " installed. Backups: .grevcaching/state.json",
  );
  if (!restart)
    console.log(
      production
        ? "Restart your OmniRoute process."
        : "Dev servers reload changes. If stopped, start OmniRoute as usual.",
    );
}
try {
  main();
} catch (err) {
  console.error("GrevCaching: " + err.message);
  process.exitCode = 1;
}
