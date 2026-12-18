const $ = (s) => document.querySelector(s),
  el = (tag, text) => {
    const n = document.createElement(tag);
    n.textContent = text;
    return n;
  };
const today = Math.floor((Date.now() + 28800000) / 86400000);
let sample = [
  ["原生木浆无芯卷纸 · 24 卷", 31, 29, 30],
  ["天然矿泉水 · 550ml × 24 瓶", 8, 10, 10],
  ["浓缩洗衣液 · 2kg", 20, 42],
  ["厨房垃圾袋 · 90 只", 12],
].flatMap(([name, ...ages], id) => {
  let day = today;
  return ages.map((age) => ({ id, name, day: (day -= age) }));
});
let real = [],
  demo = true,
  list = [];
const db = globalThis.chrome?.storage?.local;
function selected() {
  return list.filter((g, i) => $("#c" + i).checked);
}
function update() {
  const n = selected().length;
  $("#selected").textContent = "已选 " + n + " 款";
  $("#next").disabled = !n;
  $("#next").textContent = demo ? "确认模拟补货" : "查看购买清单";
}
function render() {
  list = forecast(demo ? sample : real, today);
  $("#mode").textContent = demo
    ? "演示数据 · 不会扣款"
    : "本机记录 · " + real.length + " 条";
  $("#toggle").textContent = demo ? "查看本机记录" : "体验演示";
  $("#count").textContent = list.filter((g) => g.due <= 7).length;
  $("main").replaceChildren();
  if (!list.length)
    $("main").append(el("p", "暂无记录，请在淘宝订单页点击读取。"));
  list.forEach((g, i) => {
    const row = el("article", ""),
      c = el("input", ""),
      d = el("div", "");
    c.type = "checkbox";
    c.id = "c" + i;
    c.checked = g.due <= 7;
    c.onchange = update;
    c.setAttribute("aria-label", g.name);
    const b = el("b", g.name);
    b.title = g.name;
    d.append(
      b,
      el(
        "small",
        "上次购买距今 " +
          g.age +
          " 天" +
          (g.cycle ? " · 约每 " + g.cycle + " 天" : ""),
      ),
      el("br", ""),
      el(
        "em",
        !g.cycle
          ? "仅购买一次，暂不预测"
          : (g.due < 0
              ? "已过预计日期 " + -g.due + " 天"
              : g.due
                ? "预计 " + g.due + " 天后复购"
                : "预计今天复购") + (g.days.size === 2 ? " · 仅一次间隔" : ""),
      ),
    );
    row.append(c, d);
    $("main").append(row);
  });
  update();
}
$("#toggle").onclick = () => {
  demo = !demo;
  $("#msg").textContent = "";
  render();
};
$("#clear").onclick = async () => {
  if (confirm("清空插件保存的全部订单记录？")) {
    await db?.remove("rows");
    real = [];
    demo = false;
    $("#msg").textContent = "";
    render();
  }
};
$("#read").onclick = async () => {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scan,
    });
    if (!result?.length) throw Error();
    const { rows, skipped } = mergePurchases(real, result, today);
    await db.set({ rows });
    $("#msg").textContent =
      "新增 " +
      (rows.length - real.length) +
      " 条，跳过日期异常的候选 " +
      skipped +
      " 条，请核对。";
    real = rows;
    demo = false;
    render();
  } catch {
    $("#msg").textContent =
      "未读取到带订单号的订单，可手动补录。请在插件中打开此功能，并确认当前为已加载的淘宝订单页。页面布局可能尚未适配。";
  }
};
$("#next").onclick = () => {
  $("#title").textContent = demo ? "确认模拟订单" : "淘宝／天猫购买清单";
  $("#items").replaceChildren();
  for (const g of selected()) {
    const a = el(demo ? "p" : "a", g.name + (demo ? " × 1" : " ↗"));
    if (!demo) {
      a.href = g.url;
      a.target = "_blank";
      a.rel = "noopener";
      a.style.display = "block";
    }
    $("#items").append(a);
  }
  $("#note").textContent = demo
    ? "演示按每款一件计算，不会提交真实订单。"
    : "点击商品前往原链接，核对规格、价格、数量和地址后在平台提交订单。";
  $("#buy").hidden = !demo;
  $("dialog").showModal();
};
$("#close").onclick = () => $("dialog").close();
$("#buy").onclick = () => {
  sample.push(...selected().map(({ id, name }) => ({ id, name, day: today })));
  $("dialog").close();
  render();
  $("#msg").textContent = "模拟补货完成，已更新预测。未产生真实订单。";
};
$("#manual").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const values = new FormData(form);
  try {
    const purchase = manualPurchase(
      values.get("link"),
      values.get("name"),
      values.get("date"),
      today,
    );
    const rows = [...real, purchase];
    await db?.set({ rows });
    real = rows;
    demo = false;
    form.reset();
    render();
    $("#msg").textContent = db
      ? "已补录一条购买记录。"
      : "网页预览仅本次有效，请在扩展内保存。";
  } catch (error) {
    $("#msg").textContent = error.message;
  }
};
if (db)
  db.get("rows").then(({ rows }) => {
    real = rows || [];
    demo = !real.length;
    render();
  });
else render();
