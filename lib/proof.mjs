import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { ethers } from 'ethers';
import { loadLocalEnv } from './env.mjs';
import {
  buildStatusFeedSpec,
  normalizeIndicator,
  PROVIDERS,
  resolveServiceTarget
} from './providers.mjs';

loadLocalEnv();

const require = createRequire(import.meta.url);

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
export const PADO_ADDRESS = '0x5Ed3176045F68617B0958a61ac1868875C98C14d';

let cachedSdkModule = null;
let sdkLoadError = null;
let cachedSdkUtils = null;
let cachedClient = null;
let cachedClientKey = '';
let initPromise = null;
let attestationQueue = Promise.resolve();
let cachedAppQuote = { fetchedAt: 0, value: null };

export function hasNativeAddon() {
  return fs.existsSync(
    path.join(
      process.cwd(),
      'node_modules/@primuslabs/zktls-core-sdk/build/Release/primus-zktls-native.node'
    )
  );
}

function getSdkUtils() {
  if (cachedSdkUtils) return cachedSdkUtils;
  try {
    cachedSdkUtils = require('@primuslabs/zktls-core-sdk/dist/utils.js');
    return cachedSdkUtils;
  } catch {
    return null;
  }
}

export function normalizeWalletAddress(address) {
  if (!address || typeof address !== 'string') return ZERO_ADDRESS;
  const trimmed = address.trim();
  if (!ethers.utils.isAddress(trimmed)) return ZERO_ADDRESS;
  return ethers.utils.getAddress(trimmed);
}

async function getSdkClass() {
  if (cachedSdkModule) return cachedSdkModule;
  if (sdkLoadError) return null;
  try {
    const mod = await import('@primuslabs/zktls-core-sdk');
    const PrimusCoreTLS = mod.PrimusCoreTLS || mod.default?.PrimusCoreTLS || mod.default;
    if (typeof PrimusCoreTLS !== 'function') {
      throw new Error('PrimusCoreTLS export not found in @primuslabs/zktls-core-sdk');
    }
    cachedSdkModule = PrimusCoreTLS;
    return cachedSdkModule;
  } catch (err) {
    sdkLoadError = err?.message || String(err);
    return null;
  }
}

async function getPrimusClient(appId, appSecret) {
  const PrimusCoreTLS = await getSdkClass();
  if (!PrimusCoreTLS) {
    throw new Error(`Primus SDK unavailable: ${sdkLoadError || 'unknown load error'}`);
  }
  const keyHash = crypto.createHash('sha256').update(`${appId}:${appSecret}`).digest('hex');
  if (cachedClient && cachedClientKey === keyHash) return cachedClient;
  if (initPromise && cachedClientKey === keyHash) return initPromise;

  cachedClientKey = keyHash;
  initPromise = (async () => {
    const zk = new PrimusCoreTLS();
    await zk.init(appId, appSecret, 'auto');
    cachedClient = zk;
    return zk;
  })().catch((err) => {
    cachedClient = null;
    cachedClientKey = '';
    initPromise = null;
    throw err;
  });

  return initPromise;
}

function enqueueAttestation(fn) {
  const run = attestationQueue.then(fn, fn);
  attestationQueue = run.catch(() => {});
  return run;
}

export function sha256Hex(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return crypto.createHash('sha256').update(text).digest('hex');
}

export function computeStampInputHash({ serviceKey, host, author, authorAddress }) {
  return sha256Hex({
    app: 'Outstamp',
    serviceKey: String(serviceKey || ''),
    host: String(host || '').toLowerCase(),
    author: String(author || 'guest'),
    authorAddress: normalizeWalletAddress(authorAddress)
  });
}

export async function getPrimusQuotaLive(forceRefresh = false) {
  loadLocalEnv();
  const appId = (process.env.PRIMUS_APP_ID || '').trim();
  if (!appId) return null;
  const now = Date.now();
  if (!forceRefresh && cachedAppQuote.value && now - cachedAppQuote.fetchedAt < 45000) {
    return cachedAppQuote.value;
  }
  try {
    const apiMod = require('@primuslabs/zktls-core-sdk/dist/api/index.js');
    const res = await apiMod.getAppQuote({ appId });
    if (res?.rc === 0 && res?.result) {
      const value = {
        remainingQuota:
          res.result.remainingQuota !== undefined && res.result.remainingQuota !== null
            ? Number(res.result.remainingQuota)
            : null,
        expiryTime: res.result.expiryTime ?? null
      };
      cachedAppQuote = { fetchedAt: now, value };
      return value;
    }
  } catch {
    // Keep cached quote cleanly
  }
  return cachedAppQuote.value;
}

export async function getPrimusStatus() {
  loadLocalEnv();
  const PrimusCoreTLS = await getSdkClass();
  const appId = (process.env.PRIMUS_APP_ID || '').trim();
  const appSecret = (process.env.PRIMUS_APP_SECRET || '').trim();
  const nativeAvailable = hasNativeAddon();
  const algorithmType =
    process.env.PRIMUS_ALGORITHM_TYPE === 'mpctls' && nativeAvailable ? 'mpctls' : 'proxytls';

  return {
    sdkInstalled: Boolean(PrimusCoreTLS),
    sdkError: sdkLoadError,
    sdkVersion: '0.3.9',
    backend: nativeAvailable ? 'native' : 'wasm',
    mpctlsSupported: nativeAvailable || process.env.ALLOW_WASM_MPCTLS === 'true',
    credentialsConfigured: Boolean(appId && appSecret),
    appIdPreview: appId ? `${appId.slice(0, 6)}...${appId.slice(-4)}` : null,
    defaultAlgorithmType: algorithmType,
    readyForLive: Boolean(PrimusCoreTLS && appId && appSecret),
    padoVerifierAddress: PADO_ADDRESS,
    oauthProviders: {
      x: Boolean((process.env.X_CLIENT_ID || '').trim() && (process.env.X_CLIENT_SECRET || '').trim()),
      discord: Boolean((process.env.DISCORD_CLIENT_ID || '').trim() && (process.env.DISCORD_CLIENT_SECRET || '').trim()),
      gmail: Boolean((process.env.GOOGLE_CLIENT_ID || '').trim() && (process.env.GOOGLE_CLIENT_SECRET || '').trim())
    },
    providers: Object.values(PROVIDERS)
  };
}

function normalizeAttestationData(rawData) {
  if (rawData && typeof rawData === 'object') return rawData;
  if (typeof rawData === 'string') {
    try {
      return JSON.parse(rawData);
    } catch {
      return { raw: rawData };
    }
  }
  return {};
}

function parseStatusPayload(feedSpec, dataObj) {
  // Supports both direct JSONPath extracted fields and full signed JSON fallback
  let src = dataObj;
  for (const val of Object.values(dataObj || {})) {
    if (typeof val === 'string' && val.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(val.trim());
        if (parsed?.status && typeof parsed.status === 'object') {
          src = {
            pageName: parsed?.page?.name,
            updatedAt: parsed?.page?.updated_at,
            indicator: parsed?.status?.indicator,
            description: parsed?.status?.description
          };
          break;
        }
      } catch {}
    }
  }

  const rawInd = String(src?.indicator ?? '').trim().toLowerCase();
  if (!['none', 'minor', 'major', 'critical', 'maintenance'].includes(rawInd)) {
    throw new Error('Attested status payload is missing a valid Statuspage indicator field.');
  }
  const description = String(src?.description || '').trim();
  if (!description) {
    throw new Error('Attested status payload is missing status.description.');
  }
  const pageName = String(src?.pageName || feedSpec.name || feedSpec.host).trim();
  const updatedAt = String(src?.updatedAt || '').trim();

  return {
    indicator: normalizeIndicator(rawInd),
    description,
    reportedPageName: pageName,
    providerUpdatedAt: updatedAt || null
  };
}

export async function verifyPrimusSignatureOffline(attestation) {
  if (!attestation || typeof attestation !== 'object') {
    return { valid: false, reason: 'Missing attestation payload', recoveredSigner: null };
  }
  if (!Array.isArray(attestation.signatures) || attestation.signatures.length === 0) {
    return { valid: false, reason: 'Attestation has no ECDSA signatures', recoveredSigner: null };
  }
  const sig = String(attestation.signatures[0] || '').trim();
  if (!sig.startsWith('0x') || sig.length < 130) {
    return { valid: false, reason: 'Malformed attestation ECDSA signature', recoveredSigner: null };
  }
  if (!Array.isArray(attestation.attestors) || attestation.attestors.length === 0) {
    return { valid: false, reason: 'Attestation missing attestors list', recoveredSigner: null };
  }
  const attestorMatch = attestation.attestors.some(
    (entry) => String(entry?.attestorAddr || '').toLowerCase() === PADO_ADDRESS.toLowerCase()
  );
  if (!attestorMatch) {
    return {
      valid: false,
      reason: 'Attestor address in envelope does not match Primus PADO_ADDRESS',
      recoveredSigner: null
    };
  }
  if (!attestation.request || typeof attestation.request !== 'object') {
    return { valid: false, reason: 'Attestation missing request descriptor', recoveredSigner: null };
  }
  const resolves = attestation.reponseResolve || attestation.responseResolve;
  if (!Array.isArray(resolves) || resolves.length === 0) {
    return { valid: false, reason: 'Attestation missing responseResolve definitions', recoveredSigner: null };
  }

  const PrimusCoreTLS = await getSdkClass();
  if (!PrimusCoreTLS) {
    return { valid: false, reason: `Primus SDK unavailable: ${sdkLoadError}`, recoveredSigner: null };
  }

  try {
    const utils = getSdkUtils();
    let recoveredSigner = null;
    if (utils?.encodeAttestation) {
      const encoded = utils.encodeAttestation(attestation);
      recoveredSigner = ethers.utils.getAddress(ethers.utils.recoverAddress(encoded, sig));
      if (recoveredSigner.toLowerCase() !== PADO_ADDRESS.toLowerCase()) {
        return {
          valid: false,
          reason: `ECDSA recovered ${recoveredSigner}, expected ${PADO_ADDRESS}`,
          recoveredSigner
        };
      }
    }

    const verifier = new PrimusCoreTLS();
    const valid = Boolean(verifier.verifyAttestation(attestation));
    return {
      valid,
      recoveredSigner: valid ? (recoveredSigner || PADO_ADDRESS) : recoveredSigner,
      reason: valid ? null : 'ECDSA signature did not recover Primus PADO_ADDRESS'
    };
  } catch (err) {
    return {
      valid: false,
      recoveredSigner: null,
      reason: err?.message || 'Signature verification failed'
    };
  }
}

export async function verifyAttestationSemantics(attestation, expected = {}) {
  const failChecks = (sigOk = false) => ({
    ecdsaSignature: sigOk,
    attestorAddress: sigOk,
    timestampValid: false,
    urlAndMethod: false,
    responseResolves: false,
    dataParse: false,
    recipientMatch: false,
    additionParamsBinding: false,
    statusMatch: false
  });

  const sigCheck = await verifyPrimusSignatureOffline(attestation);
  if (!sigCheck.valid) {
    return {
      valid: false,
      reason: sigCheck.reason,
      recoveredSigner: sigCheck.recoveredSigner,
      checks: failChecks(false)
    };
  }

  let addParams = {};
  if (typeof attestation.additionParams === 'string' && attestation.additionParams.trim()) {
    try {
      addParams = JSON.parse(attestation.additionParams);
    } catch {
      return {
        valid: false,
        reason: 'Attestation additionParams is not valid JSON',
        recoveredSigner: sigCheck.recoveredSigner,
        checks: failChecks(true)
      };
    }
  } else if (attestation.additionParams && typeof attestation.additionParams === 'object') {
    addParams = attestation.additionParams;
  }

  const target = resolveServiceTarget({
    providerId: expected.providerId || addParams?.providerId,
    customHost: expected.host || addParams?.host
  });
  if (!target.ok) {
    return {
      valid: false,
      reason: target.reason,
      recoveredSigner: sigCheck.recoveredSigner,
      checks: failChecks(true)
    };
  }

  const feedSpec = buildStatusFeedSpec(target);

  const rawTs = Number(attestation.timestamp);
  const nowSec = Math.floor(Date.now() / 1000);
  const observedAt = Number.isFinite(rawTs) && rawTs > 0
    ? (rawTs > 1e12 ? Math.floor(rawTs / 1000) : Math.floor(rawTs))
    : NaN;
  const timestampNotFuture = Number.isFinite(observedAt) && observedAt <= nowSec + 300;
  const observedAtMatches =
    expected.observedAt === undefined ||
    (Number.isFinite(observedAt) && observedAt === Number(expected.observedAt));
  const timestampValid = timestampNotFuture && observedAtMatches;

  const methodOk = String(attestation.request?.method || '').toUpperCase() === 'GET';
  const urlOk = attestation.request?.url === feedSpec.url;
  const urlAndMethod = methodOk && urlOk;

  const resolves = attestation.reponseResolve || attestation.responseResolve || [];
  const responseResolves = feedSpec.responseResolves.every((reqRes) =>
    resolves.some((actual) => actual?.keyName === reqRes.keyName && actual?.parsePath === reqRes.parsePath)
  );

  let parsedStatus = null;
  let dataParse = false;
  let statusMatch = true;
  try {
    const parsedData = normalizeAttestationData(attestation.data);
    parsedStatus = parseStatusPayload(feedSpec, parsedData);
    dataParse = true;
    if (expected.indicator !== undefined && expected.indicator !== null) {
      statusMatch = parsedStatus.indicator === normalizeIndicator(expected.indicator);
    }
    if (statusMatch && expected.description !== undefined && expected.description !== null) {
      statusMatch = parsedStatus.description === String(expected.description).trim();
    }
  } catch {
    dataParse = false;
    statusMatch = false;
  }

  const actualRecipient = normalizeWalletAddress(attestation.recipient);
  const recipientMatch =
    expected.userAddress === undefined ||
    actualRecipient === normalizeWalletAddress(expected.userAddress);

  const appOk = addParams?.app === 'Outstamp';
  const serviceOk =
    addParams?.serviceKey === feedSpec.serviceKey &&
    String(addParams?.host || '').toLowerCase() === feedSpec.host.toLowerCase();
  const stampHashOk = !expected.stampHash || addParams?.stampHash === expected.stampHash;
  const additionParamsBinding = appOk && serviceOk && stampHashOk;

  const checks = {
    ecdsaSignature: true,
    attestorAddress: true,
    timestampValid,
    urlAndMethod,
    responseResolves,
    dataParse,
    recipientMatch,
    additionParamsBinding,
    statusMatch
  };

  let reason = null;
  if (!urlAndMethod) reason = `Attested URL/method mismatch (got ${attestation.request?.url})`;
  else if (!responseResolves) reason = 'Attestation JSONPath extractors do not match Statuspage schema';
  else if (!dataParse) reason = 'Could not parse Statuspage fields inside attestation';
  else if (!statusMatch) reason = 'Stored status indicator/description differs from Primus-signed payload';
  else if (!timestampValid) reason = 'Attestation timestamp invalid or tampered';
  else if (!recipientMatch) reason = `Attestation recipient (${actualRecipient}) does not match verifier wallet`;
  else if (!additionParamsBinding) reason = 'Attestation binding metadata does not match this status stamp';

  const valid = Object.values(checks).every(Boolean);
  return {
    valid,
    reason,
    checks,
    recoveredSigner: sigCheck.recoveredSigner,
    parsedStatus,
    feedSpec,
    observedAt,
    recipient: actualRecipient,
    additionParams: addParams
  };
}

async function loadLivePreview(feedSpec, userAddress = ZERO_ADDRESS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8500);
  try {
    const res = await fetch(feedSpec.url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Outstamp/1.0' },
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`Upstream HTTP ${res.status} from ${feedSpec.host}`);
    const json = await res.json();

    const extracted = {
      pageName: json?.page?.name,
      updatedAt: json?.page?.updated_at,
      indicator: json?.status?.indicator,
      description: json?.status?.description
    };
    const parsed = parseStatusPayload(feedSpec, extracted);
    const observedAt = Math.floor(Date.now() / 1000);
    const recipient = normalizeWalletAddress(userAddress);

    return {
      ok: true,
      serviceKey: feedSpec.serviceKey,
      providerId: feedSpec.providerId,
      isCustom: feedSpec.isCustom,
      name: feedSpec.isCustom ? parsed.reportedPageName : feedSpec.name,
      category: feedSpec.category,
      categoryLabel: feedSpec.categoryLabel,
      host: feedSpec.host,
      pageUrl: feedSpec.pageUrl,
      statusApiUrl: feedSpec.url,
      defaultSla: feedSpec.defaultSla,
      shortCode: feedSpec.shortCode,
      ...parsed,
      observedAt,
      observedIso: new Date(observedAt * 1000).toISOString(),
      source: 'live-preview',
      attested: false,
      recipient,
      evidenceDigest: sha256Hex({ url: feedSpec.url, extracted, observedAt, recipient }),
      attestation: null
    };
  } finally {
    clearTimeout(timer);
  }
}

async function loadPrimusAttestation(
  feedSpec,
  { algorithmType = 'proxytls', stampHash = '', userAddress = ZERO_ADDRESS } = {}
) {
  const appId = (process.env.PRIMUS_APP_ID || '').trim();
  const appSecret = (process.env.PRIMUS_APP_SECRET || '').trim();
  if (!appId || !appSecret) {
    throw new Error('PRIMUS_APP_ID and PRIMUS_APP_SECRET are not configured.');
  }

  const resolvedAlgo = algorithmType === 'mpctls' ? 'mpctls' : 'proxytls';
  if (resolvedAlgo === 'mpctls' && !hasNativeAddon() && process.env.ALLOW_WASM_MPCTLS !== 'true') {
    const err = new Error('mpctls mode requires native C++ backend. Use proxytls for serverless WASM.');
    err.statusCode = 400;
    throw err;
  }

  const recipient = normalizeWalletAddress(userAddress);

  return enqueueAttestation(async () => {
    const zk = await getPrimusClient(appId, appSecret);
    const request = {
      url: feedSpec.url,
      method: 'GET',
      header: {
        Accept: 'application/json',
        'Accept-Encoding': 'identity'
      },
      body: ''
    };

    const attRequest = zk.generateRequestParams(request, feedSpec.responseResolves, {
      userAddress: recipient
    });
    attRequest.setAttMode({ algorithmType: resolvedAlgo, resultType: 'plain' });
    attRequest.setAdditionParams(
      JSON.stringify({
        app: 'Outstamp',
        serviceKey: feedSpec.serviceKey,
        providerId: feedSpec.providerId,
        host: feedSpec.host,
        stampHash
      })
    );

    let attestation;
    try {
      attestation = await zk.startAttestation(attRequest, { timeout: 45000 });
    } catch (err) {
      const code = String(err?.code || '');
      const msg = String(err?.message || err || '');
      if (code === '-1002003' || code === '-1002005' || /quota/i.test(msg)) {
        const quotaErr = new Error('Primus developer quota is exhausted or expired.');
        quotaErr.statusCode = 429;
        throw quotaErr;
      }
      if (/too many requests/i.test(msg)) {
        const rateErr = new Error('Primus attestor rate limit hit. Wait 15 seconds and retry.');
        rateErr.statusCode = 429;
        throw rateErr;
      }
      throw err;
    }

    const semantic = await verifyAttestationSemantics(attestation, {
      providerId: feedSpec.providerId,
      host: feedSpec.host,
      userAddress: recipient,
      stampHash
    });

    if (!semantic.valid) {
      return {
        ok: false,
        reason: semantic.reason || 'Primus attestation failed cryptographic checks',
        checks: semantic.checks,
        source: 'primus-live',
        attested: false
      };
    }

    return {
      ok: true,
      serviceKey: feedSpec.serviceKey,
      providerId: feedSpec.providerId,
      isCustom: feedSpec.isCustom,
      name: feedSpec.isCustom ? semantic.parsedStatus.reportedPageName : feedSpec.name,
      category: feedSpec.category,
      categoryLabel: feedSpec.categoryLabel,
      host: feedSpec.host,
      pageUrl: feedSpec.pageUrl,
      statusApiUrl: feedSpec.url,
      defaultSla: feedSpec.defaultSla,
      shortCode: feedSpec.shortCode,
      ...semantic.parsedStatus,
      observedAt: semantic.observedAt,
      observedIso: new Date(semantic.observedAt * 1000).toISOString(),
      source: 'primus-live',
      algorithmType: resolvedAlgo,
      attested: true,
      recoveredSigner: semantic.recoveredSigner,
      recipient: semantic.recipient || recipient,
      evidenceDigest: sha256Hex(attestation),
      attestation
    };
  });
}

export async function loadStatusProof({
  providerId,
  customHost,
  mode = 'auto',
  algorithmType,
  stampHash = '',
  userAddress = ZERO_ADDRESS
}) {
  loadLocalEnv();
  const feedSpec = buildStatusFeedSpec({ providerId, customHost });
  const nativeAvailable = hasNativeAddon();
  const resolvedAlgo =
    algorithmType || (process.env.PRIMUS_ALGORITHM_TYPE === 'mpctls' && nativeAvailable ? 'mpctls' : 'proxytls');

  const hasCredentials = Boolean(
    (process.env.PRIMUS_APP_ID || '').trim() && (process.env.PRIMUS_APP_SECRET || '').trim()
  );

  if (mode === 'primus' || (mode === 'auto' && hasCredentials)) {
    return loadPrimusAttestation(feedSpec, { algorithmType: resolvedAlgo, stampHash, userAddress });
  }

  return loadLivePreview(feedSpec, userAddress);
}

export async function verifyStatusProof(proof, expected = {}) {
  if (!proof || proof.ok === false) {
    return { ok: false, reason: proof?.reason || 'Invalid or missing proof' };
  }
  if (!proof.indicator || !proof.description) {
    return { ok: false, reason: 'Invalid status indicator or description in proof payload' };
  }

  if (proof.source === 'primus-live') {
    if (!proof.attestation) {
      return { ok: false, reason: 'primus-live proof is missing signed attestation envelope' };
    }
    const semantic = await verifyAttestationSemantics(proof.attestation, {
      providerId: proof.providerId,
      host: proof.host,
      indicator: proof.indicator,
      description: proof.description,
      observedAt: proof.observedAt,
      userAddress: expected.userAddress ?? proof.recipient,
      stampHash: expected.stampHash
    });
    if (!semantic.valid) {
      return {
        ok: false,
        reason: semantic.reason || 'Primus cryptographic verification failed',
        checks: semantic.checks,
        recoveredSigner: semantic.recoveredSigner
      };
    }
    return {
      ok: true,
      attested: true,
      checks: semantic.checks,
      recoveredSigner: semantic.recoveredSigner,
      verifierAddress: PADO_ADDRESS
    };
  }

  return {
    ok: true,
    attested: false,
    checks: {
      ecdsaSignature: false,
      attestorAddress: false,
      timestampValid: true,
      urlAndMethod: true,
      responseResolves: true,
      dataParse: true,
      recipientMatch: true,
      additionParamsBinding: false,
      statusMatch: true
    },
    recoveredSigner: null,
    verifierAddress: null
  };
}

export async function verifyStandaloneProofPayload(payload) {
  if (payload && typeof payload === 'object' && payload.source === 'live-preview' && !payload.attestation) {
    return {
      ok: false,
      verified: false,
      attested: false,
      reason: 'Preview receipt has no Primus zkTLS signature attached. Configure Primus App ID & Secret for signed attestations.',
      checks: {
        ecdsaSignature: false,
        attestorAddress: false,
        previewEnvelope: Boolean(payload.stampDigest)
      }
    };
  }

  const attestation = payload?.attestation || payload?.proof?.attestation || payload;
  if (!attestation || typeof attestation !== 'object' || !attestation.signatures) {
    return {
      ok: false,
      verified: false,
      attested: false,
      reason: 'Provide a signed Primus attestation JSON payload (must include signatures and request).'
    };
  }
  const semantic = await verifyAttestationSemantics(attestation, {
    providerId: payload?.providerId,
    host: payload?.host,
    indicator: payload?.indicator,
    description: payload?.description,
    userAddress: payload?.userAddress,
    stampHash: payload?.stampHash
  });
  return {
    ok: semantic.valid,
    verified: semantic.valid,
    attested: semantic.valid,
    reason: semantic.reason,
    recoveredSigner: semantic.recoveredSigner,
    expectedSigner: PADO_ADDRESS,
    checks: semantic.checks,
    parsedStatus: semantic.parsedStatus,
    observedAt: semantic.observedAt,
    recipient: semantic.recipient,
    additionParams: semantic.additionParams,
    evidenceDigest: sha256Hex(attestation)
  };
}
