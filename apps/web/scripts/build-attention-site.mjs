import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { site, webRoot, escapeHTML, entityGraph, updateHead } from './seo.mjs';

const readJSON = async name => JSON.parse(await readFile(path.join(webRoot, 'locales', name), 'utf8'));
const marketing = await readJSON('marketing.json');
const normalize = value => value.replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
const hashAsset = (name, source) => name.replace(/\.js$/, `.${createHash('sha256').update(source).digest('hex').slice(0, 12)}.js`);

export async function dictionary(language) {
  if (language === 'pt') return {};
  const [base, attention] = await Promise.all([readJSON(`${language}.json`), readJSON(`attention.${language}.json`)]);
  const values = { ...base.replacements, ...attention.replacements };
  for (const [source, translations] of Object.entries(marketing)) values[source] = translations[language === 'en' ? 0 : 1];
  return values;
}

export function translateHTML(html, values) {
  const exact = new Map(Object.entries(values).filter(([key]) => !key.includes('<')).map(([key, value]) => [normalize(key), value]));
  const translate = value => {
    const replacement = exact.get(normalize(value));
    if (replacement === undefined) return value;
    return value.match(/^\s*/)[0] + escapeHTML(replacement) + value.match(/\s*$/)[0];
  };
  // Complete text nodes are translated once: substring replacement corrupts
  // words such as Simulation when another rule translates Portuguese Sim.
  return html.replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<[^>]+>|[^<]+/gi, token => {
    if (/^<(script|style)\b/i.test(token)) return token;
    if (token.startsWith('<')) return token.replace(/\b(aria-label|title|alt|placeholder)="([^"]*)"/gi, (_, key, value) => `${key}="${translate(value)}"`);
    return translate(token);
  });
}

export async function buildHomes() {
  let template = (await readFile(path.join(webRoot, 'templates/home.html'), 'utf8')).replaceAll('\r\n', '\n');
  template = template.replace('</head>', '<link rel="stylesheet" href="/assets/seo-home.css">\n</head>');
  template = template.replace('</head>', '<link rel="preload" as="font" type="font/woff2" href="/assets/attention-font.0640890476fc.woff2" crossorigin>\n</head>');
  template = template.replaceAll('https://www.zyon-payments.com.br/#painel', '/#controle');
  template = template.replace('class="scroll-hint" href="#a-zyon"', 'class="scroll-hint" href="#a-zyon" aria-label="Conhecer a plataforma"');
  template = template.replace('aria-label="Idioma: Português do Brasil. Ver idiomas"', 'aria-label="PT: Português do Brasil. Ver idiomas"');
  template = template.replace('aria-label="Abrir loja Athom em outra aba"', 'aria-label="Nova aba: abrir a loja Athom"');
  template = template.replace(/(id="openDashboard"[^>]*aria-label=")[^"]*"/, '$1Explorar tela do painel Zyon"');
  template = template.replaceAll('attention-image.cb4f3b609c6e.svg', 'favicon.svg');
  template = template.replaceAll('attention-image.3d90eb90e444.svg', 'integrations/meta-light.svg');
  template = template.replaceAll('attention-image.cc1f6b7d63bc.png', 'zyon-logo-screen.webp');
  template = template.replaceAll('src="assets/zyon-mark.png"', 'src="/assets/favicon.svg"');
  template = template.replaceAll('7 dias', `${site.trialDays} dias`);
  template = template.replace('A taxa Zyon para a loja é de R$ 1,49 por compra confirmada no Growth e R$ 0,99 no Scale.', 'A taxa Zyon para a loja é de R$ 1,99 por compra confirmada no Starter, R$ 1,49 no Growth e R$ 0,99 no Scale.');
  const brl = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replaceAll('\u00a0', ' ');
  for (const plan of site.plans) {
    const pattern = new RegExp(`(<article\\b[^>]*data-offer="${plan.id}"[^>]*>)([\\s\\S]*?)(</article>)`);
    if (!pattern.test(template)) throw new Error(`Missing plan card in home template: ${plan.id}`);
    template = template.replace(pattern, (_, opening, card, closing) => {
      const replaceField = (className, value) => {
        const field = new RegExp(`(<[a-z]+\\b[^>]*class="[^"]*\\b${className}\\b[^"]*"[^>]*>)[^<]*`);
        if (!field.test(card)) throw new Error(`Missing ${className} for ${plan.id}`);
        card = card.replace(field, (_, start) => start + escapeHTML(value));
      };
      replaceField('plan-amount', (plan.monthlyCents / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
      replaceField('plan-price-accessible', `${plan.name}: R$ ${plan.monthlyCents / 100} por mês.`);
      replaceField('plan-billing-detail', `Cobrança mensal de ${brl(plan.monthlyCents)}.`);
      card = card.replace(/(<p class="plan-transaction"><strong>)[^<]*/, (_, start) => start + escapeHTML(brl(plan.transactionFeeCents)));
      return opening + card + closing;
    });
  }
  const catalog = [{ plan_id: 'starter', name: 'Free', billing_options: [{ cycle: 'monthly', amountCents: 0, discountPercent: 0, equivalentMonthlyCents: 0, savingsCents: 0 }], annual_checkout_available: false }, ...site.plans.map(plan => ({
    plan_id: plan.id, name: plan.name, annual_checkout_available: true,
    billing_options: [
      { cycle: 'monthly', amountCents: plan.monthlyCents, discountPercent: 0, equivalentMonthlyCents: plan.monthlyCents, savingsCents: 0 },
      { cycle: 'annual', amountCents: Math.round(plan.monthlyCents * 12 * (1 - site.annualDiscountPercent / 100)), discountPercent: site.annualDiscountPercent, equivalentMonthlyCents: Math.round(plan.monthlyCents * (1 - site.annualDiscountPercent / 100)), savingsCents: Math.round(plan.monthlyCents * 12 * site.annualDiscountPercent / 100) },
    ],
  }))];
  template = template.replace(/(<script type="application\/json" id="planCatalog">)[\s\S]*?(<\/script>)/, `$1${JSON.stringify(catalog)}$2`);
  const footerLinks = '<a href="/planos">Planos</a><a href="/como-funciona">Como funciona</a><a href="/sobre">Sobre a Zyon</a><a href="/cookies">Política de Cookies</a>';
  template = template.replace(/(<footer\b[\s\S]*?<nav[^>]*>)/, `$1${footerLinks}`);
  const runtime = (await readFile(path.join(webRoot, 'assets/attention-runtime.js'), 'utf8')).replaceAll('\r\n', '\n').replace(/[ \t]+$/gm, '');
  const preferences = (await readFile(path.join(webRoot, 'assets/attention-preferences.js'), 'utf8')).replaceAll('\r\n', '\n');
  const runtimeName = hashAsset('attention-runtime.js', runtime), preferencesName = hashAsset('attention-preferences.js', preferences);
  await writeFile(path.join(webRoot, 'assets', runtimeName), runtime);
  await writeFile(path.join(webRoot, 'assets', preferencesName), preferences);
  template = template.replace(/\/assets\/attention-runtime\.[a-f0-9]+\.js/g, `/assets/${runtimeName}`).replace(/\/assets\/attention-preferences\.[a-f0-9]+\.js/g, `/assets/${preferencesName}`);
  for (const language of ['pt', 'en', 'es']) {
    const locale = site.locales[language], values = await dictionary(language);
    let html = language === 'pt' ? template : translateHTML(template, values);
    html = html.replace(/<html lang="[^"]+">/, `<html lang="${locale.lang}">`);
    html = html.replace(/(<span data-language-current>)[^<]+/, `$1${language.toUpperCase()}`);
    html = html.replace(/ aria-current="page"/g, '').replace(new RegExp(`(<a data-language="${language}"[^>]*)(>)`), '$1 aria-current="page"$2');
    const label = language === 'en' ? 'EN: English. Choose language' : language === 'es' ? 'ES: Español. Elegir idioma' : 'PT: Português do Brasil. Ver idiomas';
    html = html.replace(/(<details class="language-picker"><summary aria-label=")[^"]+/, `$1${label}`);
    const dynamic = Object.fromEntries(Object.entries(values).filter(([key]) => !key.includes('<') && runtime.includes(key)));
    html = html.replace('</head>', `<script type="application/json" id="localeMessages">${JSON.stringify(dynamic).replaceAll('<', '\\u003c')}</script>\n</head>`);
    html = updateHead(html, { title: locale.title, description: locale.description, url: site.url + locale.path, lang: locale.lang, graph: entityGraph(locale), home: true });
    const destination = language === 'pt' ? webRoot : path.join(webRoot, language);
    await mkdir(destination, { recursive: true });
    await writeFile(path.join(destination, 'index.html'), html);
  }
  return { runtimeName, preferencesName };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildHomes();
