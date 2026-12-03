// Usage: node shots.mjs <labDir> <outDir>. Captures the running page over HTTP in light and dark at 260, 375, and 1280px.
import fs from "node:fs"; import path from "node:path"; import { createStaticServer, listenLoopback } from "./static-server.mjs";
if (process.platform === "darwin") {
  console.error("Chromium browser checks run in hosted CI, not on the Mac.");
  process.exit(1);
}
const { chromium } = await import("playwright");
const [labDir, outDir] = process.argv.slice(2);
const server = createStaticServer(labDir); await listenLoopback(server);
fs.mkdirSync(outDir, { recursive: true });
const b = await chromium.launch();
for (const scheme of ["light", "dark"]) for (const w of [260, 375, 1280]) {
  const ctx = await b.newContext({ bypassCSP: true, viewport: { width: w, height: w < 500 ? 780 : 860 }, colorScheme: scheme, deviceScaleFactor: w < 500 ? 2 : 1 });
  const p = await ctx.newPage();
  await p.goto(`http://127.0.0.1:${server.address().port}/index.html`); await p.waitForSelector(".opt-card");
  await p.locator(".opt-card .choose-label").nth(1).click();   // a real chosen state
  await p.waitForTimeout(3500);                                 // let toast clear
  await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(100);
  await p.screenshot({ path: path.join(outDir, `${scheme}-${w}-top.png`) });
  await p.locator("#section-title").scrollIntoViewIfNeeded(); await p.evaluate(() => window.scrollBy(0, -12));
  await p.screenshot({ path: path.join(outDir, `${scheme}-${w}-cards.png`) });
  await ctx.close();
}
await b.close(); server.close(); console.log("ok");
