// Runs after `vite build` (see the "build" script in package.json).
// Writes one real HTML file per service page and a true 404 page, so search engines and AI crawlers
// get the right title, description, canonical, schema and text without running JavaScript.
// The texts come straight from src/data: there is no second copy to keep in sync.
import fs from "node:fs";
import path from "node:path";
import { createServer } from "vite";

const SITE = "https://thecodetrend.com";


const dist = path.resolve("dist");
const template = fs.readFileSync(path.join(dist, "index.html"), "utf8");

// Load the data modules through Vite so the "@/" alias, icons and image imports resolve.
const vite = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
let servicesData, serviceFaqs, socialLinks;
try {
  ({ servicesData } = await vite.ssrLoadModule("/src/data/servicesData.js"));
  ({ serviceFaqs } = await vite.ssrLoadModule("/src/data/serviceFaqs.js"));
  ({ socialLinks } = await vite.ssrLoadModule("/src/data/site.js"));
} finally {
  await vite.close();
}
const services = Object.values(servicesData);
// Real profile URLs from src/data/site.js; while none is set, the schema has no sameAs.
const SOCIAL_PROFILES = Object.values(socialLinks).filter(Boolean);

const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// "<" is escaped so that text can never close the script tag.
const json = (o) => JSON.stringify(o).replace(/</g, "\\u003c");

// Replaces exactly one match, and stops the build if index.html no longer has the expected shape.
function swap(html, regex, value, label) {
  if (!regex.test(html)) throw new Error(`prerender: "${label}" not found in index.html`);
  return html.replace(regex, () => value);
}

const metaTag = (attr, name) => new RegExp(`<meta\\s+${attr}="${name}"\\s+content="[^"]*"\\s*/?>`);
const CANONICAL = /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/;
const JSONLD = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/;
const ROOT = /<div id="root">\s*<\/div>/;
// The page-content <noscript> block (starts with a <div>), not the Google Tag Manager one.
const NOSCRIPT = /<noscript>\s*<div[\s\S]*?<\/noscript>/;

function baseSchema({ keepFaq }) {
  const match = template.match(JSONLD);
  if (!match) throw new Error("prerender: JSON-LD not found in index.html");
  const data = JSON.parse(match[1]);
  data["@graph"] = data["@graph"]
    .filter((node) => keepFaq || node["@type"] !== "FAQPage")
    .map((node) => {
      if (!node.sameAs) return node;
      const { sameAs, ...rest } = node;
      return SOCIAL_PROFILES.length ? { ...rest, sameAs: SOCIAL_PROFILES } : rest;
    });
  return `<script type="application/ld+json">${json(data)}</script>`;
}

function serviceSchema(s, url, faqs) {
  const graph = [
    {
      "@type": "Service",
      "@id": `${url}#service`,
      name: s.title,
      serviceType: s.heroHighlight,
      description: s.metaDescription,
      url,
      provider: { "@id": `${SITE}/#organization` },
      areaServed: [{ "@type": "City", name: "Tanger" }, { "@type": "Country", name: "Maroc" }],
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Accueil", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: s.title, item: url },
      ],
    },
  ];
  if (faqs.length) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: faqs.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    });
  }
  // Same id as SEOHead.jsx uses, so React updates this tag instead of adding a second one.
  return `<script type="application/ld+json" id="page-schema-jsonld">${json({ "@context": "https://schema.org", "@graph": graph })}</script>`;
}

const serviceLinks = (exceptSlug) =>
  `<ul>${services
    .filter((s) => s.slug !== exceptSlug)
    .map((s) => `<li><a href="/${s.slug}">${esc(s.title)}</a></li>`)
    .join("")}</ul>`;

const contact = `<section><h2>Contact</h2><p>N°6 3ème étage bureau N°5, Quartier Lalla Chafia, Tanger 90000, Maroc</p><p><a href="tel:+212539373710">+212 5393-73710</a> · <a href="tel:+212667026143">+212 6 67 02 61 43</a> · <a href="mailto:codetrend@outlook.fr">codetrend@outlook.fr</a></p></section>`;

// React (createRoot in main.jsx) replaces everything inside #root when it starts.
const wrap = (inner) =>
  `<div id="root"><div style="max-width:900px;margin:0 auto;padding:96px 20px 40px;font-family:Inter,sans-serif;line-height:1.6">${inner}</div></div>`;

function serviceBody(s, faqs) {
  // Same rule as ServicePage.jsx: the highlight is added only when the title does not already contain it.
  const h1 = s.heroTitle.includes(s.heroHighlight) ? s.heroTitle : `${s.heroTitle} ${s.heroHighlight}`;
  return wrap(`<nav><a href="/">Accueil</a> / <span>${esc(s.title)}</span></nav>
<main><h1>${esc(h1)}</h1><p>${esc(s.heroSubtitle)}</p>
<section><h2>${esc(s.pillarsTitle)}</h2><p>${esc(s.pillarsSubtitle)}</p>${s.pillars
    .map((p) => `<h3>${esc(p.title)}</h3><p>${esc(p.description)}</p>`).join("")}</section>
<section><h2>Notre méthode</h2><ol>${s.steps
    .map((p) => `<li><strong>${esc(p.title)}</strong> : ${esc(p.desc)}</li>`).join("")}</ol></section>
${faqs.length ? `<section><h2>Questions fréquentes</h2>${faqs.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join("")}</section>` : ""}
<section><h2>Nos autres services</h2>${serviceLinks(s.slug)}</section>${contact}</main>`);
}

function renderService(s) {
  const url = `${SITE}/${s.slug}`;
  const faqs = serviceFaqs[s.slug] ?? [];
  const image = typeof s.heroImage === "string" && s.heroImage.startsWith("https://") ? s.heroImage : null;
  let h = template;
  h = swap(h, /<title>[\s\S]*?<\/title>/, `<title>${esc(s.metaTitle)}</title>`, "title");
  h = swap(h, CANONICAL, `<link rel="canonical" href="${url}" />`, "canonical");
  for (const [attr, name, value] of [
    ["name", "description", s.metaDescription],
    ["property", "og:url", url],
    ["property", "og:title", s.metaTitle],
    ["property", "og:description", s.metaDescription],
    ["name", "twitter:title", s.metaTitle],
    ["name", "twitter:description", s.metaDescription],
    ...(image ? [["property", "og:image", image], ["name", "twitter:image", image]] : []),
  ]) {
    h = swap(h, metaTag(attr, name), `<meta ${attr}="${name}" content="${esc(value)}" />`, name);
  }
  h = swap(h, JSONLD, baseSchema({ keepFaq: false }) + "\n  " + serviceSchema(s, url, faqs), "JSON-LD");
  h = swap(h, NOSCRIPT, "", "noscript");
  return swap(h, ROOT, serviceBody(s, faqs), "#root");
}

function renderHome() {
  const inner = template.match(NOSCRIPT)?.[0].replace(/<\/?noscript>/g, "");
  if (!inner) throw new Error("prerender: noscript not found in index.html");
  let h = swap(template, JSONLD, baseSchema({ keepFaq: true }), "JSON-LD");
  h = swap(h, NOSCRIPT, "", "noscript");
  return swap(h, ROOT, wrap(`${inner}<nav><h2>Nos services</h2>${serviceLinks()}</nav>`), "#root");
}

function render404() {
  let h = swap(template, /<title>[\s\S]*?<\/title>/, "<title>Page introuvable | Code Trend</title>", "title");
  h = swap(h, CANONICAL, "", "canonical");
  h = swap(h, metaTag("name", "robots"), '<meta name="robots" content="noindex" />', "robots");
  h = swap(h, metaTag("name", "googlebot"), "", "googlebot");
  h = swap(h, metaTag("name", "bingbot"), "", "bingbot");
  h = swap(h, JSONLD, "", "JSON-LD");
  h = swap(h, NOSCRIPT, "", "noscript");
  return swap(h, ROOT, wrap('<h1>Page introuvable</h1><p><a href="/">Retour à l’accueil</a></p>'), "#root");
}

// Render everything first: if one page fails, dist stays untouched.
const files = [
  ...services.map((s) => [`${s.slug}.html`, renderService(s)]),
  ["404.html", render404()],
  ["index.html", renderHome()],
];
for (const [name, html] of files) fs.writeFileSync(path.join(dist, name), html);
console.log(`prerender: ${files.length} pages written to ${dist}`);
