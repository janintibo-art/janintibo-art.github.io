// Génère repos.json : la liste des dépôts publics, leurs pages et leurs téléchargements.
// Lancé par .github/workflows/update.yml (Node 20+, fetch natif).
import { writeFile } from "node:fs/promises";

const USER = process.env.GH_USER || "janintibo-art";
const headers = { Accept: "application/vnd.github+json", "User-Agent": "portfolio-builder" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

async function gh(path) {
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

const repos = [];
for (let page = 1; ; page++) {
  const batch = await gh(`/users/${USER}/repos?per_page=100&page=${page}&type=owner`);
  if (!batch || batch.length === 0) break;
  repos.push(...batch);
  if (batch.length < 100) break;
}

const out = [];
for (const r of repos) {
  if (r.private || r.archived) continue;
  if (r.name.toLowerCase() === `${USER.toLowerCase()}.github.io`) continue; // ce site lui-même

  const rel = await gh(`/repos/${USER}/${r.name}/releases/latest`);
  // Total des téléchargements, toutes versions confondues (statistiques GitHub)
  let downloads = 0;
  for (let page = 1; ; page++) {
    const list = await gh(`/repos/${USER}/${r.name}/releases?per_page=100&page=${page}`);
    if (!list || list.length === 0) break;
    for (const x of list) for (const as of x.assets || []) downloads += as.download_count || 0;
    if (list.length < 100) break;
  }
  let pagesUrl = null;
  if (r.has_pages) {
    const p = await gh(`/repos/${USER}/${r.name}/pages`).catch(() => null);
    pagesUrl = p?.html_url || `https://${USER.toLowerCase()}.github.io/${r.name}/`;
  }

  out.push({
    name: r.name,
    description: r.description || "",
    url: r.html_url,
    homepage: r.homepage || pagesUrl || null,
    language: r.language,
    topics: r.topics || [],
    fork: r.fork,
    stars: r.stargazers_count,
    updated: r.pushed_at,
    downloads,
    zip: `https://github.com/${USER}/${r.name}/archive/refs/heads/${r.default_branch}.zip`,
    release: rel
      ? {
          tag: rel.tag_name,
          url: rel.html_url,
          date: rel.published_at,
          assets: (rel.assets || []).map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size, count: a.download_count })),
        }
      : null,
  });
}

out.sort((a, b) => new Date(b.updated) - new Date(a.updated));
await writeFile("repos.json", JSON.stringify({ user: USER, generated: new Date().toISOString(), repos: out }, null, 2));
console.log(`${out.length} dépôts écrits dans repos.json`);
