import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const siteUrl = "https://www.zyon-payments.com.br";
const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(currentDirectory, "..");
const projectRoot = path.resolve(webRoot, "..", "..");
const sourcePath = path.join(projectRoot, "attention.html");
const assetsDirectory = path.join(webRoot, "assets");

const executableScript = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const dataScript = /\btype\s*=\s*["']application\/(?:ld\+)?json["']/i;
const dataImagePattern = /data:(image\/(?:png|jpeg|webp|gif|svg\+xml));base64,([A-Za-z0-9+/=]+)/gi;
const imageExtensions = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
};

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
  const webpage = graph.find((entry) => entry["@type"] === "WebPage");
  const application = graph.find((entry) => entry["@type"] === "SoftwareApplication");
  if (!webpage || !application) throw new Error("Missing localized JSON-LD entities");

  const pageUrl = `${siteUrl}${locale.path}`;
  webpage["@id"] = `${pageUrl}#webpage`;
  webpage.url = pageUrl;
  webpage.name = locale.seo.title;
  webpage.inLanguage = locale.htmlLang;
  webpage.about = { "@id": `${pageUrl}#software` };
  application["@id"] = `${pageUrl}#software`;
  application.url = pageUrl;
  application.description = locale.seo.description;

  return html.replace(pattern, `$1${JSON.stringify(schema, null, 2)}$3`);
}

function applyReplacements(html, replacements) {
  return Object.entries(replacements)
    .sort(([left], [right]) => right.length - left.length)
    .reduce((result, [sourceText, localizedText]) => result.replaceAll(sourceText, localizedText), html);
}

function renderLocale(source, locale, languageKey) {
  let html = applyReplacements(source, locale.replacements);
  const pageUrl = `${siteUrl}${locale.path}`;

  html = html.replace(/<html lang="[^"]+">/, `<html lang="${locale.htmlLang}">`);
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${locale.seo.title}</title>`);
  html = replaceMetaContent(html, "name", "description", locale.seo.description);
  html = replaceMetaContent(html, "name", "keywords", locale.seo.keywords);
  html = replaceMetaContent(html, "property", "og:locale", locale.seo.ogLocale);
  html = html.replace(/\s*<meta property="og:locale:alternate" content="[^"]*">/g, "");
  const alternateOgLocales = locale.seo.alternateOgLocales
    .map((alternateLocale) => `\n<meta property="og:locale:alternate" content="${alternateLocale}">`)
    .join("");
  html = html.replace("<meta property=\"og:site_name\"", `${alternateOgLocales}\n<meta property=\"og:site_name\"`);
  html = replaceMetaContent(html, "property", "og:site_name", locale.seo.siteName);
  html = replaceMetaContent(html, "property", "og:title", locale.seo.title);
  html = replaceMetaContent(html, "property", "og:description", locale.seo.description);
  html = replaceMetaContent(html, "property", "og:image:alt", locale.seo.imageAlt);
  html = replaceMetaContent(html, "property", "og:url", pageUrl);
  html = replaceMetaContent(html, "name", "twitter:title", locale.seo.title);
  html = replaceMetaContent(html, "name", "twitter:description", locale.seo.description);
  html = html.replace(/(<link rel="canonical" href=")[^"]*(">)/, `$1${pageUrl}$2`);
  html = html.replace(/(<details class="language-picker">[\s\S]*?<summary aria-label=")[^"]*(")/, `$1${locale.language.label}$2`);
  html = html.replace(/(<nav class="language-options" aria-label=")[^"]*(")/, `$1${locale.language.menuLabel}$2`);
  html = html.replace(/(<span data-language-current>)[^<]*(<\/span>)/, `$1${locale.language.current}$2`);
  html = html.replace(/ aria-current="page"/g, "");
  html = html.replace(new RegExp(`(<a data-language="${languageKey}"[^>]*)(>)`), "$1 aria-current=\"page\"$2");
  html = html.replace('<a class="brand" href="#inicio"', `<a class="brand" href="${locale.path}"`);
  html = replaceJsonLd(html, locale);

  return html;
}

function versionedAsset(pathname, contents) {
  const version = createHash("sha256").update(contents).digest("hex").slice(0, 12);
  return pathname.replace(/\.js$/, `.${version}.js`);
}

function externalizeScripts(html, assetUrls) {
  const headEnd = html.indexOf("</head>");
  if (headEnd === -1) throw new Error("Missing document head");
  const headRuntime = [];
  const bodyRuntime = [];

  let page = html.replace(executableScript, (whole, attributes, contents, offset) => {
    if (dataScript.test(attributes)) return whole;
    if (offset < headEnd) {
      headRuntime.push(contents.trim());
      return '<script data-attention-preferences></script>';
    }
    bodyRuntime.push(contents.trim());
    return "";
  });

  if (headRuntime.length !== 1) throw new Error(`Expected one head runtime script, received ${headRuntime.length}`);
  if (!bodyRuntime.length) throw new Error("Missing attention runtime");
  const preferences = `${headRuntime.join("\n\n")}\n`;
  const runtime = `${bodyRuntime.join("\n\n")}\n`;
  const urls = assetUrls ?? {
    preferences: versionedAsset("/assets/attention-preferences.js", preferences),
    runtime: versionedAsset("/assets/attention-runtime.js", runtime),
  };
  page = page.replace('<script data-attention-preferences></script>', `<script src="${urls.preferences}"></script>`);
  page = page.replace("</body>", `<script src="${urls.runtime}"></script>\n</body>`);
  return {
    page,
    preferences,
    runtime,
    assetUrls: urls,
  };
}

async function getLocale(languageKey) {
  const [existingFile, attentionFile] = await Promise.all([
    readFile(path.join(webRoot, "locales", `${languageKey}.json`), "utf8"),
    readFile(path.join(webRoot, "locales", `attention.${languageKey}.json`), "utf8"),
  ]);
  const existing = JSON.parse(existingFile);
  const attention = JSON.parse(attentionFile);
  return {
    ...existing,
    ...attention,
    replacements: { ...existing.replacements, ...attention.replacements },
  };
}

if (!existsSync(sourcePath)) {
  console.warn(`Skipping cinematic-home rebuild: source is unavailable at ${sourcePath}. Keeping the checked-in generated pages.`);
} else {
let source = await readFile(sourcePath, "utf8");
await mkdir(assetsDirectory, { recursive: true });
// Keep fonts embedded in the standalone HTML; serve them from this same origin
// in production so a blocked Google stylesheet cannot block the motion runtime.
const fontPattern = /data:font\/woff2;base64,([A-Za-z0-9+/=]+)/g;
const fontAssets = new Map();
for (const match of source.matchAll(fontPattern)) {
  const bytes = Buffer.from(match[1], "base64");
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  const filename = `attention-font.${hash}.woff2`;
  fontAssets.set(filename, bytes);
  source = source.replaceAll(match[0], `/assets/${filename}`);
}
await Promise.all([...fontAssets].map(([filename, bytes]) => writeFile(path.join(assetsDirectory, filename), bytes)));

// Social crawlers and low-bandwidth clients should receive the document head
// immediately. Keep the cinematic images as regular cached assets rather than
// embedding more than 2 MB of base64 data in every HTML response.
const imageAssets = new Map();
source = source.replace(dataImagePattern, (whole, mimeType, encoded) => {
  const bytes = Buffer.from(encoded, "base64");
  const extension = imageExtensions[mimeType.toLowerCase()];
  if (!extension) return whole;
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  const filename = `attention-image.${hash}.${extension}`;
  imageAssets.set(filename, bytes);
  return `/assets/${filename}`;
});
await Promise.all([...imageAssets].map(([filename, bytes]) => writeFile(path.join(assetsDirectory, filename), bytes)));
const pt = externalizeScripts(source);
await writeFile(path.join(assetsDirectory, "attention-preferences.js"), pt.preferences);
await writeFile(path.join(assetsDirectory, "attention-runtime.js"), pt.runtime);
// Each HTML release names its exact runtime. Preserve the original paths for
// older documents while new visits cannot receive a cached prior script.
await writeFile(path.join(assetsDirectory, path.basename(pt.assetUrls.preferences)), pt.preferences);
await writeFile(path.join(assetsDirectory, path.basename(pt.assetUrls.runtime)), pt.runtime);
await writeFile(path.join(webRoot, "index.html"), pt.page);

for (const languageKey of ["es", "en"]) {
  const locale = await getLocale(languageKey);
  const localized = renderLocale(source, locale, languageKey);
  const page = externalizeScripts(localized, pt.assetUrls).page;
  const destination = path.join(webRoot, languageKey);
  await mkdir(destination, { recursive: true });
  await writeFile(path.join(destination, "index.html"), page);
}

console.log("Built Zyon cinematic home for /, /es and /en with CSP-safe runtime assets.");
}
