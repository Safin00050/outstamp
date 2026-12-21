export const PROVIDERS = {
  github: {
    id: 'github',
    name: 'GitHub',
    category: 'dev',
    categoryLabel: 'Dev Platform',
    host: 'www.githubstatus.com',
    pageUrl: 'https://www.githubstatus.com',
    defaultSla: 99.9,
    shortCode: 'GH'
  },
  cloudflare: {
    id: 'cloudflare',
    name: 'Cloudflare',
    category: 'cloud',
    categoryLabel: 'Edge & DNS',
    host: 'www.cloudflarestatus.com',
    pageUrl: 'https://www.cloudflarestatus.com',
    defaultSla: 99.99,
    shortCode: 'CF'
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    category: 'ai',
    categoryLabel: 'AI API',
    host: 'status.openai.com',
    pageUrl: 'https://status.openai.com',
    defaultSla: 99.9,
    shortCode: 'OA'
  },
  claude: {
    id: 'claude',
    name: 'Claude (Anthropic)',
    category: 'ai',
    categoryLabel: 'AI API',
    host: 'status.claude.com',
    pageUrl: 'https://status.claude.com',
    defaultSla: 99.9,
    shortCode: 'CL'
  },
  vercel: {
    id: 'vercel',
    name: 'Vercel',
    category: 'cloud',
    categoryLabel: 'Cloud Hosting',
    host: 'www.vercel-status.com',
    pageUrl: 'https://www.vercel-status.com',
    defaultSla: 99.99,
    shortCode: 'VC'
  },
  coinbase: {
    id: 'coinbase',
    name: 'Coinbase',
    category: 'crypto',
    categoryLabel: 'Crypto Exchange',
    host: 'status.coinbase.com',
    pageUrl: 'https://status.coinbase.com',
    defaultSla: 99.9,
    shortCode: 'CB'
  },
  supabase: {
    id: 'supabase',
    name: 'Supabase',
    category: 'cloud',
    categoryLabel: 'Managed Postgres',
    host: 'status.supabase.com',
    pageUrl: 'https://status.supabase.com',
    defaultSla: 99.9,
    shortCode: 'SB'
  },
  figma: {
    id: 'figma',
    name: 'Figma',
    category: 'dev',
    categoryLabel: 'Design Cloud',
    host: 'status.figma.com',
    pageUrl: 'https://status.figma.com',
    defaultSla: 99.9,
    shortCode: 'FG'
  }
};

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\d+\.\d+\.\d+\.\d+$/,
  /:/
];

export function sanitizeCustomHost(rawInput) {
  let text = String(rawInput || '').trim().toLowerCase();
  if (!text) return null;
  text = text.replace(/^https?:\/\//, '').split('/')[0].split('?')[0].split('#')[0].trim();
  if (!text || text.length > 120) return null;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(text)) {
    return null;
  }
  if (BLOCKED_HOST_PATTERNS.some((re) => re.test(text))) {
    return null;
  }
  return text;
}

export function resolveServiceTarget({ providerId, customHost } = {}) {
  const pid = String(providerId || '').trim().toLowerCase();
  if (pid && pid !== 'custom' && PROVIDERS[pid]) {
    const p = PROVIDERS[pid];
    return {
      ok: true,
      serviceKey: `provider:${p.id}`,
      providerId: p.id,
      isCustom: false,
      name: p.name,
      category: p.category,
      categoryLabel: p.categoryLabel,
      host: p.host,
      pageUrl: p.pageUrl,
      statusApiUrl: `https://${p.host}/api/v2/status.json`,
      summaryApiUrl: `https://${p.host}/api/v2/summary.json`,
      defaultSla: p.defaultSla,
      shortCode: p.shortCode
    };
  }

  const host = sanitizeCustomHost(customHost || providerId);
  if (!host) {
    return {
      ok: false,
      reason: 'Select a supported provider or enter a valid public Statuspage domain (for example, linearstatus.com).'
    };
  }

  // Check if customHost actually matches one of our curated providers
  const matched = Object.values(PROVIDERS).find((p) => p.host === host);
  if (matched) {
    return resolveServiceTarget({ providerId: matched.id });
  }

  const labelBase = host
    .replace(/^www\./, '')
    .replace(/^status\./, '')
    .replace(/status\.(com|io|org|app|net)$/, '')
    .split('.')[0] || host;
  const prettyName = labelBase.charAt(0).toUpperCase() + labelBase.slice(1);

  return {
    ok: true,
    serviceKey: `custom:${host}`,
    providerId: 'custom',
    isCustom: true,
    name: prettyName,
    category: 'custom',
    categoryLabel: 'Custom Statuspage',
    host,
    pageUrl: `https://${host}`,
    statusApiUrl: `https://${host}/api/v2/status.json`,
    summaryApiUrl: `https://${host}/api/v2/summary.json`,
    defaultSla: 99.9,
    shortCode: prettyName.slice(0, 2).toUpperCase()
  };
}

export function buildStatusFeedSpec(input) {
  const resolved = input?.statusApiUrl ? input : resolveServiceTarget(input);
  if (!resolved.ok) {
    throw new Error(resolved.reason);
  }

  return {
    ...resolved,
    url: resolved.statusApiUrl,
    responseResolves: [
      {
        keyName: 'pageName',
        parseType: 'json',
        parsePath: '$.page.name'
      },
      {
        keyName: 'updatedAt',
        parseType: 'json',
        parsePath: '$.page.updated_at'
      },
      {
        keyName: 'indicator',
        parseType: 'json',
        parsePath: '$.status.indicator'
      },
      {
        keyName: 'description',
        parseType: 'json',
        parsePath: '$.status.description'
      }
    ]
  };
}

export function normalizeIndicator(raw) {
  const val = String(raw || 'none').trim().toLowerCase();
  if (['none', 'minor', 'major', 'critical', 'maintenance'].includes(val)) {
    return val;
  }
  return 'none';
}

export async function fetchProviderLivePreview(target) {
  const spec = buildStatusFeedSpec(target);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  const t0 = Date.now();
  try {
    const res = await fetch(spec.url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Outstamp/1.0' },
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${spec.host}`);
    }
    const json = await res.json();
    if (!json?.status || typeof json.status !== 'object') {
      throw new Error(`${spec.host} does not expose a Statuspage v2 JSON schema.`);
    }
    let finalHost = spec.host;
    try {
      const resolvedUrl = new URL(res.url || spec.url);
      if (resolvedUrl.protocol === 'https:' && sanitizeCustomHost(resolvedUrl.hostname)) {
        finalHost = resolvedUrl.hostname.toLowerCase();
      }
    } catch {}
    return {
      ok: true,
      serviceKey: spec.isCustom ? `custom:${finalHost}` : spec.serviceKey,
      providerId: spec.providerId,
      name: json?.page?.name ? String(json.page.name) : spec.name,
      host: finalHost,
      pageUrl: `https://${finalHost}`,
      statusApiUrl: `https://${finalHost}/api/v2/status.json`,
      indicator: normalizeIndicator(json.status.indicator),
      description: String(json.status.description || 'All Systems Operational'),
      updatedAt: String(json?.page?.updated_at || new Date().toISOString()),
      latencyMs: Date.now() - t0
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchServiceComponents(input) {
  const spec = buildStatusFeedSpec(input);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(spec.summaryApiUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'Outstamp/1.0' },
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${spec.host}`);
    }
    const json = await res.json();
    const rawComponents = Array.isArray(json?.components) ? json.components : [];
    const components = rawComponents
      .filter((c) => c && c.name && !c.group && !/^visit /i.test(c.name))
      .slice(0, 12)
      .map((c) => ({
        name: String(c.name),
        status: String(c.status || 'operational'),
        updatedAt: c.updated_at || null
      }));

    const incidents = (Array.isArray(json?.incidents) ? json.incidents : []).slice(0, 5).map((inc) => ({
      name: String(inc.name || 'Active incident'),
      status: String(inc.status || 'investigating'),
      impact: String(inc.impact || 'minor'),
      updatedAt: inc.updated_at || inc.created_at || null,
      shortlink: inc.shortlink || null
    }));

    return {
      ok: true,
      serviceKey: spec.serviceKey,
      host: spec.host,
      pageName: json?.page?.name || spec.name,
      indicator: normalizeIndicator(json?.status?.indicator),
      description: String(json?.status?.description || ''),
      components,
      incidents
    };
  } finally {
    clearTimeout(timer);
  }
}
