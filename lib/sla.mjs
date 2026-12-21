function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function round4(n) {
  return Math.round(Number(n) * 10000) / 10000;
}

const SEVERITY_RANK = {
  none: 0,
  maintenance: 1,
  minor: 2,
  major: 3,
  critical: 4
};

export function evaluateOutageVerdict({
  indicator = 'none',
  description = 'All Systems Operational',
  serviceName = 'Service',
  observedAt = Math.floor(Date.now() / 1000),
  priorStamps = []
}) {
  const norm = String(indicator || 'none').toLowerCase();
  const sortedPrior = [...priorStamps]
    .filter((s) => s && typeof s.indicator === 'string')
    .sort((a, b) => Number(a.observedAt || 0) - Number(b.observedAt || 0));

  const prev = sortedPrior.length ? sortedPrior[sortedPrior.length - 1] : null;
  const prevRank = prev ? (SEVERITY_RANK[prev.indicator] ?? 0) : 0;
  const curRank = SEVERITY_RANK[norm] ?? 0;

  const totalChecks = sortedPrior.length + 1;
  const incidentChecks =
    sortedPrior.filter((s) => (SEVERITY_RANK[s.indicator] ?? 0) >= 2).length + (curRank >= 2 ? 1 : 0);
  const healthyRatioPct = round2(((totalChecks - incidentChecks) / totalChecks) * 100);

  let code = 'OPERATIONAL_VERIFIED';
  let label = 'Operational Verified';
  let tone = 'emerald';
  let summary = '';
  let slaImpact = 'No SLA impact';

  if (norm === 'critical') {
    code = 'CRITICAL_OUTAGE';
    label = 'Critical Outage Stamp';
    tone = 'danger';
    slaImpact = 'Severe SLA breach evidence';
    summary = `${serviceName} reported a critical outage ("${description}"). Sealed as cryptographic downtime proof for SLA credit claims.`;
  } else if (norm === 'major') {
    code = 'MAJOR_OUTAGE';
    label = 'Major Outage Stamp';
    tone = 'danger';
    slaImpact = 'Major SLA downtime window';
    summary = `${serviceName} reported a major service outage ("${description}"). Stamp records exact UTC timestamp and official status payload.`;
  } else if (norm === 'minor') {
    if (prev && prevRank >= 2) {
      const elapsedMin = Math.max(1, Math.round((observedAt - Number(prev.observedAt || observedAt)) / 60));
      code = 'ONGOING_INCIDENT';
      label = 'Ongoing Degradation';
      tone = 'warning';
      slaImpact = `Sustained incident (${elapsedMin}m+ observed)`;
      summary = `${serviceName} remains degraded ("${description}") across consecutive verified checks spanning ${elapsedMin}+ minutes.`;
    } else {
      code = 'MINOR_DEGRADATION';
      label = 'Degraded Service Stamp';
      tone = 'warning';
      slaImpact = 'Partial degradation logged';
      summary = `${serviceName} reported partial service degradation ("${description}"). Stamp again during the incident to bracket total duration.`;
    }
  } else if (norm === 'maintenance') {
    code = 'SCHEDULED_MAINTENANCE';
    label = 'Maintenance Window';
    tone = 'teal';
    slaImpact = 'Scheduled maintenance window';
    summary = `${serviceName} is in scheduled maintenance ("${description}"). Recorded with verified provider timestamp.`;
  } else if (prev && prevRank >= 2) {
    const recoveryMin = Math.max(1, Math.round((observedAt - Number(prev.observedAt || observedAt)) / 60));
    code = 'RECOVERY_CONFIRMED';
    label = 'Recovery Confirmed';
    tone = 'emerald';
    slaImpact = `Recovered ~${recoveryMin}m after prior incident stamp`;
    summary = `${serviceName} returned to "${description}" ${recoveryMin} min after the prior verified ${prev.indicator} incident stamp.`;
  } else {
    code = 'OPERATIONAL_VERIFIED';
    label = 'Operational Verified';
    tone = 'emerald';
    slaImpact = 'Within normal uptime target';
    summary = `${serviceName} confirmed "${description}" over HTTPS (${healthyRatioPct}% healthy across ${totalChecks} recorded check${totalChecks === 1 ? '' : 's'}).`;
  }

  return {
    code,
    label,
    tone,
    summary,
    slaImpact,
    severityRank: curRank,
    isIncident: curRank >= 2,
    metrics: {
      totalChecks,
      incidentChecks,
      healthyRatioPct,
      previousIndicator: prev?.indicator || null
    }
  };
}

export function calculateSlaBreach({
  monthlySpendUsd = 500,
  promisedSlaPct = 99.9,
  downtimeMinutes = 90
} = {}) {
  const MONTH_MINUTES = 43200; // Standard 30-day billing month
  const spend = Math.max(0, Number(monthlySpendUsd) || 0);
  const sla = Math.min(99.999, Math.max(90, Number(promisedSlaPct) || 99.9));
  const down = Math.min(MONTH_MINUTES, Math.max(0, Number(downtimeMinutes) || 0));

  const allowedMinutes = round2(((100 - sla) / 100) * MONTH_MINUTES);
  const actualUptimePct = round4(((MONTH_MINUTES - down) / MONTH_MINUTES) * 100);
  const breached = down > allowedMinutes + 0.001;
  const excessMinutes = breached ? round2(down - allowedMinutes) : 0;

  // Standard cloud/API SLA credit schedule (AWS / Cloudflare / Vercel / OpenAI enterprise tiers)
  let creditPct = 0;
  if (breached) {
    if (actualUptimePct < 95.0) creditPct = 100;
    else if (actualUptimePct < 99.0) creditPct = 25;
    else creditPct = 10;
  }

  const creditAmountUsd = round2((spend * creditPct) / 100);

  return {
    monthlySpendUsd: round2(spend),
    promisedSlaPct: sla,
    downtimeMinutes: round2(down),
    monthTotalMinutes: MONTH_MINUTES,
    allowedMinutes,
    actualUptimePct,
    breached,
    excessMinutes,
    creditPct,
    creditAmountUsd
  };
}
