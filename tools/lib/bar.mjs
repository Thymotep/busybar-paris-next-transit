/** Settings of the app on the BUSY Bar, over its HTTP API. Values are never printed: they include the PRIM key. */
export const APP = "app.thymotep.paris_next_transit";

export class Bar {
  constructor(addr = "10.0.4.20") {
    this.url = `http://${addr}/api/apps/settings?app_id=${APP}`;
  }
  /** The bar sometimes drops a connection. Reading or replacing the whole document can be repeated safely. */
  async #call(init) {
    let res, text;
    for (let attempt = 1; ; attempt++) {
      try {
        res = await fetch(this.url, { signal: AbortSignal.timeout(8000), ...init });
        text = await res.text();
        break;
      } catch {
        if (attempt === 4) throw new Error("The BUSY Bar does not answer. Is it connected over USB? Otherwise pass --addr <host>.");
        await new Promise((ok) => setTimeout(ok, 500 * attempt));
      }
    }
    if (res.status === 404) throw new Error("Next Transit is not installed on the bar: npm run build && npm run app:install");
    let doc = {};
    try { doc = JSON.parse(text); } catch { if (res.ok) throw new Error("The bar sent an unreadable answer. Try again."); }
    if (!res.ok) throw new Error(`The bar refused the settings: HTTP ${res.status} ${doc.error ?? ""}`);
    return doc;
  }
  read() { return this.#call(); }
  /** The API replaces the whole document, so this reads it first and changes only what `change` touches. */
  async update(change) {
    const doc = await this.read();
    change(doc.values);
    await this.#call({ method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(doc) });
  }
}
