/**
 * Calque's own script, the first in every page it shows. It takes away the one way out that no
 * policy closes, tells the canvas how tall the page is and what lies at a point, and nothing else.
 * It runs beside the page's own scripts: what it says is what the page says.
 */
(() => {
  // WebRTC goes past every policy a page can be given. A page written inside this one would have
  // it again, without this script: such a frame is taken out.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    Reflect.deleteProperty(window, name);
  }
  const drop = (el: Element) => {
    if (el instanceof HTMLIFrameElement || el instanceof HTMLFrameElement) {
      if (el.hasAttribute('srcdoc') || /^javascript:/i.test(el.src)) el.remove();
    } else if (el instanceof HTMLScriptElement && el.type === 'speculationrules') el.remove();
    if (el.shadowRoot) guard(el.shadowRoot);
  };
  const dropAll = (n: Node) => {
    if (!(n instanceof Element)) return;
    drop(n);
    n.querySelectorAll('*').forEach(drop);
  };
  const guarded = new WeakSet<Node>();
  const guard = (root: Document | ShadowRoot) => {
    if (!guarded.has(root)) {
      guarded.add(root);
      new MutationObserver((all) => {
        for (const m of all) {
          if (m.type === 'attributes') drop(m.target as Element);
          m.addedNodes.forEach(dropAll);
        }
      }).observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['src', 'srcdoc'],
      });
    }
    root.querySelectorAll('*').forEach(drop);
  };
  guard(document);
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    const root = attach.call(this, init);
    guard(root);
    return root;
  };
  // Ways to write a shadow root that nobody can look into.
  for (const proto of [Element.prototype, ShadowRoot.prototype]) {
    Reflect.deleteProperty(proto, 'setHTMLUnsafe');
  }
  Reflect.deleteProperty(Document, 'parseHTMLUnsafe');
  const modes = /(\bshadowrootmode\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>"']+)/gi;
  for (const name of ['write', 'writeln'] as const) {
    const write = Document.prototype[name];
    Document.prototype[name] = function (...text: string[]) {
      write.call(this, text.join('').replace(modes, '$1open'));
    };
  }

  // Pages run as nobody, and nobody has no storage: a page that keeps something gets a memory.
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      void window[name].length;
    } catch {
      const kept = new Map<string, string>();
      const storage: Storage = {
        get length() {
          return kept.size;
        },
        key: (i) => [...kept.keys()][i] ?? null,
        getItem: (k) => kept.get(String(k)) ?? null,
        setItem: (k, v) => void kept.set(String(k), String(v)),
        removeItem: (k) => void kept.delete(String(k)),
        clear: () => kept.clear(),
      };
      Object.defineProperty(window, name, { configurable: true, value: storage });
    }
  }

  if (parent === window) return;
  const say = (message: object) => parent.postMessage({ calque: 1, ...message }, '*');

  const sayTall = () => say({ tall: document.documentElement.scrollHeight, at: innerHeight });
  new ResizeObserver(sayTall).observe(document.documentElement);
  addEventListener('load', sayTall);
  addEventListener('resize', sayTall);
  addEventListener('scroll', () => say({ scroll: [scrollX, scrollY] }), { passive: true });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') say({ escape: true });
  });

  const isOnly = (selector: string) => document.querySelectorAll(selector).length === 1;
  /** The shortest way to say which element it is: its id, else the way down to it. */
  const selectorFor = (el: Element): string => {
    const steps: string[] = [];
    for (
      let at: Element | null = el;
      at && at !== document.documentElement;
      at = at.parentElement
    ) {
      if (at.id && isOnly(`#${CSS.escape(at.id)}`)) {
        steps.unshift(`#${CSS.escape(at.id)}`);
        break;
      }
      const { localName, parentElement } = at;
      const alike = [...(parentElement?.children ?? [])].filter((x) => x.localName === localName);
      const nth = alike.length > 1 ? `:nth-of-type(${alike.indexOf(at) + 1})` : '';
      steps.unshift(CSS.escape(localName) + nth);
      if (isOnly(steps.join(' > '))) break;
    }
    return steps.join(' > ');
  };

  addEventListener('message', (e: MessageEvent<Record<string, unknown>>) => {
    if (e.source !== parent || !e.data) return;
    const { pick, scrollTo: to } = e.data as {
      pick?: [number, number, number];
      scrollTo?: [number, number];
    };
    if (to) scrollTo(...to);
    if (!pick) return;
    const [id, x, y] = pick;
    const el = document.elementFromPoint(x, y);
    if (!el) return say({ picked: id });
    const { left, top, width, height } = el.getBoundingClientRect();
    const label = el.getAttribute('aria-label') ?? el.getAttribute('alt');
    // biome-ignore lint/performance/useDomNodeTextContent: what is seen counts, not the text of a style in there
    const excerpt = (label || (el as HTMLElement).innerText || el.textContent || '').trim();
    say({
      picked: id,
      selector: selectorFor(el),
      excerpt: excerpt.slice(0, 100),
      box: [left, top, width, height],
    });
  });
})();
