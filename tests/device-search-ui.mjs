import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://device-search.test/", pretendToBeVisual: true });
const { window } = dom;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
window.scrollTo = () => {};
window.confirm = () => false;
window.HTMLElement.prototype.scrollIntoView = function () {};
window.HTMLAnchorElement.prototype.click = function () {};
for (const key of ["window", "document", "localStorage", "location", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent"])
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: window[key] });
for (const key of ["getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "matchMedia"])
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: window[key].bind(window) });
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
try {
  const { run } = await import("../.uji-search/device-search-ui.js");
  await run();
} finally { dom.window.close(); }
