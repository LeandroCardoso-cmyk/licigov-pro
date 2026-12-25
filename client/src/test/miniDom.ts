/**
 * DOM mínimo para REDESENHO no ambiente `node` do Vitest (o projeto não usa jsdom). `renderToStaticMarkup` só cobre a primeira renderização e
 * não enxerga conteúdo antigo mantido por memoização; aqui o `react-dom/client` real atualiza a mesma árvore. Só o que o React precisa para
 * montar, atualizar e ler texto: sem layout, sem eventos do navegador, sem HTML bruto.
 */
class MiniNode {
  parentNode: MiniNode | null = null;
  childNodes: MiniNode[] = [];
  namespaceURI = "http://www.w3.org/1999/xhtml";
  constructor(readonly nodeType: number, readonly nodeName: string, readonly ownerDocument: MiniDocument | null) {}
  get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): MiniNode | null { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling(): MiniNode | null {
    const siblings = this.parentNode?.childNodes ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get textContent(): string { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(value: string) {
    this.childNodes = [];
    if (value) this.appendChild(new MiniText(value, this.ownerDocument));
  }
  appendChild(child: MiniNode): MiniNode { return this.insertBefore(child, null); }
  insertBefore(child: MiniNode, before: MiniNode | null): MiniNode {
    child.parentNode?.removeChild(child);
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: MiniNode): MiniNode {
    this.childNodes = this.childNodes.filter((c) => c !== child);
    child.parentNode = null;
    return child;
  }
  contains(other: MiniNode | null): boolean {
    for (let n = other; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

class MiniText extends MiniNode {
  constructor(public nodeValue: string, doc: MiniDocument | null) { super(3, "#text", doc); }
  get data(): string { return this.nodeValue; }
  set data(value: string) { this.nodeValue = value; }
  override get textContent(): string { return this.nodeValue; }
  override set textContent(value: string) { this.nodeValue = value; }
}

export class MiniElement extends MiniNode {
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, unknown> = { setProperty() {} };
  constructor(readonly tagName: string, doc: MiniDocument) { super(1, tagName, doc); }
  setAttribute(name: string, value: unknown): void { this.attributes.set(name, String(value)); }
  removeAttribute(name: string): void { this.attributes.delete(name); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string): boolean { return this.attributes.has(name); }
  /** Todos os descendentes, em ordem de documento. */
  descendants(): MiniElement[] {
    return this.childNodes.flatMap((c) => (c instanceof MiniElement ? [c, ...c.descendants()] : []));
  }
  byTag(tag: string): MiniElement[] { return this.descendants().filter((e) => e.tagName === tag.toUpperCase()); }
  /** `<select>.options`: o React percorre as opções ao montar o campo. */
  get options(): MiniElement[] { return this.byTag("option"); }
  byTestId(id: string): MiniElement | null { return this.descendants().find((e) => e.getAttribute("data-testid") === id) ?? null; }
}

class MiniDocument extends MiniNode {
  readonly documentElement: MiniElement;
  readonly head: MiniElement;
  readonly body: MiniElement;
  activeElement: MiniElement | null = null;
  defaultView: unknown = null;
  constructor() {
    super(9, "#document", null);
    this.documentElement = new MiniElement("HTML", this);
    this.head = new MiniElement("HEAD", this);
    this.body = new MiniElement("BODY", this);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag: string): MiniElement { return new MiniElement(tag.toUpperCase(), this); }
  createElementNS(_ns: string, tag: string): MiniElement { return this.createElement(tag); }
  createTextNode(text: string): MiniNode { return new MiniText(text, this); }
}

/** Instala o DOM mínimo. Chamar ANTES de importar `react-dom/client` (ele detecta o ambiente na importação). */
export function installMiniDom(): { createContainer: () => MiniElement; restore: () => void } {
  const g = globalThis as Record<string, unknown>;
  const names = ["window", "document", "HTMLIFrameElement", "IS_REACT_ACT_ENVIRONMENT"];
  const previous = names.map((n) => [n, Object.getOwnPropertyDescriptor(g, n)] as const);
  const doc = new MiniDocument();
  class HTMLIFrameElement {}
  const win = { document: doc, HTMLIFrameElement, event: undefined, addEventListener() {}, removeEventListener() {}, location: { protocol: "https:", href: "https://teste.local/" } };
  doc.defaultView = win;
  Object.assign(g, { window: win, document: doc, HTMLIFrameElement, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    createContainer: () => doc.body.appendChild(doc.createElement("div")) as MiniElement,
    restore: () => previous.forEach(([n, d]) => { if (d) Object.defineProperty(g, n, d); else delete g[n]; }),
  };
}

/** Clique num elemento montado: aciona o `onClick` que o React associou ao nó, respeitando `disabled` como o navegador. */
export function click(el: MiniElement): void {
  if (el.hasAttribute("disabled")) return;
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  const props = key ? (el as unknown as Record<string, { onClick?: (e: unknown) => void }>)[key] : undefined;
  props?.onClick?.({ preventDefault() {}, stopPropagation() {} });
}
