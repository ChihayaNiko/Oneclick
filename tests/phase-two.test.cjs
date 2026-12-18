const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm");
const lib = vm.createContext({ URL, crypto: globalThis.crypto });
for (const f of ["orders.js", "logic.js"])
  vm.runInContext(fs.readFileSync(f, "utf8"), lib);
const [header, first] = fs
  .readFileSync("template.csv", "utf8")
  .trim()
  .split(/\r?\n/);
function load(lines, saved = []) {
  const data = lib.readCSV([header, ...lines].join("\r\n"));
  return lib.previewCSV(data, lib.autoMap(data.headers), saved, 30000);
}
test("UTF-8 BOM, quoted commas, escaped quotes and multiline", () => {
  const data = lib.readCSV('\uFEFF名称,数量\n"水,""整箱""\n装",2\n水,3');
  assert.equal(data.records[0].values[0], '水,"整箱"\n装');
  assert.equal(data.records[1].line, 4);
  assert.throws(() => lib.readCSV('id\n"1'));
});
test("custom mapping, leading zeros, invalid row numbers", () => {
  const data = lib.readCSV(header.replace("name", "标题") + "\n" + first);
  const map = lib.autoMap(data.headers);
  map.name = 4;
  assert.equal(lib.previewCSV(data, map, [], 30000).rows[0].orderId, "0001");
  const result = load([
    first,
    first.replace(",01,", ",,"),
    first.replace("https", "http"),
    first.replace("completed", "???"),
  ]);
  assert.equal(result.errors.length, 3);
  assert.match(result.errors[0], /第 3 行/);
});
test("same day two orders, two accounts, repeat import", () => {
  const lines = [
    first,
    first.replace("0001", "0002"),
    first.replace("demo", "other"),
  ];
  const a = load(lines);
  assert.equal(a.rows.length, 3);
  assert.equal(load(lines, a.rows).duplicates, 3);
  assert.equal(lib.forecast(a.rows, 30000)[0].days.size, 1);
});
test("pending to completed to refunded is monotone", () => {
  const pending = load([first.replace("completed", "pending")]);
  assert.equal(lib.forecast(pending.rows, 30000).length, 0);
  const bought = load([first], pending.rows);
  const refund = load([first.replace("completed", "退款成功")], bought.rows);
  assert.equal(lib.forecast(bought.rows, 30000).length, 1);
  assert.equal(lib.forecast(refund.rows, 30000).length, 0);
  assert.equal(load([first], refund.rows).errors.length, 1);
});
test("sku separation and conservative pack detection", () => {
  assert.notEqual(
    lib.productKey({ id: "1", sku: "A" }),
    lib.productKey({ id: "1", sku: "B" }),
  );
  for (const title of ["卷纸12卷", "抽纸12包", "矿泉水550ml×12瓶"])
    assert.equal(lib.inferSpec(title).pack, 12);
  for (const title of [
    "卷纸12卷赠2卷",
    "抽纸12包×3",
    "矿泉水多种规格",
    "饮用水12-24瓶",
  ])
    assert.equal(lib.inferSpec(title), undefined);
});
const entry = (day, kind, qty) => ({ day, kind, qty });
test("purchase is not stock, partial receipt, cancellation and return", () => {
  const events = [entry(1, "盘点", 8), entry(2, "已买", 48)];
  assert.equal(lib.stock({ events }, 2).current, 8);
  events.push(
    entry(3, "收货", 24),
    entry(4, "取消在途", 24),
    entry(5, "退货", 3),
  );
  assert.equal(lib.stock({ events }, 5).current, 29);
  assert.equal(lib.stock({ events }, 5).transit, 0);
  assert.throws(() =>
    lib.stock({ events: [...events, entry(6, "收货", 1)] }, 6),
  );
  assert.throws(() =>
    lib.stock({ events: [...events, entry(3, "盘点", 1)] }, 6),
  );
});
test("two counts estimate net use, stockout cannot eat a later delivery", () => {
  const events = [
    entry(1, "盘点", 12),
    entry(2, "线下补入", 6),
    entry(3, "退货", 2),
    entry(5, "盘点", 8),
  ];
  assert.equal(lib.stock({ events }, 5).rate, 2);
  events.push(entry(20, "线下补入", 10));
  assert.equal(lib.stock({ events }, 21).current, 8);
});
test("coverage, transit, confidence and receipt reset", () => {
  const book = { rate: 2, events: [entry(10, "盘点", 8)] };
  const advise = (pending) => lib.recommend(book, 10, null, 0, 1, 24, pending);
  assert.equal(advise(0).due, 0);
  assert.equal(advise(0).quantity, 1);
  assert.equal(advise(24).quantity, 0);
  assert.equal(
    lib.recommend({ events: [] }, 10, 3, 10, 2, 1, 0).checked,
    false,
  );
  assert.equal(
    lib.recommend({ events: [entry(10, "线下补入", 24)] }, 10, 12, 25, 3, 24, 0)
      .due,
    12,
  );
});
