import {defineConfig} from "@playwright/test";
const baseURL="http://127.0.0.1:15173";
export default defineConfig({
 testMatch:/dashboard-(layout|keyboard|session|connection)\.spec\.ts$/,workers:1,timeout:90000,reporter:"list",
 use:{baseURL,launchOptions:{executablePath:process.env.DASHBOARD_EDGE}},
 webServer:{command:"node node_modules/vite/bin/vite.js --config e2e/dashboard.vite.config.ts --host 127.0.0.1 --port 15173 --strictPort",cwd:"..",url:baseURL+"/e2e/dashboard.html",timeout:60000}
});
