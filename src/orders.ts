interface Purchase {
  id: string;
  name: string;
  day: number;
  url: string;
  orderId?: string;
  lineId?: string;
  account?: string;
  quantity?: number;
}
function purchaseDay(date: string): number {
  const timestamp = Date.parse(date + "T00:00:00Z");
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString().slice(0, 10) !== date
  )
    throw Error("请检查购买日期");
  return timestamp / 86400000;
}
function manualPurchase(
  item: string,
  name: string,
  date: string,
  today: number,
): Purchase {
  const url = new URL(item);
  const id = url.searchParams.get("id");
  if (
    url.protocol !== "https:" ||
    !["item.taobao.com", "detail.tmall.com"].includes(url.hostname) ||
    url.pathname !== "/item.htm" ||
    !id ||
    !/^\d+$/.test(id) ||
    !name.trim()
  )
    throw Error("请填写商品名称和淘宝或天猫商品详情页完整链接");
  const day = purchaseDay(date);
  if (day > today) throw Error("购买日期不能晚于今天");
  return {
    id,
    name: name.trim().slice(0, 120),
    day,
    url: "https://" + url.hostname + "/item.htm?id=" + id,
    orderId: "local-" + crypto.randomUUID(),
  };
}
function mergePurchases(
  saved: Purchase[],
  incoming: Purchase[],
  today: number,
) {
  const rows = saved.slice();
  const key = (r: Purchase) =>
    JSON.stringify([
      r.account ?? "local",
      r.orderId,
      r.lineId ?? null,
      r.lineId ? null : r.id,
    ]);
  const seen = new Set(saved.filter((r) => r.orderId).map(key));
  let skipped = 0;
  for (const r of incoming) {
    if (!r.orderId || !Number.isInteger(r.day) || r.day > today) {
      skipped++;
      continue;
    }
    if (seen.has(key(r))) continue;
    seen.add(key(r));
    rows.push(r);
  }
  return { rows, skipped };
}
