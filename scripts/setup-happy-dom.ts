import { Window } from "happy-dom";

export const happyWindow = new Window({
  url: "http://localhost:3000/",
  width: 390,
  height: 844,
});

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).window = happyWindow;
(globalThis as any).document = happyWindow.document;
(globalThis as any).HTMLElement = happyWindow.HTMLElement;
(globalThis as any).HTMLInputElement = happyWindow.HTMLInputElement;
(globalThis as any).HTMLTextAreaElement = happyWindow.HTMLTextAreaElement;
(globalThis as any).HTMLSelectElement = happyWindow.HTMLSelectElement;
(globalThis as any).HTMLButtonElement = happyWindow.HTMLButtonElement;
(globalThis as any).Element = happyWindow.Element;
(globalThis as any).Event = happyWindow.Event;
(globalThis as any).MouseEvent = happyWindow.MouseEvent;
(globalThis as any).InputEvent = happyWindow.InputEvent;
(globalThis as any).CustomEvent = happyWindow.CustomEvent;
(globalThis as any).Node = happyWindow.Node;
(globalThis as any).localStorage = happyWindow.localStorage;
(globalThis as any).sessionStorage = happyWindow.sessionStorage;
(globalThis as any).MutationObserver = happyWindow.MutationObserver;
(globalThis as any).getComputedStyle = happyWindow.getComputedStyle.bind(happyWindow);
(globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) =>
  setTimeout(() => cb(Date.now()), 0);
(globalThis as any).cancelAnimationFrame = (id: number) => clearTimeout(id);

export const qaDomEnv = {
  simulatedOnline: true,
  createdObjectUrls: new Map<string, Blob>(),
  revokedObjectUrls: new Set<string>(),
  objectUrlCounter: 0,
  resetUrls() {
    this.createdObjectUrls.clear();
    this.revokedObjectUrls.clear();
    this.objectUrlCounter = 0;
  },
};

Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    userAgent: "HappyDOM/HMK-QA",
    get onLine() {
      return qaDomEnv.simulatedOnline;
    },
  },
});

URL.createObjectURL = (obj: Blob | MediaSource): string => {
  qaDomEnv.objectUrlCounter += 1;
  const u = `blob:http://localhost:3000/qa-url-${qaDomEnv.objectUrlCounter}`;
  qaDomEnv.createdObjectUrls.set(u, obj as Blob);
  return u;
};

URL.revokeObjectURL = (url: string): void => {
  qaDomEnv.revokedObjectUrls.add(url);
  qaDomEnv.createdObjectUrls.delete(url);
};

const originalFetch = globalThis.fetch;
(globalThis as any).fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const urlStr = typeof input === "string" ? input : String(input);
  if (urlStr.startsWith("blob:")) {
    if (
      qaDomEnv.createdObjectUrls.has(urlStr) &&
      !qaDomEnv.revokedObjectUrls.has(urlStr)
    ) {
      return { ok: true, status: 200 } as Response;
    }
    throw new TypeError("Failed to fetch revoked blob URL");
  }
  return originalFetch(input, init);
};
