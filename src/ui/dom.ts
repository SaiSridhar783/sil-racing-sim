// The few DOM helpers the panels share.

export const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}

/** Leaves the node alone when nothing changed, so panels may refresh every frame. */
export function write(node: Element, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/** A labelled drop-down. `choices` maps the value to the words shown for it. */
export function choice(name: string, choices: Readonly<Record<string, string>>, changed: (value: string) => void) {
  const select = make("select", {}, ...Object.entries(choices).map(([value, text]) => make("option", { value }, text)));
  select.addEventListener("change", () => changed(select.value));
  return { select, row: make("label", { className: "choice" }, make("span", {}, name), select) };
}
