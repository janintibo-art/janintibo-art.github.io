// Génère repos.json : la liste des dépôts publics, leurs pages et leurs téléchargements.
// Lancé par .github/workflows/update.yml (Node 20+, fetch natif).
import { writeFile, readFile } from "node:fs/promises";

const USER = process.env.GH_USER || "janintibo-art";
const headers = { Accept: "application/vnd.github+json", "User-Agent": "portfolio-builder" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

// Appel à l'API GitHub, avec nouvelles tentatives si GitHub a un raté passager (erreurs 5xx, limite de débit).
async function gh(path, { optional = false } = {}) {
  for (let essai = 1; ; essai++) {
    let res;
    try { res = await fetch(`https://api.github.com${path}`, { headers }); }
    catch (e) { res = { ok: false, status: 0, text: async () => String(e) }; }
    if (res.status === 404) return null;
    if (res.ok) return res.json();
    const passager = res.status === 0 || res.status >= 500 || res.status === 429 || res.status === 403;
    if (passager && essai < 5) { await new Promise((r) => setTimeout(r, 2000 * essai)); continue; }
    const msg = `${path}: ${res.status} ${await res.text()}`;
    if (optional) { console.warn("Ignoré :", msg); return null; }
    throw new Error(msg);
  }
}

let meta = {};
try { meta = JSON.parse(await readFile("apps.json", "utf8")); } catch {}

// Certaines applis ne republient pas tous leurs fichiers à chaque version ("complement": true dans apps.json).
// Un fichier absent de la dernière version est alors repris de la version précédente la plus récente qui l'a.
const base = (n) => n.toLowerCase().replace(/_v\d[\d_.]*(?=\.\w+$)/, "");
function completer(rel, versions) {
  const vus = new Set(rel.assets.map((a) => base(a.name)));
  for (const v of versions) {
    if (v.prerelease || v.draft || v.tag_name === rel.tag) continue;
    for (const a of v.assets || []) {
      if (vus.has(base(a.name))) continue;
      vus.add(base(a.name));
      rel.assets.push({ name: a.name, url: a.browser_download_url, size: a.size, count: a.download_count, tag: v.tag_name });
    }
  }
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

  const rel = await gh(`/repos/${USER}/${r.name}/releases/latest`, { optional: true });
  // Total des téléchargements, toutes versions confondues (statistiques GitHub)
  let downloads = 0;
  const versions = [];
  for (let page = 1; ; page++) {
    const list = await gh(`/repos/${USER}/${r.name}/releases?per_page=100&page=${page}`, { optional: true });
    if (!list || list.length === 0) break;
    versions.push(...list);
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
  if (rel && meta.apps?.[r.name]?.complement) completer(out.at(-1).release, versions);
}

out.sort((a, b) => new Date(b.updated) - new Date(a.updated));
await writeFile("repos.json", JSON.stringify({ user: USER, generated: new Date().toISOString(), repos: out }, null, 2));
console.log(`${out.length} dépôts écrits dans repos.json`);

// ---------- Référencement : liste statique, données structurées et plan du site ----------
const SITE = `https://${USER.toLowerCase()}.github.io/`;
const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const hidden = new Set(meta.hidden || []);
const shown = out.filter((r) => !hidden.has(r.name));
const info = (r) => meta.apps?.[r.name] || {};
const title = (r) => info(r).t || r.name.replace(/[-_]+/g, " ").trim();
const OS = { Android: "Android", Windows: "Windows", "Meta Quest 3": "Meta Horizon OS", Web: "Web" };

// Liste lisible par les moteurs de recherche (remplacée par l'affichage complet quand la page se charge)
const cats = [...(meta.categories || []), "Autres"];
const byCat = {};
for (const r of shown) (byCat[info(r).cat || "Autres"] ??= []).push(r);
const staticHtml = cats.filter((c) => byCat[c]).map((c) =>
  `<section class="cat"><h2>${esc(c)}</h2><ul>` +
  byCat[c].map((r) => `<li><a href="#${esc(r.name)}"><strong>${esc(title(r))}</strong></a> : ${esc(info(r).desc || info(r).tag || r.description)}</li>`).join("") +
  `</ul></section>`).join("");

const ld = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", name: "Janintibo Art", url: SITE, inLanguage: "fr" },
    { "@type": "Person", name: "Janintibo Art", url: SITE, sameAs: [`https://github.com/${USER}`, "https://www.facebook.com/janintiboart"] },
    { "@type": "ItemList", name: "Applications de Janintibo Art", itemListElement: shown.map((r, i) => ({
      "@type": "ListItem", position: i + 1,
      item: {
        "@type": info(r).cat === "Jeux" || info(r).cat === "Réalité virtuelle" ? "VideoGame" : "SoftwareApplication",
        name: title(r), description: info(r).desc || info(r).tag || r.description || undefined,
        url: `${SITE}#${r.name}`, applicationCategory: info(r).cat || undefined,
        operatingSystem: (info(r).plat || []).map((p) => OS[p] || p).join(", ") || undefined,
        image: info(r).img?.[0] ? SITE + info(r).img[0] : undefined,
        downloadUrl: r.release?.assets?.[0]?.url || undefined,
        offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
        author: { "@type": "Person", name: "Janintibo Art" },
      },
    })) },
  ],
};

try {
  let html = await readFile("index.html", "utf8");
  html = html.replace(/<!--STATIC-->[\s\S]*?<!--\/STATIC-->/, `<!--STATIC-->${staticHtml}<!--/STATIC-->`);
  html = html.replace(/<!--LD-->[\s\S]*?<!--\/LD-->/, `<!--LD--><script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script><!--/LD-->`);
  await writeFile("index.html", html);
} catch (e) { console.log("index.html non modifié :", e.message); }

// Plan du site : la page principale et les sites de présentation des applis
const urls = [SITE, ...shown.map((r) => r.homepage).filter((u) => u && u.startsWith(SITE) && u !== SITE)];
await writeFile("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  [...new Set(urls)].map((u) => `  <url><loc>${esc(u)}</loc><lastmod>${new Date().toISOString().slice(0, 10)}</lastmod></url>`).join("\n") + "\n</urlset>\n");
console.log("index.html, sitemap.xml mis à jour");
