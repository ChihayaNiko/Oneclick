const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  vm = require("node:vm");
const ctx = vm.createContext({ URL, crypto: globalThis.crypto });
for (const file of ["orders.js", "logic.js"])
  vm.runInContext(fs.readFileSync(file, "utf8"), ctx);
const row = { id: "123", orderId: "111", day: 10 },
  pair = [row, { ...row, orderId: "222" }];
test("原型同日合并丢单，新逻辑保留两单，重复读取不增加", () => {
  assert.equal(new Map(pair.map((r) => [r.id + "-" + r.day, r])).size, 1);
  const first = ctx.mergePurchases([], pair, 10);
  assert.equal(first.rows.length, 2);
  assert.equal(ctx.mergePurchases(first.rows, pair, 10).rows.length, 2);
  assert.equal(ctx.forecast(first.rows, 10)[0].cycle, null);
});
test("子单和来源账户隔离", () =>
  assert.equal(
    ctx.mergePurchases(
      [],
      [row, { ...row, lineId: "456" }, { ...row, account: "other" }],
      10,
    ).rows.length,
    3,
  ));
test("保留旧数据，跳过缺号和未来记录", () =>
  assert.equal(
    ctx.mergePurchases([{ id: "legacy" }], [{}, { ...row, day: 11 }], 10).rows
      .length,
    1,
  ));
test("周期中位数忽略未来购买", () =>
  assert.equal(
    ctx.forecast(
      [1, 11, 23, 100].map((day) => ({ ...row, day })),
      24,
    )[0].due,
    10,
  ));
const url = "https://item.taobao.com/item.htm?id=123";
test("补录去除跟踪参数并校验域名和日期", () => {
  assert.equal(
    ctx.manualPurchase(url + "&tracking=abc", "水", "2024-02-29", 30000).url,
    url,
  );
  assert.throws(() => ctx.manualPurchase(url, "水", "2025-02-29", 30000));
  assert.throws(() =>
    ctx.manualPurchase(
      url.replace("taobao", "example"),
      "水",
      "2024-02-29",
      30000,
    ),
  );
});
test("合成订单页识别同日两单，排除已退款订单", () => {
  const links = ["订单号：111", "订单号:222", "订单号:333 退款成功"].map(
    (t) => ({
      href: url,
      innerText: "天然矿泉水",
      parentElement: { innerText: "2026-12-01 " + t },
    }),
  );
  ctx.location = new URL("https://buyertrade.taobao.com/");
  ctx.document = {
    body: { innerText: "已买到的宝贝" },
    querySelectorAll: () => links,
  };
  assert.equal(
    ctx
      .scan()
      .map((r) => r.orderId)
      .join(","),
    "111,222",
  );
});
