/** Settings of the app on the BUSY Bar, over its HTTP API. Values are never printed: they include the PRIM key. */
export const APP = "app.thymotep.paris_next_transit";

export class Bar {
  constructor(addr = "10.0.4.20") {
    this.url = `http://${addr}/api/apps/settings?app_id=${APP}`;
  }
  async #call(init) {
    let res;
    try { res = await fetch(this.url, { signal: AbortSignal.timeout(8000), ...init }); }
    catch { throw new Error("The BUSY Bar does not answer. Is it connected over USB? Otherwise pass --addr <host>."); }
    if (res.status === 404) throw new Error("Next Transit is not installed on the bar: npm run build && npm run app:install");
    if (!res.ok) throw new Error(`The bar refused the settings: HTTP ${res.status} ${(await res.json().catch(() => ({}))).error ?? ""}`);
    return res.json();
  }
  read() { return this.#call(); }
  /** The API replaces the whole document, so this reads it first and changes only what `change` touches. */
  async update(change) {
    const doc = await this.read();
    change(doc.values);
    await this.#call({ method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(doc) });
  }
}
