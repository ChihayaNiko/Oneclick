const $ = (s) => document.querySelector(s);
const make = (tag, text) => {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
};
const roles = { owner: "管理员", buyer: "采购员", member: "成员" };
const money = (n) => "¥" + (n / 100).toFixed(2);
const cents = (v) => Math.round(Number(v) * 100);
const notify = (m) => ($("#status").textContent = m);
let state, local, batch;
async function api(body) {
  const response = await fetch("/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (response.status === 401) {
    $("main").hidden = true;
    $("#gate").hidden = false;
    state = null;
  }
  if (!response.ok) throw Error(data.error);
  return data;
}
function act(fn) {
  return async (e) => {
    e.preventDefault();
    const btn = e.submitter || e.currentTarget;
    btn.disabled = true;
    notify("");
    try {
      await fn(e);
    } catch (err) {
      notify(err.message);
    } finally {
      btn.disabled = false;
    }
  };
}
const form = (id, fn) =>
  ($(id).onsubmit = act((e) =>
    fn(Object.fromEntries(new FormData(e.target)), e.target),
  ));
function button(parent, text, fn) {
  const n = make("button", text);
  n.onclick = act(fn);
  parent.append(n);
}
async function refresh() {
  state = await api({ action: "state" });
  $("#gate").hidden = true;
  $("main").hidden = false;
  render();
}
async function change(body) {
  const r = await api({
    version: state.version,
    request: crypto.randomUUID(),
    ...body,
  });
  await refresh();
  if (r.replayed) notify("这批商品已处理，没有重复写入。");
}
function render() {
  const { me, members, settings, items, version, total, over, unknown } = state;
  const owner = me.role === "owner",
    person = (id) => members.find((m) => m.id === id)?.nickname || "已退出";
  $("#version").textContent =
    person(me.id) + " · " + roles[me.role] + " · v" + version;
  $("#total").textContent = money(total);
  $("#budget").textContent =
    (over
      ? "⚠ 超出预算 " + money(total - settings.budget)
      : settings.budget
        ? "预算 " + money(settings.budget)
        : "未限制预算") + (unknown ? " · 有未报价商品未计入" : "");
  const day = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  $("#remind").textContent =
    settings.pause >= day
      ? "提醒暂停中"
      : "待认领 " +
        items.filter((i) => !i.claimed && !i.done).length +
        " 项 · " +
        (settings.substitute ? "可提议替代" : "按原规格购买");
  $("#list").replaceChildren();
  for (const item of items) {
    const row = make("article", ""),
      own = item.claimed === me.id;
    row.append(
      make("b", item.name + " × " + item.qty),
      make(
        "p",
        (item.price ? money(item.price * item.qty) : "单价待填") +
          " · " +
          (item.done
            ? "已购"
            : item.claimed
              ? person(item.claimed) + " 已认领"
              : "待认领"),
      ),
    );
    const op = (op, more = {}) =>
      change({ action: "item", id: item.id, op, ...more });
    if (!item.done && (owner || !item.claimed || own)) {
      if (me.role !== "member") {
        button(row, item.claimed ? "释放认领" : "认领", () =>
          op(item.claimed ? "release" : "claim"),
        );
        button(row, "标记已购", () => op("done"));
      }
      if (me.role !== "member" || item.by === me.id)
        button(row, "改量与单价", () => {
          const qty = prompt("件数", item.qty);
          if (!qty) return;
          const price = prompt("单价（元）", item.price / 100);
          if (price !== null)
            return op("edit", { qty: Number(qty), price: cents(price) });
        });
    }
    if (owner || (item.by === me.id && (!item.claimed || own)))
      button(row, "移除", () => confirm("从清单移除该商品？") && op("remove"));
    $("#list").append(row);
  }
  const rules = $("#rules").elements;
  rules.budget.value = settings.budget / 100;
  rules.blocked.value = settings.blocked.join("，");
  rules.substitute.checked = settings.substitute;
  rules.pause.value = settings.pause;
  for (const input of rules) input.disabled = !owner;
  $("#invite").hidden = !owner;
  $("#people").replaceChildren();
  for (const m of members) {
    const line = make("p", m.nickname + " · " + roles[m.role]);
    if (owner && m.id !== me.id)
      button(line, "移除", async () => {
        if (confirm("移除此成员并撤销所有未使用邀请？")) {
          await api({ action: "revoke", id: m.id });
          $("#code").textContent = "";
          await refresh();
        }
      });
    $("#people").append(line);
  }
  $("#delete").textContent = owner ? "删除整个家庭" : "退出家庭并删除账户";
}
form("#join", async (body) => {
  const result = await api({ action: "join", ...body });
  if (result.redirect) location.assign(result.redirect);
  else location.reload();
});
form("#add", async (b, f) => {
  await change({
    action: "add",
    items: [{ name: b.name, qty: Number(b.qty), price: cents(b.price) }],
  });
  f.reset();
});
form("#rules", (b) =>
  change({
    action: "rules",
    settings: {
      budget: cents(b.budget),
      blocked: b.blocked
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean),
      substitute: !!b.substitute,
      pause: b.pause,
    },
  }),
);
form("#invite", async (b) => {
  $("#code").textContent =
    (await api({ action: "invite", role: b.role })).code + " （24 小时内有效）";
});
$("#refresh").onclick = act(refresh);
$("#file").onchange = act(async (e) => {
  $("#send").hidden = true;
  $("#preview").replaceChildren();
  const file = e.target.files[0];
  if (!file || file.size > 65536) throw Error("请选择小于 64 KB 的摘要文件");
  const data = JSON.parse(await file.text());
  if (!data.batch || !Array.isArray(data.items) || data.items.length > 50)
    throw Error("请使用插件导出的 1–50 条商品摘要");
  batch = {
    batch: data.batch,
    items: data.items.map((i) => ({ name: i.name, qty: i.qty, price: 0 })),
  };
  for (const item of batch.items) {
    const label = make("label", ""),
      box = make("input", "");
    box.type = "checkbox";
    label.append(box, document.createTextNode(item.name + " × " + item.qty));
    $("#preview").append(label);
  }
  $("#send").hidden = false;
});
$("#send").onclick = act(async () => {
  const boxes = $("#preview").querySelectorAll("input");
  const items = batch.items.filter((i, index) => boxes[index].checked);
  if (!items.length) throw Error("请先勾选要共享的商品");
  await change({ action: "add", items, request: batch.batch });
  $("#preview").replaceChildren();
  $("#file").value = "";
  $("#send").hidden = true;
});
$("#export").onclick = act(() => {
  const a = make("a", "");
  a.download = "oneclick-home.json";
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
$("#logout").onclick = act(async () => {
  if (!local || confirm("本机模式退出后需管理员重新发放访问权限，继续？")) {
    await api({ action: "logout" });
    location.reload();
  }
});
$("#delete").onclick = act(async () => {
  if (prompt($("#delete").textContent + "，输入“删除”确认") === "删除") {
    await api({ action: "delete", confirm: "删除" });
    location.reload();
  }
});
async function start() {
  local = (await (await fetch("/health")).json()).local;
  $("#mode").textContent = local ? "本机邀请测试" : "家庭协作";
  $("#help").textContent = local
    ? "仅本机测试。邀请码只能使用一次。"
    : "首次加入需邀请码，已有成员可留空并通过身份提供商登录。";
  try {
    await refresh();
  } catch (e) {
    if ($("#gate").hidden) throw e;
  }
  setInterval(async () => {
    if (!state || document.hidden) return;
    try {
      const latest = await api({ action: "state" });
      if (latest.version !== state.version)
        notify("家庭清单有变化，请刷新查看。");
    } catch (e) {
      notify(e.message);
    }
  }, 20000);
}
start().catch((e) => notify(e.message));
