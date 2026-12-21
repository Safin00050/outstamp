(() => {
  'use strict';

  // Crisp recognizable brand vector icons for the 8 curated providers
  const PROVIDER_ICONS = {
    github: `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M12 .5C5.65.5.5 5.66.5 12.02c0 5.1 3.3 9.42 7.88 10.95.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.55-3.88-1.55-.52-1.34-1.28-1.7-1.28-1.7-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.2 1.77 1.2 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.47.11-3.06 0 0 .97-.31 3.18 1.18a11.02 11.02 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.77.12 3.06.74.81 1.18 1.84 1.18 3.1 0 4.43-2.7 5.4-5.27 5.69.41.36.78 1.07.78 2.15v3.19c0 .31.21.67.8.56A11.53 11.53 0 0 0 23.5 12.02C23.5 5.66 18.35.5 12 .5Z"/></svg>`,
    cloudflare: `<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor"><path d="M16.5 17.5H6.2a3.7 3.7 0 0 1-.6-7.35A5.5 5.5 0 0 1 16.3 9a4.25 4.25 0 0 1 .2 8.5Z"/></svg>`,
    openai: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8.5"/><polygon points="12,6.5 16.8,14.8 7.2,14.8"/></svg>`,
    claude: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M12 3.5v17M4.6 7.75l14.8 8.5M19.4 7.75l-14.8 8.5"/></svg>`,
    vercel: `<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M12 3.5 22 20.5H2L12 3.5Z"/></svg>`,
    coinbase: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><path d="M16.2 8.4a6 6 0 1 0 0 7.2"/></svg>`,
    supabase: `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M13.5 2.5 4.8 13.4h6.7l-1 8.1 8.7-10.9h-6.7l1-8.1Z"/></svg>`,
    figma: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="3" width="6" height="6" rx="3"/><rect x="12" y="3" width="6" height="6" rx="3"/><rect x="6" y="9" width="6" height="6" rx="3"/><circle cx="15" cy="12" r="3"/><path d="M6 18a3 3 0 0 0 6 0v-3H9a3 3 0 0 0-3 3Z"/></svg>`
  };

  const WALLET_CATALOG = {
    bitget: {
      name: 'Bitget Wallet',
      downloadUrl: 'https://web3.bitget.com/en/wallet-download',
      match: (info, prov) =>
        /bitget|bitkeep/i.test(info?.name || '') ||
        /bitget|bitkeep/i.test(info?.rdns || '') ||
        Boolean(prov?.isBitKeep || prov?.isBitgetWallet)
    },
    metamask: {
      name: 'MetaMask',
      downloadUrl: 'https://metamask.io/download/',
      match: (info, prov) =>
        /metamask/i.test(info?.name || '') ||
        /metamask/i.test(info?.rdns || '') ||
        Boolean(prov?.isMetaMask && !prov?.isRabby && !prov?.isBitKeep && !prov?.isBraveWallet)
    },
    rabby: {
      name: 'Rabby Wallet',
      downloadUrl: 'https://rabby.io/',
      match: (info, prov) =>
        /rabby/i.test(info?.name || '') ||
        /rabby/i.test(info?.rdns || '') ||
        Boolean(prov?.isRabby)
    }
  };

  const state = {
    statusInfo: null,
    session: { loggedIn: false },
    sessionSeq: 0,
    providers: [],
    customTracked: [],
    categoryFilter: 'all',
    ledgerFilter: 'all',
    workspaceTab: 'receipt',
    activeTarget: null,
    allStamps: [],
    selectedStamp: null,
    selectedMode: 'auto',
    eip6963Providers: [],
    pendingSocialProvider: null
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function shortHash(val, head = 10, tail = 8) {
    const s = String(val || '');
    if (s.length <= head + tail + 3) return s || '--';
    return `${s.slice(0, head)}...${s.slice(-tail)}`;
  }

  function formatUtc(tsSecOrIso) {
    if (!tsSecOrIso) return '--';
    const d = typeof tsSecOrIso === 'number' ? new Date(tsSecOrIso * 1000) : new Date(tsSecOrIso);
    if (Number.isNaN(d.getTime())) return String(tsSecOrIso);
    return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  }

  function formatRelative(tsSec) {
    if (!tsSec) return 'Live v2';
    const diff = Math.max(0, Math.floor(Date.now() / 1000) - Number(tsSec));
    if (diff < 60) return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  function indicatorLabel(ind) {
    const norm = String(ind || 'none').toLowerCase();
    if (norm === 'minor') return 'Degraded';
    if (norm === 'major') return 'Major Outage';
    if (norm === 'critical') return 'Critical';
    if (norm === 'maintenance') return 'Maintenance';
    return 'Operational';
  }

  function indicatorDotColor(ind) {
    const norm = String(ind || 'none').toLowerCase();
    if (norm === 'minor') return '#F59E0B';
    if (norm === 'major' || norm === 'critical') return '#EF4444';
    if (norm === 'maintenance') return '#14B8A6';
    return '#22C55E';
  }

  function getServiceIconMarkup(item) {
    if (!item?.isCustom && PROVIDER_ICONS[item?.providerId]) {
      return PROVIDER_ICONS[item.providerId];
    }
    return escapeHtml(item?.shortCode || (item?.name || 'SV').slice(0, 2).toUpperCase());
  }

  async function apiFetch(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data: json };
  }

  // Noticeable, Smooth Multi-Color Magnetic Ring + Ribbon Trail + Floating Color Bubbles
  function initShineCanvas() {
    const canvas = $('shineCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const PALETTE = [
      '245, 75, 0',    // Primus Signal Orange
      '14, 107, 79',   // Deep Forest Emerald
      '88, 101, 242',  // Discord Periwinkle Indigo
      '245, 158, 11',  // Warm Honey Amber
      '255, 122, 61'   // Warm Primus Coral
    ];

    const pointer = {
      x: width * 0.5,
      y: height * 0.25,
      tx: width * 0.5,
      ty: height * 0.25,
      active: false,
      colorIdx: 0
    };
    const trail = [];
    const bubbles = [];
    const ripples = [];
    let lastBubbleAt = 0;

    window.addEventListener('resize', () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    });

    window.addEventListener('mousemove', (e) => {
      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
      pointer.active = true;

      trail.push({ x: e.clientX, y: e.clientY, life: 1 });
      if (trail.length > 20) trail.shift();

      const now = performance.now();
      if (now - lastBubbleAt > 34) {
        lastBubbleAt = now;
        pointer.colorIdx = (pointer.colorIdx + 1) % PALETTE.length;
        const angle = Math.random() * Math.PI * 2;
        const speed = 0.45 + Math.random() * 1.1;
        bubbles.push({
          x: e.clientX + (Math.random() - 0.5) * 16,
          y: e.clientY + (Math.random() - 0.5) * 16,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.35,
          r: 2.6 + Math.random() * 3.4,
          life: 1,
          rgb: PALETTE[pointer.colorIdx]
        });
        if (bubbles.length > 42) bubbles.shift();
      }
    });

    window.addEventListener('mousedown', (e) => {
      ripples.push({ x: e.clientX, y: e.clientY, r: 8, maxR: 86, alpha: 0.52, rgb: '245, 75, 0' });
      ripples.push({ x: e.clientX, y: e.clientY, r: 4, maxR: 54, alpha: 0.44, rgb: '14, 107, 79' });
    });

    function frame() {
      ctx.clearRect(0, 0, width, height);
      pointer.x += (pointer.tx - pointer.x) * 0.2;
      pointer.y += (pointer.ty - pointer.y) * 0.2;

      // Soft tapered multi-color ribbon tail
      if (trail.length > 2) {
        for (let i = 1; i < trail.length; i++) {
          const p0 = trail[i - 1];
          const p1 = trail[i];
          p0.life -= 0.045;
          const ratio = i / trail.length;
          const alpha = Math.max(0, ratio * 0.34 * p1.life);
          if (alpha <= 0.01) continue;
          const rgb = i % 2 === 0 ? '245, 75, 0' : '14, 107, 79';
          ctx.strokeStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
          ctx.lineWidth = Math.max(1.2, ratio * 5.2);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
        while (trail.length && trail[0].life <= 0.02) trail.shift();
      }

      // Noticeable soft ambient halo + crisp dual-tone cursor ring
      if (pointer.active) {
        const halo = ctx.createRadialGradient(pointer.x, pointer.y, 4, pointer.x, pointer.y, 82);
        halo.addColorStop(0, 'rgba(245, 75, 0, 0.14)');
        halo.addColorStop(0.5, 'rgba(14, 107, 79, 0.07)');
        halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, 82, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(245, 75, 0, 0.42)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, 16, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgba(14, 107, 79, 0.65)';
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Click pulse ripples
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.r += 2.6;
        const a = rp.alpha * (1 - rp.r / rp.maxR);
        if (a <= 0.01 || rp.r >= rp.maxR) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = `rgba(${rp.rgb}, ${a.toFixed(3)})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Floating multi-color glossy bokeh dots
      for (let i = bubbles.length - 1; i >= 0; i--) {
        const b = bubbles[i];
        b.x += b.vx;
        b.y += b.vy;
        b.life -= 0.021;
        if (b.life <= 0) {
          bubbles.splice(i, 1);
          continue;
        }
        const alpha = (b.life * 0.56).toFixed(3);
        ctx.fillStyle = `rgba(${b.rgb}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r * (0.65 + 0.35 * b.life), 0, Math.PI * 2);
        ctx.fill();
      }

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  // EIP-6963 Wallet Discovery
  function initWalletDiscovery() {
    window.addEventListener('eip6963:announceProvider', (event) => {
      const detail = event?.detail;
      if (!detail?.provider) return;
      const exists = state.eip6963Providers.some((item) => item.info?.uuid === detail.info?.uuid);
      if (!exists) {
        state.eip6963Providers.push(detail);
        refreshWalletModalHints();
      }
    });
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  }

  function findDetectedWallet(walletKey) {
    const spec = WALLET_CATALOG[walletKey];
    if (!spec) return null;

    for (const item of state.eip6963Providers) {
      if (spec.match(item.info, item.provider)) return item.provider;
    }

    if (walletKey === 'bitget' && window.bitkeep?.ethereum) return window.bitkeep.ethereum;

    const eth = window.ethereum;
    if (eth?.providers && Array.isArray(eth.providers)) {
      for (const p of eth.providers) {
        if (spec.match({}, p)) return p;
      }
    }
    if (eth && spec.match({}, eth)) return eth;
    return null;
  }

  function refreshWalletModalHints() {
    for (const key of Object.keys(WALLET_CATALOG)) {
      const cap = key.charAt(0).toUpperCase() + key.slice(1);
      const hintEl = $(`hint${cap}`);
      const ctaEl = $(`cta${cap}`);
      const detected = Boolean(findDetectedWallet(key));
      if (hintEl) {
        hintEl.textContent = detected
          ? 'Detected in browser, click to authorize'
          : 'Click to connect or get desktop extension';
      }
      if (ctaEl) {
        ctaEl.textContent = detected ? 'Authorize' : 'Connect';
      }
    }
  }

  // Browser SHA-256 Proof-of-Work Solver
  async function solvePowChallenge() {
    const { ok, data } = await apiFetch('/api/auth/pow', { method: 'POST', body: '{}' });
    if (!ok || !data?.token) {
      throw new Error(data?.error || 'Could not initialize PoW challenge.');
    }
    const prefix = data.prefix || '0'.repeat(Number(data.difficulty || 3));
    const enc = new TextEncoder();
    for (let nonce = 0; nonce < 500000; nonce++) {
      const input = `${data.token}:${nonce}`;
      const digestBuf = await crypto.subtle.digest('SHA-256', enc.encode(input));
      const hex = Array.from(new Uint8Array(digestBuf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      if (hex.startsWith(prefix)) {
        return { powToken: data.token, powAnswer: String(nonce) };
      }
    }
    throw new Error('Could not solve anti-spam challenge in time. Please retry.');
  }

  // Session & Topbar UI
  function renderSessionUI() {
    const connectBtn = $('connectAccountBtn');
    const signedBox = $('signedInBox');
    const badgeTag = $('accountBadgeTag');
    const nameText = $('accountNameText');
    const bindHint = $('recipientBindHint');
    const modalFooter = $('modalSignedInFooter');
    const modalText = $('modalCurrentSessionText');

    if (state.session?.loggedIn) {
      connectBtn.classList.add('hidden');
      signedBox.classList.remove('hidden');
      const prov = String(state.session.provider || 'demo').toUpperCase();
      badgeTag.textContent = prov === 'GMAIL' ? 'GOOGLE' : prov;
      nameText.textContent = state.session.name;
      const addrShort = state.session.address ? shortHash(state.session.address, 6, 4) : '0x0000...0000';
      bindHint.innerHTML = `Session: <strong>${escapeHtml(state.session.name)}</strong> (${escapeHtml(addrShort)})`;
      modalFooter.classList.remove('hidden');
      modalText.textContent = `Signed in as ${state.session.name}`;
    } else {
      connectBtn.classList.remove('hidden');
      signedBox.classList.add('hidden');
      bindHint.innerHTML = 'Session: <strong>guest</strong> (0x0000...0000)';
      modalFooter.classList.add('hidden');
    }
  }

  async function refreshSession() {
    const seq = ++state.sessionSeq;
    const { ok, data } = await apiFetch('/api/me');
    if (seq !== state.sessionSeq) return;
    state.session = ok && data?.loggedIn ? data : { loggedIn: false };
    renderSessionUI();
  }

  async function performSignOut() {
    state.sessionSeq++;
    state.session = { loggedIn: false };
    renderSessionUI();
    await apiFetch('/api/logout', { method: 'POST', body: '{}' });
    await refreshStatusAndQuota();
  }

  // Status & Diagnostics
  function renderStatusBar() {
    const info = state.statusInfo;
    if (!info) return;
    const dot = $('primusDot');
    const label = $('primusLabel');
    const quotaEl = $('quotaLabel');

    if (info.readyForLive) {
      dot.classList.add('live');
      label.textContent = 'Primus Live (WASM)';
    } else if (info.sdkInstalled) {
      dot.classList.remove('live');
      label.textContent = 'Primus SDK Ready · Preview';
    } else {
      dot.classList.remove('live');
      label.textContent = 'Preview Mode';
    }

    const q = info.quota;
    if (info.readyForLive && q) {
      quotaEl.textContent = `Quota: ${q.clientDailyRemaining}/${q.clientDailyLimit} today`;
    } else {
      quotaEl.textContent = 'Preview Active';
    }

    if (info.stats) {
      $('statTotalStamps').textContent = String(info.stats.totalStamps ?? 0);
      $('statAttestedStamps').textContent = String(info.stats.attestedStamps ?? 0);
      $('statIncidents').textContent = String(info.stats.incidentStamps ?? 0);
      $('statServices').textContent = String(Math.max(8, (state.providers.length || 8) + state.customTracked.length));
    }
  }

  function renderPrimusDiagnosticsModal() {
    const info = state.statusInfo || {};
    const body = $('primusDiagnosticsBody');
    if (!body) return;
    const rows = [
      ['SDK Package', `@primuslabs/zktls-core-sdk v${info.sdkVersion || '0.3.9'}`],
      ['TLS Protocol', `${info.defaultAlgorithmType || 'proxytls'} (${(info.backend || 'wasm').toUpperCase()})`],
      ['Live Credentials', info.readyForLive ? `Configured (${info.appIdPreview})` : 'Not configured yet (Local Preview)'],
      ['Attestor PADO_ADDRESS', info.padoVerifierAddress || '0x5Ed3176045F68617B0958a61ac1868875C98C14d'],
      ['Storage Engine', info.storage?.label || info.storage?.backend || 'Local Disk (.data)'],
      ['Daily Live Cap', info.quota ? `${info.quota.globalDailyRemaining}/${info.quota.globalDailyLimit} remaining` : '25/day protected']
    ];
    body.innerHTML = rows
      .map(
        ([k, v]) => `
        <div class="diag-row">
          <span class="diag-key">${escapeHtml(k)}</span>
          <span class="diag-val">${escapeHtml(v)}</span>
        </div>`
      )
      .join('');
  }

  async function refreshStatusAndQuota() {
    const { ok, data } = await apiFetch('/api/status');
    if (ok && data) {
      state.statusInfo = data;
      renderStatusBar();
      renderPrimusDiagnosticsModal();
    }
  }

  // STEP 1: Service Picker Watchboard
  function getFilteredBoardItems() {
    const combined = [...state.providers, ...state.customTracked];
    if (state.categoryFilter === 'all') return combined;
    if (state.categoryFilter === 'ai') return combined.filter((p) => p.category === 'ai');
    if (state.categoryFilter === 'cloud') return combined.filter((p) => p.category === 'cloud');
    if (state.categoryFilter === 'dev-crypto') {
      return combined.filter((p) => p.category === 'dev' || p.category === 'crypto' || p.category === 'custom');
    }
    return combined;
  }

  function renderProviderBoard() {
    const grid = $('providerGrid');
    if (!grid) return;
    const items = getFilteredBoardItems();
    const activeKey = state.activeTarget?.serviceKey;

    grid.innerHTML = items
      .map((item) => {
        const live = item.livePreview?.ok ? item.livePreview : null;
        const latest = item.latestStamp;
        const ind = live ? live.indicator : latest ? latest.indicator : 'none';
        const desc = live
          ? live.description
          : latest
            ? latest.description
            : 'Click to check live status';
        const latency = live?.latencyMs ? `${live.latencyMs}ms` : latest ? formatRelative(latest.observedAt) : 'Live';
        const isSelected = item.serviceKey === activeKey;

        return `
          <button type="button" class="provider-card ${isSelected ? 'active' : ''}" data-service-key="${escapeHtml(item.serviceKey)}">
            <div class="p-card-top">
              <div class="p-id-group">
                <span class="p-icon-tile">${getServiceIconMarkup(item)}</span>
                <div class="p-name-wrap">
                  <span class="p-name">${escapeHtml(item.name)}</span>
                  <span class="p-cat">${escapeHtml(item.categoryLabel || item.host)}</span>
                </div>
              </div>
            </div>
            <div class="p-card-mid">
              <span class="health-badge health-${escapeHtml(ind)}">${escapeHtml(indicatorLabel(ind))}</span>
              <span class="p-latency">${escapeHtml(latency)}</span>
            </div>
            <div class="p-desc" title="${escapeHtml(desc)}">${escapeHtml(desc)}</div>
            <div class="p-card-foot">
              <span>${escapeHtml(item.host)}</span>
              <span>${item.stampCount || 0} saved</span>
            </div>
          </button>
        `;
      })
      .join('');

    grid.querySelectorAll('.provider-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-service-key');
        const found = [...state.providers, ...state.customTracked].find((p) => p.serviceKey === key);
        if (found) selectActiveService(found);
      });
    });
  }

  async function loadProviderBoard(liveScan = false) {
    const scanBtn = $('scanAllBtn');
    if (liveScan && scanBtn) {
      scanBtn.disabled = true;
      scanBtn.textContent = 'Refreshing...';
    }
    try {
      const { ok, data } = await apiFetch(`/api/providers/board${liveScan ? '?live=1' : ''}`);
      if (ok && data?.ok) {
        const prevLiveMap = new Map(
          state.providers.filter((p) => p.livePreview?.ok).map((p) => [p.serviceKey, p.livePreview])
        );
        state.providers = (data.providers || []).map((p) => ({
          ...p,
          livePreview: p.livePreview || prevLiveMap.get(p.serviceKey) || null
        }));

        const prevCustomMap = new Map(
          state.customTracked.filter((p) => p.livePreview?.ok).map((p) => [p.serviceKey, p.livePreview])
        );
        const incomingCustom = (data.customTracked || []).map((p) => ({
          ...p,
          livePreview: p.livePreview || prevCustomMap.get(p.serviceKey) || null
        }));
        // Preserve any freshly probed custom sites not yet stamped
        for (const existing of state.customTracked) {
          if (!incomingCustom.some((c) => c.serviceKey === existing.serviceKey)) {
            incomingCustom.push(existing);
          }
        }
        state.customTracked = incomingCustom;

        if (liveScan) {
          const totalLive = state.providers.length || 8;
          const degradedCount = state.providers.filter(
            (p) => p.livePreview?.ok && p.livePreview.indicator !== 'none'
          ).length;
          const healthyCount = Math.max(0, totalLive - degradedCount);
          const healthyPct = Math.round((healthyCount / totalLive) * 100);
          $('lastScanMeta').textContent =
            degradedCount > 0
              ? `${degradedCount} service${degradedCount === 1 ? '' : 's'} degraded right now`
              : 'All 8 official services operational';
          const fillEl = $('healthProgressFill');
          const lblEl = $('healthProgressLabel');
          if (fillEl) fillEl.style.width = `${Math.max(28, healthyPct)}%`;
          if (lblEl) lblEl.textContent = `${healthyCount}/${totalLive} Healthy (${healthyPct}%)`;
        }

        if (!state.activeTarget && state.providers.length) {
          selectActiveService(state.providers[0], false);
        } else if (state.activeTarget) {
          const updated = [...state.providers, ...state.customTracked].find(
            (p) => p.serviceKey === state.activeTarget.serviceKey
          );
          if (updated) {
            state.activeTarget = updated;
            renderActiveDeskHeader();
          }
        }
        renderProviderBoard();
        renderStatusBar();
      }
    } finally {
      if (liveScan && scanBtn) {
        scanBtn.disabled = false;
        scanBtn.textContent = 'Refresh Live Status';
      }
    }
  }

  function renderActiveDeskHeader() {
    const t = state.activeTarget;
    if (!t) return;
    $('activeMonogram').innerHTML = getServiceIconMarkup(t);
    $('activeServiceName').textContent = t.name;

    const live = t.livePreview?.ok ? t.livePreview : null;
    const latest = t.latestStamp;
    const ind = live ? live.indicator : latest ? latest.indicator : 'none';
    const desc = live ? live.description : latest ? latest.description : 'Ready to fetch official status feed';

    const badge = $('activeHealthBadge');
    badge.className = `health-badge health-${ind}`;
    badge.textContent = indicatorLabel(ind);

    const link = $('activeApiLink');
    link.href = t.statusApiUrl || `https://${t.host}/api/v2/status.json`;
    $('activeStatusSummary').textContent = desc;

    const slaSelect = $('slaTierSelect');
    if (slaSelect && t.defaultSla) {
      const opt = Array.from(slaSelect.options).find((o) => Number(o.value) === Number(t.defaultSla));
      if (opt) {
        slaSelect.value = opt.value;
        updateSlaCalculation();
      }
    }
  }

  function selectActiveService(target, reloadView = true) {
    state.activeTarget = target;
    $('componentsDrawer').classList.add('hidden');
    $('stampBanner').classList.add('hidden');
    $('quickVerifyBanner')?.classList.add('hidden');
    renderActiveDeskHeader();
    renderProviderBoard();

    if (reloadView) {
      const serviceStamps = state.allStamps
        .filter((s) => s.serviceKey === target.serviceKey)
        .sort((a, b) => b.observedAt - a.observedAt);
      state.selectedStamp = serviceStamps[0] || null;
      renderCertificateAndTimeline();
      renderInspector();
      renderLedger();
    }
  }

  // Sub-Services Inspection
  async function inspectActiveComponents() {
    const t = state.activeTarget;
    if (!t) return;
    const drawer = $('componentsDrawer');
    if (!drawer.classList.contains('hidden')) {
      drawer.classList.add('hidden');
      return;
    }

    const listEl = $('componentsList');
    const incBox = $('activeIncidentsBox');
    const btn = $('inspectComponentsBtn');

    btn.disabled = true;
    btn.textContent = 'Loading...';
    try {
      const qs = t.isCustom
        ? `host=${encodeURIComponent(t.host)}`
        : `providerId=${encodeURIComponent(t.providerId)}`;
      const { ok, data } = await apiFetch(`/api/providers/components?${qs}`);
      if (!ok || !data?.ok) {
        showStampBanner(data?.error || 'Could not load sub-services.', 'err');
        return;
      }
      drawer.classList.remove('hidden');
      $('componentsTitle').textContent = `${data.pageName} Sub-Services (${data.components.length})`;

      if (data.incidents && data.incidents.length) {
        incBox.classList.remove('hidden');
        incBox.innerHTML = data.incidents
          .map(
            (inc) =>
              `<div><strong>Active Issue (${escapeHtml(inc.impact)}):</strong> ${escapeHtml(inc.name)} [${escapeHtml(inc.status)}]</div>`
          )
          .join('');
      } else {
        incBox.classList.add('hidden');
      }

      listEl.innerHTML = data.components.length
        ? data.components
            .map((c) => {
              const rawSt = String(c.status || 'operational').replace(/_/g, ' ');
              const cls = /outage/i.test(rawSt) ? 'outage' : /degraded|partial/i.test(rawSt) ? 'degraded' : '';
              return `
                <div class="comp-item">
                  <span class="comp-name" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</span>
                  <span class="comp-status ${cls}">${escapeHtml(rawSt)}</span>
                </div>`;
            })
            .join('')
        : '<div class="comp-item"><span class="comp-name">No sub-services published</span></div>';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Check Sub-Services';
    }
  }

  // 4-Step Compact Pipeline Indicator
  function setPipelineState(stage, timings = {}) {
    const steps = [
      { id: 'gatePoll', timeId: 'timePoll', ms: timings.pollMs },
      { id: 'gateVerify', timeId: 'timeVerify', ms: timings.verifyMs },
      { id: 'gateClassify', timeId: 'timeClassify', ms: timings.verifyMs !== undefined ? 1 : undefined },
      { id: 'gateSeal', timeId: 'timeSeal', ms: timings.stampMs }
    ];

    steps.forEach((s, idx) => {
      const el = $(s.id);
      const tEl = $(s.timeId);
      el.classList.remove('running', 'done');
      if (stage === 'idle') {
        tEl.textContent = '';
      } else if (stage === 'running') {
        if (idx === 0) {
          el.classList.add('running');
          tEl.textContent = '...';
        } else {
          tEl.textContent = '';
        }
      } else if (stage === 'done') {
        el.classList.add('done');
        tEl.textContent = s.ms !== undefined ? `${s.ms}ms` : 'ok';
      }
    });
  }

  function showStampBanner(msg, type = 'ok') {
    const el = $('stampBanner');
    el.textContent = msg;
    el.className = `feedback-banner ${type}`;
    el.classList.remove('hidden');
  }

  function switchWorkspaceTab(tabName) {
    state.workspaceTab = tabName;
    document.querySelectorAll('#workspaceTabs .ws-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-ws-tab') === tabName);
    });
    $('wsPaneReceipt').classList.toggle('hidden', tabName !== 'receipt');
    $('wsPaneSla').classList.toggle('hidden', tabName !== 'sla');
    $('wsPaneProof').classList.toggle('hidden', tabName !== 'proof');
  }

  // STEP 2: Stamp Action
  async function handleCreateStamp() {
    const t = state.activeTarget;
    if (!t) return;
    const btn = $('stampBtn');
    const btnText = $('stampBtnText');
    const note = $('stampNoteInput').value.trim();

    btn.disabled = true;
    $('stampBanner').classList.add('hidden');
    $('quickVerifyBanner')?.classList.add('hidden');
    setPipelineState('running');

    try {
      const willUsePrimus =
        state.selectedMode === 'primus' ||
        (state.selectedMode === 'auto' && Boolean(state.statusInfo?.readyForLive));

      let powFields = {};
      if (willUsePrimus && state.statusInfo?.readyForLive && !state.session?.verifiedAuth) {
        btnText.textContent = 'Preparing Guard...';
        powFields = await solvePowChallenge();
      }

      btnText.textContent = willUsePrimus ? 'Signing with Primus zkTLS...' : 'Stamping Live Status...';

      const payload = {
        providerId: t.isCustom ? 'custom' : t.providerId,
        customHost: t.isCustom ? t.host : undefined,
        mode: state.selectedMode,
        note,
        ...powFields
      };

      const { ok, data } = await apiFetch('/api/stamp', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      if (!ok || !data?.ok) {
        setPipelineState('idle');
        showStampBanner(data?.error || 'Could not complete status stamp.', 'err');
        return;
      }

      setPipelineState('done', data.timings || {});
      $('stampNoteInput').value = '';

      const created = {
        ...data.stamp,
        auditVerdict: data.stamp.verdict
      };

      const existingIdx = state.allStamps.findIndex((s) => s.id === created.id);
      if (existingIdx >= 0) state.allStamps[existingIdx] = created;
      else state.allStamps.push(created);

      state.selectedStamp = created;

      await Promise.all([refreshStatusAndQuota(), loadProviderBoard(false)]);
      switchWorkspaceTab('receipt');
      renderCertificateAndTimeline();
      renderInspector();
      renderLedger();

      const modeTag = created.attested ? 'Primus zkTLS Signed' : 'Saved in Local Preview';
      showStampBanner(
        `Saved receipt for ${created.name}: ${created.verdict?.label || indicatorLabel(created.indicator)} (${modeTag})`,
        created.indicator === 'none' ? 'ok' : 'warn'
      );
    } catch (err) {
      setPipelineState('idle');
      showStampBanner(err?.message || 'Unexpected error while stamping feed.', 'err');
    } finally {
      btn.disabled = false;
      btnText.textContent = 'Stamp Current Status';
    }
  }

  // STEP 3: Receipt & Timeline Chart
  function renderCertificateAndTimeline() {
    const t = state.activeTarget;
    const serviceStamps = t
      ? state.allStamps
          .filter((s) => s.serviceKey === t.serviceKey)
          .sort((a, b) => a.observedAt - b.observedAt)
      : [];

    $('timelineCount').textContent = String(serviceStamps.length);

    const st =
      state.selectedStamp && (!t || state.selectedStamp.serviceKey === t.serviceKey)
        ? state.selectedStamp
        : serviceStamps[serviceStamps.length - 1] || null;

    const emptyEl = $('certificateEmpty');
    const bodyEl = $('certificateBody');
    const sourceTag = $('certSourceTag');

    if (!st) {
      emptyEl.classList.remove('hidden');
      bodyEl.classList.add('hidden');
      renderTimelineSvg([]);
      return;
    }

    emptyEl.classList.add('hidden');
    bodyEl.classList.remove('hidden');

    if (st.source === 'primus-live' && st.attested) {
      sourceTag.className = 'source-tag attested';
      sourceTag.textContent = 'PRIMUS zkTLS SIGNED RECEIPT';
    } else {
      sourceTag.className = 'source-tag';
      sourceTag.textContent = 'LIVE PREVIEW RECEIPT';
    }

    const v = st.auditVerdict || st.verdict || {};
    const banner = $('certVerdictBanner');
    banner.className = `verdict-card tone-${v.tone || 'emerald'}`;
    $('certVerdictBadge').textContent = `${st.name} · ${v.label || indicatorLabel(st.indicator)}`;
    $('certSlaImpact').textContent = v.slaImpact || 'Recorded';
    $('certVerdictSummary').textContent = v.summary || st.description;

    $('certProviderDesc').textContent = `${indicatorLabel(st.indicator)} (${st.description})`;
    $('certObservedUtc').textContent = formatUtc(st.observedAt);
    $('certProviderUpdated').textContent = st.providerUpdatedAt ? formatUtc(st.providerUpdatedAt) : 'Live Poll';
    $('certAuthor').textContent = st.author || 'guest';

    const noteRow = $('certNoteRow');
    if (st.note) {
      noteRow.classList.remove('hidden');
      $('certNoteText').textContent = st.note;
    } else {
      noteRow.classList.add('hidden');
    }

    renderTimelineSvg(serviceStamps, st.id);
  }

  function renderTimelineSvg(stamps, activeId = null) {
    const svg = $('timelineSvg');
    if (!svg) return;
    const W = 680;
    const H = 148;

    const lanes = [
      { label: 'HEALTHY', y: 32 },
      { label: 'MAINT', y: 64 },
      { label: 'DEGRADED', y: 96 },
      { label: 'OUTAGE', y: 128 }
    ];

    const yForIndicator = (ind) => {
      const n = String(ind || 'none').toLowerCase();
      if (n === 'maintenance') return 64;
      if (n === 'minor') return 96;
      if (n === 'major' || n === 'critical') return 128;
      return 32;
    };

    const guides = lanes
      .map(
        (ln) => `
        <line x1="74" y1="${ln.y}" x2="${W - 22}" y2="${ln.y}" stroke="rgba(15,23,42,0.09)" stroke-dasharray="3 3" stroke-width="1" />
        <text x="10" y="${ln.y + 4}" fill="#64748B" font-family="IBM Plex Mono, monospace" font-size="9.5">${ln.label}</text>
      `
      )
      .join('');

    if (!stamps.length) {
      svg.innerHTML =
        guides +
        `<text x="${W / 2 + 20}" y="${H / 2 + 4}" text-anchor="middle" fill="#64748B" font-family="Inter, sans-serif" font-size="12">Stamp this service to plot live health points</text>`;
      return;
    }

    const recent = stamps.slice(-18);
    const leftX = 92;
    const rightX = W - 34;
    const spanX = Math.max(1, rightX - leftX);

    const pts = recent.map((s, idx) => {
      const x = recent.length === 1 ? (leftX + rightX) / 2 : leftX + (idx / (recent.length - 1)) * spanX;
      const y = yForIndicator(s.indicator);
      return { x, y, stamp: s };
    });

    const pathD =
      pts.length > 1
        ? pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
        : '';

    const lineMarkup = pathD
      ? `<path d="${pathD}" fill="none" stroke="#F85100" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.88" />`
      : '';

    const nodesMarkup = pts
      .map((p) => {
        const isSel = p.stamp.id === activeId;
        const fill = indicatorDotColor(p.stamp.indicator);
        const r = isSel ? 7.5 : 5.5;
        return `
          <g class="tl-node" data-stamp-id="${escapeHtml(p.stamp.id)}" style="cursor:pointer">
            ${isSel ? `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="13" fill="rgba(248, 81, 0, 0.20)" />` : ''}
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}" fill="${fill}" stroke="#FFFFFF" stroke-width="2" />
          </g>
        `;
      })
      .join('');

    svg.innerHTML = guides + lineMarkup + nodesMarkup;

    svg.querySelectorAll('.tl-node').forEach((node) => {
      node.addEventListener('click', () => {
        const id = node.getAttribute('data-stamp-id');
        const found = state.allStamps.find((s) => s.id === id);
        if (found) {
          state.selectedStamp = found;
          renderCertificateAndTimeline();
          renderInspector();
          renderLedger();
        }
      });
    });
  }

  // Proof & JSON Tab
  function renderInspector() {
    const st = state.selectedStamp;
    const emptyEl = $('inspectorEmpty');
    const bodyEl = $('inspectorBody');

    $('verifyChecksBox').classList.add('hidden');

    if (!st) {
      emptyEl.classList.remove('hidden');
      bodyEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    bodyEl.classList.remove('hidden');
    $('inspectorStampId').textContent = st.id;

    $('inspSigner').textContent = st.attested
      ? st.verifierAddress || '0x5Ed3176045F68617B0958a61ac1868875C98C14d'
      : 'Preview Receipt (Add Primus App ID for ECDSA signature)';
    $('inspStampHash').textContent = st.stampHash || '--';
    $('inspEvidenceDigest').textContent = st.evidenceDigest || '--';
    $('inspStampDigest').textContent = st.stampDigest || '--';

    $('rawJsonDrawer').textContent = JSON.stringify(st, null, 2);
  }

  function renderCheckMatrix(container, verifyResult) {
    container.classList.remove('hidden');
    const checks = verifyResult?.checks || {};
    const entries = Object.entries(checks);
    const passed = entries.filter(([, val]) => Boolean(val)).length;
    const isVerified =
      verifyResult?.verified !== undefined ? Boolean(verifyResult.verified) : Boolean(verifyResult?.ok);
    const headerTone = isVerified ? 'check-pass' : 'check-fail';
    const headline =
      verifyResult?.attested && isVerified
        ? `Primus zkTLS Signature Verified (${passed}/${entries.length} checks passed)`
        : isVerified
          ? `Receipt SHA-256 Seal Verified (${passed}/${entries.length} checks passed, Local Preview)`
          : verifyResult?.reason || verifyResult?.error || 'Verification failed';

    container.innerHTML = `
      <div class="${headerTone}">${escapeHtml(headline)}</div>
      ${
        verifyResult?.recoveredSigner
          ? `<div style="margin-top:4px;font-family:var(--font-mono);font-size:0.71rem;color:var(--ink-secondary)">Recovered Signer: ${escapeHtml(verifyResult.recoveredSigner)}</div>`
          : ''
      }
      <div class="check-grid">
        ${entries
          .map(
            ([k, v]) => `
            <div class="check-chip">
              <span>${escapeHtml(k)}</span>
              <span class="${v ? 'check-pass' : 'check-fail'}">${v ? 'PASS' : 'FAIL'}</span>
            </div>`
          )
          .join('')}
      </div>
    `;
  }

  async function handleVerifySelectedStamp(fromQuickBtn = false) {
    const st = state.selectedStamp;
    if (!st) return;
    const btn = fromQuickBtn ? $('quickVerifyBtn') : $('verifyStampBtn');
    const origLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Checking...';
    try {
      const { data } = await apiFetch(`/api/stamps/${encodeURIComponent(st.id)}/verify`);
      renderCheckMatrix($('verifyChecksBox'), data);
      if (fromQuickBtn) {
        const qb = $('quickVerifyBanner');
        const ok = Boolean(data?.verified);
        qb.className = `feedback-banner ${ok ? 'ok' : 'err'}`;
        qb.textContent = data?.attested && ok
          ? `Verified: Primus zkTLS ECDSA signature matches PADO_ADDRESS (${st.id}).`
          : ok
            ? `Verified: SHA-256 receipt seal and digest are 100% intact (${st.id}). See "Technical Proof & JSON" tab for full check breakdown.`
            : data?.reason || 'Receipt verification failed.';
        qb.classList.remove('hidden');
      }
    } finally {
      btn.disabled = false;
      btn.textContent = origLabel;
    }
  }

  // Recent Stamps Sidebar
  function renderLedger() {
    const listEl = $('ledgerList');
    if (!listEl) return;

    let items = [...state.allStamps].sort((a, b) => b.observedAt - a.observedAt);
    if (state.ledgerFilter === 'service' && state.activeTarget) {
      items = items.filter((s) => s.serviceKey === state.activeTarget.serviceKey);
    } else if (state.ledgerFilter === 'incidents') {
      items = items.filter((s) => ['minor', 'major', 'critical'].includes(s.indicator));
    }

    if (!items.length) {
      listEl.innerHTML = `<div class="empty-state"><p class="empty-copy">No stamps in this filter yet.</p></div>`;
      return;
    }

    listEl.innerHTML = items
      .slice(0, 40)
      .map((s) => {
        const isSel = state.selectedStamp?.id === s.id;
        const dotColor = indicatorDotColor(s.indicator);
        const vLabel = s.auditVerdict?.label || s.verdict?.label || indicatorLabel(s.indicator);
        const isZk = s.source === 'primus-live' && s.attested;
        return `
          <button type="button" class="ledger-item ${isSel ? 'selected' : ''}" data-ledger-id="${escapeHtml(s.id)}">
            <div class="l-left">
              <span class="l-dot" style="background:${dotColor}"></span>
              <div class="l-info">
                <span class="l-title">${escapeHtml(s.name)} · ${escapeHtml(vLabel)}</span>
                <span class="l-sub">${escapeHtml(formatUtc(s.observedAt))} · ${escapeHtml(s.author || 'guest')}</span>
              </div>
            </div>
            <span class="l-tag ${isZk ? 'zk' : ''}">${isZk ? 'zkTLS' : 'Preview'}</span>
          </button>
        `;
      })
      .join('');

    listEl.querySelectorAll('.ledger-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-ledger-id');
        const found = state.allStamps.find((s) => s.id === id);
        if (!found) return;
        state.selectedStamp = found;
        $('quickVerifyBanner')?.classList.add('hidden');
        const target = [...state.providers, ...state.customTracked].find((p) => p.serviceKey === found.serviceKey);
        if (target && target.serviceKey !== state.activeTarget?.serviceKey) {
          state.activeTarget = target;
          renderActiveDeskHeader();
          renderProviderBoard();
        }
        renderCertificateAndTimeline();
        renderInspector();
        renderLedger();
      });
    });
  }

  async function loadAllStamps() {
    const { ok, data } = await apiFetch('/api/stamps?limit=250');
    if (ok && data?.ok) {
      state.allStamps = data.stamps || [];
      if (!state.selectedStamp && state.activeTarget) {
        const matching = state.allStamps
          .filter((s) => s.serviceKey === state.activeTarget.serviceKey)
          .sort((a, b) => b.observedAt - a.observedAt);
        state.selectedStamp = matching[0] || state.allStamps[state.allStamps.length - 1] || null;
      }
      renderCertificateAndTimeline();
      renderInspector();
      renderLedger();
    }
  }

  // SLA Refund Calculator
  async function updateSlaCalculation() {
    const spend = Number($('slaSpendInput').value || 0);
    const sla = Number($('slaTierSelect').value || 99.9);
    const down = Number($('slaDowntimeInput').value || 0);

    const { ok, data } = await apiFetch('/api/sla/calculate', {
      method: 'POST',
      body: JSON.stringify({
        monthlySpendUsd: spend,
        promisedSlaPct: sla,
        downtimeMinutes: down
      })
    });

    if (!ok || !data?.result) return;
    const r = data.result;
    $('slaAllowedOut').textContent = `${r.allowedMinutes}m`;
    $('slaActualOut').textContent = `${r.actualUptimePct}%`;

    const breachEl = $('slaBreachOut');
    if (r.breached) {
      breachEl.textContent = `BREACHED (+${r.excessMinutes}m over)`;
      breachEl.className = 'sla-val breached';
    } else {
      breachEl.textContent = 'WITHIN SLA';
      breachEl.className = 'sla-val within';
    }
    $('slaTierPctOut').textContent = `${r.creditPct}%`;
    $('slaCreditUsdOut').textContent = `USD ${r.creditAmountUsd.toFixed(2)}`;
  }

  // Custom Statuspage Probe
  async function probeCustomHost(rawHost) {
    const feedback = $('probeFeedback');
    const btn = $('probeHostBtn');
    const host = String(rawHost || '').trim();
    if (!host) return;

    btn.disabled = true;
    btn.textContent = 'Checking...';
    feedback.classList.remove('hidden');
    feedback.textContent = `Checking https://${host}/api/v2/status.json ...`;

    try {
      const { ok, data } = await apiFetch(`/api/providers/probe?host=${encodeURIComponent(host)}`);
      if (!ok || !data?.ok) {
        feedback.textContent = data?.error || 'This domain does not expose a public Statuspage v2 JSON endpoint.';
        return;
      }
      const targetWithPreview = {
        ...data.target,
        stampCount: state.allStamps.filter((s) => s.serviceKey === data.target.serviceKey).length,
        livePreview: data.live
      };

      const existsCurated = state.providers.find((p) => p.serviceKey === targetWithPreview.serviceKey);
      if (existsCurated) {
        existsCurated.livePreview = data.live;
        selectActiveService(existsCurated);
      } else {
        const idx = state.customTracked.findIndex((p) => p.serviceKey === targetWithPreview.serviceKey);
        if (idx >= 0) state.customTracked[idx] = targetWithPreview;
        else state.customTracked.push(targetWithPreview);
        state.categoryFilter = 'all';
        document.querySelectorAll('#categoryFilterTabs .tab-pill').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-cat') === 'all');
        });
        selectActiveService(targetWithPreview);
      }

      feedback.textContent = `Loaded ${data.live.name}: ${data.live.description} (${data.live.latencyMs}ms). Selected in Step 2 below.`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Check Site';
    }
  }

  // Auth Modal Flows
  function showAuthFeedback(msg, type = 'err') {
    const el = $('authModalFeedback');
    el.textContent = msg;
    el.className = `feedback-banner ${type}`;
    el.classList.remove('hidden');
  }

  async function handleWalletConnect(walletKey) {
    $('authModalFeedback').classList.add('hidden');
    const spec = WALLET_CATALOG[walletKey];
    if (!spec) return;

    const provider = findDetectedWallet(walletKey);
    const installBox = $('walletInstallPrompt');

    if (!provider) {
      installBox.classList.remove('hidden');
      installBox.innerHTML = `
        <div class="assist-head">
          <strong>${escapeHtml(spec.name)} not found in browser</strong>
          <button type="button" class="text-btn" id="closeWalletAssistBtn">Close</button>
        </div>
        <p class="assist-copy">Install the ${escapeHtml(spec.name)} desktop extension, or sign in right now with Google, X, Discord, or Demo Name.</p>
        <a href="${escapeHtml(spec.downloadUrl)}" target="_blank" rel="noopener noreferrer" class="primary-orange-cta sm-cta" style="display:inline-block;text-decoration:none">
          Get ${escapeHtml(spec.name)}
        </a>
      `;
      $('closeWalletAssistBtn')?.addEventListener('click', () => installBox.classList.add('hidden'));
      return;
    }

    installBox.classList.add('hidden');
    try {
      const accounts = await provider.request({ method: 'eth_requestAccounts' });
      const address = accounts?.[0];
      if (!address) throw new Error('No wallet account returned.');

      const nonceRes = await apiFetch('/api/auth/nonce', {
        method: 'POST',
        body: JSON.stringify({ address })
      });
      if (!nonceRes.ok || !nonceRes.data?.ok) {
        throw new Error(nonceRes.data?.error || 'Failed to request wallet challenge.');
      }

      const signature = await provider.request({
        method: 'personal_sign',
        params: [nonceRes.data.message, nonceRes.data.address]
      });

      const loginRes = await apiFetch('/api/login/wallet', {
        method: 'POST',
        body: JSON.stringify({
          challengeToken: nonceRes.data.challengeToken,
          signature,
          walletName: spec.name
        })
      });

      if (!loginRes.ok || !loginRes.data?.ok) {
        throw new Error(loginRes.data?.error || 'Wallet signature verification failed.');
      }

      await refreshSession();
      await refreshStatusAndQuota();
      closeModal('authModal');
    } catch (err) {
      showAuthFeedback(err?.message || `Could not authorize ${spec.name}.`, 'err');
    }
  }

  function handleSocialButtonClick(providerId) {
    $('authModalFeedback').classList.add('hidden');
    $('walletInstallPrompt').classList.add('hidden');

    const oauthReady = Boolean(state.statusInfo?.oauthProviders?.[providerId]);
    if (oauthReady) {
      window.location.href = `/api/auth/oauth/${providerId}`;
      return;
    }

    state.pendingSocialProvider = providerId;
    const form = $('socialQuickForm');
    const title = $('socialQuickTitle');
    const note = $('socialQuickNote');
    const input = $('socialQuickInput');
    const submit = $('socialQuickSubmit');

    form.classList.remove('hidden');
    if (providerId === 'gmail') {
      title.textContent = 'Google Account Connect';
      note.textContent = 'Enter your Gmail or Google email to connect this browser session.';
      input.placeholder = 'you@gmail.com';
      input.type = 'email';
      submit.textContent = 'Google Authorize';
    } else if (providerId === 'x') {
      title.textContent = 'X Account Authorize';
      note.textContent = 'Enter your @handle to authorize X for this session.';
      input.placeholder = '@0xsafin';
      input.type = 'text';
      submit.textContent = 'X Authorize';
    } else {
      title.textContent = 'Discord Account Authorize';
      note.textContent = 'Enter your Discord username to authorize this session.';
      input.placeholder = '0xsafin';
      input.type = 'text';
      submit.textContent = 'Discord Authorize';
    }
    input.value = '';
    input.focus();
  }

  function openModal(id) {
    $(id)?.classList.remove('hidden');
    if (id === 'authModal') {
      refreshWalletModalHints();
      $('authModalFeedback').classList.add('hidden');
    }
  }

  function closeModal(id) {
    $(id)?.classList.add('hidden');
  }

  function bindEvents() {
    $('primusPill')?.addEventListener('click', () => {
      renderPrimusDiagnosticsModal();
      openModal('primusModal');
    });

    $('connectAccountBtn')?.addEventListener('click', () => openModal('authModal'));
    $('accountProfileBtn')?.addEventListener('click', () => openModal('authModal'));
    $('navSignOutBtn')?.addEventListener('click', performSignOut);
    $('modalSignOutBtn')?.addEventListener('click', async () => {
      await performSignOut();
      closeModal('authModal');
    });

    $('openVerifyModalBtn')?.addEventListener('click', () => {
      $('standaloneVerifyResult').classList.add('hidden');
      openModal('verifyModal');
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    // Auth modal tabs
    document.querySelectorAll('#authModalTabs .modal-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const which = tab.getAttribute('data-auth-tab');
        document.querySelectorAll('#authModalTabs .modal-tab').forEach((t) => t.classList.toggle('active', t === tab));
        $('authTabWallets').classList.toggle('hidden', which !== 'wallets');
        $('authTabDemo').classList.toggle('hidden', which !== 'demo');
        $('authModalFeedback').classList.add('hidden');
      });
    });

    document.querySelectorAll('[data-wallet-key]').forEach((btn) => {
      btn.addEventListener('click', () => handleWalletConnect(btn.getAttribute('data-wallet-key')));
    });

    document.querySelectorAll('[data-social-provider]').forEach((btn) => {
      btn.addEventListener('click', () => handleSocialButtonClick(btn.getAttribute('data-social-provider')));
    });

    $('cancelSocialQuickBtn')?.addEventListener('click', () => {
      $('socialQuickForm').classList.add('hidden');
    });

    $('socialQuickForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = $('socialQuickInput').value.trim();
      const provider = state.pendingSocialProvider || 'demo';
      const { ok, data } = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({ name: val, provider })
      });
      if (!ok || !data?.ok) {
        showAuthFeedback(data?.error || 'Could not sign in.', 'err');
        return;
      }
      $('socialQuickForm').classList.add('hidden');
      await refreshSession();
      closeModal('authModal');
    });

    $('demoLoginForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('demoNameInput').value.trim();
      const address = $('demoAddrInput').value.trim();
      const { ok, data } = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({ name, address, provider: 'demo' })
      });
      if (!ok || !data?.ok) {
        showAuthFeedback(data?.error || 'Could not sign in.', 'err');
        return;
      }
      $('demoNameInput').value = '';
      $('demoAddrInput').value = '';
      await refreshSession();
      closeModal('authModal');
    });

    // Category filter tabs
    document.querySelectorAll('#categoryFilterTabs .tab-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.categoryFilter = btn.getAttribute('data-cat') || 'all';
        document.querySelectorAll('#categoryFilterTabs .tab-pill').forEach((b) => b.classList.toggle('active', b === btn));
        renderProviderBoard();
      });
    });

    $('scanAllBtn')?.addEventListener('click', () => loadProviderBoard(true));

    // Custom host probe
    $('customProbeForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      probeCustomHost($('customHostInput').value);
    });

    document.querySelectorAll('[data-probe-host]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const host = chip.getAttribute('data-probe-host');
        $('customHostInput').value = host;
        probeCustomHost(host);
      });
    });

    // Step 2 controls
    $('inspectComponentsBtn')?.addEventListener('click', inspectActiveComponents);
    $('closeComponentsBtn')?.addEventListener('click', () => $('componentsDrawer').classList.add('hidden'));

    document.querySelectorAll('#modeSegmented .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedMode = btn.getAttribute('data-mode') || 'auto';
        document.querySelectorAll('#modeSegmented .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    $('stampBtn')?.addEventListener('click', handleCreateStamp);

    // Step 3 Workspace tabs
    document.querySelectorAll('#workspaceTabs .ws-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchWorkspaceTab(btn.getAttribute('data-ws-tab') || 'receipt'));
    });

    $('quickVerifyBtn')?.addEventListener('click', () => handleVerifySelectedStamp(true));
    $('verifyStampBtn')?.addEventListener('click', () => handleVerifySelectedStamp(false));

    $('toggleJsonBtn')?.addEventListener('click', () => {
      const box = $('rawJsonDrawer');
      const hidden = box.classList.toggle('hidden');
      $('toggleJsonBtn').textContent = hidden ? 'Show JSON' : 'Hide JSON';
    });

    $('copyJsonBtn')?.addEventListener('click', async () => {
      if (!state.selectedStamp) return;
      await navigator.clipboard.writeText(JSON.stringify(state.selectedStamp, null, 2));
      $('copyJsonBtn').textContent = 'Copied!';
      setTimeout(() => {
        $('copyJsonBtn').textContent = 'Copy JSON';
      }, 1400);
    });

    $('downloadJsonBtn')?.addEventListener('click', () => {
      if (!state.selectedStamp) return;
      const blob = new Blob([JSON.stringify(state.selectedStamp, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `outstamp-${state.selectedStamp.id}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });

    // Recent Stamps filter tabs
    document.querySelectorAll('#ledgerFilterTabs .tab-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.ledgerFilter = btn.getAttribute('data-ledger') || 'all';
        document.querySelectorAll('#ledgerFilterTabs .tab-pill').forEach((b) => b.classList.toggle('active', b === btn));
        renderLedger();
      });
    });

    // SLA Calculator inputs & presets
    ['slaSpendInput', 'slaTierSelect', 'slaDowntimeInput'].forEach((id) => {
      $(id)?.addEventListener('input', updateSlaCalculation);
      $(id)?.addEventListener('change', updateSlaCalculation);
    });

    document.querySelectorAll('[data-sla-preset]').forEach((chip) => {
      chip.addEventListener('click', () => {
        $('slaDowntimeInput').value = chip.getAttribute('data-sla-preset');
        updateSlaCalculation();
      });
    });

    // Standalone JSON Verifier Modal
    $('loadCurrentProofBtn')?.addEventListener('click', () => {
      if (state.selectedStamp) {
        $('verifyJsonTextarea').value = JSON.stringify(state.selectedStamp, null, 2);
      }
    });

    $('clearVerifyInputBtn')?.addEventListener('click', () => {
      $('verifyJsonTextarea').value = '';
      $('standaloneVerifyResult').classList.add('hidden');
    });

    $('runStandaloneVerifyBtn')?.addEventListener('click', async () => {
      const raw = $('verifyJsonTextarea').value.trim();
      const out = $('standaloneVerifyResult');
      if (!raw) return;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        renderCheckMatrix(out, { ok: false, error: 'Invalid JSON syntax.' });
        return;
      }
      const { data } = await apiFetch('/api/proof/verify', {
        method: 'POST',
        body: JSON.stringify(parsed)
      });
      renderCheckMatrix(out, data);
    });
  }

  function checkOAuthQueryFeedback() {
    const url = new URL(window.location.href);
    const setupProv = url.searchParams.get('auth_setup');
    const authErr = url.searchParams.get('auth_error');
    if (setupProv) {
      openModal('authModal');
      handleSocialButtonClick(setupProv);
      window.history.replaceState({}, '', '/');
    } else if (authErr) {
      openModal('authModal');
      showAuthFeedback(authErr, 'err');
      window.history.replaceState({}, '', '/');
    }
  }

  async function boot() {
    initShineCanvas();
    initWalletDiscovery();
    bindEvents();

    await Promise.all([refreshStatusAndQuota(), refreshSession(), loadAllStamps()]);
    await loadProviderBoard(true);
    updateSlaCalculation();
    checkOAuthQueryFeedback();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
