import fs from 'node:fs';
import path from 'node:path';
import { get as blobGet, list as blobList, put as blobPut } from '@vercel/blob';
import { Redis } from '@upstash/redis';

const STAMPS_INDEX_KEY = 'outstamp:stamps:idx';
const STAMP_KEY_PREFIX = 'outstamp:stamp:';
const USED_ATTESTATION_PREFIX = 'outstamp:att_used:';
const QUOTA_PREFIX = 'outstamp:quota:';

const BLOB_STAMPS_PREFIX = 'outstamp/stamps/';
const BLOB_USED_PREFIX = 'outstamp/used/';
const BLOB_QUOTA_STATE_PATH = 'outstamp/state/quota.json';

const MAX_STORED_STAMPS = 400;
const ATTESTATION_TTL_SEC = 30 * 86400;

let cachedRedis = null;
let cachedRedisKey = '';
let memoryStamps = [];
const memoryCounters = new Map();
const memoryCooldowns = new Map();
const memoryUsedAttestations = new Set();
let fileWriteQueue = Promise.resolve();
let blobQuotaQueue = Promise.resolve();

function getRedisCredentials() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url, token };
}

function getRedisClient() {
  const creds = getRedisCredentials();
  if (!creds) return null;
  const key = `${creds.url}:${creds.token.slice(0, 8)}`;
  if (!cachedRedis || cachedRedisKey !== key) {
    cachedRedis = new Redis({ url: creds.url, token: creds.token });
    cachedRedisKey = key;
  }
  return cachedRedis;
}

function hasBlobStorage() {
  if (process.env.OUTSTAMP_DISABLE_BLOB === 'true') return false;
  return Boolean((process.env.BLOB_READ_WRITE_TOKEN || '').trim());
}

function getBlobAccess() {
  return process.env.OUTSTAMP_BLOB_ACCESS === 'public' ? 'public' : 'private';
}

function getDataPaths() {
  const dir = process.env.OUTSTAMP_DATA_DIR || path.join(process.cwd(), '.data');
  return {
    dir,
    stampsFile: path.join(dir, 'stamps.json'),
    stateFile: path.join(dir, 'quota-state.json')
  };
}

function canUseLocalDisk() {
  return !process.env.VERCEL;
}

export function getStorageInfo() {
  if (getRedisClient()) return { durable: true, backend: 'upstash-redis', label: 'Upstash Redis' };
  if (hasBlobStorage()) return { durable: true, backend: 'vercel-blob', label: 'Vercel Blob' };
  if (canUseLocalDisk()) return { durable: true, backend: 'local-file', label: 'Local Disk (.data)' };
  return { durable: false, backend: 'memory-ephemeral', label: 'Memory Only' };
}

function enqueueFileTask(fn) {
  const next = fileWriteQueue.then(fn, fn);
  fileWriteQueue = next.catch(() => {});
  return next;
}

function enqueueBlobQuotaTask(fn) {
  const next = blobQuotaQueue.then(fn, fn);
  blobQuotaQueue = next.catch(() => {});
  return next;
}

function readJsonFileSafe(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {}
  return fallback;
}

function writeJsonAtomic(dir, filePath, value) {
  fs.mkdirSync(dir, { recursive: true });
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmpFile, filePath);
}

async function readBlobJson(pathname) {
  const access = getBlobAccess();
  try {
    const res = await blobGet(pathname, { access, useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const text = await new Response(res.stream).text();
    return { data: JSON.parse(text), etag: res.blob?.etag || null };
  } catch (err) {
    if (err?.name === 'BlobNotFoundError' || err?.status === 404) return null;
    throw err;
  }
}

function pruneStateObject(state) {
  const now = Date.now();
  for (const [k, entry] of Object.entries(state.counters || {})) {
    if (!entry || entry.expiresAt <= now) delete state.counters[k];
  }
  for (const [k, expiresAt] of Object.entries(state.cooldowns || {})) {
    if (!expiresAt || expiresAt <= now) delete state.cooldowns[k];
  }
  if (Array.isArray(state.usedAttestations) && state.usedAttestations.length > 1000) {
    state.usedAttestations = state.usedAttestations.slice(-1000);
  }
}

async function readBlobStateWithEtag() {
  const res = await readBlobJson(BLOB_QUOTA_STATE_PATH);
  if (!res) return { etag: null, state: { counters: {}, cooldowns: {} } };
  return {
    etag: res.etag,
    state: {
      counters: res.data?.counters && typeof res.data.counters === 'object' ? res.data.counters : {},
      cooldowns: res.data?.cooldowns && typeof res.data.cooldowns === 'object' ? res.data.cooldowns : {}
    }
  };
}

async function mutateBlobQuotaState(mutator) {
  return enqueueBlobQuotaTask(async () => {
    const access = getBlobAccess();
    for (let attempt = 0; attempt < 5; attempt++) {
      const { etag, state } = await readBlobStateWithEtag();
      pruneStateObject(state);
      const result = mutator(state);
      if (result.skipWrite) return result.value;
      try {
        await blobPut(BLOB_QUOTA_STATE_PATH, JSON.stringify(state), {
          access,
          contentType: 'application/json',
          addRandomSuffix: false,
          allowOverwrite: true,
          cacheControlMaxAge: 60,
          ...(etag ? { ifMatch: etag } : {})
        });
        return result.value;
      } catch (err) {
        if (err?.name === 'BlobPreconditionFailedError' && attempt < 4) continue;
        throw err;
      }
    }
    throw new Error('Could not persist distributed quota state after retries.');
  });
}

function readLocalState() {
  const { stateFile } = getDataPaths();
  if (!canUseLocalDisk()) {
    return {
      counters: Object.fromEntries(memoryCounters),
      cooldowns: Object.fromEntries(memoryCooldowns),
      usedAttestations: Array.from(memoryUsedAttestations)
    };
  }
  const parsed = readJsonFileSafe(stateFile, {});
  return {
    counters: parsed?.counters && typeof parsed.counters === 'object' ? parsed.counters : {},
    cooldowns: parsed?.cooldowns && typeof parsed.cooldowns === 'object' ? parsed.cooldowns : {},
    usedAttestations: Array.isArray(parsed?.usedAttestations) ? parsed.usedAttestations : []
  };
}

export async function listStoredStamps(limit = 200) {
  const cappedLimit = Math.max(1, Math.min(limit, MAX_STORED_STAMPS));
  const redis = getRedisClient();
  if (redis) {
    const ids = await redis.zrange(STAMPS_INDEX_KEY, -cappedLimit, -1);
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const records = await redis.mget(...ids.map((id) => `${STAMP_KEY_PREFIX}${id}`));
    return records.filter(Boolean).map((item) => (typeof item === 'string' ? JSON.parse(item) : item));
  }

  if (hasBlobStorage()) {
    const { blobs } = await blobList({ prefix: BLOB_STAMPS_PREFIX, limit: 1000 });
    if (!Array.isArray(blobs) || blobs.length === 0) return [];
    const sorted = blobs
      .filter((b) => b.pathname.endsWith('.json'))
      .sort((a, b) => a.pathname.localeCompare(b.pathname))
      .slice(-cappedLimit);

    const results = await Promise.all(
      sorted.map(async (b) => {
        try {
          const item = await readBlobJson(b.pathname);
          return item?.data || null;
        } catch {
          return null;
        }
      })
    );
    return results.filter(Boolean);
  }

  if (canUseLocalDisk()) {
    const { stampsFile } = getDataPaths();
    const arr = readJsonFileSafe(stampsFile, []);
    return Array.isArray(arr) ? arr.slice(-cappedLimit) : [];
  }

  return memoryStamps.slice(-cappedLimit);
}

export async function getStoredStampById(stampId) {
  const id = String(stampId || '').trim();
  if (!id) return null;

  const redis = getRedisClient();
  if (redis) {
    const item = await redis.get(`${STAMP_KEY_PREFIX}${id}`);
    return item ? (typeof item === 'string' ? JSON.parse(item) : item) : null;
  }

  if (hasBlobStorage()) {
    const { blobs } = await blobList({ prefix: BLOB_STAMPS_PREFIX, limit: 1000 });
    const suffix = `-${id}.json`;
    const match = blobs.find(
      (b) => b.pathname.endsWith(suffix) || b.pathname === `${BLOB_STAMPS_PREFIX}${id}.json`
    );
    if (!match) return null;
    const item = await readBlobJson(match.pathname);
    return item?.data || null;
  }

  if (canUseLocalDisk()) {
    const { stampsFile } = getDataPaths();
    const arr = readJsonFileSafe(stampsFile, []);
    return Array.isArray(arr) ? arr.find((s) => s?.id === id) || null : null;
  }

  return memoryStamps.find((s) => s?.id === id) || null;
}

export async function saveStoredStamp(stamp) {
  const redis = getRedisClient();
  if (redis) {
    await redis.set(`${STAMP_KEY_PREFIX}${stamp.id}`, JSON.stringify(stamp));
    await redis.zadd(STAMPS_INDEX_KEY, { score: Number(stamp.observedAt || Date.now()), member: stamp.id });
    return stamp;
  }

  if (hasBlobStorage()) {
    const access = getBlobAccess();
    const tsKey = String(stamp.observedAt || Math.floor(Date.now() / 1000)).padStart(12, '0');
    const pathname = `${BLOB_STAMPS_PREFIX}${tsKey}-${stamp.id}.json`;
    await blobPut(pathname, JSON.stringify(stamp, null, 2), {
      access,
      contentType: 'application/json',
      addRandomSuffix: false,
      allowOverwrite: false
    });
    return stamp;
  }

  if (canUseLocalDisk()) {
    return enqueueFileTask(async () => {
      const { dir, stampsFile } = getDataPaths();
      const arr = readJsonFileSafe(stampsFile, []);
      const list = Array.isArray(arr) ? arr : [];
      list.push(stamp);
      while (list.length > MAX_STORED_STAMPS) list.shift();
      writeJsonAtomic(dir, stampsFile, list);
      return stamp;
    });
  }

  memoryStamps.push(stamp);
  while (memoryStamps.length > MAX_STORED_STAMPS) memoryStamps.shift();
  return stamp;
}

export async function claimAttestationDigest(digest) {
  const key = String(digest || '').trim();
  if (!key) return false;

  const redis = getRedisClient();
  if (redis) {
    const res = await redis.set(`${USED_ATTESTATION_PREFIX}${key}`, '1', { nx: true, ex: ATTESTATION_TTL_SEC });
    return res === 'OK';
  }

  if (hasBlobStorage()) {
    const access = getBlobAccess();
    const pathname = `${BLOB_USED_PREFIX}${key}.json`;
    try {
      const existing = await readBlobJson(pathname);
      if (existing) return false;
      await blobPut(pathname, JSON.stringify({ claimedAt: Date.now() }), {
        access,
        contentType: 'application/json',
        addRandomSuffix: false,
        allowOverwrite: false
      });
      return true;
    } catch (err) {
      if (/already exists/i.test(String(err?.message || ''))) return false;
      throw err;
    }
  }

  if (canUseLocalDisk()) {
    return enqueueFileTask(async () => {
      const { dir, stateFile } = getDataPaths();
      const state = readLocalState();
      pruneStateObject(state);
      if (state.usedAttestations.includes(key)) return false;
      state.usedAttestations.push(key);
      writeJsonAtomic(dir, stateFile, state);
      return true;
    });
  }

  if (memoryUsedAttestations.has(key)) return false;
  memoryUsedAttestations.add(key);
  return true;
}

export async function getCounterValue(counterKey) {
  const redis = getRedisClient();
  if (redis) {
    const val = await redis.get(`${QUOTA_PREFIX}${counterKey}`);
    return Number(val || 0);
  }

  if (hasBlobStorage()) {
    const { state } = await readBlobStateWithEtag();
    const entry = state.counters?.[counterKey];
    if (!entry || entry.expiresAt <= Date.now()) return 0;
    return Number(entry.count || 0);
  }

  const state = readLocalState();
  const entry = state.counters?.[counterKey];
  if (!entry || entry.expiresAt <= Date.now()) return 0;
  return Number(entry.count || 0);
}

export async function tryConsumeBudget(counterKey, limit, ttlSec) {
  const redis = getRedisClient();
  if (redis) {
    const fullKey = `${QUOTA_PREFIX}${counterKey}`;
    const count = await redis.incr(fullKey);
    if (count === 1) await redis.expire(fullKey, ttlSec);
    if (count > limit) {
      await redis.decr(fullKey);
      return { allowed: false, count: count - 1 };
    }
    return { allowed: true, count };
  }

  if (hasBlobStorage()) {
    return mutateBlobQuotaState((state) => {
      const now = Date.now();
      const cur = state.counters[counterKey];
      const count = cur && cur.expiresAt > now ? Number(cur.count || 0) : 0;
      if (count >= limit) {
        return { skipWrite: true, value: { allowed: false, count } };
      }
      state.counters[counterKey] = {
        count: count + 1,
        expiresAt: cur && cur.expiresAt > now ? cur.expiresAt : now + ttlSec * 1000
      };
      return { skipWrite: false, value: { allowed: true, count: count + 1 } };
    });
  }

  if (canUseLocalDisk()) {
    return enqueueFileTask(async () => {
      const { dir, stateFile } = getDataPaths();
      const state = readLocalState();
      pruneStateObject(state);
      const now = Date.now();
      const cur = state.counters[counterKey];
      const count = cur && cur.expiresAt > now ? Number(cur.count || 0) : 0;
      if (count >= limit) return { allowed: false, count };
      state.counters[counterKey] = {
        count: count + 1,
        expiresAt: cur && cur.expiresAt > now ? cur.expiresAt : now + ttlSec * 1000
      };
      writeJsonAtomic(dir, stateFile, state);
      return { allowed: true, count: count + 1 };
    });
  }

  const now = Date.now();
  const cur = memoryCounters.get(counterKey);
  const count = cur && cur.expiresAt > now ? cur.count : 0;
  if (count >= limit) return { allowed: false, count };
  memoryCounters.set(counterKey, {
    count: count + 1,
    expiresAt: cur && cur.expiresAt > now ? cur.expiresAt : now + ttlSec * 1000
  });
  return { allowed: true, count: count + 1 };
}

export async function decrementCounter(counterKey) {
  const redis = getRedisClient();
  if (redis) {
    const val = await redis.decr(`${QUOTA_PREFIX}${counterKey}`);
    if (val < 0) await redis.set(`${QUOTA_PREFIX}${counterKey}`, 0);
    return;
  }

  if (hasBlobStorage()) {
    await mutateBlobQuotaState((state) => {
      const cur = state.counters[counterKey];
      if (!cur) return { skipWrite: true, value: null };
      cur.count = Math.max(0, Number(cur.count || 0) - 1);
      return { skipWrite: false, value: null };
    });
    return;
  }

  if (canUseLocalDisk()) {
    await enqueueFileTask(async () => {
      const { dir, stateFile } = getDataPaths();
      const state = readLocalState();
      if (state.counters[counterKey]) {
        state.counters[counterKey].count = Math.max(0, Number(state.counters[counterKey].count || 0) - 1);
        writeJsonAtomic(dir, stateFile, state);
      }
    });
    return;
  }

  const cur = memoryCounters.get(counterKey);
  if (cur) cur.count = Math.max(0, cur.count - 1);
}

export async function getCooldownRemaining(lockKey) {
  const redis = getRedisClient();
  if (redis) {
    const ttl = await redis.ttl(`${QUOTA_PREFIX}cd:${lockKey}`);
    return ttl > 0 ? ttl : 0;
  }

  if (hasBlobStorage()) {
    const { state } = await readBlobStateWithEtag();
    const exp = Number(state.cooldowns?.[lockKey] || 0);
    return exp > Date.now() ? Math.ceil((exp - Date.now()) / 1000) : 0;
  }

  const state = readLocalState();
  const exp = Number(state.cooldowns?.[lockKey] || 0);
  return exp > Date.now() ? Math.ceil((exp - Date.now()) / 1000) : 0;
}

export async function acquireCooldownLock(lockKey, cooldownSec) {
  if (!cooldownSec || cooldownSec <= 0) return { ok: true, retryAfter: 0 };

  const redis = getRedisClient();
  if (redis) {
    const fullKey = `${QUOTA_PREFIX}cd:${lockKey}`;
    const res = await redis.set(fullKey, '1', { nx: true, ex: cooldownSec });
    if (res === 'OK') return { ok: true, retryAfter: 0 };
    const ttl = await redis.ttl(fullKey);
    return { ok: false, retryAfter: ttl > 0 ? ttl : cooldownSec };
  }

  if (hasBlobStorage()) {
    return mutateBlobQuotaState((state) => {
      const now = Date.now();
      const exp = Number(state.cooldowns[lockKey] || 0);
      if (exp > now) {
        return { skipWrite: true, value: { ok: false, retryAfter: Math.ceil((exp - now) / 1000) } };
      }
      state.cooldowns[lockKey] = now + cooldownSec * 1000;
      return { skipWrite: false, value: { ok: true, retryAfter: 0 } };
    });
  }

  if (canUseLocalDisk()) {
    return enqueueFileTask(async () => {
      const { dir, stateFile } = getDataPaths();
      const state = readLocalState();
      pruneStateObject(state);
      const now = Date.now();
      const exp = Number(state.cooldowns[lockKey] || 0);
      if (exp > now) return { ok: false, retryAfter: Math.ceil((exp - now) / 1000) };
      state.cooldowns[lockKey] = now + cooldownSec * 1000;
      writeJsonAtomic(dir, stateFile, state);
      return { ok: true, retryAfter: 0 };
    });
  }

  const now = Date.now();
  const exp = Number(memoryCooldowns.get(lockKey) || 0);
  if (exp > now) return { ok: false, retryAfter: Math.ceil((exp - now) / 1000) };
  memoryCooldowns.set(lockKey, now + cooldownSec * 1000);
  return { ok: true, retryAfter: 0 };
}

export async function clearCooldownLock(lockKey) {
  const redis = getRedisClient();
  if (redis) {
    await redis.del(`${QUOTA_PREFIX}cd:${lockKey}`);
    return;
  }

  if (hasBlobStorage()) {
    await mutateBlobQuotaState((state) => {
      if (!state.cooldowns[lockKey]) return { skipWrite: true, value: null };
      delete state.cooldowns[lockKey];
      return { skipWrite: false, value: null };
    });
    return;
  }

  if (canUseLocalDisk()) {
    await enqueueFileTask(async () => {
      const { dir, stateFile } = getDataPaths();
      const state = readLocalState();
      if (state.cooldowns[lockKey]) {
        delete state.cooldowns[lockKey];
        writeJsonAtomic(dir, stateFile, state);
      }
    });
    return;
  }

  memoryCooldowns.delete(lockKey);
}
