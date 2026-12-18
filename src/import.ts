interface Purchase {
  status?: "completed" | "pending" | "cancelled" | "refunded";
  sku?: string;
}
function readCSV(text: string) {
  const records: { line: number; values: string[] }[] = [];
  let line = 1,
    start = 1,
    values: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n") + "\n";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        field += ch;
        if (ch === "\n") line++;
      }
    } else if (ch === "," || ch === "\n") {
      values.push(field.trim());
      field = "";
      closed = false;
      if (ch === "\n") {
        if (values.some(Boolean)) records.push({ line: start, values });
        values = [];
        start = ++line;
      }
    } else if (closed || (ch === '"' && field))
      throw Error("第 " + line + " 行引号格式错误");
    else if (ch === '"') quoted = true;
    else field += ch;
  }
  if (quoted) throw Error("第 " + start + " 行引号未闭合");
  if (records.length < 2) throw Error("需要表头和至少一行数据");
  const headers = records.shift()!.values;
  if (headers.length > 100 || records.length > 10000)
    throw Error("每次最多 100 列、10000 行");
  return { headers, records };
}
const columns = {
  account: "来源账户",
  orderId: "订单号",
  lineId: "子订单号",
  id: "商品ID",
  name: "商品名称",
  quantity: "数量",
  date: "购买日期",
  status: "订单状态",
  url: "商品链接",
  sku: "规格编号",
};
type Mapping = Record<keyof typeof columns, number>;
function autoMap(headers: string[]) {
  const map = {} as Mapping;
  for (const k of Object.keys(columns) as (keyof Mapping)[]) {
    map[k] = headers.findIndex((h) =>
      [k.toLowerCase(), columns[k]].includes(h.toLowerCase()),
    );
  }
  return map;
}
function orderKey(r: Purchase) {
  return JSON.stringify([
    r.account ?? "local",
    r.orderId,
    r.lineId ?? null,
    r.lineId ? null : r.id,
  ]);
}
function productKey(r: Purchase) {
  return r.sku ? JSON.stringify([r.id, r.sku]) : String(r.id);
}
function previewCSV(
  data: ReturnType<typeof readCSV>,
  map: Mapping,
  saved: Purchase[],
  today: number,
) {
  const chosen = Object.values(map).filter((i) => i >= 0);
  if (new Set(chosen).size !== chosen.length)
    throw Error("各字段请使用不同的列");
  const rows = saved.slice(),
    indices = new Map<string, number>(),
    errors: string[] = [],
    changes: string[] = [];
  rows.forEach((r, i) => {
    if (r.orderId) indices.set(orderKey(r), i);
  });
  let duplicates = 0;
  for (const { line, values } of data.records) {
    try {
      if (values.length !== data.headers.length) throw Error("列数不匹配");
      const get = (k: keyof Mapping) => values[map[k]] || "";
      const account = get("account"),
        orderId = get("orderId"),
        lineId = get("lineId"),
        quantity = Number(get("quantity"));
      if (!account || !orderId || !lineId)
        throw Error("缺少账户、订单号或子订单号，请人工核对");
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000)
        throw Error("件数无效");
      const status =
        new Map<string, Purchase["status"]>([
          ["交易成功", "completed"],
          ["已完成", "completed"],
          ["已取消", "cancelled"],
          ["交易关闭", "cancelled"],
          ["退款成功", "refunded"],
          ["待收货", "pending"],
        ]).get(get("status")) ?? get("status");
      if (
        status !== "completed" &&
        status !== "pending" &&
        status !== "cancelled" &&
        status !== "refunded"
      )
        throw Error("订单状态未知");
      const base = manualPurchase(get("url"), get("name"), get("date"), today);
      if (base.id !== get("id")) throw Error("商品 ID 与链接不符");
      const row: Purchase = {
        ...base,
        account,
        orderId,
        lineId,
        quantity,
        status,
        sku: get("sku"),
      };
      const key = orderKey(row),
        index = indices.get(key),
        old = index === undefined ? undefined : rows[index];
      if (old) {
        if (
          old.id !== row.id ||
          old.sku !== row.sku ||
          old.day !== row.day ||
          old.quantity !== quantity
        )
          throw Error("同一订单行商品、规格、日期或数量冲突");
        if (old.status === status) {
          duplicates++;
          continue;
        }
        if (
          old.status === "refunded" ||
          old.status === "cancelled" ||
          (old.status === "completed" && status === "pending")
        )
          throw Error("不允许回退已记录的订单状态");
        rows[index!] = row;
      } else {
        indices.set(key, rows.length);
        rows.push(row);
      }
      changes.push(
        "第 " +
          line +
          " 行 " +
          (old ? "更新" : "新增") +
          " · " +
          row.name +
          " × " +
          quantity +
          " · " +
          get("date") +
          " · " +
          status,
      );
    } catch (e) {
      errors.push("第 " + line + " 行 " + (e as Error).message);
    }
  }
  return { rows, changes, errors, duplicates };
}
