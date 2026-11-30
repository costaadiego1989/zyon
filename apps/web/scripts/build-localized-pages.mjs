import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const siteUrl = "https://www.zyon-payments.com.br";
const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(currentDirectory, "..");
const sourcePath = path.join(webRoot, "index.html");

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceMetaContent(html, attribute, name, value) {
  const pattern = new RegExp(`(<meta\\s+${attribute}="${escapeRegExp(name)}"\\s+content=")[^"]*(")`, "i");
  if (!pattern.test(html)) throw new Error(`Missing ${attribute} metadata: ${name}`);
  return html.replace(pattern, `$1${value}$2`);
}

function replaceJsonLd(html, locale) {
  const pattern = /(<script type="application\/ld\+json">\s*)([\s\S]*?)(\s*<\/script>)/;
  const match = html.match(pattern);
  if (!match) throw new Error("Missing JSON-LD block");

  const schema = JSON.parse(match[2]);
  const graph = schema["@graph"];
  const organization = graph.find((entry) => entry["@type"] === "Organization");
  const website = graph.find((entry) => entry["@type"] === "WebSite");
  const application = graph.find((entry) => entry["@type"] === "SoftwareApplication");
  const pageUrl = `${siteUrl}${locale.path}`;

  organization.description = locale.seo.description;
  website["@id"] = `${pageUrl}#website`;
  website.url = pageUrl;
  website.name = locale.seo.siteName;
  website.inLanguage = locale.htmlLang;
  application.description = locale.seo.description;

  return html.replace(pattern, `$1${JSON.stringify(schema, null, 2)}$3`);
}

function renderLocale(source, locale, languageKey) {
  let html = source;

  for (const [sourceText, localizedText] of Object.entries(locale.replacements)) {
    if (!html.includes(sourceText)) continue;
    html = html.replaceAll(sourceText, localizedText);
  }

  const pageUrl = `${siteUrl}${locale.path}`;
  html = html.replace(/<html lang="[^"]+">/, `<html lang="${locale.htmlLang}">`);
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${locale.seo.title}</title>`);
  html = replaceMetaContent(html, "name", "description", locale.seo.description);
  html = replaceMetaContent(html, "name", "keywords", locale.seo.keywords);
  html = replaceMetaContent(html, "property", "og:locale", locale.seo.ogLocale);
  html = html.replace(/\s*<meta property="og:locale:alternate" content="[^"]*" \/>/g, "");
  const alternateOgLocales = locale.seo.alternateOgLocales
    .map((alternateLocale) => `\n    <meta property="og:locale:alternate" content="${alternateLocale}" />`)
    .join("");
  html = html.replace("<meta property=\"og:site_name\"", `${alternateOgLocales}\n    <meta property=\"og:site_name\"`);
  html = replaceMetaContent(html, "property", "og:site_name", locale.seo.siteName);
  html = replaceMetaContent(html, "property", "og:title", locale.seo.title);
  html = replaceMetaContent(html, "property", "og:description", locale.seo.description);
  html = replaceMetaContent(html, "property", "og:image:alt", locale.seo.imageAlt);
  html = replaceMetaContent(html, "property", "og:url", pageUrl);
  html = replaceMetaContent(html, "name", "twitter:title", locale.seo.title);
  html = replaceMetaContent(html, "name", "twitter:description", locale.seo.description);
  html = html.replace(/(<link rel="canonical" href=")[^"]*(" \/>)/, `$1${pageUrl}$2`);
  html = html.replace("<meta charset=\"UTF-8\" />", "<meta charset=\"UTF-8\" />\n    <base href=\"/\" />");
  html = html.replace("aria-label=\"Selecionar idioma\"", `aria-label="${locale.language.label}"`);
  html = html.replace("aria-label=\"Idiomas\"", `aria-label="${locale.language.menuLabel}"`);
  html = html.replace(/(<span class="language-picker__current" data-language-current>)[^<]*(<\/span>)/, `$1${locale.language.current}$2`);
  html = html.replace(/ aria-current="page"/g, "");
  html = html.replace(new RegExp(`(<a data-language="${languageKey}"[^>]*)(>)`), "$1 aria-current=\"page\"$2");
  html = html.replace('<a class="brand" href="/"', `<a class="brand" href="${locale.path}"`);
  html = replaceJsonLd(html, locale);

  return html;
}

const source = await readFile(sourcePath, "utf8");
const locales = [
  ["es", "es"],
  ["en", "en"],
];

for (const [localeName, languageKey] of locales) {
  const localePath = path.join(webRoot, "locales", `${localeName}.json`);
  const locale = JSON.parse(await readFile(localePath, "utf8"));
  const outputDirectory = path.join(webRoot, localeName);
  await mkdir(outputDirectory, { recursive: true });
  await writeFile(path.join(outputDirectory, "index.html"), renderLocale(source, locale, languageKey));
}

console.log("Generated localized static pages: /es and /en");
