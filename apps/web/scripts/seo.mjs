import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { editorialPages } from '../content/pages.mjs';
import { articles as authorityArticles } from '../content/whatsapp-articles.mjs';
import { authorityTools } from '../content/authority-data.mjs';

export const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const site = JSON.parse(await readFile(path.join(webRoot, 'content/site.json'), 'utf8'));
const updatedLabel = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${site.updated}T12:00:00Z`));
export const guides = JSON.parse(await readFile(path.join(webRoot, 'content/guides.json'), 'utf8'));
export const escapeHTML = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const jsonLD = graph => JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replaceAll('<', '\\u003c');
const orgID = `${site.url}/#organization`, websiteID = `${site.url}/#website`, softwareID = `${site.url}/#software`;

export function organization() {
  return { '@type': 'Organization', '@id': orgID, name: site.name, legalName: site.legalName, taxID: site.taxID, url: `${site.url}/`, email: site.email,
    logo: { '@type': 'ImageObject', url: `${site.url}/assets/zyon-logo-screen.webp` },
    publishingPrinciples: `${site.url}/sobre#metodo-editorial`, contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: site.email } };
}

export function website() {
  return { '@type': 'WebSite', '@id': websiteID, name: site.name, url: `${site.url}/`, inLanguage: ['pt-BR', 'en', 'es'], publisher: { '@id': orgID } };
}

export function entityGraph(locale) {
  const language = locale.lang.split('-')[0], english = language === 'en', spanish = language === 'es';
  const trialName = english ? `${site.trialDays}-day trial for new stores` : spanish ? `Prueba de ${site.trialDays} días para tiendas nuevas` : `Teste de ${site.trialDays} dias para novas lojas`;
  const offers = [{ '@type': 'Offer', name: trialName, price: '0', priceCurrency: site.currency, url: `${site.url}/planos#teste`, description: english ? 'Initial evaluation. A paid plan is required afterwards. Provider and buyer fees are separate.' : spanish ? 'Evaluación inicial. Después se necesita un plan de pago. Las tarifas del proveedor y del comprador son separadas.' : 'Avaliação inicial. Depois é necessário um plano pago. Taxas do provedor e do comprador são separadas.' }, ...site.plans.map(plan => ({
    '@type': 'Offer', name: `${plan.name} — ${english ? 'monthly subscription' : spanish ? 'suscripción mensual' : 'assinatura mensal'}`, price: (plan.monthlyCents / 100).toFixed(2), priceCurrency: site.currency, url: `${site.url}/planos#escolher`,
    description: english ? 'Monthly subscription. Transaction, buyer service and payment provider fees are separate.' : spanish ? 'Suscripción mensual. Las tarifas por transacción, servicio al comprador y proveedor de pago son separadas.' : 'Assinatura mensal. Taxas por compra, serviço ao comprador e provedor de pagamento são separadas.',
  }))];
  const url = site.url + locale.path;
  return [organization(), website(), { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: locale.title, description: locale.description, inLanguage: locale.lang, isPartOf: { '@id': websiteID }, about: { '@id': softwareID }, dateModified: site.updated },
    { '@type': 'SoftwareApplication', '@id': softwareID, name: site.name, applicationCategory: 'BusinessApplication', operatingSystem: 'Web', url: `${site.url}/`, description: locale.description, publisher: { '@id': orgID }, offers }];
}

export function updateHead(html, { title, description, url, lang = 'pt-BR', graph, home = false, image = `${site.url}/assets/og-zyon.jpg` }) {
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHTML(title)}</title>`);
  const setMeta = (attribute, name, value) => {
    const regex = new RegExp(`<meta\\b(?=[^>]*\\b${attribute}=["']${name.replaceAll(':', '\\:')}["'])[^>]*>`, 'gi');
    const tag = `<meta ${attribute}="${name}" content="${escapeHTML(value)}">`;
    html = regex.test(html) ? html.replace(regex, tag) : html.replace('</head>', `${tag}\n</head>`);
  };
  setMeta('name', 'description', description);
  setMeta('name', 'robots', 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1');
  for (const [name, value] of Object.entries({ 'og:title': title, 'og:description': description, 'og:url': url, 'og:image': image, 'og:image:secure_url': image, 'og:locale': lang === 'pt-BR' ? 'pt_BR' : lang === 'en' ? 'en_US' : 'es_ES' })) setMeta('property', name, value);
  for (const [name, value] of Object.entries({ 'twitter:title': title, 'twitter:description': description, 'twitter:image': image, 'twitter:card': 'summary_large_image' })) setMeta('name', name, value);
  html = html.replace(/<link\b(?=[^>]*rel=["']canonical["'])[^>]*>[ \t]*(?:\r?\n)?/gi, '');
  html = html.replace('</head>', `<link rel="canonical" href="${url}">\n</head>`);
  if (home) {
    html = html.replace(/<link\b(?=[^>]*hreflang=)[^>]*>/gi, '');
    const alternates = Object.values(site.locales).map(locale => `<link rel="alternate" hreflang="${locale.lang}" href="${site.url}${locale.path}">`).join('\n');
    html = html.replace('</head>', `${alternates}\n<link rel="alternate" hreflang="x-default" href="${site.url}/">\n</head>`);
  }
  if (graph) {
    html = html.replace(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\s*/gi, '');
    html = html.replace('</head>', `<script type="application/ld+json">${jsonLD(graph)}</script>\n</head>`);
  }
  return html.replaceAll('\r\n', '\n').replace(/[ \t]+$/gm, '');
}

function breadcrumbs(slug, name, guide = false) {
  const steps = [{ name: 'Início', url: `${site.url}/` }, ...(guide ? [{ name: 'Biblioteca', url: `${site.url}/recursos` }] : []), { name, url: `${site.url}/${slug}` }];
  return { '@type': 'BreadcrumbList', '@id': `${site.url}/${slug}#breadcrumbs`, itemListElement: steps.map((step, i) => ({ '@type': 'ListItem', position: i + 1, name: step.name, item: step.url })) };
}

const commonLinks = '<a href="/planos">Planos</a><a href="/como-funciona">Como funciona</a><a href="/sobre">Sobre a Zyon</a><a href="/cookies">Cookies</a>';
function addEditorialLinks(html) {
  html = html.replaceAll('src="assets/zyon-mark.png"', 'src="/assets/favicon.svg"');
  if (!html.includes('href="/seo-editorial.css"') && !html.includes('href="/assets/seo-editorial.css"')) html = html.replace('</head>', '<link rel="stylesheet" href="/assets/seo-editorial.css">\n</head>');
  if (!html.includes('data-seo-footer')) html = html.replace(/(<footer\b[\s\S]*?<nav[^>]*>)/, `$1<span class="seo-inline-links" data-seo-footer>${commonLinks}</span>`);
  return html;
}

function renderPage(page) {
  let html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHTML(page.title)}</title><link rel="icon" type="image/svg+xml" href="/assets/favicon.svg"><link rel="stylesheet" href="/assets/authority.css"><link rel="stylesheet" href="/assets/seo-editorial.css"><meta property="og:type" content="website"></head>
  <body class="authority-page"><a class="authority-skip" href="#conteudo">Ir para o conteúdo</a><header class="authority-header"><div class="authority-header__inner"><a class="authority-brand" href="/" aria-label="Zyon, página inicial"><img src="/assets/favicon.svg" width="28" height="28" alt=""><span>zyon</span></a><nav class="authority-nav" aria-label="Navegação principal"><a href="/como-funciona">Produto</a><a href="/planos">Planos</a><a href="/recursos">Guias</a></nav><a class="authority-header__cta" href="${site.signup}?mode=signup&amp;plan=starter">Testar por ${site.trialDays} dias</a></div></header>
  <main id="conteudo"><section class="authority-hero"><div class="authority-hero__copy"><nav class="seo-breadcrumb" aria-label="Caminho da página"><a href="/">Início</a><span aria-hidden="true">/</span><span>${escapeHTML(page.kicker)}</span></nav><span class="authority-kicker">${escapeHTML(page.kicker)}</span><h1>${escapeHTML(page.heading)}</h1><p class="authority-hero__lede">${escapeHTML(page.lead)}</p><p class="authority-byline"><a href="/sobre#equipe">Equipe Zyon</a><time datetime="${site.updated}">Atualizado em ${updatedLabel}</time></p></div><figure class="authority-figure"><img src="/assets/${page.image}" alt="${page.slug === 'sobre' ? 'Representação visual das camadas da plataforma Zyon.' : 'Interface da plataforma Zyon; dados ilustrativos.'}" width="1536" height="1024" fetchpriority="high"></figure></section>
  <div class="authority-article-shell"><article class="authority-prose seo-wide">${page.body}<p class="seo-meta">Condições e informações atualizadas em <time datetime="${site.updated}">${updatedLabel}</time>. <a href="/sobre#metodo-editorial">Método editorial e correções</a>.</p></article><aside class="authority-aside" aria-label="Continue a leitura"><h2>Explore a Zyon</h2><div class="seo-inline-links">${commonLinks}<a href="/recursos">Biblioteca</a></div></aside></div></main>
  <footer class="authority-footer"><div class="authority-footer__inner"><div><a class="authority-brand" href="/">zyon</a><p>${site.legalName} · CNPJ ${site.taxID}</p></div><nav aria-label="Links do rodapé">${commonLinks}<a href="/privacidade">Privacidade</a><a href="/termos">Termos</a><a href="mailto:${site.email}">Contato</a></nav></div></footer></body></html>`;
  const url = `${site.url}/${page.slug}`;
  const graph = [organization(), website(), breadcrumbs(page.slug, page.kicker), { '@type': page.slug === 'sobre' ? 'AboutPage' : 'WebPage', '@id': `${url}#webpage`, url, name: page.title, description: page.description, inLanguage: 'pt-BR', isPartOf: { '@id': websiteID }, about: { '@id': softwareID }, publisher: { '@id': orgID }, dateModified: site.updated, breadcrumb: { '@id': `${url}#breadcrumbs` } }];
  if (page.slug === 'sobre') graph.at(-1).mainEntity = { '@id': orgID };
  return updateHead(html, { title: page.title, description: page.description, url, graph });
}

export async function buildEditorial() {
  for (const page of editorialPages(site)) await writeFile(path.join(webRoot, `${page.slug}.html`), renderPage(page));
  for (const guide of guides) {
    const file = path.join(webRoot, `${guide.slug}.html`);
    let html = await readFile(file, 'utf8');
    const existing = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].flatMap(match => { const schema = JSON.parse(match[1]); return schema['@graph'] ?? [schema]; });
    const original = existing.find(node => node['@type'] === 'Article') ?? {};
    html = html.replace(/<!--seo:answer-->[\s\S]*?<!--\/seo:answer-->/g, '').replace(/<!--seo:editorial-->[\s\S]*?<!--\/seo:editorial-->/g, '');
    html = html.replaceAll('14 dias', `${site.trialDays} dias`).replace(/(?:Starter, )*Growth ou Scale mantêm/g, 'Starter, Growth ou Scale mantêm');
    const answer = `<!--seo:answer--><section class="seo-answer" aria-labelledby="resposta-direta"><h2 id="resposta-direta">${escapeHTML(guide.question)}</h2><p>${escapeHTML(guide.answer)}</p></section><!--/seo:answer-->`;
    html = html.replace('<article class="authority-prose">', `<article class="authority-prose">${answer}`);
    html = html.replace('<strong>Equipe Zyon</strong>', '<strong><a href="/sobre#equipe">Equipe Zyon</a></strong>');
    const title = guide.title.replace(/ \| Zyon$/, '');
    const visibleSource = guide.source.includes('developers.google.com') ? 'Google Search Central: mudanças de URLs e migrações' : guide.source.includes('developers.facebook.com') ? 'Meta: WhatsApp Business Platform' : 'Zyon: funcionamento e condições da plataforma';
    const closing = `<!--seo:editorial--><section class="seo-section"><h2>Veja a aplicação na Zyon</h2><p>Confira <a href="/como-funciona">as etapas da plataforma e o exemplo didático de margem</a>. O exemplo identifica entradas, cálculo e decisão da regra; não representa resultado comercial de cliente. Para avaliar recursos e capacidade, consulte os <a href="/planos">planos e taxas atuais</a>.</p><p>Fonte de referência: <a href="${guide.source}">${visibleSource}</a>.</p><p class="seo-meta">Publicado pela <a href="/sobre#equipe">Equipe Zyon</a>. Atualizado em <time datetime="${site.updated}">${updatedLabel}</time>. <a href="/sobre#metodo-editorial">Critérios editoriais e correções</a>.</p></section><!--/seo:editorial-->`;
    html = html.replace('</article>', `${closing}</article>`);
    const url = `${site.url}/${guide.slug}`;
    const article = { '@type': 'Article', '@id': `${url}#article`, headline: title, description: guide.description, mainEntityOfPage: { '@id': `${url}#webpage` }, image: original.image ?? `${site.url}/assets/engine-core.webp`, datePublished: original.datePublished ?? site.updated, dateModified: site.updated, inLanguage: 'pt-BR', isAccessibleForFree: true, author: { '@id': orgID }, publisher: { '@id': orgID }, citation: [guide.source], publishingPrinciples: `${site.url}/sobre#metodo-editorial`, about: { '@type': 'Thing', name: title } };
    const graph = [organization(), website(), breadcrumbs(guide.slug, title, true), { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: title, description: guide.description, inLanguage: 'pt-BR', isPartOf: { '@id': websiteID }, mainEntity: { '@id': article['@id'] }, breadcrumb: { '@id': `${url}#breadcrumbs` } }, article];
    html = updateHead(html, { title: guide.title, description: guide.description, url, graph });
    await writeFile(file, addEditorialLinks(html));
  }
  const hub = path.join(webRoot, 'recursos.html');
  let html = await readFile(hub, 'utf8');
  html = html.replace('Ideias para o comércio que age.', 'Guias para aplicar IA ao e-commerce.');
  if (!html.includes('data-platform-links')) html = html.replace('<div class="authority-prose" id="metodo">', `<nav class="seo-inline-links" aria-label="Conheça a plataforma" data-platform-links>${commonLinks}</nav><div class="authority-prose" id="metodo">`);
  html = updateHead(html, { title: 'Guias de e-commerce com IA | Biblioteca Zyon', description: 'Guias da Zyon sobre e-commerce com IA, WhatsApp, migração de loja, agentes de compra e regras comerciais. Conceitos, critérios e exemplos explicados.', url: `${site.url}/recursos`, graph: [organization(), website(), { '@type': 'CollectionPage', '@id': `${site.url}/recursos#webpage`, url: `${site.url}/recursos`, name: 'Biblioteca Zyon', isPartOf: { '@id': websiteID }, hasPart: guides.map(guide => ({ '@type': 'Article', '@id': `${site.url}/${guide.slug}#article`, url: `${site.url}/${guide.slug}`, name: guide.title.replace(/ \| Zyon$/, '') })) }] });
  await writeFile(hub, addEditorialLinks(html));
  // Link the cookie policy without changing the legal policy's body text.
  for (const slug of ['termos', 'privacidade', 'cookies', 'exclusao-de-dados']) {
    const file = path.join(webRoot, `${slug}.html`); let legal = await readFile(file, 'utf8');
    if (!legal.includes('href="/cookies"')) legal = legal.replace(/(<footer\b[\s\S]*?<nav[^>]*>)/, '$1<a href="/cookies">Cookies</a>');
    await writeFile(file, legal);
  }
}

export async function buildDiscovery() {
  const prices = site.plans.map(plan => `| ${plan.name} | R$ ${(plan.monthlyCents / 100).toFixed(2)} | R$ ${(plan.transactionFeeCents / 100).toFixed(2)} | ${plan.purchasesPerMonth ?? 'Sem limite mensal'} |`).join('\n');
  const pricing = `# Preços da Zyon\n\nAtualizado em ${site.updated}. Fonte canônica: ${site.url}/planos\n\nTeste de ${site.trialDays} dias para novas lojas. Após o teste, um plano pago mantém a loja publicada.\n\n| Plano | Assinatura mensal (BRL) | Taxa da loja por compra confirmada (BRL) | Compras por mês |\n|---|---|---|---|\n${prices}\n\nAnual: ${site.annualDiscountPercent}% de desconto na assinatura, com pagamento único. As cotas continuam mensais. O desconto não se aplica à taxa por compra.\n\nO comprador paga R$ ${(site.buyerServiceFeeCents / 100).toFixed(2)} de serviço por compra. Taxas do provedor de pagamento são separadas. Durante o teste, a loja não paga a taxa Zyon por transação. O teste não é um plano gratuito permanente.\n\nContratação: ${site.signup}?mode=signup\n`;
  await writeFile(path.join(webRoot, 'pricing.md'), pricing);
  const llms = `# Zyon\n\n> Plataforma de e-commerce com IA: loja virtual, catálogo, atendimento, carrinho e checkout conectados. A loja define as informações e as condições comerciais; a IA orienta a conversa.\n\nAtualizado em ${site.updated}. Operador: ${site.legalName}, CNPJ ${site.taxID}. Contato: ${site.email}.\n\n## Plataforma e condições\n\n- [Sobre a Zyon e método editorial](${site.url}/sobre): identidade, autoria e política de correções.\n- [Como funciona](${site.url}/como-funciona): etapas de preparação e exemplo de margem identificado como simulação.\n- [Planos e taxas](${site.url}/planos): teste de ${site.trialDays} dias; Starter, Growth e Scale após a avaliação.\n- [Preços em texto](${site.url}/pricing.md): os mesmos valores da página canônica, gerados da mesma fonte.\n\n## Condições importantes\n\n${site.plans.map(plan => `- ${plan.name}: R$ ${(plan.monthlyCents / 100).toFixed(2)} por mês; R$ ${(plan.transactionFeeCents / 100).toFixed(2)} por compra confirmada para a loja.`).join('\n')}\n- Assinatura anual: ${site.annualDiscountPercent}% de desconto e pagamento único; limites mensais preservados.\n- Serviço ao comprador: R$ ${(site.buyerServiceFeeCents / 100).toFixed(2)} por compra. Taxas do provedor de pagamento são separadas.\n- O teste não é um plano gratuito permanente. Recursos e integrações dependem do plano, da configuração e das autorizações aplicáveis.\n\n## Guias\n\n${guides.map(guide => `- [${guide.title.replace(/ \| Zyon$/, '')}](${site.url}/${guide.slug}): ${guide.description}`).join('\n')}\n\n## Outros idiomas e políticas\n\n- [English](${site.url}/en)\n- [Español](${site.url}/es)\n- [Biblioteca](${site.url}/recursos)\n- [Privacidade](${site.url}/privacidade)\n- [Termos](${site.url}/termos)\n- [Cookies](${site.url}/cookies)\n- [Exclusão de dados](${site.url}/exclusao-de-dados)\n`;
  await writeFile(path.join(webRoot, 'llms.txt'), llms);
  const authorityContent = [...authorityTools, ...authorityArticles];
  await writeFile(path.join(webRoot, 'llms.txt'), llms + `\n## Ferramentas, pesquisa e guias de WhatsApp\n\n${authorityContent.map(page => `- [${page.title}](${site.url}/${page.slug}): ${page.description}`).join('\n')}\n\nDados com contexto e fontes: ${site.url}/assets/data/estatisticas-whatsapp-ia-2026.json\nTarifas Meta verificadas: ${site.url}/assets/data/whatsapp-rates-2026-10.json\n`);
  const routes = ['/', '/en', '/es', '/recursos', ...guides.map(guide => `/${guide.slug}`), ...authorityContent.map(page => `/${page.slug}`), '/planos', '/sobre', '/como-funciona', '/termos', '/privacidade', '/cookies', '/exclusao-de-dados'];
  const previous = await readFile(path.join(webRoot, 'sitemap.xml'), 'utf8');
  const legalDates = Object.fromEntries([...previous.matchAll(/<url>\s*<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)].map(match => [match[1], match[2]]));
  const xml = routes.map(route => { const url = site.url + route; const legal = ['/termos', '/privacidade', '/cookies', '/exclusao-de-dados'].includes(route); return `  <url><loc>${url}</loc><lastmod>${legal ? legalDates[url] ?? site.updated : site.updated}</lastmod></url>`; }).join('\n');
  await writeFile(path.join(webRoot, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${xml}\n</urlset>\n`);
  return routes;
}
