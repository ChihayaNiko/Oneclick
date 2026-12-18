const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict"),
  path = require("node:path"),
  fs = require("fs");
async function run() {
  const folder = fs.mkdtempSync(
    path.join(require("os").tmpdir(), "oneclick-ui-"),
  );
  const ext = path.join(folder, "extension");
  fs.mkdirSync(ext);
  for (const f of [
    "app.js",
    "orders.js",
    "logic.js",
    "manifest.json",
    "index.html",
    "template.csv",
  ])
    fs.copyFileSync(f, path.join(ext, f));
  const browser = await chromium.launchPersistentContext(
    path.join(folder, "profile"),
    {
      channel: "msedge",
      headless: true,
      args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext],
      ignoreDefaultArgs: ["--disable-extensions"],
    },
  );
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(4000);
    p.on("pageerror", console.error);
    const id = require("crypto")
      .createHash("sha256")
      .update(ext, "utf16le")
      .digest("hex")
      .slice(0, 32)
      .replace(/./g, (h) => String.fromCharCode(97 + parseInt(h, 16)));
    await p.goto("chrome-extension://" + id + "/index.html");
    await p.click("#import");
    await p.setInputFiles("#file", "template.csv");
    await p.click("#commit");
    await p.waitForSelector("article summary");
    await p.click("article summary");
    await p.getByLabel(/每日消耗/).fill("2");
    await p.getByLabel(/新增流水/).selectOption("盘点");
    await p.getByLabel(/数量（基本单位/).fill("8");
    await p.click("article button");
    await p.waitForSelector("article details:not([open])", {
      state: "attached",
    });
    assert.match(await p.innerText("main"), /估余 8瓶/);
    const download = p.waitForEvent("download");
    await p.click("#share");
    const summary = JSON.parse(
      fs.readFileSync(await (await download).path(), "utf8"),
    );
    assert.deepEqual(Object.keys(summary.items[0]).sort(), ["name", "qty"]);
    assert.equal(summary.items[0].qty, 1);
    await p.click("#next");
    assert.equal(
      await p.getAttribute("#items a", "href"),
      "https://item.taobao.com/item.htm?id=123",
    );
    await p.fill("#items input[type=number]", "2");
    await p.check("#items input[type=checkbox]");
    await p.click("#buy");
    await p.waitForSelector("#basket", { state: "hidden" });
    assert.match(await p.innerText("main"), /估余 8瓶 · 在途 48瓶/);
    await p.reload();
    await p.click("article summary");
    await p.getByLabel(/新增流水/).selectOption("收货");
    await p.getByLabel(/数量（基本单位/).fill("48");
    await p.click("article button");
    await p.waitForSelector("article details:not([open])", {
      state: "attached",
    });
    assert.match(await p.innerText("main"), /估余 56瓶 · 在途 0瓶/);
    assert.equal(await p.isChecked("#c0"), false);
    await p.click("#import");
    await p.setInputFiles("#file", "template.csv");
    await p.waitForFunction(() =>
      document.querySelector("#summary").textContent.includes("重复 3"),
    );
    assert.equal(await p.isDisabled("#commit"), true);
    console.log(
      "PASS extension import, count, purchase feedback, persistence, receipt, re-import",
    );
  } finally {
    await browser.close();
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
