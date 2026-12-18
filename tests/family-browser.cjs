const { chromium } = require("playwright-core"),
  { execFileSync } = require("node:child_process"),
  assert = require("node:assert/strict");
const base = "http://127.0.0.1:4317";
async function run() {
  assert.equal((await (await fetch(base + "/health")).json()).local, true);
  const code = execFileSync(process.execPath, ["server/admin.mts", "invite"], {
    encoding: "utf8",
  }).trim();
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    async function enter(name, key) {
      const p = await browser.newPage({
        viewport: { width: 375, height: 812 },
      });
      p.setDefaultTimeout(3500);
      p.on("pageerror", console.error);
      await p.goto(base);
      await p.fill("#join [name=name]", name);
      await p.fill("[name=code]", key);
      await p.click("#join button");
      await p.waitForSelector("main");
      return p;
    }
    const a = await enter("A", code);
    await a.getByText("家庭成员与邀请").click();
    await a.selectOption("select", "buyer");
    await a.click("#invite button");
    await a.waitForFunction(
      () => document.querySelector("#code").innerText.length > 10,
    );
    const b = await enter("B", (await a.innerText("#code")).split(" ")[0]);
    await a.getByText("从常备插件导入").click();
    await a.setInputFiles("#file", {
      name: "summary.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          batch: crypto.randomUUID(),
          items: [
            { name: "卷纸", qty: 2 },
            { name: "私人物品", qty: 1 },
          ],
        }),
      ),
    });
    await a.locator("#preview input").first().check();
    await a.click("#send");
    await a.waitForSelector("article");
    await b.fill("#add [name=name]", "矿泉水");
    await b.click("#add button");
    await b.waitForSelector("#status:not(:empty)");
    assert.match(await b.innerText("#status"), /刷新/);
    await b.click("#refresh");
    await b.waitForSelector("article");
    assert.doesNotMatch(await b.innerText("#list"), /私人物品/);
    await b.getByRole("button", { name: "认领", exact: true }).click();
    await b.getByText(/B 已认领/).waitFor();
    await a.click("#refresh");
    await a.getByText(/B 已认领/).waitFor();
    assert.equal(
      await a.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await a.getByText("隐私与账户").click();
    a.once("dialog", (d) => d.accept("删除"));
    await a.click("#delete");
    await a.waitForSelector("#gate");
    await b.click("#refresh");
    await b.waitForSelector("#gate");
    console.log(
      "PASS mobile invite, selective share, conflict, claim, family deletion",
    );
  } finally {
    await browser.close();
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
