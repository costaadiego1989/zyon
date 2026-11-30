import { mkdir, readdir, cp, rm, lstat } from 'node:fs/promises';
import path from 'node:path';
import { buildHomes } from './build-attention-site.mjs';
import { buildEditorial, buildDiscovery, webRoot } from './seo.mjs';
import { checkSEO } from './check-seo.mjs';
import { buildAuthorityContent } from './build-authority-content.mjs';

await buildHomes();
await buildEditorial();
const authority = await buildAuthorityContent();
const routes = await buildDiscovery();
const output = path.join(webRoot, 'dist');
if (path.dirname(output) !== webRoot || (await lstat(output).catch(() => null))?.isSymbolicLink()) throw new Error('Unsafe static output path');
await rm(output, { recursive: true, force: true });
await mkdir(output);
for (const entry of await readdir(webRoot, { withFileTypes: true })) {
  const allowedDirectory = entry.isDirectory() && ['assets', 'en', 'es'].includes(entry.name);
  const allowedFile = entry.isFile() && (/\.(html|svg|png)$/.test(entry.name) || ['robots.txt', 'sitemap.xml', 'llms.txt', 'pricing.md'].includes(entry.name));
  if (allowedDirectory || allowedFile) await cp(path.join(webRoot, entry.name), path.join(output, entry.name), { recursive: true });
}
const checks = await checkSEO(output);
console.log(`Built ${routes.length} canonical pages in apps/web/dist. SEO checks passed for ${checks.internallyReachable} internally linked pages. Sources and credentials are excluded.`);
console.log(`Authority content: ${authority.cluster} linked guides, ${authority.tools} tools and reference pages, ${authority.statistics} sourced statistics, ${authority.terms} glossary terms.`);
