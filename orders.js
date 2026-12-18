"use strict";
function readCSV(text) {
    const records = [];
    let line = 1, start = 1, values = [], field = "", quoted = false, closed = false;
    text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n") + "\n";
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"') {
                if (text[i + 1] === '"') {
                    field += '"';
                    i++;
                }
                else {
                    quoted = false;
                    closed = true;
                }
            }
            else {
                field += ch;
                if (ch === "\n")
                    line++;
            }
        }
        else if (ch === "," || ch === "\n") {
            values.push(field.trim());
            field = "";
            closed = false;
            if (ch === "\n") {
                if (values.some(Boolean))
                    records.push({ line: start, values });
                values = [];
                start = ++line;
            }
        }
        else if (closed || (ch === '"' && field))
            throw Error("第 " + line + " 行引号格式错误");
        else if (ch === '"')
            quoted = true;
        else
            field += ch;
    }
    if (quoted)
        throw Error("第 " + start + " 行引号未闭合");
    if (records.length < 2)
        throw Error("需要表头和至少一行数据");
    const headers = records.shift().values;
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
function autoMap(headers) {
    const map = {};
    for (const k of Object.keys(columns)) {
        map[k] = headers.findIndex((h) => [k.toLowerCase(), columns[k]].includes(h.toLowerCase()));
    }
    return map;
}
function orderKey(r) {
    return JSON.stringify([
        r.account ?? "local",
        r.orderId,
        r.lineId ?? null,
        r.lineId ? null : r.id,
    ]);
}
function productKey(r) {
    return r.sku ? JSON.stringify([r.id, r.sku]) : String(r.id);
}
function previewCSV(data, map, saved, today) {
    const chosen = Object.values(map).filter((i) => i >= 0);
    if (new Set(chosen).size !== chosen.length)
        throw Error("各字段请使用不同的列");
    const rows = saved.slice(), indices = new Map(), errors = [], changes = [];
    rows.forEach((r, i) => {
        if (r.orderId)
            indices.set(orderKey(r), i);
    });
    let duplicates = 0;
    for (const { line, values } of data.records) {
        try {
            if (values.length !== data.headers.length)
                throw Error("列数不匹配");
            const get = (k) => values[map[k]] || "";
            const account = get("account"), orderId = get("orderId"), lineId = get("lineId"), quantity = Number(get("quantity"));
            if (!account || !orderId || !lineId)
                throw Error("缺少账户、订单号或子订单号，请人工核对");
            if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000)
                throw Error("件数无效");
            const status = new Map([
                ["交易成功", "completed"],
                ["已完成", "completed"],
                ["已取消", "cancelled"],
                ["交易关闭", "cancelled"],
                ["退款成功", "refunded"],
                ["待收货", "pending"],
            ]).get(get("status")) ?? get("status");
            if (status !== "completed" &&
                status !== "pending" &&
                status !== "cancelled" &&
                status !== "refunded")
                throw Error("订单状态未知");
            const base = manualPurchase(get("url"), get("name"), get("date"), today);
            if (base.id !== get("id"))
                throw Error("商品 ID 与链接不符");
            const row = {
                ...base,
                account,
                orderId,
                lineId,
                quantity,
                status,
                sku: get("sku"),
            };
            const key = orderKey(row), index = indices.get(key), old = index === undefined ? undefined : rows[index];
            if (old) {
                if (old.id !== row.id ||
                    old.sku !== row.sku ||
                    old.day !== row.day ||
                    old.quantity !== quantity)
                    throw Error("同一订单行商品、规格、日期或数量冲突");
                if (old.status === status) {
                    duplicates++;
                    continue;
                }
                if (old.status === "refunded" ||
                    old.status === "cancelled" ||
                    (old.status === "completed" && status === "pending"))
                    throw Error("不允许回退已记录的订单状态");
                rows[index] = row;
            }
            else {
                indices.set(key, rows.length);
                rows.push(row);
            }
            changes.push("第 " +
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
                status);
        }
        catch (e) {
            errors.push("第 " + line + " 行 " + e.message);
        }
    }
    return { rows, changes, errors, duplicates };
}
function purchaseDay(date) {
    const timestamp = Date.parse(date + "T00:00:00Z");
    if (!Number.isFinite(timestamp) ||
        new Date(timestamp).toISOString().slice(0, 10) !== date)
        throw Error("请检查购买日期");
    return timestamp / 86400000;
}
function manualPurchase(item, name, date, today) {
    const url = new URL(item);
    const id = url.searchParams.get("id");
    if (url.protocol !== "https:" ||
        !["item.taobao.com", "detail.tmall.com"].includes(url.hostname) ||
        url.pathname !== "/item.htm" ||
        !id ||
        !/^\d+$/.test(id) ||
        !name.trim())
        throw Error("请填写商品名称和淘宝或天猫商品详情页完整链接");
    const day = purchaseDay(date);
    if (day > today)
        throw Error("购买日期不能晚于今天");
    return {
        id,
        name: name.trim().slice(0, 120),
        day,
        url: "https://" + url.hostname + "/item.htm?id=" + id,
        orderId: "local-" + crypto.randomUUID(),
    };
}
function mergePurchases(saved, incoming, today) {
    const rows = saved.slice();
    const key = orderKey;
    const seen = new Set(saved.filter((r) => r.orderId).map(key));
    let skipped = 0;
    for (const r of incoming) {
        if (!r.orderId || !Number.isInteger(r.day) || r.day > today) {
            skipped++;
            continue;
        }
        if (seen.has(key(r)))
            continue;
        seen.add(key(r));
        rows.push(r);
    }
    return { rows, skipped };
}
function inferSpec(name) {
    const matches = Array.from(name.matchAll(/(\d+)\s*(卷|包|瓶)/g));
    if (matches.length !== 1 ||
        /赠|随机|可选|组合|混合|任选|\d\s*[-~至]\s*\d|\d\s*(卷|包|瓶)\s*[xX×*]|[xX×*]\s*\d+\s*(箱|提|组)|\d+\.\d+\s*(卷|包|瓶)/.test(name))
        return;
    const [, num, unit] = matches[0];
    if (+num < 1 || +num > 10000)
        return;
    if ((unit === "卷" && /卷纸|卫生纸|厕纸/.test(name)) ||
        (unit === "包" && /抽纸|面巾纸/.test(name)) ||
        (unit === "瓶" && /矿泉水|饮用水|纯净水|瓶装水/.test(name)))
        return { unit, pack: +num };
}
function stock(ledger, today) {
    let current = 0, transit = 0, known = false, day = 0, previous = 0, anchor, anchorDay = 0, delta = 0, measured = 0;
    for (const event of ledger.events) {
        const { qty, kind } = event;
        if (!Number.isInteger(qty) ||
            qty < 0 ||
            qty > 1e7 ||
            (!qty && kind !== "盘点") ||
            !Number.isInteger(event.day) ||
            event.day < previous ||
            event.day > today)
            throw Error("请按日期顺序录入有效数量");
        previous = event.day;
        if (kind === "盘点") {
            if (anchor !== undefined && event.day > anchorDay)
                measured = Math.max(0, (anchor + delta - qty) / (event.day - anchorDay));
            anchor = current = qty;
            day = anchorDay = event.day;
            known = true;
            delta = 0;
        }
        else {
            if (kind === "已买")
                transit += qty;
            if (kind === "收货" || kind === "取消在途")
                transit -= qty;
            if (transit < 0)
                throw Error("数量超过在途，请先登记已买");
            const diff = kind === "收货" || kind === "线下补入"
                ? qty
                : kind === "退货"
                    ? -qty
                    : 0;
            if (current + diff < 0)
                throw Error("退货超过账面库存，请先盘点");
            current += diff;
            delta += diff;
        }
    }
    const rate = ledger.rate || measured;
    // Never consume a future receipt during an earlier stockout.
    if (known && rate) {
        let balance = 0, at = day;
        for (const event of ledger.events) {
            if (event.day < day)
                continue;
            balance = Math.max(0, balance - (event.day - at) * rate);
            at = event.day;
            if (event.kind === "盘点")
                balance = event.qty;
            if (event.kind === "收货" || event.kind === "线下补入")
                balance += event.qty;
            if (event.kind === "退货")
                balance = Math.max(0, balance - event.qty);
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
function recommend(ledger, today, cycle, age, days, pack, pending) {
    const s = stock(ledger, today), transit = s.transit + pending;
    const useRate = s.known && s.rate > 0;
    const receipt = ledger.events
        .filter((e) => e.kind === "收货" || e.kind === "线下补入")
        .at(-1);
    if (receipt)
        age = Math.min(age, today - receipt.day);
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
