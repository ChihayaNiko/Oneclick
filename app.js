const $ = (s) => document.querySelector(s),
  el = (tag, text) => {
    const n = document.createElement(tag);
    n.textContent = text;
    return n;
  };
const chinaDay = () => Math.floor((Date.now() + 28800000) / 86400000);
const today = chinaDay();
window.addEventListener("focus", () => {
  if (chinaDay() !== today) location.reload();
});
let sample = [
  ["原生木浆无芯卷纸 · 24 卷", 31, 29, 30],
  ["天然矿泉水 · 550ml × 24 瓶", 8, 10, 10],
  ["浓缩洗衣液 · 2kg", 20, 42],
  ["厨房垃圾袋 · 90 只", 12],
].flatMap(([name, ...ages], id) => {
  let day = today;
  return ages.map((age) => ({ id, name, day: (day -= age) }));
});
const db = globalThis.chrome?.storage?.local;
let revision = 0;
let real = [],
  ledgers = {},
  demoBooks = {},
  demo = true,
  list = [];
const show = (s) => {
  $("#msg").textContent = s;
};
const iso = (day) => new Date(day * 86400000).toISOString().slice(0, 10);
function selected() {
  return list.filter((g, i) => $("#c" + i).checked);
}
function update() {
  const n = selected().length;
  $("#selected").textContent = "已选 " + n + " 款";
  $("#next").disabled = !n;
  $("#next").textContent = demo ? "模拟补货" : "查看购买清单";
}
async function save(rows, books, message) {
  if (db) {
    const expected = revision;
    await navigator.locks.request("oneclick-stock", async () => {
      const state = await db.get("revision");
      if ((state.revision || 0) !== expected)
        throw Error("其他窗口已修改记录，请重新打开本页");
      await db.set({ rows, ledgers: books, revision: expected + 1 });
      revision = expected + 1;
    });
  }
  real = rows;
  ledgers = books;
  demo = false;
  render();
  show(message + (db ? "" : " · 网页预览，刷新后清空"));
}
async function saveBooks(books, message) {
  if (demo) {
    demoBooks = books;
    render();
    show("演示 · " + message);
  } else await save(real, books, message);
}
function field(parent, label, type, value, min = 1) {
  const l = el("label", label),
    n = el("input", "");
  n.type = type;
  n.value = value;
  if (type === "number") n.min = min;
  l.append(n);
  parent.append(l);
  return n;
}
function choose(parent, title, options, value) {
  const label = el("label", title),
    s = el("select", "");
  for (const v of options) s.add(new Option(v, v));
  s.value = value;
  label.append(s);
  parent.append(label);
  return s;
}
function inventory(g) {
  const panel = el("details", ""),
    book = g.book;
  panel.append(el("summary", g.spec ? "库存与流水" : "待确认 · 设置每件规格"));
  const form = el("form", ""),
    unit = choose(
      form,
      "基本单位",
      ["瓶", "卷", "包", "件", "只", "袋"],
      g.spec?.unit || "件",
    );
  const pack = field(
    form,
    "每件包含的基本单位数",
    "number",
    g.spec?.pack || "",
  );
  pack.required = true;
  pack.max = 10000;
  unit.disabled = pack.disabled = book.events.length > 0;
  const rate = field(
    form,
    "每日消耗量（基本单位，留空按两次盘点估算）",
    "number",
    book.rate || "",
    0,
  );
  rate.step = "0.01";
  const kind = choose(
    form,
    "新增流水",
    ["只保存设置", "盘点", "线下补入", "退货", "已买", "收货", "取消在途"],
    "只保存设置",
  );
  const qty = field(
    form,
    "数量（基本单位，盘点填写实际剩余）",
    "number",
    "",
    0,
  );
  const date = field(form, "发生日期", "date", iso(today));
  date.max = iso(today);
  date.required = true;
  const err = el("em", "");
  form.append(el("button", "保存"), err);
  panel.append(
    form,
    el(
      "p",
      "首次请先盘点。登记已买后，实际到货时记收货。CSV 待收货订单通过重新导入更新，收到后请盘点。",
    ),
  );
  for (const e of book.events.slice().reverse())
    panel.append(
      el("p", iso(e.day) + " · " + e.kind + " " + e.qty + g.spec.unit),
    );
  if (book.events.length) {
    const undo = el("button", "撤销最后一条流水");
    undo.onclick = async () => {
      try {
        await saveBooks(
          {
            ...(demo ? demoBooks : ledgers),
            [g.key]: { ...book, events: book.events.slice(0, -1) },
          },
          "已撤销",
        );
      } catch (e) {
        err.textContent = e.message;
      }
    };
    panel.append(undo);
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const next = {
        spec: { unit: unit.value, pack: +pack.value },
        rate: +rate.value,
        events: [...book.events],
      };
      if (kind.value !== "只保存设置") {
        if (!qty.value) throw Error("请输入数量");
        next.events.push({
          kind: kind.value,
          day: purchaseDay(date.value),
          qty: +qty.value,
        });
      }
      stock(next, today);
      await saveBooks(
        { ...(demo ? demoBooks : ledgers), [g.key]: next },
        "已保存 " + g.name,
      );
    } catch (error) {
      err.textContent = error.message;
    }
  };
  return panel;
}
function render() {
  const rows = demo ? sample : real,
    books = demo ? demoBooks : ledgers;
  const pending = new Map();
  for (const r of rows)
    if (r.status === "pending")
      pending.set(
        productKey(r),
        (pending.get(productKey(r)) || 0) + r.quantity,
      );
  const groups = forecast(rows, today);
  const byKey = new Map(groups.map((g) => [g.key, g]));
  for (const r of rows) {
    const key = productKey(r);
    if (r.status !== "pending" && !books[key]) continue;
    if (!byKey.has(key)) {
      const group = {
        ...r,
        key,
        days: new Set(),
        names: new Set(),
        cycle: null,
        age: 0,
      };
      groups.push(group);
      byKey.set(key, group);
    }
    if (r.status === "pending") byKey.get(key).names.add(r.name);
  }
  list = groups
    .map((g) => {
      const book = books[g.key] || { events: [] };
      const spec =
        book.spec || (g.names.size === 1 ? inferSpec(g.name) : undefined);
      const advice = recommend(
        book,
        today,
        g.cycle,
        g.age,
        g.days.size,
        spec?.pack || 1,
        (pending.get(g.key) || 0) * (spec?.pack || 1),
      );
      return { ...g, ...advice, spec, book };
    })
    .sort((a, b) => a.due - b.due);
  $("#mode").textContent = demo
    ? "演示数据 · 不会扣款"
    : "本机记录 · " + real.length + " 条";
  $("#toggle").textContent = demo ? "查看本机记录" : "体验演示";
  $("#count").textContent = list.filter(
    (g) => g.spec && g.due <= 7 && g.quantity,
  ).length;
  $("main").replaceChildren();
  if (!list.length)
    $("main").append(el("p", "暂无可用记录，试试导入 CSV 或手动补录。"));
  list.forEach((g, i) => {
    const row = el("article", ""),
      c = el("input", ""),
      d = el("div", "");
    c.type = "checkbox";
    c.id = "c" + i;
    c.checked = !!g.spec && g.checked;
    c.onchange = update;
    c.disabled = !g.spec;
    c.setAttribute("aria-label", g.name);
    const b = el("b", g.name);
    b.title = g.name;
    const unit = g.spec?.unit || "件";
    d.append(
      b,
      el(
        "small",
        (g.sku ? "规格 " + g.sku + " · " : "") +
          (g.spec ? "每件 " + g.spec.pack + unit : "规格待确认") +
          " · " +
          (g.known ? "估余 " : "账面 ") +
          Number(g.current.toFixed(2)) +
          unit +
          " · 在途 " +
          g.transit +
          unit,
      ),
    );
    const reason = g.useRate
      ? "日耗 " +
        Number(g.rate.toFixed(2)) +
        unit +
        " · 预计可用 " +
        Math.floor(g.current / g.rate) +
        " 天（不含在途）"
      : g.cycle
        ? "距购买或补入 " + g.age + " 天 · 周期 " + g.cycle + " 天"
        : "购买记录不足，请盘点并设置日耗";
    const advice = !g.spec
      ? "请核对规格"
      : !Number.isFinite(g.due)
        ? g.transit
          ? "等待到货"
          : "暂不预测"
        : (g.due <= 0 ? "建议今天补货" : g.due + " 天后补货") +
          (g.quantity && g.due <= 7 ? " · " + g.quantity + " 件" : "");
    d.append(
      el("p", reason),
      el("em", advice + " · " + (g.spec ? g.confidence : "低") + "置信度"),
      inventory(g),
    );
    row.append(c, d);
    $("main").append(row);
  });
  update();
}
$("#toggle").onclick = () => {
  demo = !demo;
  show("");
  render();
};
$("#clear").onclick = async () => {
  if (confirm("清空本机订单与库存流水？")) await save([], {}, "已清空");
};
$("#next").onclick = () => {
  $("#title").textContent = demo ? "模拟采购" : "购买清单";
  $("#items").replaceChildren();
  for (const g of selected()) {
    const a = el(demo ? "b" : "a", g.name + (demo ? "" : " ↗"));
    if (!demo) {
      a.href = g.url;
      a.target = "_blank";
      a.rel = "noopener";
    }
    const line = el("div", "");
    const include = el("input", "");
    include.type = "checkbox";
    include.checked = demo;
    line.append(a);
    const q = field(
      line,
      "件数（每件 " + g.spec.pack + g.spec.unit + "）",
      "number",
      g.quantity || 1,
    );
    const label = el("label", "");
    label.append(include, demo ? " 模拟已买" : " 我已在平台购买此商品");
    line.append(label);
    $("#items").append(line);
    g.entry = { include, q };
  }
  $("#note").textContent = demo
    ? "仅改变演示库存。"
    : "先在平台核对下单，再勾选实际已买商品。登记只增加在途，不提交订单。";
  $("#buy").textContent = demo ? "模拟已买" : "登记已买";
  $("#basket").showModal();
};
$("#close").onclick = () => $("#basket").close();
$("#buy").onclick = async () => {
  const books = { ...(demo ? demoBooks : ledgers) };
  try {
    const bought = selected().filter((g) => g.entry.include.checked);
    if (!bought.length) throw Error("请勾选已买商品");
    for (const g of bought) {
      const n = +g.entry.q.value;
      if (!Number.isInteger(n) || n < 1) throw Error("件数应为正整数");
      const book = {
        ...g.book,
        spec: g.spec,
        events: [
          ...g.book.events,
          { day: today, kind: "已买", qty: n * g.spec.pack },
        ],
      };
      stock(book, today);
      books[g.key] = book;
    }
    await saveBooks(books, "已登记在途，到货后请在库存中记录收货。");
    $("#basket").close();
  } catch (e) {
    $("#note").textContent = e.message;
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
    const before = real.length;
    const { rows, skipped } = mergePurchases(real, result, today);
    await save(rows, ledgers, "");
    $("#msg").textContent =
      "新增 " +
      (rows.length - before) +
      " 条，跳过日期异常的候选 " +
      skipped +
      " 条，请核对。";
  } catch {
    $("#msg").textContent =
      "未读取到带订单号的订单，可手动补录。请在插件中打开此功能，并确认当前为已加载的淘宝订单页。页面布局可能尚未适配。";
  }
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
    await save(rows, ledgers, "");
    form.reset();
    $("#msg").textContent = db
      ? "已补录一条购买记录。"
      : "网页预览仅本次有效，请在扩展内保存。";
  } catch (error) {
    $("#msg").textContent = error.message;
  }
};
let data, preview;
$("#import").onclick = () => {
  $("#file").value = "";
  $("#summary").textContent = "";
  $("#mapping").replaceChildren();
  $("#review").replaceChildren();
  $("#commit").disabled = true;
  $("#csv").showModal();
};
$("#cancel").onclick = () => $("#csv").close();
function refreshCSV() {
  $("#commit").disabled = true;
  $("#review").replaceChildren();
  try {
    const mapping = Object.fromEntries(
      Object.keys(columns).map((k) => [k, +$("#map-" + k).value]),
    );
    preview = previewCSV(data, mapping, real, today);
    const { changes, errors, duplicates } = preview;
    $("#summary").textContent =
      "新增或更新 " +
      changes.length +
      " · 重复 " +
      duplicates +
      " · 待核对 " +
      errors.length +
      "（跳过）";
    for (const line of [...errors, ...changes].slice(0, 200))
      $("#review").append(el("p", line));
    if (changes.length + errors.length > 200)
      $("#review").append(el("p", "仅预览前 200 条，确认后导入全部有效行"));
    $("#commit").disabled = !changes.length;
  } catch (e) {
    $("#summary").textContent = e.message;
  }
}
$("#file").onchange = async (e) => {
  const file = e.target.files[0];
  $("#mapping").replaceChildren();
  $("#review").replaceChildren();
  $("#commit").disabled = true;
  if (!file) return;
  try {
    if (file.size > 2 * 1024 * 1024) throw Error("单文件最大 2 MB");
    data = readCSV(
      new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      ),
    );
    const mapping = autoMap(data.headers);
    for (const [k, title] of Object.entries(columns)) {
      const label = el("label", title),
        s = el("select", "");
      s.id = "map-" + k;
      s.add(new Option("未映射", "-1"));
      data.headers.forEach((h, i) => s.add(new Option(h, i)));
      s.value = mapping[k];
      s.onchange = refreshCSV;
      label.append(s);
      $("#mapping").append(label);
    }
    refreshCSV();
  } catch (error) {
    $("#summary").textContent = error.message;
  }
};
$("#commit").onclick = async () => {
  try {
    await save(
      preview.rows,
      ledgers,
      "已处理 " +
        preview.changes.length +
        " 条，跳过 " +
        preview.errors.length +
        " 条待核对记录。",
    );
    $("#csv").close();
  } catch (error) {
    $("#summary").textContent = error.message;
  }
};
if (db)
  db.get(["rows", "ledgers", "revision"]).then((state) => {
    revision = state.revision || 0;
    real = state.rows || [];
    ledgers = state.ledgers || {};
    demo = !real.length;
    render();
  });
else render();

$("#share").onclick = () => {
  const items = selected().map((g) => ({
    name: (g.name + (g.sku ? " · " + g.sku : "")).slice(0, 160),
    qty: g.quantity || 1,
  }));
  if (!items.length || items.length > 50) return show("请勾选 1–50 件商品");
  const a = el("a", "");
  a.download = "oneclick-share.json";
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify({ batch: crypto.randomUUID(), items })], {
      type: "application/json",
    }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  show("已导出商品名称、规格和建议件数。请在家庭清单中核对后共享。");
};
