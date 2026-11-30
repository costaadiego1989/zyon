import { readFile, access, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { site, guides, webRoot } from './seo.mjs';

const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])([\s\S]*?)\2/g)].map(match => [match[1].toLowerCase(), match[3]]));
const clean = html => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const exists = file => access(file).then(() => true, () => false);

export async function checkSEO(output = path.join(webRoot, 'dist')) {
  const errors = [], evidence = [], pages = new Map(), titleOwners = new Map(), descriptionOwners = new Map();
  const fail = (condition, message) => { if (!condition) errors.push(message); };
  const sitemap = await readFile(path.join(output, 'sitemap.xml'), 'utf8');
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  fail(urls.length === new Set(urls).size, 'Duplicate sitemap URLs');
  for (const required of ['/', '/en', '/es', '/planos', '/como-funciona', '/sobre', '/cookies']) fail(urls.includes(site.url + required), `Missing sitemap URL: ${required}`);
  const routeFile = async pathname => {
    if (pathname === '/') return path.join(output, 'index.html');
    const direct = path.join(output, pathname.slice(1));
    if ((await stat(direct).catch(() => null))?.isDirectory()) return path.join(direct, 'index.html');
    return path.extname(direct) ? direct : `${direct}.html`;
  };
  for (const url of urls) {
    const route = new URL(url).pathname, file = await routeFile(route);
    if (!await exists(file)) { errors.push(`Sitemap target missing: ${url}`); continue; }
    const html = await readFile(file, 'utf8');
    const body = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
    const meta = [...html.matchAll(/<meta\b[^>]*>/gi)].map(match => attrs(match[0]));
    const tags = [...html.matchAll(/<link\b[^>]*>/gi)].map(match => attrs(match[0]));
    const canonical = tags.filter(tag => tag.rel === 'canonical');
    fail(canonical.length === 1 && canonical[0].href === url, `Canonical mismatch: ${url}`);
    const title = clean(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '');
    const description = meta.find(tag => tag.name === 'description')?.content ?? '';
    fail(Boolean(title), `Missing title: ${url}`); fail(Boolean(description), `Missing description: ${url}`);
    fail(!titleOwners.has(title), `Duplicate title: ${url} and ${titleOwners.get(title)}`); titleOwners.set(title, url);
    fail(!descriptionOwners.has(description), `Duplicate description: ${url}`); descriptionOwners.set(description, url);
    fail([...body.matchAll(/<h1\b/gi)].length === 1, `Expected exactly one H1: ${url}`);
    fail(!meta.some(tag => /noindex/i.test(tag.content ?? '') && /robots/i.test(tag.name ?? '')), `Noindex on sitemap page: ${url}`);
    const schema = [];
    for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      try { const parsed = JSON.parse(match[1]); schema.push(...parsed['@graph'] ?? [parsed]); } catch (error) { errors.push(`Invalid JSON-LD on ${url}: ${error.message}`); }
    }
    const ids = new Set([...body.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]));
    const links = [...body.matchAll(/<a\b[^>]*>/gi)].map(match => attrs(match[0])).filter(tag => tag.href).map(tag => new URL(tag.href.replaceAll('&amp;', '&'), url));
    pages.set(url, { url, route, html, body, title, description, ids, links, schema, tags });
    if (guides.some(guide => route === `/${guide.slug}`)) fail(schema.filter(node => node['@type'] === 'Article' && node['@id'] === `${url}#article`).length === 1, `Missing primary Article entity: ${url}`);
    for (const match of body.matchAll(/<(?:script|img|source|link)\b[^>]*>/gi)) {
      const tag = attrs(match[0]), reference = tag.src ?? (tag.rel === 'stylesheet' || tag.rel === 'icon' ? tag.href : undefined);
      if (!reference || /^(data:|https?:)/.test(reference)) continue;
      const target = new URL(reference, url).pathname;
      fail(await exists(path.join(output, target.slice(1))), `Missing resource ${reference} on ${url}`);
    }
    for (const script of html.matchAll(/<script\b[^>]*src=["']([^"']+)["'][^>]*>/gi)) {
      const target = new URL(script[1], url); if (target.origin !== site.url) continue;
      const scriptFile = path.join(output, target.pathname.slice(1));
      fail(await exists(scriptFile), `Missing runtime ${target.pathname}`);
      const fingerprint = path.basename(scriptFile).match(/\.([a-f0-9]{12})\.js$/)?.[1];
      if (fingerprint && await exists(scriptFile)) fail(createHash('sha256').update(await readFile(scriptFile)).digest('hex').startsWith(fingerprint), `Runtime hash differs from filename: ${target.pathname}`);
    }
    fail(!/14 (?:dias|days|días)|14-day trial/i.test(clean(html)), `Obsolete trial in visible text: ${url}`);
    evidence.push({ url, title, titleLength: title.length, descriptionLength: description.length, jsonldEntities: schema.length });
  }
  for (const page of pages.values()) {
    for (const link of page.links) {
      if (link.origin !== site.url) continue;
      const target = pages.get(site.url + link.pathname);
      if (target && link.hash) fail(target.ids.has(decodeURIComponent(link.hash.slice(1))), `Missing fragment ${link.href} from ${page.url}`);
      else if (!target && !link.pathname.endsWith('llms.txt')) fail(await exists(await routeFile(link.pathname)), `Broken internal link ${link.href} from ${page.url}`);
    }
    const walk = value => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (!value || typeof value !== 'object') return;
      if (value['@type'] === 'Offer') {
        const target = new URL(value.url);
        const destination = pages.get(target.origin + target.pathname);
        fail(Boolean(destination), `Offer URL is not an emitted page: ${value.url}`);
        if (target.hash) fail(destination?.ids.has(target.hash.slice(1)), `Offer fragment missing: ${value.url}`);
        fail(value.priceCurrency === site.currency && Number.isFinite(Number(value.price)), `Invalid Offer currency/price: ${page.url}`);
      }
      if (value['@type'] === 'Article' && value['@id'] === `${page.url}#article`) {
        fail(Boolean(value.datePublished && value.dateModified && value.author && value.publisher && value.mainEntityOfPage), `Incomplete Article entity: ${page.url}`);
        fail(page.body.includes('/sobre#equipe'), `Article author is not linked visibly: ${page.url}`);
        fail(page.body.includes('resposta-direta'), `Article lacks visible answer block: ${page.url}`);
      }
      Object.values(value).forEach(walk);
    };
    page.schema.forEach(walk);
    if (['/', '/en', '/es'].includes(page.route)) {
      const alternates = page.tags.filter(tag => tag.hreflang);
      for (const locale of Object.values(site.locales)) {
        const target = site.url + locale.path;
        fail(alternates.some(tag => tag.hreflang === locale.lang && tag.href === target), `Missing hreflang ${locale.lang} on ${page.url}`);
        const reciprocal = pages.get(target)?.tags.some(tag => tag.hreflang && tag.href === page.url);
        fail(reciprocal, `Missing hreflang return from ${target} to ${page.url}`);
      }
      const app = page.schema.find(node => node['@type'] === 'SoftwareApplication');
      fail(app?.offers?.length === site.plans.length + 1, `Plan missing from schema: ${page.url}`);
      for (const plan of site.plans) fail(app?.offers?.some(offer => offer.name.startsWith(plan.name) && Number(offer.price) === plan.monthlyCents / 100), `Incorrect schema price for ${plan.name}: ${page.url}`);
      const catalog = JSON.parse(page.html.match(/<script type="application\/json" id="planCatalog">([\s\S]*?)<\/script>/)?.[1] ?? '[]');
      for (const plan of site.plans) fail(catalog.find(item => item.plan_id === plan.id)?.billing_options[0].amountCents === plan.monthlyCents, `Incorrect visible billing catalog: ${page.url}, ${plan.name}`);
      for (const plan of site.plans) {
        const card = page.body.match(new RegExp(`<article\\b[^>]*data-offer="${plan.id}"[^>]*>([\\s\\S]*?)</article>`))?.[1] ?? '';
        const amount = card.match(/class="plan-amount"[^>]*>([^<]+)/)?.[1];
        fail(Number(amount?.replaceAll('.', '').replace(',', '.')) === plan.monthlyCents / 100, `Server HTML price differs from catalog: ${page.url}, ${plan.name}`);
      }
      if (page.route !== '/') for (const phrase of ['Sua próxima conversa começa aqui.', 'Conhecimento encontra intenção.', 'Gestão, estoque e pedidos.', 'Seu controle', 'Coloque sua primeira loja em movimento.']) fail(!clean(page.body).includes(phrase), `Portuguese content remained in ${page.url}: ${phrase}`);
    }
  }
  const reachable = new Set([site.url + '/']), queue = [site.url + '/'];
  while (queue.length) for (const link of pages.get(queue.shift())?.links ?? []) {
    const target = link.origin + link.pathname;
    if (pages.has(target) && !reachable.has(target)) { reachable.add(target); queue.push(target); }
  }
  for (const url of pages.keys()) fail(reachable.has(url), `Page unreachable through internal links: ${url}`);
  for (const name of ['templates', 'content', 'scripts', 'locales', 'public', '.env.local', '.vercel']) fail(!await exists(path.join(output, name)), `Source/private file leaked into output: ${name}`);
  const robots = await readFile(path.join(output, 'robots.txt'), 'utf8');
  fail(robots.includes('User-agent: *') && /Allow:\s*\//.test(robots) && robots.includes(site.url + '/sitemap.xml'), 'Robots discovery policy changed unexpectedly');
  const prices = await readFile(path.join(output, 'pricing.md'), 'utf8');
  const llms = await readFile(path.join(output, 'llms.txt'), 'utf8');
  fail(prices.includes(`Teste de ${site.trialDays} dias`) && llms.includes(`teste de ${site.trialDays} dias`), 'Discovery files use a different trial');
  for (const plan of site.plans) fail(prices.includes(plan.name) && llms.includes(plan.name), `Plan missing from discovery files: ${plan.name}`);
  const result = { passed: !errors.length, pages: pages.size, internallyReachable: reachable.size, errors, inventory: evidence };
  if (errors.length) throw Object.assign(new Error(errors.join('\n')), { result });
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const result = await checkSEO(); console.log(JSON.stringify(result, null, 2)); }
  catch (error) { console.error(JSON.stringify(error.result ?? { error: error.message }, null, 2)); process.exitCode = 1; }
}
