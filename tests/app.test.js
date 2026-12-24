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
    const refs = [...html.matchAll(/href="(\.?\/?[^"]+\.png(?:\?[^"]*)?)"/g)].map(m => m[1]);
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    man.icons.forEach(i => refs.push(i.src));
    const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
    [...sw.matchAll(/"(\.\/[^"]+)"/g)].forEach(m => { if (m[1] !== "./") refs.push(m[1]); });
    const missing = refs.filter(r => !fs.existsSync(path.join(ROOT, r.split("?")[0])));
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

  console.log("追加機能");
  const fresh = async () => {
    const p = await ctx.newPage(); await p.goto(base); await p.evaluate(() => localStorage.clear()); await p.reload();
    await p.fill("#f_company", "縁結び株式会社"); await p.fill("#f_name", "テスト"); await p.fill("#f_date", "1993-04-14");
    return p;
  };
  await t("キー無し・未指定なら中立の概算（従来どおり）", async () => {
    const p = await fresh(); await p.click("#btn_rate"); await p.waitForSelector("#btn_again");
    const r = await p.evaluate(() => [state.result.genjitsu_estimate, state.result.genjitsu_score]);
    eq(r, [true, 68]); await p.close();
  });
  await t("手動指定(IT/大企業/600万〜/高い/成長重視)が現実相性に反映される", async () => {
    const p = await fresh();
    await p.click("details.manual summary");
    for (const [k, v] of [["industry", "IT・ソフトウェア"], ["scale", "大企業"], ["salary", "600万〜"], ["itlv", "高い"], ["culture", "成長重視"]])
      await p.selectOption("#m_" + k, v);
    await p.click("#btn_rate"); await p.waitForSelector("#btn_again");
    const r = await p.evaluate(() => ({ e: state.result.genjitsu_estimate, m: state.result.company.manual, i: state.result.company.industry, g: state.result.genjitsu_score }));
    eq([r.e, r.m, r.i], [false, true, "IT・ソフトウェア"]); ok(r.g > 68, "現実相性が上がっていない: " + r.g);
    ok((await p.textContent("body")).includes("前提（手動指定）"), "手動指定の表示がない");
    await p.click("#btn_again");
    eq(await p.evaluate(() => isManualSet()), false, "別の企業へ進んだら手動指定はリセット");
    await p.close();
  });
  await t("共有テキストに企業名・点数が入り、名前・生年月日は入らない", async () => {
    const p = await fresh(); await p.click("#btn_rate"); await p.waitForSelector("#btn_share");
    const txt = await p.evaluate(() => shareText(state.result));
    ok(txt.includes("縁結び株式会社") && /総合 \d+点/.test(txt), txt);
    ok(!txt.includes("テスト") && !txt.includes("1993"), "個人情報が含まれている");
    await p.close();
  });
  await t("共有ボタン：共有APIが無い環境ではクリップボードにコピー", async () => {
    const p = await fresh(); await p.click("#btn_rate"); await p.waitForSelector("#btn_share");
    const r = await p.evaluate(async () => {
      let copied = null; Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async t => { copied = t; } }, configurable: true });
      const b = document.getElementById("btn_share"); await shareResult(b); return [!!copied, b.textContent];
    });
    eq(r, [true, "✓ コピーしました"]); await p.close();
  });
  await t("記録の並べ替え：相性順は総合点の高い順", async () => {
    const p = await ctx.newPage(); await p.goto(base);
    await p.evaluate(() => {
      const mk = (id, c, t) => ({ id, company: c, total: t, uranai: t, genjitsu: t, full: { company: { name: c } } });
      localStorage.setItem("enishi_history", JSON.stringify([mk(3, "C", 70), mk(2, "B", 90), mk(1, "A", 80)]));
      localStorage.removeItem("enishi_histsort");
    });
    await p.reload();
    const names = () => p.$$eval(".hcard", cs => cs.map(c => c.dataset.id));
    eq(await names(), ["3", "2", "1"], "新しい順");
    await p.click('[data-sort="score"]'); eq(await names(), ["2", "1", "3"], "相性順");
    await p.reload(); eq(await names(), ["2", "1", "3"], "並べ替えは保存される");
    await p.evaluate(() => localStorage.clear()); await p.close();
  });

  console.log("レイアウト");
  await t("スマホ幅(375px)で入力欄がカードからはみ出さない", async () => {
    const p = await browser.newPage({ viewport: { width: 375, height: 812 } });
    await p.goto(base); await p.fill("#f_date", "1993-04-14"); await p.fill("#f_time", "06:18");
    const bad = await p.evaluate(() => {
      const out = [];
      document.querySelectorAll(".panel input, .panel select, details.cfg input, details.cfg select").forEach(el => {
        const box = el.closest(".panel,details.cfg").getBoundingClientRect(), r = el.getBoundingClientRect();
        if (r.width && (r.right > box.right - 1 || r.left < box.left + 1)) out.push(el.id || el.type);
      });
      if (document.documentElement.scrollWidth > innerWidth) out.push("横スクロール");
      return out;
    });
    eq(bad, []); await p.close();
  });
  await t("働く人々のイラストが表示され、横スクロールを生まない", async () => {
    const p = await browser.newPage({ viewport: { width: 375, height: 812 } });
    await p.goto(base);
    const r = await p.evaluate(() => [document.querySelectorAll(".crowd .fig").length, document.querySelectorAll(".street .walker").length, document.documentElement.scrollWidth > innerWidth]);
    ok(r[0] >= 5 && r[1] >= 3, "人物が足りない: " + r); eq(r[2], false); await p.close();
  });
  await t("Geminiキー設定時(設定欄が閉じた状態)でも一番上の人物が見える", async () => {
    const p = await browser.newPage({ viewport: { width: 393, height: 852 } }); await p.goto(base);
    eq(await p.evaluate(() => { state.gkey = "dummy"; render(); return [...document.querySelectorAll(".first .fig")].filter(f => f.checkVisibility()).length; }), 5);
    await p.close();
  });
  await t("鑑定後は総合点が画面内に見える", async () => {
    const p = await browser.newPage({ viewport: { width: 393, height: 852 } }); await p.goto(base);
    await p.fill("#f_company", "縁結び"); await p.fill("#f_name", "テ"); await p.fill("#f_date", "1993-04-14");
    await p.click("#btn_rate"); await p.waitForSelector(".gauge .v");
    ok(await p.evaluate(() => { const r = document.querySelector(".gauge .v").getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }), "総合点が画面外");
    await p.close();
  });
  await t("動く人物がレイアウト再計算を起こさず、画面外では停止する", async () => {
    const c = await browser.newContext({ viewport: { width: 393, height: 852 }, serviceWorkers: "block" });
    await c.route(/fonts\./, r => r.abort());
    const p = await c.newPage(); await p.goto(base); await p.waitForTimeout(500);
    const cdp = await c.newCDPSession(p); await cdp.send("Performance.enable");
    const n = async () => (await cdp.send("Performance.getMetrics")).metrics.find(m => m.name === "LayoutCount").value;
    const pos = () => p.evaluate(() => getComputedStyle(document.querySelector(".fig .swing")).transform);
    const a = await n(); await p.waitForTimeout(1000); const used = await n() - a; // 計測中は値を読まない（読むこと自体が再計算を起こすため）
    ok(used <= 3, `レイアウト再計算が多い: 1秒に${used}回`);
    const seen = new Set(); for (let i = 0; i < 4; i++) { seen.add(await pos()); await p.waitForTimeout(130); }
    ok(seen.size > 1, "画面内の人物が動いていない");
    ok(await p.evaluate(() => document.querySelector(".street").classList.contains("paused")), "画面外でも動いている");
    await p.evaluate(() => scrollTo(0, 1e5)); await p.waitForTimeout(400);
    const w = () => p.evaluate(() => document.querySelector(".walker").getBoundingClientRect().left);
    const l = await w(); await p.waitForTimeout(400); ok(l !== await w(), "歩行が動いていない"); await c.close();
  });
  await t("結果画像：1080×1440のPNGが保存され、描く文字に名前・生年月日が無い", async () => {
    const p = await fresh(); await p.click("#btn_rate"); await p.waitForSelector("#btn_image");
    await p.evaluate(() => { window.drawn = []; const f = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (s, ...a) { drawn.push(s); return f.call(this, s, ...a); }; });
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#btn_image")]);
    const buf = fs.readFileSync(await dl.path());
    eq([buf.readUInt32BE(16), buf.readUInt32BE(20)], [1080, 1440]);
    const s = (await p.evaluate(() => drawn)).join("|");
    ok(s.includes("縁結び株式会社"), "社名が無い"); ok(!s.includes("テスト") && !s.includes("1993"), "個人情報が描かれている"); await p.close();
  });
  await t("Service Worker：オフラインで開け、オンラインでは最新の画面を出す", async () => {
    const c = await browser.newContext(); const p = await c.newPage(); await p.goto(base);
    await p.evaluate(() => navigator.serviceWorker.ready); await p.reload();
    await c.route(/index\.html\?new/, r => r.fulfill({ contentType: "text/html; charset=utf-8", body: "<h1>最新版</h1>" }));
    await p.goto(base + "index.html?new=1"); eq(await p.textContent("h1"), "最新版");
    await p.goto(base); await c.setOffline(true); await p.reload(); await p.waitForSelector("#btn_rate"); await c.close();
  });
  await t("引き継ぎ：古いアプリ→空の新しいアプリへ、キー・記録・設定がすべて戻る", async () => {
    const app = async () => { const c = await browser.newContext({ serviceWorkers: "block", viewport: { width: 393, height: 852 } });
      await c.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base.slice(0, -1) });
      await c.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true })); const p = await c.newPage(); await p.goto(base); return p; };
    const dump = p => p.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith("enishi_")).sort().map(k => [k, localStorage.getItem(k)])));
    const old = await app();
    await old.fill("#f_gkey", "TEST-KEY-🔑"); await old.check("#f_savep"); await old.fill("#f_company", "縁結び商事"); await old.fill("#f_name", "テスト"); await old.fill("#f_date", "1993-04-14");
    await old.evaluate(() => { localStorage.setItem("other_app_token", "x"); state.gkey = ""; }); await old.click("#btn_rate"); await old.waitForSelector("#btn_again"); await old.click("#btn_again");
    eq(await old.evaluate(() => { state.gkey = LS_get("enishi_gkey", ""); render(); return document.getElementById("movebar").innerHTML; }), "", "中身のあるアプリには案内を出さない");
    await old.click("details.cfg summary"); await old.click("#mv_copy"); await old.waitForSelector("#toast.on");
    const code = await old.evaluate(() => navigator.clipboard.readText()), before = await dump(old);
    ok(!("other_app_token" in (await old.evaluate(c => Move.parse(c).store, code))), "別アプリのデータが混ざった");
    const neu = await app(); eq(await dump(neu), {}); await neu.evaluate(c => navigator.clipboard.writeText(c), code);
    await Promise.all([neu.waitForEvent("load"), neu.click("#movebar [data-move=paste]")]);
    const after = await dump(neu); eq(after, before); ok(Object.keys(after).length >= 4, "項目が少ない");
    eq(await neu.evaluate(() => [state.gkey, state.history.length, state.name, navigator.clipboard ? 1 : 0]), ["TEST-KEY-🔑", 1, "テスト", 1]);
    eq(await neu.evaluate(() => navigator.clipboard.readText()), "", "クリップボードに残っている");
    eq(await neu.evaluate(() => [Move.apply("ただの文章"), Move.apply("ENISHI-MOVE1:壊れ"), Move.apply(Move.code().replace("ENISHI", "FXNAVI"))]), [0, 0, 0]);
    await old.context().close(); await neu.context().close();
  });
  await t("引き継ぎ：Safari等の普通の画面では案内を出さず、貼り付け失敗時は入力欄が出る", async () => {
    const p = await browser.newPage(); await p.goto(base); eq(await p.innerHTML("#movebar"), "");
    await p.click("#mv_paste"); await p.waitForSelector("#mv_ta", { state: "visible" });
    await p.fill("#mv_ta", await p.evaluate(() => { localStorage.setItem("enishi_gmodel", "gemini-2.5-pro"); const c = Move.code(); localStorage.clear(); return "長押しで貼り付け " + c; }));
    await Promise.all([p.waitForEvent("load"), p.click("#mv_paste")]); eq(await p.evaluate(() => state.gmodel), "gemini-2.5-pro"); await p.close();
  });
  await t("アイコン：参照先がすべて存在し、宣言どおりの大きさ・不透明", async () => {
    const root = require("path").join(__dirname, ".."), rd = f => fs.readFileSync(root + "/" + f.replace("./", "").split("?")[0]);
    const list = JSON.parse(rd("manifest.json")).icons.map(i => [i.src, +i.sizes.split("x")[0]]);
    const html = String(rd("index.html")); list.push([html.match(/apple-touch-icon"[^>]*href="([^"]+)/)[1], 180], [html.match(/rel="icon"[^>]*href="([^"]+)/)[1], 64]);
    const sw = String(rd("sw.js"));
    for (const [src, n] of list) { const b = rd(src); eq([b.readUInt32BE(16), b.readUInt32BE(20), b[25]], [n, n, 2], src); ok(sw.includes('"' + src + '"'), "sw.jsの一覧と不一致: " + src); }
  });
  await t("ページエラーが出ていない", async () => eq(errors, []));

  await browser.close(); server.close();
  console.log(`\n${pass} 件成功 / ${fail} 件失敗`);
  process.exit(fail ? 1 : 0);
})();
