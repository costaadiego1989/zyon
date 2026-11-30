// The marketing catalog is an explicit, versioned public snapshot. Never import
// an unrelated checkout's compiled shared-types output into a static release.
import { checkSEO } from './check-seo.mjs';
import { buildHomes } from './build-attention-site.mjs';
if (process.argv.includes('--check')) {
  const result = await checkSEO();
  console.log(`Catalog and structured prices are consistent across ${result.pages} pages.`);
} else {
  await buildHomes();
  console.log('Home catalog synchronized from content/site.json. Run the full build before publication.');
}
