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

async function fetchGraphQL() {
  const query = `
    query($login: String!) {
      user(login: $login) {
        followers { totalCount }
        following { totalCount }
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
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
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'dhanush-m-c-profile-sync',
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}`);
  const json = await res.json();
  const user = json.data?.user;
  if (!user) throw new Error('GraphQL user missing');

  const totalRepos = user.allRepos.totalCount;
  const originalRepos = user.originalRepos.totalCount;
  const forkedRepos = Math.max(0, totalRepos - originalRepos);
  const followers = user.followers.totalCount;
  const following = user.following.totalCount;
  const totalStars = user.allRepos.nodes.reduce((a, r) => a + (r.stargazerCount || 0), 0);

  const cal = user.contributionsCollection.contributionCalendar;
  const activeDaysCount = cal.weeks
    .flatMap((w) => w.contributionDays)
    .filter((d) => d.contributionCount > 0).length;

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
    totalContributions: cal.totalContributions,
    activeDaysCount,
    languages,
  };
}

async function fetchPublicFallback(cached) {
  const ua = { 'User-Agent': 'Mozilla/5.0 (compatible; dhanush-m-c-profile-sync)' };
  const [profRes, reposRes, contribRes] = await Promise.all([
    fetch(`https://github.com/${USERNAME}`, { headers: ua }),
    fetch(`https://github.com/${USERNAME}?tab=repositories`, { headers: ua }),
    fetch(`https://github.com/users/${USERNAME}/contributions`, { headers: ua }),
  ]);
  if (!profRes.ok || !contribRes.ok) {
    throw new Error(`Public HTML status ${profRes.status}/${contribRes.status}`);
  }

  const profHtml = await profRes.text();
  const reposHtml = reposRes.ok ? await reposRes.text() : '';
  const contribHtml = await contribRes.text();

  const folMatch = profHtml.match(/tab=followers[\s\S]*?>\s*(\d+)\s*<\/span>/);
  const ingMatch = profHtml.match(/tab=following[\s\S]*?>\s*(\d+)\s*<\/span>/);
  const starMatch = profHtml.match(/tab=stars[\s\S]*?Counter[^>]*>\s*(\d+)\s*<\/span>/);
  const repoMatches = reposHtml.match(/itemprop="name codeRepository"/g) || [];
  const forkMatches = reposHtml.match(/Forked from/g) || [];

  const totalRepos = repoMatches.length || cached?.totalRepos || 0;
  const forkedRepos = repoMatches.length ? forkMatches.length : (cached?.forkedRepos || 0);
  const originalRepos = Math.max(0, totalRepos - forkedRepos);
  const followers = folMatch ? Number(folMatch[1]) : (cached?.followers ?? 0);
  const following = ingMatch ? Number(ingMatch[1]) : (cached?.following ?? 0);
  const totalStars = starMatch ? Number(starMatch[1]) : (cached?.totalStars ?? 0);

  const headMatch = contribHtml.match(/([\d,]+)\s+contributions\s+in\s+the\s+last\s+year/);
  const totalContributions = headMatch ? Number(headMatch[1].replace(/,/g, '')) : (cached?.totalContributions ?? 0);
  const dayTags = contribHtml.match(/<td[^>]*contribution-day-component[^>]*>/g) || [];
  let activeDaysCount = 0;
  for (const tag of dayTags) {
    const lm = tag.match(/data-level="(\d)"/);
    if (lm && Number(lm[1]) > 0) activeDaysCount += 1;
  }

  return {
    sourceLabel: 'GitHub Public Telemetry + Cached Bytes',
    username: USERNAME,
    lastSyncedUtc: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
    totalRepos,
    originalRepos,
    forkedRepos,
    followers,
    following,
    totalStars,
    totalContributions,
    activeDaysCount: activeDaysCount || cached?.activeDaysCount || 0,
    languages: cached?.languages || [],
  };
}

function buildStatsSvg(data, fallbackNotice = false) {
  const statusBg = fallbackNotice ? '#1E293B' : '#052E16';
  const statusStroke = fallbackNotice ? '#F59E0B' : '#22C55E';
  const statusText = fallbackNotice ? 'Cached' : 'Synced';
  const badgeTextCol = fallbackNotice ? '#F59E0B' : '#22C55E';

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
  <rect x="380" y="10" width="76" height="19" rx="9.5" fill="${statusBg}" stroke="${statusStroke}" stroke-opacity="0.6"/>
  <circle cx="394" cy="19.5" r="3" fill="${badgeTextCol}" class="pulse"/>
  <text x="424" y="23" text-anchor="middle" class="mono" font-size="10" font-weight="600" fill="${badgeTextCol}">${statusText}</text>

  <g class="c1">
    <rect x="16" y="52" width="212" height="68" rx="8" fill="#111827" stroke="#1E293B"/>
    <text x="30" y="73" class="sans" font-size="11.5" font-weight="500" fill="#94A3B8">Public Repositories</text>
    <text x="30" y="103" class="head" font-size="24" font-weight="700" fill="#F8FAFC">${data.totalRepos}</text>
    <text x="56" y="101" class="mono" font-size="11" fill="#22D3EE">${data.originalRepos} orig · ${data.forkedRepos} forked</text>
  </g>

  <g class="c2">
    <rect x="244" y="52" width="212" height="68" rx="8" fill="#111827" stroke="#1E293B"/>
    <text x="258" y="73" class="sans" font-size="11.5" font-weight="500" fill="#94A3B8">Contributions (12M)</text>
    <text x="258" y="103" class="head" font-size="24" font-weight="700" fill="#22C55E">${data.totalContributions}</text>
    <text x="298" y="101" class="mono" font-size="11" fill="#94A3B8">${data.activeDaysCount} active days</text>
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
  <circle cx="22" cy="232" r="2.8" fill="#22C55E"/>
  <text x="32" y="236" class="mono" font-size="10" fill="#94A3B8">Last synced: ${data.lastSyncedUtc} · ${data.sourceLabel}</text>
</svg>
`;
}

function buildLangsSvg(data) {
  const langs = (data.languages || []).slice(0, 6);
  const rows = langs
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
    .join('\n');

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
    <text x="172" y="456" class="mono" font-size="12.5" font-weight="600" fill="#22C55E">${data.totalContributions}</text>
    <text x="200" y="456" class="mono" font-size="11.5" fill="#94A3B8">· ${data.activeDaysCount} active days ·</text>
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
      console.warn('Public HTML fallback failed, keeping cached telemetry:', err.message);
      if (!cached) {
        process.exitCode = 1;
        return;
      }
      data = cached;
      fallbackNotice = true;
    }
  }

  saveCache({
    username: data.username,
    lastSyncedUtc: data.lastSyncedUtc,
    totalRepos: data.totalRepos,
    originalRepos: data.originalRepos,
    forkedRepos: data.forkedRepos,
    followers: data.followers,
    following: data.following,
    totalStars: data.totalStars,
    totalContributions: data.totalContributions,
    activeDaysCount: data.activeDaysCount,
    languages: data.languages,
  });

  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  fs.writeFileSync(path.join(ASSETS_DIR, 'github-stats.svg'), buildStatsSvg(data, fallbackNotice), 'utf8');
  fs.writeFileSync(path.join(ASSETS_DIR, 'github-languages.svg'), buildLangsSvg(data), 'utf8');
  updateNeofetchSvg(data);
  console.log(`Telemetry synced cleanly (${data.sourceLabel}) at ${data.lastSyncedUtc}`);
}

main();
