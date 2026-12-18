function forecast(rows, today) {
  const groups = new Map();
  for (const r of rows) {
    if (r.day > today || (r.status && r.status !== "completed")) continue;
    const key = productKey(r);
    if (!groups.has(key))
      groups.set(key, { ...r, key, days: new Set(), names: new Set() });
    groups.get(key).names.add(r.name);
    if (r.day <= today) groups.get(key).days.add(r.day);
  }
  return [...groups.values()]
    .map((g) => {
      const dates = [...g.days].sort((a, b) => a - b),
        last = dates.at(-1);
      const gaps = dates
        .slice(1)
        .map((d, i) => d - dates[i])
        .slice(-5)
        .sort((a, b) => a - b);
      const i = gaps.length >> 1,
        cycle = gaps.length
          ? Math.round((gaps[i] + gaps[(gaps.length - 1) >> 1]) / 2)
          : null;
      return {
        ...g,
        age: today - last,
        cycle,
        due: cycle ? last + cycle - today : Infinity,
      };
    })
    .sort((a, b) => a.due - b.due);
}
function scan() {
  if (
    !/(^|\.)(taobao|tmall)\.com$/.test(location.hostname) ||
    !/(已买到|我的订单|全部订单|订单号)/.test(document.body.innerText)
  )
    return [];
  const out = [];
  for (const a of document.querySelectorAll("a[href]")) {
    const u = new URL(a.href, location.href),
      id = u.searchParams.get("id");
    if (
      !/^(item\.taobao|detail\.tmall)\.com$/.test(u.hostname) ||
      !/^\d+$/.test(id)
    )
      continue;
    const name = a.innerText.trim() || a.querySelector("img")?.alt?.trim();
    if (!name || name.length < 4) continue;
    for (
      let el = a.parentElement;
      el && el !== document.body;
      el = el.parentElement
    ) {
      const t = el.innerText || "";
      if (t.length > 2400 || (t.match(/订单号/g) || []).length > 1) break;
      const orderId = t.match(/订单号\s*[:：]?\s*(\d+)/)?.[1];
      const d = t.match(/(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})/);
      if (!d || !orderId) continue;
      const day = Date.UTC(+d[1], d[2] - 1, +d[3]) / 86400000;
      const date = new Date(day * 86400000);
      if (date.getUTCMonth() !== +d[2] - 1 || date.getUTCDate() !== +d[3])
        break;
      if (!/交易关闭|退款成功|已取消|等待买家付款/.test(t))
        out.push({
          id,
          orderId,
          name: name.slice(0, 120),
          day,
          url: "https://" + u.hostname + "/item.htm?id=" + id,
        });
      break;
    }
  }
  return out;
}
