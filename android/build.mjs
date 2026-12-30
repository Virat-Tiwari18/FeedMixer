// Builds a signed APK with the plain Android tools, no Gradle: node android/build.mjs [--install]
// Needs ANDROID_TOOLS: a folder holding the unzipped JDK 17, platform-tools, build-tools 34 and platform 34.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url)), root = dirname(here), out = join(here, "build");
const tools = process.env.ANDROID_TOOLS ?? join(root, "..", ".android-tools");
const find = (name, dir = tools, depth = 4) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isFile() && e.name === name) return join(dir, name);
  if (depth) for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) { const f = find(name, join(dir, e.name), depth - 1); if (f) return f; }
};
const need = (n) => find(n) ?? (() => { throw new Error(`${n} not found under ${tools}`); })();
const exe = process.platform === "win32" ? ".exe" : "";
const java = need("java" + exe), javac = need("javac" + exe), jar = need("jar" + exe), aapt2 = need("aapt2" + exe), zipalign = need("zipalign" + exe), platform = need("android.jar");
const run = (c, ...a) => execFileSync(c, a, { stdio: ["ignore", "inherit", "inherit"] });
const files = (d, ext) => readdirSync(d, { recursive: true }).map((f) => join(d, f)).filter((f) => f.endsWith(ext));

if (!existsSync(join(root, "app/data/feed.json"))) throw new Error("Run npm run collect first: the app ships with a feed");
rmSync(out, { recursive: true, force: true });
for (const d of ["assets", "classes", "dex"]) mkdirSync(join(out, d), { recursive: true });
cpSync(join(root, "app"), join(out, "assets/www"), { recursive: true, filter: (f) => !f.endsWith("sw.js") });

run(aapt2, "compile", "--dir", join(here, "res"), "-o", join(out, "res.zip"));
const code = Math.floor(Date.now() / 6e4); // always rises, so a new build installs over the old one
run(aapt2, "link", "-I", platform, "--manifest", join(here, "AndroidManifest.xml"), "--min-sdk-version", "26", "--target-sdk-version", "34",
  "--version-code", String(code), "--version-name", JSON.parse(readFileSync(join(root, "package.json"))).version, "-o", join(out, "raw.apk"), join(out, "res.zip"));
run(javac, "--release", "11", "-Xlint:-options", "-encoding", "UTF-8", "-cp", platform, "-d", join(out, "classes"), ...files(join(here, "src"), ".java"));
run(java, "-cp", need("d8.jar"), "com.android.tools.r8.D8", "--release", "--min-api", "26", "--lib", platform, "--output", join(out, "dex"), ...files(join(out, "classes"), ".class"));
// jar adds the assets too: on Windows aapt2 writes their folders with backslashes, which Android cannot open.
run(jar, "uMf", join(out, "raw.apk"), "-C", join(out, "dex"), "classes.dex", "-C", out, "assets");
run(zipalign, "-f", "4", join(out, "raw.apk"), join(out, "aligned.apk"));

// Keep this key: Android only accepts an update signed with the same one.
const keyDir = join(root, ".local/android-key"), ks = join(keyDir, "feedmixer.p12"), pass = join(keyDir, "password.txt");
if (!existsSync(ks)) {
  mkdirSync(keyDir, { recursive: true });
  writeFileSync(pass, randomBytes(18).toString("hex"));
  run(need("keytool" + exe), "-genkeypair", "-keystore", ks, "-storetype", "PKCS12", "-storepass:file", pass, "-alias", "feedmixer", "-keyalg", "RSA", "-keysize", "3072", "-validity", "10000", "-dname", "CN=FeedMixer");
}
const apk = join(out, "FeedMixer.apk");
run(java, "-jar", need("apksigner.jar"), "sign", "--ks", ks, "--ks-pass", "file:" + pass, "--out", apk, join(out, "aligned.apk"));
run(java, "-jar", need("apksigner.jar"), "verify", apk);
console.log("Built", apk);
if (process.argv.includes("--install")) run(need("adb" + exe), "install", "-r", apk);
