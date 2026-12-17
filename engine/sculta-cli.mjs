import { spawn } from "node:child_process";
import { lstat, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const PKG_NAME = "sculta-3d";
const PKG_VERSION = "0.4.6";
const OUT_FILE = "mesh.glb";
const MAX_SCRIPT_BYTES = 32768;
const MAX_OUT_BYTES = 12 * 1024 * 1024;
const MAX_LOG_BYTES = 8192;
const MAX_ERR_CHARS = 1024;
const DEFAULT_TIMEOUT_MS = 12000;


function isSubpath(parent, child) {
  const rel = relative(parent, child);
  return Boolean(rel) && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function getPermissionFlag() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 12)) {
    throw new Error(`Node >= 22.12 required for the Sculta adapter (found ${process.versions.node})`);
  }
  return major >= 24 || (major === 23 && minor >= 5) || (major === 22 && minor >= 13)
    ? "--permission"
    : "--experimental-permission";
}

// Resolve and verify peer sculta-3d@0.4.6 package and sibling CLI entry.
async function resolveSculta() {
  const permissionFlag = getPermissionFlag();
  const entryUrl = import.meta.resolve(PKG_NAME);
  if (!entryUrl.startsWith("file:")) throw new Error("Unsupported sculta-3d module URL");

  const entryPath = await realpath(fileURLToPath(entryUrl));
  const libDir = dirname(entryPath);
  const pkgDir = await realpath(resolve(libDir, ".."));
  const pkgJsonPath = await realpath(join(pkgDir, "package.json"));
  if (!isSubpath(pkgDir, entryPath) || !isSubpath(pkgDir, pkgJsonPath)) {
    throw new Error("Resolved sculta-3d paths escape package root");
  }
  if (!(await lstat(pkgJsonPath)).isFile()) throw new Error("sculta-3d package.json is not a regular file");

  const pkg = JSON.parse(await readFile(pkgJsonPath, "utf8"));
  if (pkg?.name !== PKG_NAME || pkg?.version !== PKG_VERSION) {
    throw new Error(`Expected ${PKG_NAME}@${PKG_VERSION}, found ${pkg?.name ?? "unknown"}@${pkg?.version ?? "unknown"}`);
  }

  const binRel = typeof pkg.bin === "string"
    ? pkg.bin
    : pkg.bin && typeof pkg.bin === "object" ? (pkg.bin.sculta ?? pkg.bin[PKG_NAME]) : null;
  if (typeof binRel !== "string" || !binRel.trim()) throw new Error("Missing sculta-3d package.json bin entry");

  const cliPath = await realpath(resolve(libDir, "../bin/sculta.mjs"));
  const declaredBin = await realpath(resolve(pkgDir, binRel));
  if (cliPath !== declaredBin || !isSubpath(pkgDir, cliPath) || !(await lstat(cliPath)).isFile()) {
    throw new Error("Verified sculta CLI path mismatch or non-regular file");
  }
  return { pkgDir, cliPath, version: pkg.version, permissionFlag };
}

function abortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const err = new Error(signal?.reason ? String(signal.reason) : "Sculta execution aborted");
  err.name = "AbortError";
  return err;
}

function buildCleanEnv() {
  const env = {};
  if (process.platform === "win32") {
    const sysRoot = process.env.SystemRoot || process.env.SYSTEMROOT;
    if (sysRoot) env.SystemRoot = sysRoot;
  }
  return env;
}

// Wait for close, including after a timeout, so Windows can release the file.
function runChild(execPath,args,options,input,{signal,timeout}) {
  return new Promise((ok,fail)=>{
    signal?.throwIfAborted();
    const child=spawn(execPath,args,options);
    let error,log='';
    const stop=reason=>{error??=reason;child.kill('SIGKILL')};
    const abort=()=>stop(abortError(signal));
    const timer=setTimeout(()=>stop(new Error('Sculta timed out')),timeout);
    signal?.addEventListener('abort',abort,{once:true});
    child.once('error',e=>{error??=e});
    child.stdout.resume();
    child.stdin.on('error',()=>{});
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',s=>{if(log.length<MAX_LOG_BYTES)log+=s.slice(0,MAX_LOG_BYTES-log.length)});
    child.once('close',(code,exitSignal)=>{
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      if(error)fail(error);else ok({code,exitSignal,stderr:log})
    });
    child.stdin.end(input)
  })
}

export async function scultaStatus() {
  try {
    const { version } = await resolveSculta();
    return { available: true, version };
  } catch {
    return { available: false };
  }
}

export async function runSculta(script, { scene = true, signal, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof script !== "string") throw new TypeError("Sculta script must be a string");
  if (!script.trim()||script.includes("\0")||!script.isWellFormed()||typeof scene!=="boolean") throw new TypeError("Expected UTF-8 geometry and a boolean scene flag");
  const inputBytes = Buffer.from(script, "utf8");
  if (inputBytes.length < 1 || inputBytes.length > MAX_SCRIPT_BYTES) {
    throw new RangeError(`Sculta script must be 1..${MAX_SCRIPT_BYTES} UTF-8 bytes`);
  }
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new RangeError("Sculta timeout must be a positive number");
  }
  if (signal?.aborted) throw abortError(signal);

  const { pkgDir, cliPath, permissionFlag } = await resolveSculta();
  const pkgWildcard = pkgDir.endsWith(sep) ? `${pkgDir}*` : `${pkgDir}${sep}*`;

  let tmpDir = null;
  try {
    const parent=await realpath(tmpdir());
    const created=await mkdtemp(join(parent,"salt-sculta-"));
    if(dirname(created)!==parent||await realpath(created)!==created)throw new Error('Invalid temporary workspace');
    tmpDir=created;
    if (signal?.aborted) throw abortError(signal);

    const outPath = join(tmpDir, OUT_FILE);
    const args = [
      permissionFlag,
      `--allow-fs-read=${pkgDir}`,
      `--allow-fs-read=${pkgWildcard}`,
      `--allow-fs-read=${outPath}`,
      `--allow-fs-write=${outPath}`,
      "--wasm-max-mem-pages=4096", "--max-old-space-size=96",
      cliPath,
      "eval",
      "--strict",
      ...(scene ? ["--scene"] : []),
      "--out",
      OUT_FILE,
      "-",
    ];

    const res = await runChild(
      process.execPath,
      args,
      { cwd: tmpDir, env: buildCleanEnv(), shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
      inputBytes,
      { signal, timeout }
    );

    if (res.code !== 0) {
      const detail = res.stderr.slice(0, MAX_ERR_CHARS);
      const reason = res.code === 3 ? "strict manifold check failed"
        : res.code === 2 ? "invalid CLI usage"
        : res.code !== null ? `exited with code ${res.code}`
        : `terminated by signal ${res.exitSignal ?? "unknown"}`;
      throw new Error(detail ? `Sculta ${reason}: ${detail}` : `Sculta ${reason}`);
    }

    const stat = await lstat(outPath);
    if (!stat.isFile()) throw new Error("Sculta output is not a regular file");
    if (stat.size < 1) throw new Error("Sculta produced an empty GLB output");
    if (stat.size > MAX_OUT_BYTES) throw new Error(`Sculta output exceeds 12 MiB limit (${stat.size} bytes)`);

    const buf = await readFile(outPath);
    if (buf.length < 1 || buf.length > MAX_OUT_BYTES) {
      throw new Error(`Sculta output size invalid (${buf.length} bytes)`);
    }
    return buf;
  } finally {
    if (tmpDir) {
      await rm(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  }
}
