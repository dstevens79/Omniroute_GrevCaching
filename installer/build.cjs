"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { gzipSync } = require("node:zlib");
process.chdir(path.resolve(__dirname, ".."));
const version = "1.0.5",
  base = "3.8.56",
  files = {};
for (const [file, original] of Object.entries(require("./base.json"))) {
  const text = fs.readFileSync("source/" + file, "utf8").replace(/\r\n/g, "\n");
  files[file] = { original, text };
}
for (const dir of ["open-sse", "src"]) {
  const root = path.join("source", dir);
  for (const name of fs.readdirSync(root, { recursive: true })) {
    const file = dir + "/" + name.split(path.sep).join("/");
    if (fs.statSync(path.join(root, name)).isFile() && !Object.hasOwn(files, file))
      throw new Error("Missing installer manifest entry for " + file);
  }
}
const data = gzipSync(JSON.stringify({ version, base, files }), {
  level: 9,
}).toString("base64");
const program = fs
  .readFileSync("installer/manage.cjs", "utf8")
  .replace(/\r\n/g, "\n")
  .replace("__BUNDLE__", data);
const sha = crypto.createHash("sha256").update(program).digest("hex");
const url =
  "https://github.com/dstevens79/Omniroute_GrevCaching/releases/download/v" +
  version +
  "/grevcaching.cjs";
fs.mkdirSync("dist", { recursive: true });
fs.writeFileSync("dist/grevcaching.cjs", program);
for (const name of ["install.sh", "install.ps1"]) {
  fs.writeFileSync(
    name,
    fs
      .readFileSync("installer/" + name + ".in", "utf8")
      .replace(/\r\n/g, "\n")
      .replace("@SHA@", sha)
      .replace("@URL@", url),
  );
}
console.log("v" + version + " " + sha);
