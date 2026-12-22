/** Settings of the app on the BUSY Bar, over its HTTP API. Values are never printed: they include the PRIM key. */
import { request } from "node:http";

export const APP = "app.thymotep.paris_next_transit";

export class Bar {
  constructor(addr = "10.0.4.20") {
    this.url = `http://${addr}/api/apps/settings?app_id=${APP}`;
  }
  /** node:http rather than fetch: from Node 26, fetch rejects the bar's answers ("body length does not match"). */
  #send(method, body) {
    return new Promise((ok, fail) => {
      const headers = body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {};
      const req = request(this.url, { method, headers, agent: false, timeout: 8000 }, (res) => {
        const parts = [];
        res.on("data", (part) => parts.push(part)).on("error", fail);
        res.on("end", () => ok({ status: res.statusCode, text: Buffer.concat(parts).toString("utf8") }));
      });
      req.on("timeout", () => req.destroy(new Error("timeout"))).on("error", fail).end(body);
    });
  }
  /** Reading or replacing the whole document can be repeated safely if the connection drops. */
  async #call(method = "GET", body = undefined) {
    let res;
    for (let attempt = 1; !res; attempt++) {
      try { res = await this.#send(method, body); }
      catch (e) {
        if (attempt === 4) throw new Error(`The BUSY Bar does not answer (${e.code ?? e.message}). Is it connected over USB? Otherwise pass --addr <host>.`);
        await new Promise((ok) => setTimeout(ok, 500 * attempt));
      }
    }
    const done = res.status >= 200 && res.status < 300;
    if (res.status === 404) throw new Error("Next Transit is not installed on the bar: npm run build && npm run app:install");
    let doc = {};
    try { doc = JSON.parse(res.text); } catch { if (done) throw new Error("The bar sent an unreadable answer. Try again."); }
    if (!done) throw new Error(`The bar refused the settings: HTTP ${res.status} ${doc.error ?? ""}`);
    return doc;
  }
  read() { return this.#call(); }
  /** The API replaces the whole document, so this reads it first and changes only what `change` touches. */
  async update(change) {
    const doc = await this.read();
    change(doc.values);
    await this.#call("PUT", JSON.stringify(doc));
  }
}
