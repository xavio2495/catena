// Puts the pages in one frame and writes the site to dist/: node build.mjs
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const here = import.meta.dirname, read = (f) => readFileSync(`${here}/${f}`, 'utf8');
const INSTALL = 'https://install.catena.xavio.dev', REPO = 'https://github.com/xavio2495/catena', VIDEO = 'https://www.youtube.com/watch?v=-UlDvWi5UPA';
const GROUPS = [['Start here', 4], ['Everyday use', 5], ['Connected apps', 3], ['Help', 2]];
const credits = read('pages/credits.html');

// Each page starts with <!-- title | description -->
const load = (file) => { const [, title, about, body] = read(file).match(/^<!-- (.+?) \| (.+?) -->\n([^]*)$/); return { title, about, body }; };

const page = ({ title, about, body, path, script, cls = '' }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${path === '/' ? `Catena: ${title.toLowerCase()}`.replace('jira', 'Jira') : `${title} | Catena`}</title>
<meta name="description" content="${about}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${about}">
<meta property="og:image" content="https://catena.xavio.dev/share.jpg">
<meta property="og:url" content="https://catena.xavio.dev${path}">
<link rel="canonical" href="https://catena.xavio.dev${path}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="/logo.svg" type="image/svg+xml">
<link rel="preload" href="/inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">${script ? '\n<script type="module" src="/main.js"></script>' : ''}
</head>
<body class="${cls}">
<a class="skip" href="#main">Skip to the content</a>
<header>
  <a class="brand" href="/"><img src="/logo.svg" alt="" width="34" height="34">Catena</a>
  <nav aria-label="Main">
    <a class="wide" href="/story"${path === '/story' ? ' aria-current="page"' : ''}>See it work</a>
    <a href="/docs"${path.startsWith('/docs') ? ' aria-current="page"' : ''}>Docs</a>
    <a class="wide" href="${REPO}">GitHub</a>
    <a class="button" href="${INSTALL}">Install</a>
  </nav>
</header>
<main id="main">
${body}</main>
<footer>
  <p>Made for Atlassian Codegeist 2026. Catena is an independent app, not made by Atlassian. The jobs, people and drawings shown are sample data.</p>
  <nav aria-label="More"><a href="/story">See it work</a><a href="${VIDEO}">Video</a><a href="/docs">Docs</a><a href="${REPO}">GitHub</a><a href="/docs/privacy">Privacy</a><a href="${REPO}/issues">Support</a></nav>
  ${path.startsWith('/docs') ? '' : credits}</footer>
</body>
</html>
`;

const docs = readdirSync(`${here}/pages/docs`).sort().map((f) => { const slug = f.replace(/^\d+-|\.html$/g, ''); return { ...load(`pages/docs/${f}`), path: slug === 'index' ? '/docs' : `/docs/${slug}` }; });
let from = 0;
const groups = GROUPS.map(([name, n]) => [name, docs.slice(from, from += n)]);
if (from !== docs.length) throw new Error(`The docs index lists ${from} pages, but there are ${docs.length}`);
const index = (now) => groups.map(([name, list]) => `<h2>${name}</h2><ul>${list.map((d) => `<li><a href="${d.path}"${d === now ? ' aria-current="page"' : ''}>${d.title}</a></li>`).join('')}</ul>`).join('\n');

const pages = [
  { ...load('pages/home.html'), path: '/', script: true },
  { ...load('pages/story.html'), path: '/story', script: true },
  ...docs.map((d, i) => ({ ...d, cls: 'docs', body: `<div class="book">
<nav class="index" aria-label="Docs">${index(d)}</nav>
<details class="index-small"><summary>All pages</summary>${index(d)}</details>
<article>
<h1>${d.title}</h1>
${d.body}<nav class="turn" aria-label="Next and previous">${docs[i - 1] ? `<a href="${docs[i - 1].path}"><span>Previous</span>${docs[i - 1].title}</a>` : '<i></i>'}${docs[i + 1] ? `<a href="${docs[i + 1].path}"><span>Next</span>${docs[i + 1].title}</a>` : ''}</nav>
</article>
</div>
` })),
];

// Every link to a page of our own, and to a part of one, must lead somewhere.
const ids = new Map(pages.map((p) => [p.path, new Set([...page(p).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))]));
for (const p of pages) for (const [, to] of page(p).matchAll(/href="([/#][^"]*)"/g)) {
  const [path, id] = to.split('#'), at = path || p.path;
  if (/\.\w+$/.test(at)) continue;
  if (!ids.has(at) || (id && !ids.get(at).has(id))) throw new Error(`${p.path} links to ${to}, which does not exist`);
}

rmSync(`${here}/dist`, { recursive: true, force: true });
cpSync(`${here}/public`, `${here}/dist`, { recursive: true });
mkdirSync(`${here}/dist/docs`);
for (const p of pages) writeFileSync(`${here}/dist${p.path === '/' ? '/index' : p.path === '/docs' ? '/docs/index' : p.path}.html`, page(p));
console.log(`${pages.length} pages`);
