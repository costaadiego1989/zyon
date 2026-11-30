// Every language is rendered from the same template, including its metadata.
import { buildHomes } from './build-attention-site.mjs';
await buildHomes();
console.log('Generated /, /en and /es from templates/home.html and locale JSON.');
