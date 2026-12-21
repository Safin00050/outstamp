import crypto from 'node:crypto';
import {
  computeStampInputHash,
  normalizeWalletAddress,
  PADO_ADDRESS,
  sha256Hex,
  verifyAttestationSemantics,
  ZERO_ADDRESS
} from './proof.mjs';
import {
  claimAttestationDigest,
  getStoredStampById,
  listStoredStamps,
  saveStoredStamp
} from './store.mjs';
import { evaluateOutageVerdict } from './sla.mjs';

export function computeStampDigest(stamp) {
  return sha256Hex({
    version: 2,
    id: stamp.id,
    serviceKey: stamp.serviceKey,
    providerId: stamp.providerId,
    host: stamp.host,
    name: stamp.name,
    indicator: stamp.indicator,
    description: stamp.description,
    providerUpdatedAt: stamp.providerUpdatedAt,
    observedAt: stamp.observedAt,
    source: stamp.source,
    evidenceDigest: stamp.evidenceDigest,
    verdictCode: stamp.verdict?.code || 'OPERATIONAL_VERIFIED',
    author: stamp.author,
    authorAddress: normalizeWalletAddress(stamp.authorAddress)
  });
}

export async function listStamps({ serviceKey, incidentsOnly = false, limit = 200 } = {}) {
  const all = await listStoredStamps(limit);
  return all.filter((s) => {
    if (serviceKey && s.serviceKey !== serviceKey) return false;
    if (incidentsOnly && !['minor', 'major', 'critical'].includes(s.indicator)) return false;
    return true;
  });
}

export async function recordStatusStamp({
  proof,
  note = '',
  author = 'guest',
  authorAddress = ZERO_ADDRESS,
  stampHash = '',
  persist = true
}) {
  const normalizedAddr = normalizeWalletAddress(authorAddress);
  const prior = await listStamps({ serviceKey: proof.serviceKey, limit: 200 });

  if (proof.source === 'primus-live' && proof.evidenceDigest) {
    const claimed = await claimAttestationDigest(proof.evidenceDigest);
    if (!claimed) {
      const err = new Error('This Primus attestation digest has already been stamped (replay blocked).');
      err.statusCode = 409;
      throw err;
    }
  }

  const attestedPrior = prior.filter((s) => s.source === 'primus-live' && s.attested);
  const verdictHistory = proof.source === 'primus-live'
    ? attestedPrior
    : (attestedPrior.length ? attestedPrior : prior);

  const verdict = evaluateOutageVerdict({
    indicator: proof.indicator,
    description: proof.description,
    serviceName: proof.name,
    observedAt: proof.observedAt,
    priorStamps: verdictHistory
  });

  const prefix = persist ? 'os' : 'preview';
  const id = `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const cleanNote = String(note || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 180);

  const stamp = {
    id,
    version: 2,
    persisted: Boolean(persist),
    serviceKey: proof.serviceKey,
    providerId: proof.providerId,
    isCustom: Boolean(proof.isCustom),
    name: proof.name,
    reportedPageName: proof.reportedPageName || proof.name,
    category: proof.category || 'cloud',
    categoryLabel: proof.categoryLabel || 'Cloud Infrastructure',
    host: proof.host,
    pageUrl: proof.pageUrl,
    statusApiUrl: proof.statusApiUrl,
    shortCode: proof.shortCode || proof.name.slice(0, 2).toUpperCase(),
    indicator: proof.indicator,
    description: proof.description,
    providerUpdatedAt: proof.providerUpdatedAt || null,
    note: cleanNote,
    observedAt: proof.observedAt,
    observedIso: proof.observedIso,
    recordedAt: Math.floor(Date.now() / 1000),
    source: proof.source,
    algorithmType: proof.algorithmType || null,
    attested: Boolean(proof.attested),
    recoveredSigner: proof.recoveredSigner || null,
    verifierAddress: proof.attested ? PADO_ADDRESS : null,
    author: String(author || 'guest'),
    authorAddress: normalizedAddr,
    stampHash: stampHash || computeStampInputHash({
      serviceKey: proof.serviceKey,
      host: proof.host,
      author,
      authorAddress: normalizedAddr
    }),
    evidenceDigest: proof.evidenceDigest,
    verdict,
    attestation: proof.attestation || null
  };

  stamp.stampDigest = computeStampDigest(stamp);
  if (persist) {
    await saveStoredStamp(stamp);
  }
  return stamp;
}

export async function verifyStampById(stampId) {
  const stamp = await getStoredStampById(stampId);
  if (!stamp) return null;

  const expectedDigest = computeStampDigest(stamp);
  const sealIntact = stamp.stampDigest === expectedDigest;
  const expectedStampHash = computeStampInputHash({
    serviceKey: stamp.serviceKey,
    host: stamp.host,
    author: stamp.author,
    authorAddress: stamp.authorAddress
  });
  const stampHashMatches = !stamp.stampHash || stamp.stampHash === expectedStampHash;

  const evidenceDigestIntact =
    stamp.source !== 'primus-live' ||
    (Boolean(stamp.attestation) && sha256Hex(stamp.attestation) === stamp.evidenceDigest);

  let primusCheck = {
    valid: false,
    reason: stamp.source === 'primus-live' ? 'Missing Primus attestation' : 'Live Preview (unattested)',
    recoveredSigner: null,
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
    }
  };

  if (stamp.source === 'primus-live' && stamp.attestation) {
    primusCheck = await verifyAttestationSemantics(stamp.attestation, {
      providerId: stamp.providerId,
      host: stamp.host,
      indicator: stamp.indicator,
      description: stamp.description,
      observedAt: stamp.observedAt,
      userAddress: stamp.authorAddress,
      stampHash: expectedStampHash
    });
  }

  const fullyVerified =
    sealIntact &&
    stampHashMatches &&
    evidenceDigestIntact &&
    (stamp.source !== 'primus-live' || primusCheck.valid);

  return {
    ok: true,
    stampId: stamp.id,
    serviceKey: stamp.serviceKey,
    name: stamp.name,
    source: stamp.source,
    attested: stamp.source === 'primus-live' && primusCheck.valid && stampHashMatches,
    verified: fullyVerified,
    recoveredSigner: primusCheck.recoveredSigner,
    expectedSigner: PADO_ADDRESS,
    reason: !sealIntact
      ? 'Stamp SHA-256 seal mismatch (record tampered)'
      : !stampHashMatches
        ? 'Stamp input hash does not match bound service/author metadata'
        : !evidenceDigestIntact
          ? 'Evidence digest does not match attached Primus attestation'
          : stamp.source === 'primus-live' && !primusCheck.valid
            ? primusCheck.reason
            : null,
    checks: {
      stampSeal: sealIntact,
      evidenceDigest: evidenceDigestIntact,
      ...primusCheck.checks
    }
  };
}
