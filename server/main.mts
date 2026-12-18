import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import * as oauth from "openid-client";
import { ZodError } from "zod";
import { pool, tx, migrate, token, hash } from "./db.mts";
import { execute, fail } from "./family.mts";
const env = process.env,
  local = env.LOCAL_ONLY === "1",
  port = Number(env.PORT || 4317);
const origin = local ? "http://127.0.0.1:" + port : env.PUBLIC_ORIGIN!;
if (
  !local &&
  (!origin?.startsWith("https://") ||
    new URL(origin).origin !== origin ||
    !env.OIDC_SECRET ||
    !env.OIDC_CLIENT ||
    !env.OIDC_ISSUER)
)
  throw Error("需要 HTTPS 地址和 OIDC 登录配置");
const provider = local
  ? null
  : await oauth.discovery(
      new URL(env.OIDC_ISSUER!),
      env.OIDC_CLIENT!,
      env.OIDC_SECRET!,
    );
const db = pool();
db.on("error", () => console.error("database connection lost"));
await migrate(db);
const flows = new Map<
  string,
  {
    expires: number;
    state: string;
    verifier: string;
    nonce: string;
    input: unknown;
  }
>();
const files = new Map([
  ["/", "index.html"],
  ["/family.js", "family.js"],
  ["/style.css", "style.css"],
]);
const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  const json = (data: unknown, status = 200) => {
    res.writeHead(status, { "content-type": "application/json;charset=utf-8" });
    res.end(JSON.stringify(data));
  };
  try {
    if (req.headers.host !== new URL(origin).host) fail(403, "无效主机");
    const url = new URL(req.url!, origin);
    if (url.origin !== origin) fail(403, "请求地址错误");
    const cookies = Object.fromEntries(
      (req.headers.cookie || "").split("; ").map((s) => s.split("=")),
    );
    const cookie = (name: string, value: string, age: number) =>
      name +
      "=" +
      value +
      "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
      age +
      (local ? "" : "; Secure");
    const login = (key: string) =>
      res.setHeader("Set-Cookie", [
        cookie("sid", key, 604800),
        cookie("flow", "", 0),
      ]);
    if (req.method === "GET") {
      const file = files.get(url.pathname);
      if (file) {
        const data = await readFile(new URL("../web/" + file, import.meta.url));
        res.setHeader(
          "content-type",
          file.endsWith("html")
            ? "text/html;charset=utf-8"
            : file.endsWith("js")
              ? "text/javascript;charset=utf-8"
              : "text/css;charset=utf-8",
        );
        res.end(data);
        return;
      }
      if (url.pathname === "/health") {
        await db.query("SELECT 1");
        return json({ ok: true, local });
      }
      if (url.pathname === "/callback" && provider) {
        const flow = flows.get(cookies.flow);
        flows.delete(cookies.flow);
        if (!flow || flow.expires < Date.now()) fail(401, "登录过期");
        const result = await oauth.authorizationCodeGrant(provider, url, {
          pkceCodeVerifier: flow.verifier,
          expectedState: flow.state,
          expectedNonce: flow.nonce,
          idTokenExpected: true,
        });
        const claims = result.claims();
        if (!claims?.sub) fail(401, "无法确认身份");
        const joined = await tx(db, (c) =>
          execute(
            c,
            "",
            flow.input,
            hash(JSON.stringify([claims.iss, claims.sub])),
          ),
        );
        login(joined.key!);
        res.writeHead(303, { location: "/" });
        res.end();
        return;
      }
    }
    if (req.method !== "POST" || url.pathname !== "/api") fail(404, "未找到");
    if (
      req.headers.origin !== origin ||
      req.headers["content-type"] !== "application/json"
    )
      fail(403, "来源不匹配");
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 65536) fail(413, "请求过大");
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString());
    if (input?.action === "join" && provider) {
      for (const [key, v] of flows)
        if (v.expires < Date.now()) flows.delete(key);
      if (flows.size >= 500) fail(429, "请稍后登录");
      const key = token(),
        state = oauth.randomState(),
        verifier = oauth.randomPKCECodeVerifier(),
        nonce = oauth.randomNonce();
      flows.set(key, {
        expires: Date.now() + 300000,
        input,
        state,
        verifier,
        nonce,
      });
      res.setHeader("Set-Cookie", cookie("flow", key, 300));
      return json({
        redirect: oauth.buildAuthorizationUrl(provider, {
          redirect_uri: origin + "/callback",
          scope: "openid",
          state,
          nonce,
          code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
          code_challenge_method: "S256",
        }).href,
      });
    }
    const result = await tx(db, (c) => execute(c, cookies.sid || "", input));
    if (result.key) {
      login(result.key);
      return json({ ok: true });
    }
    if (["delete", "logout"].includes(input.action))
      res.setHeader("Set-Cookie", cookie("sid", "", 0));
    json(result);
  } catch (err: any) {
    if (err instanceof ZodError || err instanceof SyntaxError)
      return json({ error: "输入格式或数量不正确" }, 400);
    if (
      err.status >= 400 &&
      err.status < 500 &&
      Object.getPrototypeOf(err) === Error.prototype
    )
      return json({ error: err.message }, err.status);
    console.error(
      "request failed",
      err instanceof Error ? err.name : "unknown",
    );
    json({ error: "服务暂不可用，请稍后重试" }, 500);
  }
});
server.listen(port, local ? "127.0.0.1" : env.HOST || "127.0.0.1", () =>
  console.log("OneClick " + origin),
);
