// Import before react-dom. React DOM decides at load time whether the browser
// has native input events; without a window it falls back to an old IE
// polyfill whose focus handler calls attachEvent, which JSDOM lacks.
import { JSDOM } from "jsdom";

export const dom = new JSDOM('<div id="root"></div>', { url: "https://zotigo.test" });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
