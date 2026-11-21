// 企業縁占の自動テスト（Playwright・ネット不要）。実行: node tests/app.test.js
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.resolve(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png" };

function serve() {
  return new Promise(res => {
    const s = http.createServer((req, rsp) => {
      const p = path.join(ROOT, decodeURIComponent(req.url.split("?")[0]).replace(/\/$/, "/index.html"));
      if (!p.startsWith(ROOT) || !fs.existsSync(p)) { rsp.writeHead(404); return rsp.end(); }
      rsp.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream" });
      fs.createReadStream(p).pipe(rsp);
    }).listen(0, () => res(s));
  });
}

let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log("  ✓", name); }
  catch (e) { fail++; console.log("  ✗", name, "\n     ", e.message); }
}
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || ""} 期待=${JSON.stringify(b)} 実際=${JSON.stringify(a)}`); }
function ok(v, msg) { if (!v) throw new Error(msg || "falseでした"); }

(async () => {
  const server = await serve();
  const base = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto(base);

  console.log("資産・PWA");
  await t("index/manifest/sw が参照するローカル画像がすべて存在する", async () => {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const refs = [...html.matchAll(/href="(\.?\/?[^"]+\.png)"/g)].map(m => m[1]);
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    man.icons.forEach(i => refs.push(i.src));
    const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
    [...sw.matchAll(/"(\.\/[^"]+)"/g)].forEach(m => { if (m[1] !== "./") refs.push(m[1]); });
    const missing = refs.filter(r => !fs.existsSync(path.join(ROOT, r)));
    eq(missing, [], "存在しない参照");
  });
  await t("Service Worker がインストールまで成功する", async () => {
    const st = await page.evaluate(async () => {
      const to = new Promise(r => setTimeout(() => r(null), 4000));
      const reg = await Promise.race([navigator.serviceWorker.ready, to]); return !!(reg && reg.active);
    });
    ok(st, "SWが有効になりませんでした");
  });

  console.log("暦の計算");
  await t("立春前(2/1)生まれは前年扱い：1993-02-01 → 八白土星・申", async () => {
    const r = await page.evaluate(() => { const y = luckYear(1993, 2, 1); return [STAR_NAME[nineStar(y)], ANIMALS[zodiac(y)]]; });
    eq(r, ["八白土星", "申猿"]);
  });
  await t("立春後(4/14)は当年：1993-04-14 → 七赤金星・酉", async () => {
    const r = await page.evaluate(() => { const y = luckYear(1993, 4, 14); return [STAR_NAME[nineStar(y)], ANIMALS[zodiac(y)]]; });
    eq(r, ["七赤金星", "酉鶏"]);
  });
  await t("立春の日付：2021/2025=3日・1993/2024=4日", async () => {
    const r = await page.evaluate(() => [2021, 2025, 1993, 2024].map(risshun));
    eq(r, [3, 3, 4, 4]);
  });
  await t("日干：2000-01-01=戊(土)・1970-01-01=辛(金)・1900-01-01=甲(木)", async () => {
    const r = await page.evaluate(() => [dayStem(2000, 1, 1), dayStem(1970, 1, 1), dayStem(1900, 1, 1)]);
    eq(r, ["戊", "辛", "甲"]);
  });

  console.log("鑑定の流れ");
  await t("壊れた履歴データがあっても画面が表示される", async () => {
    const p2 = await ctx.newPage(); const errs = []; p2.on("pageerror", e => errs.push(e.message));
    await p2.goto(base); await p2.evaluate(() => localStorage.setItem("enishi_history", "{壊れ"));
    await p2.reload(); await p2.waitForSelector("#btn_rate");
    eq(errs, []); await p2.evaluate(() => localStorage.clear()); await p2.close();
  });
  await t("前の企業のAI属性が次の企業(オフライン)に持ち越されない", async () => {
    const r = await page.evaluate(async () => {
      state.gkey = ""; state.industry = "IT・ソフトウェア"; state.scale = "大企業"; state.culture = "成長重視"; state.itlv = "高い";
      state.company = "テスト商事"; state.name = "テスト"; state.date = "1993-04-14";
      rate(); await new Promise(r => setTimeout(r, 50));
      return [state.result.company.industry, state.result.company.scale];
    });
    eq(r, ["その他", "中堅"]);
  });
  await t("出典リンクは http(s) のみ（javascript: を除外）", async () => {
    const r = await page.evaluate(() => [safeUrl("javascript:alert(1)"), safeUrl("https://example.com/a")]);
    eq(r, ["", "https://example.com/a"]);
  });
  await t("ページエラーが出ていない", async () => eq(errors, []));

  await browser.close(); server.close();
  console.log(`\n${pass} 件成功 / ${fail} 件失敗`);
  process.exit(fail ? 1 : 0);
})();
