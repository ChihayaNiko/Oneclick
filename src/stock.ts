interface Spec {
  unit: string;
  pack: number;
}
interface StockEvent {
  day: number;
  kind: "盘点" | "线下补入" | "退货" | "已买" | "收货" | "取消在途";
  qty: number;
}
interface Ledger {
  spec?: Spec;
  rate?: number;
  events: StockEvent[];
}
function inferSpec(name: string): Spec | undefined {
  const matches = Array.from(name.matchAll(/(\d+)\s*(卷|包|瓶)/g));
  if (
    matches.length !== 1 ||
    /赠|随机|可选|组合|混合|任选|\d\s*[-~至]\s*\d|\d\s*(卷|包|瓶)\s*[xX×*]|[xX×*]\s*\d+\s*(箱|提|组)|\d+\.\d+\s*(卷|包|瓶)/.test(
      name,
    )
  )
    return;
  const [, num, unit] = matches[0];
  if (+num < 1 || +num > 10000) return;
  if (
    (unit === "卷" && /卷纸|卫生纸|厕纸/.test(name)) ||
    (unit === "包" && /抽纸|面巾纸/.test(name)) ||
    (unit === "瓶" && /矿泉水|饮用水|纯净水|瓶装水/.test(name))
  )
    return { unit, pack: +num };
}
function stock(ledger: Ledger, today: number) {
  let current = 0,
    transit = 0,
    known = false,
    day = 0,
    previous = 0,
    anchor: number | undefined,
    anchorDay = 0,
    delta = 0,
    measured = 0;
  for (const event of ledger.events) {
    const { qty, kind } = event;
    if (
      !Number.isInteger(qty) ||
      qty < 0 ||
      qty > 1e7 ||
      (!qty && kind !== "盘点") ||
      !Number.isInteger(event.day) ||
      event.day < previous ||
      event.day > today
    )
      throw Error("请按日期顺序录入有效数量");
    previous = event.day;
    if (kind === "盘点") {
      if (anchor !== undefined && event.day > anchorDay)
        measured = Math.max(
          0,
          (anchor + delta - qty) / (event.day - anchorDay),
        );
      anchor = current = qty;
      day = anchorDay = event.day;
      known = true;
      delta = 0;
    } else {
      if (kind === "已买") transit += qty;
      if (kind === "收货" || kind === "取消在途") transit -= qty;
      if (transit < 0) throw Error("数量超过在途，请先登记已买");
      const diff =
        kind === "收货" || kind === "线下补入"
          ? qty
          : kind === "退货"
            ? -qty
            : 0;
      if (current + diff < 0) throw Error("退货超过账面库存，请先盘点");
      current += diff;
      delta += diff;
    }
  }
  const rate = ledger.rate || measured;
  // Never consume a future receipt during an earlier stockout.
  if (known && rate) {
    let balance = 0,
      at = day;
    for (const event of ledger.events) {
      if (event.day < day) continue;
      balance = Math.max(0, balance - (event.day - at) * rate);
      at = event.day;
      if (event.kind === "盘点") balance = event.qty;
      if (event.kind === "收货" || event.kind === "线下补入")
        balance += event.qty;
      if (event.kind === "退货") balance = Math.max(0, balance - event.qty);
    }
    current = Math.max(0, balance - (today - at) * rate);
  }
  return {
    current,
    known,
    rate,
    transit,
  };
}
function recommend(
  ledger: Ledger,
  today: number,
  cycle: number | null,
  age: number,
  days: number,
  pack: number,
  pending: number,
) {
  const s = stock(ledger, today),
    transit = s.transit + pending;
  const useRate = s.known && s.rate > 0;
  const receipt = ledger.events
    .filter((e) => e.kind === "收货" || e.kind === "线下补入")
    .at(-1);
  if (receipt) age = Math.min(age, today - receipt.day);
  const due = useRate
    ? Math.floor((s.current + transit) / s.rate) - 4
    : transit
      ? Infinity
      : cycle
        ? cycle - age
        : Infinity;
  const quantity = useRate
    ? Math.max(0, Math.ceil((16 * s.rate - s.current - transit) / pack))
    : transit
      ? 0
      : 1;
  const confidence = useRate ? "中" : days >= 3 ? "中" : "低";
  return {
    ...s,
    age,
    transit,
    useRate,
    due,
    quantity,
    confidence,
    checked: confidence !== "低" && due <= 7 && quantity > 0,
  };
}
