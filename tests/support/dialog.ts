import type { JSDOM } from "jsdom";

// JSDOM exposes HTMLDialogElement without the modal lifecycle methods.
export function installDialogMethods(dom: JSDOM) {
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
}
