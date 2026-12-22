import { device } from "@shared/device";
import type { Element } from "./screens.ts";

type Drawn = Parameters<typeof device.DisplayDraw>[0]["elements"];

/** An invisible element that takes the place of one already on screen, keeping its type. */
function blank(id: string, shown: string): Element {
  return shown.indexOf('"type":"text"') >= 0
    ? { id, type: "text", x: 0, y: 0, font: "small", text: " ", color: "#00000000" }
    : { id, type: "xpmbitmap", x: 0, y: 0, data: "! XPM2\n1 1 1 1\n. c none\n." };
}

/**
 * Sends only what changed, with one request in flight at most. While one is pending, the latest screen waits and
 * replaces any older one. Shared ids are overwritten in place, and elements that disappear are blanked in the same
 * request: clearing them afterwards would leave the minutes of one line beside the name of another for a moment.
 */
export class Painter {
  private shown: Record<string, string> = {};
  private next: Element[] | null = null;
  private busy = false;
  private readonly app: string;
  private readonly report: (err: unknown) => void;

  constructor(app: string, report: (err: unknown) => void) {
    this.app = app;
    this.report = report;
  }

  show(elements: Element[]): void {
    this.next = elements;
    if (!this.busy) void this.flush();
  }

  private async flush(): Promise<void> {
    this.busy = true;
    try {
      while (this.next) {
        const elements = this.next;
        this.next = null;
        const after: Record<string, string> = {};
        const changed: Element[] = [];
        for (const e of elements) {
          const text = JSON.stringify(e);
          after[e.id] = text;
          if (this.shown[e.id] !== text) changed.push(e);
        }
        for (const id in this.shown) {
          if (id in after) continue;
          const empty = blank(id, this.shown[id]);
          const text = JSON.stringify(empty);
          after[id] = text;
          if (this.shown[id] !== text) changed.push(empty);
        }
        if (changed.length > 0) {
          await device.DisplayDraw({ application_name: this.app, priority: 50, elements: changed as unknown as Drawn });
        }
        this.shown = after;
      }
    } catch (err) {
      // Forget what is on screen: the next tick sends everything again.
      this.shown = {};
      this.report(err);
    } finally {
      this.busy = false;
    }
  }
}
