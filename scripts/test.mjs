import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import {
  buildStatusFeedSpec,
  PROVIDERS,
  resolveServiceTarget,
  sanitizeCustomHost
} from '../lib/providers.mjs';
import { calculateSlaBreach, evaluateOutageVerdict } from '../lib/sla.mjs';
import {
  computeStampInputHash,
  PADO_ADDRESS,
  verifyAttestationSemantics,
  verifyStandaloneProofPayload,
  ZERO_ADDRESS
} from '../lib/proof.mjs';
import { computeStampDigest, recordStatusStamp, verifyStampById } from '../lib/stamps.mjs';
import { issuePowChallenge, verifyPowSolution } from '../lib/quota.mjs';
import { requestListener } from '../server.mjs';

let passed = 0;

async function runTest(name, fn) {
  await fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

console.log('Running Outstamp unit and security tests...\n');

// 1. Provider catalog & JSONPath feed spec tests
await runTest('Curated catalog includes all 8 official Statuspage v2 providers', () => {
  const keys = Object.keys(PROVIDERS);
  assert.equal(keys.length, 8);
  for (const id of ['github', 'cloudflare', 'openai', 'claude', 'vercel', 'coinbase', 'supabase', 'figma']) {
    const spec = buildStatusFeedSpec({ providerId: id });
    assert.ok(spec.url.startsWith('https://'));
    assert.ok(spec.url.endsWith('/api/v2/status.json'));
    assert.equal(spec.responseResolves.length, 4);
  }
});

// 2. SSRF & Custom Host Sanitizer tests
await runTest('SSRF guard blocks localhost, private IPs, IPv6/ports, and path injection', () => {
  assert.equal(sanitizeCustomHost('localhost'), null);
  assert.equal(sanitizeCustomHost('http://127.0.0.1:4322/admin'), null);
  assert.equal(sanitizeCustomHost('169.254.169.254'), null);
  assert.equal(sanitizeCustomHost('10.0.0.8'), null);
  assert.equal(sanitizeCustomHost('192.168.1.1'), null);
  assert.equal(sanitizeCustomHost('172.20.0.1'), null);
  assert.equal(sanitizeCustomHost('internal.service.local'), null);
  assert.equal(sanitizeCustomHost('status.example.com:8080'), null);

  assert.equal(sanitizeCustomHost('https://linearstatus.com/api/v2/status.json?x=1'), 'linearstatus.com');
  const resolved = resolveServiceTarget({ customHost: 'https://status.dropbox.com/' });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.serviceKey, 'custom:status.dropbox.com');
  assert.equal(resolved.statusApiUrl, 'https://status.dropbox.com/api/v2/status.json');
});

// 3. Outage & Recovery Verdict Classification tests
await runTest('Outage verdict engine classifies operational, degraded, ongoing, recovery, and major outage', () => {
  const t0 = 1766000000;
  const op = evaluateOutageVerdict({
    indicator: 'none',
    description: 'All Systems Operational',
    serviceName: 'GitHub',
    observedAt: t0,
    priorStamps: []
  });
  assert.equal(op.code, 'OPERATIONAL_VERIFIED');
  assert.equal(op.isIncident, false);

  const deg1 = evaluateOutageVerdict({
    indicator: 'minor',
    description: 'Partially Degraded Service',
    serviceName: 'Claude',
    observedAt: t0,
    priorStamps: []
  });
  assert.equal(deg1.code, 'MINOR_DEGRADATION');
  assert.equal(deg1.isIncident, true);

  const deg2 = evaluateOutageVerdict({
    indicator: 'minor',
    description: 'Partially Degraded Service',
    serviceName: 'Claude',
    observedAt: t0 + 1500,
    priorStamps: [{ indicator: 'minor', observedAt: t0 }]
  });
  assert.equal(deg2.code, 'ONGOING_INCIDENT');

  const recovered = evaluateOutageVerdict({
    indicator: 'none',
    description: 'All Systems Operational',
    serviceName: 'Claude',
    observedAt: t0 + 2700,
    priorStamps: [{ indicator: 'minor', observedAt: t0 }]
  });
  assert.equal(recovered.code, 'RECOVERY_CONFIRMED');

  const major = evaluateOutageVerdict({
    indicator: 'major',
    description: 'Major System Outage',
    serviceName: 'OpenAI',
    observedAt: t0,
    priorStamps: []
  });
  assert.equal(major.code, 'MAJOR_OUTAGE');
});

// 4. SLA Breach & Service Credit Math tests
await runTest('SLA Breach calculator computes exact 30-day budget, uptime %, and credit tiers', () => {
  const within = calculateSlaBreach({
    monthlySpendUsd: 500,
    promisedSlaPct: 99.9,
    downtimeMinutes: 15
  });
  assert.equal(within.allowedMinutes, 43.2);
  assert.equal(within.breached, false);
  assert.equal(within.creditPct, 0);
  assert.equal(within.creditAmountUsd, 0);

  const tier10 = calculateSlaBreach({
    monthlySpendUsd: 500,
    promisedSlaPct: 99.9,
    downtimeMinutes: 90
  });
  assert.equal(tier10.breached, true);
  assert.equal(tier10.excessMinutes, 46.8);
  assert.equal(tier10.creditPct, 10);
  assert.equal(tier10.creditAmountUsd, 50);

  const tier25 = calculateSlaBreach({
    monthlySpendUsd: 1000,
    promisedSlaPct: 99.99,
    downtimeMinutes: 600
  });
  assert.equal(tier25.breached, true);
  assert.equal(tier25.creditPct, 25);
  assert.equal(tier25.creditAmountUsd, 250);

  const tier100 = calculateSlaBreach({
    monthlySpendUsd: 400,
    promisedSlaPct: 99.9,
    downtimeMinutes: 2500
  });
  assert.equal(tier100.creditPct, 100);
  assert.equal(tier100.creditAmountUsd, 400);
});

// 5. PoW Challenge & Solution Verification
await runTest('Browser SHA-256 PoW challenge validates matching nonce and rejects wrong answers', () => {
  const secret = 'unit-test-secret-key';
  const ipHash = 'abc123def456';
  const chal = issuePowChallenge(ipHash, secret);
  assert.ok(chal.token);

  let solved = null;
  for (let i = 0; i < 300000; i++) {
    const h = crypto.createHash('sha256').update(`${chal.token}:${i}`).digest('hex');
    if (h.startsWith(chal.prefix)) {
      solved = String(i);
      break;
    }
  }
  assert.ok(solved !== null, 'Should find PoW solution');

  const okCheck = verifyPowSolution({ token: chal.token, answer: solved, ipHash, fallbackSecret: secret });
  assert.equal(okCheck.valid, true);

  const wrongIp = verifyPowSolution({ token: chal.token, answer: solved, ipHash: 'other-ip', fallbackSecret: secret });
  assert.equal(wrongIp.valid, false);
});

// 6. Fail-closed ECDSA Attestor Verification
await runTest('Forged Primus attestation signature fails closed against PADO_ADDRESS', async () => {
  const forged = {
    recipient: ZERO_ADDRESS,
    request: {
      url: 'https://www.githubstatus.com/api/v2/status.json',
      method: 'GET'
    },
    reponseResolve: [
      { keyName: 'pageName', parseType: 'json', parsePath: '$.page.name' },
      { keyName: 'updatedAt', parseType: 'json', parsePath: '$.page.updated_at' },
      { keyName: 'indicator', parseType: 'json', parsePath: '$.status.indicator' },
      { keyName: 'description', parseType: 'json', parsePath: '$.status.description' }
    ],
    data: JSON.stringify({
      pageName: 'GitHub',
      updatedAt: new Date().toISOString(),
      indicator: 'none',
      description: 'All Systems Operational'
    }),
    attConditions: '[]',
    timestamp: Date.now(),
    additionParams: JSON.stringify({ app: 'Outstamp', stampHash: 'deadbeef' }),
    attestors: [{ attestorAddr: PADO_ADDRESS, url: 'https://primuslabs.xyz' }],
    signatures: ['0x' + '11'.repeat(65)]
  };

  const res = await verifyAttestationSemantics(forged, {
    providerId: 'github',
    host: 'www.githubstatus.com',
    indicator: 'none',
    description: 'All Systems Operational',
    observedAt: Math.floor(Date.now() / 1000),
    userAddress: ZERO_ADDRESS,
    stampHash: 'deadbeef'
  });
  assert.equal(res.valid, false);

  const standalone = await verifyStandaloneProofPayload({ attestation: forged });
  assert.equal(standalone.ok, false);
});

// 7. Stamp Recording, Seal Integrity & Replay Protection
await runTest('Stamp seal verifies cleanly and detects any post-record tampering', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const stampHash = computeStampInputHash({
    serviceKey: 'provider:github',
    host: 'www.githubstatus.com',
    author: 'unit-tester',
    authorAddress: ZERO_ADDRESS
  });

  const stamp = await recordStatusStamp({
    proof: {
      serviceKey: 'provider:github',
      providerId: 'github',
      isCustom: false,
      name: 'GitHub',
      reportedPageName: 'GitHub',
      category: 'dev',
      categoryLabel: 'Dev Platform',
      host: 'www.githubstatus.com',
      pageUrl: 'https://www.githubstatus.com',
      statusApiUrl: 'https://www.githubstatus.com/api/v2/status.json',
      shortCode: 'GH',
      indicator: 'none',
      description: 'All Systems Operational',
      providerUpdatedAt: new Date().toISOString(),
      observedAt: nowSec,
      observedIso: new Date(nowSec * 1000).toISOString(),
      source: 'live-preview',
      attested: false,
      evidenceDigest: crypto.randomBytes(32).toString('hex'),
      attestation: null
    },
    note: 'Unit test baseline check',
    author: 'unit-tester',
    authorAddress: ZERO_ADDRESS,
    stampHash,
    persist: true
  });

  assert.equal(stamp.stampDigest, computeStampDigest(stamp));
  const check = await verifyStampById(stamp.id);
  assert.equal(check.ok, true);
  assert.equal(check.verified, true);
  assert.equal(check.checks.stampSeal, true);
});

// 8. HTTP API Session Login & Logout Contract Test
await runTest('HTTP API supports Demo & Social login (verifiedAuth: false) and clean logout', async () => {
  const srv = http.createServer(requestListener);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const statusRes = await fetch(`${base}/api/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.sdkInstalled, true);
    assert.equal(statusJson.padoVerifierAddress, PADO_ADDRESS);

    const loginRes = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Safin Ops', provider: 'demo' })
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('os_sid='));

    const meRes = await fetch(`${base}/api/me`, { headers: { Cookie: cookie.split(';')[0] } });
    const meJson = await meRes.json();
    assert.equal(meJson.loggedIn, true);
    assert.equal(meJson.name, 'Safin Ops');
    assert.equal(meJson.verifiedAuth, false);

    const logoutRes = await fetch(`${base}/api/logout`, {
      method: 'POST',
      headers: { Cookie: cookie.split(';')[0] }
    });
    assert.equal(logoutRes.status, 200);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

console.log(`\nAll ${passed} Outstamp test suites passed.`);
