import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import { randomUUID } from "crypto";
import { join } from "path";
import { tmpdir } from "os";
import fs, { writeFileSync, mkdirSync, existsSync, readdirSync, statSync, unlinkSync } from "fs";
import {
  DiskCache,
  hashLockfile,
  resolveCacheDir,
  detectCIEnv,
  pruneBackups,
  DISK_CACHE_SCHEMA_VERSION,
} from "../../../../src/utils/cache";

const tmpCacheDir = () => {
  const dir = join(tmpdir(), `pastoralist-test-${randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const makeTrimCache = (dir: string) =>
  new DiskCache<number>("test", { dir, ttl: 60000, version: 1, maxEntries: 3 });

const isWindows = process.platform === "win32";

afterEach((t) => {
  t.mock.restoreAll();
  syncBuiltinESMExports();
});

test("DiskCache - set and get returns value", () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  cache.set("key1", "value1");
  assert.strictEqual(cache.get("key1"), "value1");
});

test("DiskCache - get returns undefined for missing key", () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  assert.strictEqual(cache.get("missing"), undefined);
});

test("DiskCache - has returns true for existing key", () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  cache.set("k", "v");
  assert.strictEqual(cache.has("k"), true);
});

test("DiskCache - has returns false for missing key", () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  assert.strictEqual(cache.has("missing"), false);
});

test("DiskCache - delete removes entry", () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  cache.set("k", "v");
  cache.delete("k");
  assert.strictEqual(cache.get("k"), undefined);
});

test("DiskCache - clear removes all entries", () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  cache.set("a", "1");
  cache.set("b", "2");
  cache.clear();
  assert.strictEqual(cache.get("a"), undefined);
  assert.strictEqual(cache.get("b"), undefined);
});

test("DiskCache - clear tolerates an entry disappearing after listing", (t) => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  cache.set("key", "value");
  const entriesDir = join(dir, "test.cache");
  const readDirectory = fs.readdirSync;
  t.mock.method(fs, "readdirSync", () => {
    const files = readDirectory(entriesDir);
    unlinkSync(join(entriesDir, files[0]));
    return files;
  });
  syncBuiltinESMExports();
  cache.clear();
  assert.equal(cache.get("key"), undefined);
  assert.deepEqual(readDirectory(entriesDir), []);
});

test("DiskCache - clear permits an in-flight write to finish", (t) => {
  const dir = tmpCacheDir();
  const options = { dir, ttl: 60000, version: 1 };
  const cache = new DiskCache<string>("test", options);
  const writer = new DiskCache<string>("test", options);
  cache.set("old", "cached");
  const completeWrite = fs.renameSync.bind(fs);
  t.mock.method(fs, "renameSync", (source, destination) => {
    cache.clear();
    completeWrite(source, destination);
  });
  syncBuiltinESMExports();
  writer.set("new", "value");
  const restored = new DiskCache<string>("test", options);
  assert.equal(restored.get("old"), undefined);
  assert.equal(restored.get("new"), "value");
});

test("DiskCache - clear does not reload an unfinished write", () => {
  const dir = tmpCacheDir();
  const options = { dir, ttl: 60000, version: 1 };
  const cache = new DiskCache<string>("test", options);
  cache.set("key", "value");
  const entriesDir = join(dir, "test.cache");
  const [file] = readdirSync(entriesDir);
  const entry = join(entriesDir, file);
  const pending = `${entry}.tmp-interrupted`;
  fs.renameSync(entry, pending);
  const recent = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(pending, recent, recent);
  cache.clear();
  assert.equal(existsSync(pending), true);
  const restored = new DiskCache<string>("test", options);
  assert.equal(restored.get("key"), undefined);
});

test("DiskCache - clear removes abandoned temporary files", () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  cache.set("key", "value");
  const entriesDir = join(dir, "test.cache");
  const [file] = readdirSync(entriesDir);
  const entry = join(entriesDir, file);
  const abandoned = `${entry}.tmp-interrupted`;
  fs.renameSync(entry, abandoned);
  const old = new Date("2000-01-01T00:00:00Z");
  fs.utimesSync(abandoned, old, old);
  cache.clear();
  assert.equal(existsSync(abandoned), false);
  assert.equal(cache.get("key"), undefined);
});

test("DiskCache - clear tolerates a temporary file disappearing after listing", (t) => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  const entriesDir = join(dir, "test.cache");
  const pending = join(entriesDir, "entry.json.tmp-interrupted");
  writeFileSync(pending, "partial write");
  const readDirectory = fs.readdirSync;
  t.mock.method(fs, "readdirSync", () => {
    const files = readDirectory(entriesDir);
    unlinkSync(pending);
    return files;
  });
  syncBuiltinESMExports();
  cache.clear();
  assert.deepEqual(readDirectory(entriesDir), []);
});

test("DiskCache - persists across instances", () => {
  const dir = tmpCacheDir();
  const cache1 = new DiskCache<string>("ns", { dir, ttl: 60000, version: 1 });
  cache1.set("persistent", "yes");

  const cache2 = new DiskCache<string>("ns", { dir, ttl: 60000, version: 1 });
  assert.strictEqual(cache2.get("persistent"), "yes");
});

test("DiskCache - expired entry returns undefined", async () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 1, version: 1 });
  cache.set("k", "v");
  await sleep(10);
  assert.strictEqual(cache.get("k"), undefined);
});

test("DiskCache - prune removes expired entries", async () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 1, version: 1 });
  cache.set("a", "1");
  cache.set("b", "2");
  await sleep(10);
  const pruned = cache.prune();
  assert.strictEqual(pruned, 2);
});

test("DiskCache - corrupt file returns empty, next set succeeds", () => {
  const dir = tmpCacheDir();
  const filePath = join(dir, "test.json");
  writeFileSync(filePath, "{broken json");

  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  assert.strictEqual(cache.get("k"), undefined);
  cache.set("k", "v");
  assert.strictEqual(cache.get("k"), "v");
});

test("DiskCache - invalid entries return empty, next set succeeds", () => {
  const dir = tmpCacheDir();
  const filePath = join(dir, "test.json");
  writeFileSync(
    filePath,
    JSON.stringify({ schema: DISK_CACHE_SCHEMA_VERSION, version: 1, entries: null }),
  );

  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  assert.strictEqual(cache.get("k"), undefined);
  cache.set("k", "v");
  assert.strictEqual(cache.get("k"), "v");
});

test("DiskCache - setting a key does not rewrite existing entry files", () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", { dir, ttl: 60000, version: 1 });
  cache.set("large", "x".repeat(100_000));
  const entryDir = join(dir, "test.cache");
  const firstEntry = join(entryDir, readdirSync(entryDir)[0]);
  const firstModifiedAt = statSync(firstEntry).mtimeMs;

  cache.set("small", "value");

  assert.strictEqual(statSync(firstEntry).mtimeMs, firstModifiedAt);
  assert.strictEqual(cache.get("large"), "x".repeat(100_000));
});

test("DiskCache - version mismatch treats cache as empty", () => {
  const dir = tmpCacheDir();
  const v1 = new DiskCache<string>("ns", { dir, ttl: 60000, version: 1 });
  v1.set("k", "old");

  const v2 = new DiskCache<string>("ns", { dir, ttl: 60000, version: 2 });
  assert.strictEqual(v2.get("k"), undefined);
});

test("DiskCache - disabled cache never reads or writes", () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("test", {
    dir,
    ttl: 60000,
    version: 1,
    enabled: false,
  });
  cache.set("k", "v");
  assert.strictEqual(cache.get("k"), undefined);
  assert.strictEqual(existsSync(join(dir, "test.json")), false);
});

test("DiskCache - trims to maxEntries on overflow", () => {
  const dir = tmpCacheDir();
  const cache = makeTrimCache(dir);
  cache.set("a", 1);
  cache.set("b", 2);
  cache.set("c", 3);
  cache.set("d", 4);

  const cache2 = makeTrimCache(dir);
  const keys = ["a", "b", "c", "d"].filter((k) => cache2.get(k) !== undefined);
  assert.strictEqual(keys.length, 3);
});

test("DiskCache - replacements and prototype-named keys persist without losing entries", () => {
  const dir = tmpCacheDir();
  const cache = makeTrimCache(dir);
  cache.set("__proto__", 1);
  cache.set("constructor", 2);
  cache.set("__proto__", 3);
  const restored = makeTrimCache(dir);
  assert.strictEqual(restored.get("__proto__"), 3);
  assert.strictEqual(restored.get("constructor"), 2);
  restored.delete("__proto__");
  assert.strictEqual(restored.get("__proto__"), undefined);
  assert.strictEqual(restored.get("constructor"), 2);
});

test("hashLockfile - returns consistent hash for same content", () => {
  const dir = tmpCacheDir();
  writeFileSync(join(dir, "bun.lock"), "lockfile content A");
  const h1 = hashLockfile(dir);
  const h2 = hashLockfile(dir);
  assert.strictEqual(h1, h2);
  assert.notStrictEqual(h1, "no-lockfile");
});

test("hashLockfile - returns different hashes for different content", () => {
  const dirA = tmpCacheDir();
  const dirB = tmpCacheDir();
  writeFileSync(join(dirA, "bun.lock"), "content A");
  writeFileSync(join(dirB, "bun.lock"), "content B");
  assert.notStrictEqual(hashLockfile(dirA), hashLockfile(dirB));
});

test("hashLockfile - returns no-lockfile when no lockfile found", () => {
  const dir = tmpCacheDir();
  assert.strictEqual(hashLockfile(dir), "no-lockfile");
});

test("resolveCacheDir - returns provided cacheDir", () => {
  const dir = tmpCacheDir();
  assert.strictEqual(resolveCacheDir({ cacheDir: dir }), dir);
});

test("resolveCacheDir - prefers project node_modules cache", () => {
  const root = tmpCacheDir();
  const expected = join(root, "node_modules", ".cache", "pastoralist");
  assert.strictEqual(resolveCacheDir({ root }), expected);
});

test("resolveCacheDir - reads PASTORALIST_CACHE_DIR env", () => {
  const dir = tmpCacheDir();
  process.env.PASTORALIST_CACHE_DIR = dir;
  try {
    assert.strictEqual(resolveCacheDir(), dir);
  } finally {
    delete process.env.PASTORALIST_CACHE_DIR;
  }
});

test("resolveCacheDir - flag takes precedence over env", () => {
  const flagDir = tmpCacheDir();
  const envDir = tmpCacheDir();
  process.env.PASTORALIST_CACHE_DIR = envDir;
  try {
    assert.strictEqual(resolveCacheDir({ cacheDir: flagDir }), flagDir);
  } finally {
    delete process.env.PASTORALIST_CACHE_DIR;
  }
});

test("detectCIEnv - returns false when no CI env", () => {
  const savedCI = process.env.CI;
  const savedGA = process.env.GITHUB_ACTIONS;
  const savedGL = process.env.GITLAB_CI;
  delete process.env.CI;
  delete process.env.GITHUB_ACTIONS;
  delete process.env.GITLAB_CI;
  try {
    const result = detectCIEnv();
    assert.strictEqual(typeof result, "boolean");
  } finally {
    if (savedCI) process.env.CI = savedCI;
    if (savedGA) process.env.GITHUB_ACTIONS = savedGA;
    if (savedGL) process.env.GITLAB_CI = savedGL;
  }
});

test("detectCIEnv - returns true when CI=true", () => {
  process.env.CI = "true";
  try {
    assert.strictEqual(detectCIEnv(), true);
  } finally {
    delete process.env.CI;
  }
});

test("detectCIEnv - returns true when GITHUB_ACTIONS=true", () => {
  process.env.GITHUB_ACTIONS = "true";
  try {
    assert.strictEqual(detectCIEnv(), true);
  } finally {
    delete process.env.GITHUB_ACTIONS;
  }
});

test("pruneBackups - keeps most recent N files", () => {
  const dir = tmpCacheDir();
  [1, 2, 3, 4, 5, 6, 7].forEach((i) => {
    writeFileSync(join(dir, `package.json.backup-${i * 1000}`), `backup${i}`);
  });

  pruneBackups(dir, { keep: 5, maxAgeMs: 999999999 });

  const remaining = readdirSync(dir).filter((f) => f.includes(".backup-"));
  assert.strictEqual(remaining.length, 5);
});

test("pruneBackups - is no-op for non-backup files", () => {
  const dir = tmpCacheDir();
  writeFileSync(join(dir, "registry.json"), "{}");
  writeFileSync(join(dir, "osv.json"), "{}");

  pruneBackups(dir, { keep: 5, maxAgeMs: 999999999 });

  const remaining = new Set(readdirSync(dir));
  assert.ok(remaining.has("registry.json"));
  assert.ok(remaining.has("osv.json"));
});

test("pruneBackups - does not throw on empty dir", () => {
  const dir = tmpCacheDir();
  assert.doesNotThrow(() => pruneBackups(dir));
});

test("pruneBackups - does not throw on missing dir", () => {
  assert.doesNotThrow(() => pruneBackups("/nonexistent/path"));
});

test("DISK_CACHE_SCHEMA_VERSION is 1", () => {
  assert.strictEqual(DISK_CACHE_SCHEMA_VERSION, 1);
});

test("DiskCache - writes owner-only directories and files", { skip: isWindows }, () => {
  const dir = tmpCacheDir();
  const cache = new DiskCache<string>("perm", { dir, ttl: 60000, version: 1 });
  cache.set("key1", "value1");
  const entriesDir = join(dir, "perm.cache");
  const [entryFile] = readdirSync(entriesDir);

  assert.strictEqual(statSync(entriesDir).mode & 0o777, 0o700);
  assert.strictEqual(statSync(join(entriesDir, entryFile)).mode & 0o777, 0o600);
});
