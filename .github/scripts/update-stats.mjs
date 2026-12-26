import fs from 'node:fs';
import path from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || 'dhanush-m-c';
const TOKEN = process.env.GITHUB_TOKEN || '';
const CACHE_PATH = path.resolve('.github/scripts/telemetry-cache.json');
const ASSETS_DIR = path.resolve('assets');

const PALETTE = ['#60A5FA', '#A78BFA', '#F59E0B', '#22D3EE', '#F97316', '#22C55E'];

function loadCache() {
  try {
    if (fs.existsSync(CACHE_PATH)) {
      return JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function saveCache(data) {
  try {
    fs.writeFileSync(CACHE_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch {
    // ignore non-writable env
  }
}

function addDaysUtc(dateStr, delta) {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function formatHumanDate(dateStr) {
  if (!dateStr) return 'N/A';
  const dt = new Date(`${dateStr}T00:00:00Z`);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function computeStreakMetrics(dayCountMap, accountStartYear) {
  const todayUtc = new Date().toISOString().slice(0, 10);
  const allDates = [...dayCountMap.keys()].filter((d) => d <= todayUtc).sort();
  if (allDates.length === 0) {
    return {
      verified: false,
      total: 'N/A',
      current: 'N/A',
      longest: 'N/A',
      totalRange: 'Unavailable',
      currentRange: 'Unavailable',
      longestRange: 'Unavailable',
      progressRatio: 0,
    };
  }

  let total = 0;
  for (const d of allDates) {
    total += dayCountMap.get(d) || 0;
  }

  // Build dense consecutive daily series from earliest verified date through todayUtc
  const firstDate = allDates[0];
  let longest = 0;
  let longestStart = null;
  let longestEnd = null;
  let runLen = 0;
  let runStart = null;

  let cursor = firstDate;
  while (cursor <= todayUtc) {
    const cnt = dayCountMap.get(cursor) || 0;
    if (cnt > 0) {
      if (runLen === 0) runStart = cursor;
      runLen += 1;
      if (runLen >= longest) {
        longest = runLen;
        longestStart = runStart;
        longestEnd = cursor;
      }
    } else {
      runLen = 0;
      runStart = null;
    }
    cursor = addDaysUtc(cursor, 1);
  }

  // Current consecutive streak: starts from today if >0, or yesterday if today has 0 so far
  const yesterdayUtc = addDaysUtc(todayUtc, -1);
  let streakEnd = null;
  if ((dayCountMap.get(todayUtc) || 0) > 0) {
    streakEnd = todayUtc;
  } else if ((dayCountMap.get(yesterdayUtc) || 0) > 0) {
    streakEnd = yesterdayUtc;
  }

  let current = 0;
  let curStart = null;
  if (streakEnd) {
    let walk = streakEnd;
    while (walk >= firstDate && (dayCountMap.get(walk) || 0) > 0) {
      curStart = walk;
      current += 1;
      walk = addDaysUtc(walk, -1);
    }
  }

  const totalStartLabel = accountStartYear ? `${accountStartYear}-01-01` : firstDate;
  const effectiveStart = firstDate > totalStartLabel ? firstDate : totalStartLabel;

  const totalRange = `${formatHumanDate(effectiveStart)} – Present`;
  const currentRange =
    current > 0
      ? curStart === streakEnd
        ? formatHumanDate(curStart)
        : `${formatHumanDate(curStart)} – ${formatHumanDate(streakEnd)}`
      : `No active streak (${formatHumanDate(todayUtc)})`;
  const longestRange =
    longest > 0
      ? longestStart === longestEnd
        ? formatHumanDate(longestStart)
        : `${formatHumanDate(longestStart)} – ${formatHumanDate(longestEnd)}`
      : 'None yet';

  const progressRatio = longest > 0 ? Math.min(1, Math.max(current > 0 ? 0.25 : 0, current / longest)) : 0;

  return {
    verified: true,
    total,
    current,
    longest,
    totalRange,
    currentRange,
    longestRange,
    progressRatio,
  };
}

async function graphqlRequest(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'dhanush-m-c-profile-sync',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors[0].message);
  return json.data;
}

async function fetchGraphQL() {
  const baseQuery = `
    query($login: String!) {
      user(login: $login) {
        createdAt
        followers { totalCount }
        following { totalCount }
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
        originalRepos: repositories(first: 100, ownerAffiliations: OWNER, isFork: false) {
          totalCount
          nodes {
            name
            stargazerCount
            languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
              edges {
                size
                node { name color }
              }
            }
          }
        }
        allRepos: repositories(first: 100, ownerAffiliations: OWNER) {
          totalCount
          nodes { stargazerCount }
        }
      }
    }
  `;
  const data = await graphqlRequest(baseQuery, { login: USERNAME });
  const user = data?.user;
  if (!user) throw new Error('GraphQL user missing');

  const totalRepos = user.allRepos.totalCount;
  const originalRepos = user.originalRepos.totalCount;
  const forkedRepos = Math.max(0, totalRepos - originalRepos);
  const followers = user.followers.totalCount;
  const following = user.following.totalCount;
  const totalStars = user.allRepos.nodes.reduce((a, r) => a + (r.stargazerCount || 0), 0);

  const rollingCal = user.contributionsCollection.contributionCalendar;
  const activeDays12M = rollingCal.weeks
    .flatMap((w) => w.contributionDays)
    .filter((d) => d.contributionCount > 0).length;

  // Gather exact consecutive calendar days across every year since account creation
  const createdYear = new Date(user.createdAt).getUTCFullYear();
  const currentYear = new Date().getUTCFullYear();
  const dayCountMap = new Map();

  for (const w of rollingCal.weeks) {
    for (const d of w.contributionDays) {
      dayCountMap.set(d.date, d.contributionCount);
    }
  }

  for (let yr = createdYear; yr <= currentYear; yr++) {
    const yrQuery = `
      query($login: String!, $from: DateTime!, $to: DateTime!) {
        user(login: $login) {
          contributionsCollection(from: $from, to: $to) {
            contributionCalendar {
              weeks {
                contributionDays {
                  date
                  contributionCount
                }
              }
            }
          }
        }
      }
    `;
    const yrData = await graphqlRequest(yrQuery, {
      login: USERNAME,
      from: `${yr}-01-01T00:00:00Z`,
      to: `${yr}-12-31T23:59:59Z`,
    });
    const yrWeeks = yrData?.user?.contributionsCollection?.contributionCalendar?.weeks || [];
    for (const w of yrWeeks) {
      for (const d of w.contributionDays) {
        dayCountMap.set(d.date, Math.max(dayCountMap.get(d.date) || 0, d.contributionCount));
      }
    }
  }

  const streak = computeStreakMetrics(dayCountMap, createdYear);

  const langBytes = new Map();
  for (const repo of user.originalRepos.nodes) {
    if (repo.name === USERNAME) continue;
    for (const edge of repo.languages.edges) {
      langBytes.set(edge.node.name, (langBytes.get(edge.node.name) || 0) + edge.size);
    }
  }
  const totalBytes = [...langBytes.values()].reduce((a, b) => a + b, 0) || 1;
  const languages = [...langBytes.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, sz], idx) => ({
      name,
      pct: Number(((sz / totalBytes) * 100).toFixed(2)),
      color: PALETTE[idx % PALETTE.length],
    }));

  return {
    sourceLabel: 'GitHub GraphQL API',
    username: USERNAME,
    lastSyncedUtc: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
    totalRepos,
    originalRepos,
    forkedRepos,
    followers,
    following,
    totalStars,
    totalContributions12M: rollingCal.totalContributions,
    activeDaysCount12M: activeDays12M,
    languages,
    streak,
  };
}

function parseContributionCalendarHtml(html, dayCountMap) {
  const dayTags = html.match(/<td[^>]*contribution-day-component[^>]*>/g) || [];
  const tipMatches = [...html.matchAll(/for="(contribution-day-component-[^"]+)"[^>]*>([^<]+)<\/tool-tip>/g)];
  const tipMap = new Map();
  for (const m of tipMatches) tipMap.set(m[1], m[2].trim());

  for (const tag of dayTags) {
    const idm = tag.match(/id="([^"]+)"/);
    const dm = tag.match(/data-date="(\d{4}-\d{2}-\d{2})"/);
    const lm = tag.match(/data-level="(\d)"/);
    if (!dm || !lm) continue;
    const tip = idm ? tipMap.get(idm[1]) || '' : '';
    const cm = tip.match(/^(\d+)\s+contribution/);
    const count = cm ? Number(cm[1]) : tip.includes('No contributions') ? 0 : Number(lm[1]);
    dayCountMap.set(dm[1], Math.max(dayCountMap.get(dm[1]) || 0, count));
  }
}

async function fetchPublicFallback(cached) {
  const ua = { 'User-Agent': 'Mozilla/5.0 (compatible; dhanush-m-c-profile-sync)' };
  const [profRes, reposRes, rollingRes] = await Promise.all([
    fetch(`https://github.com/${USERNAME}`, { headers: ua }),
    fetch(`https://github.com/${USERNAME}?tab=repositories`, { headers: ua }),
    fetch(`https://github.com/users/${USERNAME}/contributions`, { headers: ua }),
  ]);
  if (!profRes.ok || !rollingRes.ok) {
    throw new Error(`Public HTML status ${profRes.status}/${rollingRes.status}`);
  }

  const profHtml = await profRes.text();
  const reposHtml = reposRes.ok ? await reposRes.text() : '';
  const rollingHtml = await rollingRes.text();

  const folMatch = profHtml.match(/tab=followers[\s\S]*?>\s*(\d+)\s*<\/span>/);
  const ingMatch = profHtml.match(/tab=following[\s\S]*?>\s*(\d+)\s*<\/span>/);
  const starMatch = profHtml.match(/tab=stars[\s\S]*?Counter[^>]*>\s*(\d+)\s*<\/span>/);
  const repoMatches = reposHtml.match(/itemprop="name codeRepository"/g) || [];
  const forkMatches = reposHtml.match(/Forked from/g) || [];

  const totalRepos = repoMatches.length || cached?.totalRepos || 'N/A';
  const forkedRepos = repoMatches.length ? forkMatches.length : (cached?.forkedRepos ?? 0);
  const originalRepos = typeof totalRepos === 'number' ? Math.max(0, totalRepos - forkedRepos) : 'N/A';
  const followers = folMatch ? Number(folMatch[1]) : (cached?.followers ?? 'N/A');
  const following = ingMatch ? Number(ingMatch[1]) : (cached?.following ?? 'N/A');
  const totalStars = starMatch ? Number(starMatch[1]) : (cached?.totalStars ?? 'N/A');

  const headMatch = rollingHtml.match(/([\d,]+)\s+contributions?\s+in\s+the\s+last\s+year/);
  const rollingMap = new Map();
  parseContributionCalendarHtml(rollingHtml, rollingMap);
  const activeDaysCount12M = [...rollingMap.values()].filter((v) => v > 0).length;
  const totalContributions12M = headMatch ? Number(headMatch[1].replace(/,/g, '')) : activeDaysCount12M;

  // Inspect active years displayed on profile + current year for consecutive streak verification
  const yearLinks = [...profHtml.matchAll(/id="year-link-(\d{4})"/g)].map((m) => Number(m[1]));
  const currentYear = new Date().getUTCFullYear();
  const years = [...new Set([...yearLinks, currentYear])].sort((a, b) => a - b);

  const lifetimeMap = new Map(rollingMap);
  for (const yr of years) {
    const resYr = await fetch(`https://github.com/users/${USERNAME}/contributions?from=${yr}-01-01&to=${yr}-12-31`, { headers: ua });
    if (resYr.ok) {
      parseContributionCalendarHtml(await resYr.text(), lifetimeMap);
    }
  }

  const streak = computeStreakMetrics(lifetimeMap, years[0]);

  return {
    sourceLabel: 'GitHub Public Telemetry + Graph Calendar',
    username: USERNAME,
    lastSyncedUtc: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
    totalRepos,
    originalRepos,
    forkedRepos,
    followers,
    following,
    totalStars,
    totalContributions12M,
    activeDaysCount12M,
    languages: cached?.languages || [],
    streak,
  };
}

function buildStatsSvg(data, fallbackNotice = false) {
  const statusBg = fallbackNotice ? '#1E293B' : '#052E16';
  const statusStroke = fallbackNotice ? '#F59E0B' : '#22C55E';
  const statusText = fallbackNotice ? 'N/A · Offline' : 'Synced';
  const badgeTextCol = fallbackNotice ? '#F59E0B' : '#22C55E';
  const pillW = fallbackNotice ? 104 : 76;
  const pillX = 456 - pillW;

  const repoDetail =
    typeof data.totalRepos === 'number' && typeof data.originalRepos === 'number'
      ? `${data.originalRepos} orig · ${data.forkedRepos} forked`
      : 'Unverified';
  const contrib12Detail =
    typeof data.activeDaysCount12M === 'number' ? `${data.activeDaysCount12M} active days` : 'Unverified';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 472 252" fill="none">
  <style>
    .head { font-family: 'Space Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .sans { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .mono { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; }
    .c1 { animation: mIn 3.8s ease-in-out 0s infinite; }
    .c2 { animation: mIn 3.8s ease-in-out 0.35s infinite; }
    .c3 { animation: mIn 3.8s ease-in-out 0.7s infinite; }
    .c4 { animation: mIn 3.8s ease-in-out 1.05s infinite; }
    .pulse { animation: pdot 2.2s ease-in-out infinite; }
    @keyframes mIn { 0%, 100% { opacity: 0.92; } 50% { opacity: 1; } }
    @keyframes pdot { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
  </style>
  <rect x="0.5" y="0.5" width="471" height="251" rx="12" fill="#080B12" stroke="#1E293B" stroke-width="1.2"/>
  <rect x="0.5" y="0.5" width="471" height="38" rx="12" fill="#0D1117" stroke="#1E293B"/>
  <text x="18" y="24" class="head" font-size="13" font-weight="600" fill="#22D3EE">Live Profile Metrics</text>
  <rect x="${pillX}" y="10" width="${pillW}" height="19" rx="9.5" fill="${statusBg}" stroke="${statusStroke}" stroke-opacity="0.6"/>
  <circle cx="${pillX + 14}" cy="19.5" r="3" fill="${badgeTextCol}" class="pulse"/>
  <text x="${pillX + pillW / 2 + 5}" y="23" text-anchor="middle" class="mono" font-size="10" font-weight="600" fill="${badgeTextCol}">${statusText}</text>

  <g class="c1">
    <rect x="16" y="52" width="212" height="68" rx="8" fill="#111827" stroke="#1E293B"/>
    <text x="30" y="73" class="sans" font-size="11.5" font-weight="500" fill="#94A3B8">Public Repositories</text>
    <text x="30" y="103" class="head" font-size="24" font-weight="700" fill="#F8FAFC">${data.totalRepos}</text>
    <text x="58" y="101" class="mono" font-size="11" fill="#22D3EE">${repoDetail}</text>
  </g>

  <g class="c2">
    <rect x="244" y="52" width="212" height="68" rx="8" fill="#111827" stroke="#1E293B"/>
    <text x="258" y="73" class="sans" font-size="11.5" font-weight="500" fill="#94A3B8">Contributions (12M)</text>
    <text x="258" y="103" class="head" font-size="24" font-weight="700" fill="#22C55E">${data.totalContributions12M}</text>
    <text x="300" y="101" class="mono" font-size="11" fill="#94A3B8">${contrib12Detail}</text>
  </g>

  <g class="c3">
    <rect x="16" y="132" width="212" height="68" rx="8" fill="#111827" stroke="#1E293B"/>
    <text x="30" y="153" class="sans" font-size="11.5" font-weight="500" fill="#94A3B8">Followers / Following</text>
    <text x="30" y="183" class="head" font-size="24" font-weight="700" fill="#F8FAFC">${data.followers} / ${data.following}</text>
  </g>

  <g class="c4">
    <rect x="244" y="132" width="212" height="68" rx="8" fill="#111827" stroke="#1E293B"/>
    <text x="258" y="153" class="sans" font-size="11.5" font-weight="500" fill="#94A3B8">Total Stars Earned</text>
    <text x="258" y="183" class="head" font-size="24" font-weight="700" fill="#60A5FA">${data.totalStars}</text>
  </g>

  <line x1="16" y1="214" x2="456" y2="214" stroke="#1E293B"/>
  <circle cx="22" cy="232" r="2.8" fill="${badgeTextCol}"/>
  <text x="32" y="236" class="mono" font-size="10" fill="#94A3B8">Last synced: ${data.lastSyncedUtc} · ${data.sourceLabel}</text>
</svg>
`;
}

function buildLangsSvg(data) {
  const langs = (data.languages || []).slice(0, 6);
  const rows = langs.length
    ? langs
        .map((l, idx) => {
          const yText = 64 + idx * 27;
          const yBar = 70 + idx * 27;
          const barW = Math.max(10, Math.round((l.pct / 100) * 432));
          const delay = (idx * 0.1).toFixed(2);
          return `  <text x="20" y="${yText}" class="sans" font-size="12" font-weight="500" fill="#F8FAFC">${l.name}</text>
  <text x="452" y="${yText}" text-anchor="end" class="mono" font-size="11" fill="${l.color}">${l.pct.toFixed(1)}%</text>
  <rect x="20" y="${yBar}" width="432" height="7" rx="3.5" fill="#111827" stroke="#1E293B"/>
  <rect x="20" y="${yBar}" width="${barW}" height="7" rx="3.5" fill="${l.color}" class="bar" style="animation-delay:${delay}s"/>`;
        })
        .join('\n')
    : `  <text x="236" y="130" text-anchor="middle" class="mono" font-size="12" fill="#94A3B8">Language distribution: N/A</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 472 252" fill="none">
  <style>
    .head { font-family: 'Space Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .sans { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .mono { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; }
    .bar { transform-box: fill-box; transform-origin: left center; animation: barGrow 4.5s ease-in-out infinite; }
    @keyframes barGrow { 0%, 100% { transform: scaleX(0.95); opacity: 0.92; } 45%, 75% { transform: scaleX(1); opacity: 1; } }
  </style>
  <rect x="0.5" y="0.5" width="471" height="251" rx="12" fill="#080B12" stroke="#1E293B" stroke-width="1.2"/>
  <rect x="0.5" y="0.5" width="471" height="38" rx="12" fill="#0D1117" stroke="#1E293B"/>
  <text x="18" y="24" class="head" font-size="13" font-weight="600" fill="#60A5FA">Language Distribution</text>
  <text x="454" y="24" text-anchor="end" class="mono" font-size="10" fill="#94A3B8">Original Repos (Bytes)</text>
${rows}
  <line x1="16" y1="214" x2="456" y2="214" stroke="#1E293B"/>
  <text x="20" y="236" class="mono" font-size="10" fill="#94A3B8">Weighted across non-fork repositories · excludes profile repo</text>
</svg>
`;
}

function buildStreakSvg(data) {
  const s = data.streak || {
    verified: false,
    total: 'N/A',
    current: 'N/A',
    longest: 'N/A',
    totalRange: 'Unavailable',
    currentRange: 'Unavailable',
    longestRange: 'Unavailable',
    progressRatio: 0,
  };

  const R = 36;
  const CIRC = 2 * Math.PI * R; // ~226.19
  const arcLen = s.verified ? (CIRC * Math.max(0.08, s.progressRatio)).toFixed(1) : '0.0';
  const targetOffset = (CIRC - Number(arcLen)).toFixed(1);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 198" fill="none">
  <defs>
    <linearGradient id="stkTop" x1="0" y1="0" x2="880" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#22D3EE" stop-opacity="0"/>
      <stop offset="30%" stop-color="#22D3EE" stop-opacity="0.75"/>
      <stop offset="70%" stop-color="#A78BFA" stop-opacity="0.8"/>
      <stop offset="100%" stop-color="#A78BFA" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="ringCyan" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#22D3EE"/>
      <stop offset="100%" stop-color="#A78BFA"/>
    </linearGradient>
  </defs>
  <style>
    .head { font-family: 'Space Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .sans { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .mono { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; }
    .ringProg { stroke-dasharray: ${CIRC.toFixed(1)}; stroke-dashoffset: ${targetOffset}; animation: ringSweep 5s ease-in-out infinite; }
    .num { animation: numPulse 4.2s ease-in-out infinite; }
    .num2 { animation: numPulse 4.2s ease-in-out 0.35s infinite; }
    .num3 { animation: numPulse 4.2s ease-in-out 0.7s infinite; }
    @keyframes ringSweep {
      0%, 100% { stroke-dashoffset: ${(Number(targetOffset) + 18).toFixed(1)}; opacity: 0.9; }
      45%, 70% { stroke-dashoffset: ${targetOffset}; opacity: 1; }
    }
    @keyframes numPulse { 0%, 100% { opacity: 0.92; } 50% { opacity: 1; } }
  </style>

  <rect x="0.5" y="0.5" width="879" height="197" rx="12" fill="#080B12" stroke="#1E293B" stroke-width="1.2"/>
  <line x1="120" y1="1" x2="760" y2="1" stroke="url(#stkTop)" stroke-width="1.5"/>

  <!-- Column Dividers -->
  <line x1="293" y1="24" x2="293" y2="174" stroke="#1E293B"/>
  <line x1="587" y1="24" x2="587" y2="174" stroke="#1E293B"/>

  <!-- LEFT: Total Contributions -->
  <g class="num">
    <text x="146.5" y="88" text-anchor="middle" class="head" font-size="34" font-weight="700" fill="#F8FAFC">${s.total}</text>
    <text x="146.5" y="122" text-anchor="middle" class="head" font-size="14" font-weight="600" fill="#A78BFA">Total Contributions</text>
    <text x="146.5" y="148" text-anchor="middle" class="mono" font-size="11" fill="#94A3B8">${s.totalRange}</text>
  </g>

  <!-- CENTER: Current Streak with Cyan Circular Indicator -->
  <g class="num2">
    <circle cx="440" cy="78" r="36" stroke="#1E293B" stroke-width="5"/>
    <circle cx="440" cy="78" r="36" stroke="url(#ringCyan)" stroke-width="5" stroke-linecap="round" transform="rotate(-90 440 78)" class="ringProg"/>
    <!-- Subtle top flame badge cleanly centered at top of ring -->
    <circle cx="440" cy="42" r="9.5" fill="#080B12" stroke="#1E293B"/>
    <path d="M440 35.5C440 35.5 443.8 39 443.8 42.3C443.8 44.5 442.1 46.2 440 46.2C437.9 46.2 436.2 44.5 436.2 42.3C436.2 40.9 436.9 39.6 437.7 38.7C437.7 39.8 438.4 40.5 439.2 40.5C439.8 40.5 440 38.2 440 35.5Z" fill="#22D3EE"/>
    <text x="440" y="88" text-anchor="middle" class="head" font-size="28" font-weight="700" fill="#F8FAFC">${s.current}</text>
    <text x="440" y="136" text-anchor="middle" class="head" font-size="14" font-weight="600" fill="#22D3EE">Current Streak</text>
    <text x="440" y="156" text-anchor="middle" class="mono" font-size="11" fill="#94A3B8">${s.currentRange}</text>
  </g>

  <!-- RIGHT: Longest Streak -->
  <g class="num3">
    <text x="733.5" y="88" text-anchor="middle" class="head" font-size="34" font-weight="700" fill="#F8FAFC">${s.longest}</text>
    <text x="733.5" y="122" text-anchor="middle" class="head" font-size="14" font-weight="600" fill="#A78BFA">Longest Streak</text>
    <text x="733.5" y="148" text-anchor="middle" class="mono" font-size="11" fill="#94A3B8">${s.longestRange}</text>
  </g>

  <text x="440" y="185" text-anchor="middle" class="mono" font-size="9.5" fill="#64748B">Synced ${data.lastSyncedUtc} · ${data.sourceLabel}</text>
</svg>
`;
}

function updateNeofetchSvg(data) {
  const nfPath = path.join(ASSETS_DIR, 'neofetch-terminal.svg');
  if (!fs.existsSync(nfPath)) return;
  let nf = fs.readFileSync(nfPath, 'utf8');
  nf = nf.replace(
    /<g class="g4">[\s\S]*?<\/g>/,
    `<g class="g4">
    <text x="22" y="403" class="mono" font-size="11.5" font-weight="600" fill="#22C55E">GitHub Telemetry (Live Sync)</text>
    <line x1="22" y1="410" x2="538" y2="410" stroke="#1E293B"/>
    <text x="22" y="432" class="mono" font-size="12" fill="#94A3B8">Public repositories:</text>
    <text x="172" y="432" class="mono" font-size="12.5" font-weight="600" fill="#F8FAFC">${data.totalRepos}</text>
    <text x="200" y="432" class="mono" font-size="12" fill="#94A3B8">Followers:</text>
    <text x="280" y="432" class="mono" font-size="12.5" font-weight="600" fill="#F8FAFC">${data.followers}</text>
    <text x="308" y="432" class="mono" font-size="12" fill="#94A3B8">Following:</text>
    <text x="388" y="432" class="mono" font-size="12.5" font-weight="600" fill="#F8FAFC">${data.following}</text>
    <text x="416" y="432" class="mono" font-size="12" fill="#94A3B8">Stars:</text>
    <text x="466" y="432" class="mono" font-size="12.5" font-weight="600" fill="#60A5FA">${data.totalStars}</text>
    <text x="22" y="456" class="mono" font-size="12" fill="#94A3B8">Contributions (12M):</text>
    <text x="172" y="456" class="mono" font-size="12.5" font-weight="600" fill="#22C55E">${data.totalContributions12M}</text>
    <text x="200" y="456" class="mono" font-size="11.5" fill="#94A3B8">· ${data.activeDaysCount12M} active days ·</text>
    <text x="334" y="456" class="mono" font-size="12" fill="#22D3EE">dhanush@lpu:~$</text>
    <rect x="442" y="445" width="7" height="13" rx="1" fill="#22D3EE" class="cur"/>
  </g>`,
  );
  fs.writeFileSync(nfPath, nf, 'utf8');
}

async function main() {
  const cached = loadCache();
  let data = null;
  let fallbackNotice = false;

  if (TOKEN) {
    try {
      data = await fetchGraphQL();
    } catch (err) {
      console.warn('GraphQL failed, trying public fallback:', err.message);
    }
  }
  if (!data) {
    try {
      data = await fetchPublicFallback(cached);
    } catch (err) {
      console.warn('Public fallback failed, marking unverified N/A cleanly:', err.message);
      fallbackNotice = true;
      data = {
        sourceLabel: 'GitHub API unavailable',
        username: USERNAME,
        lastSyncedUtc: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
        totalRepos: 'N/A',
        originalRepos: 'N/A',
        forkedRepos: 'N/A',
        followers: 'N/A',
        following: 'N/A',
        totalStars: 'N/A',
        totalContributions12M: 'N/A',
        activeDaysCount12M: 'N/A',
        languages: cached?.languages || [],
        streak: {
          verified: false,
          total: 'N/A',
          current: 'N/A',
          longest: 'N/A',
          totalRange: 'Unavailable',
          currentRange: 'Unavailable',
          longestRange: 'Unavailable',
          progressRatio: 0,
        },
      };
    }
  }

  if (!fallbackNotice) {
    saveCache({
      username: data.username,
      lastSyncedUtc: data.lastSyncedUtc,
      totalRepos: data.totalRepos,
      originalRepos: data.originalRepos,
      forkedRepos: data.forkedRepos,
      followers: data.followers,
      following: data.following,
      totalStars: data.totalStars,
      totalContributions: data.totalContributions12M,
      activeDaysCount: data.activeDaysCount12M,
      languages: data.languages,
      streak: data.streak,
    });
  }

  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  fs.writeFileSync(path.join(ASSETS_DIR, 'github-stats.svg'), buildStatsSvg(data, fallbackNotice), 'utf8');
  fs.writeFileSync(path.join(ASSETS_DIR, 'github-languages.svg'), buildLangsSvg(data), 'utf8');
  fs.writeFileSync(path.join(ASSETS_DIR, 'github-streak.svg'), buildStreakSvg(data), 'utf8');
  updateNeofetchSvg(data);
  console.log(`Synced stats + streak cleanly (${data.sourceLabel}) at ${data.lastSyncedUtc}:`, data.streak);
}

main();
