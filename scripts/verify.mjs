const BASE = process.env.OUTSTAMP_URL || 'http://127.0.0.1:4322';

async function check(label, fn) {
  const res = await fn();
  console.log(`[OK] ${label}:`, res);
}

console.log(`Verifying Outstamp deployment at ${BASE} ...\n`);

await check('GET /api/status', async () => {
  const r = await fetch(`${BASE}/api/status`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  return `sdkInstalled=${j.sdkInstalled}, readyForLive=${j.readyForLive}, totalStamps=${j.stats?.totalStamps}`;
});

await check('GET /api/providers/board?live=1', async () => {
  const r = await fetch(`${BASE}/api/providers/board?live=1`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  const okCount = (j.providers || []).filter((p) => p.livePreview?.ok).length;
  return `${okCount}/${(j.providers || []).length} live feeds reachable`;
});

await check('POST /api/sla/calculate', async () => {
  const r = await fetch(`${BASE}/api/sla/calculate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ monthlySpendUsd: 500, promisedSlaPct: 99.9, downtimeMinutes: 90 })
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  return `breached=${j.result?.breached}, creditUSD=${j.result?.creditAmountUsd}`;
});

console.log('\nOutstamp live endpoint verification complete.');
