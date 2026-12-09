export class PDFReader {
  constructor({ container, onPageCount, onPage }) {
    this.container = container;
    this.onPageCount = onPageCount;
    this.onPage = onPage;
    this.pdf = null;
    this.scale = 1;
    this.pages = [];
    this._renderedPages = new Set();
    this._renderingPages = new Map();
    this._pageObserver = null;
    this._scrollRoot = container.closest?.(".reader-scroll") || container.parentElement;
    this._scrollFrame = 0;
    this._updateVisiblePage = () => {
      if (this._scrollFrame) return;
      this._scrollFrame = requestAnimationFrame(() => {
        this._scrollFrame = 0;
        if (!this.pages.length || !this._scrollRoot) return;
        const rootRect = this._scrollRoot.getBoundingClientRect();
        const probeY = rootRect.top + Math.min(rootRect.height * 0.35, 180);
        let best = 0, bestDistance = Infinity;
        for (let i = 0; i < this.pages.length; i++) {
          const rect = this.pages[i].wrap.getBoundingClientRect();
          const distance = probeY < rect.top ? rect.top - probeY : probeY > rect.bottom ? probeY - rect.bottom : 0;
          if (distance < bestDistance) { bestDistance = distance; best = i; }
        }
        this.onPage?.(best + 1);
      });
    };
    this._scrollRoot?.addEventListener("scroll", this._updateVisiblePage, { passive: true });
  }

  async destroy() {
    if (this._scrollFrame) cancelAnimationFrame(this._scrollFrame);
    this._scrollFrame = 0;
    this._scrollRoot?.removeEventListener("scroll", this._updateVisiblePage);
    this.clearZoomPreview();
    this._pageObserver?.disconnect();
    this._pageObserver = null;
    this._renderedPages.clear();
    this._renderingPages.clear();
    const pdf = this.pdf;
    this.pdf = null;
    this.pages = [];
    if (pdf) {
      try { await pdf.destroy(); }
      catch (error) { console.warn("StudyPDF: PDF document cleanup failed.", error); }
    }
  }

  async load(data) {
    if (!window.pdfjsLib) {
      throw new Error("PDF.js did not load. Check your internet connection and reload StudyPDF.");
    }
    if (!(data instanceof Uint8Array) || data.byteLength === 0) {
      throw new Error("The selected file is empty or could not be read. Please choose the PDF again.");
    }

    // Use a same-origin worker URL once the app is controlled by its service worker.
    // On the first online visit, fall back to the CDN while the service worker installs.
    pdfjsLib.GlobalWorkerOptions.workerSrc = navigator.serviceWorker?.controller
      ? new URL("../vendor/pdf.worker.min.js", import.meta.url).href
      : "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

    this._pageObserver?.disconnect();
    this._renderedPages.clear();
    this._renderingPages.clear();
    this.pages = [];
    this.container.replaceChildren();

    try {
      this.pdf = await pdfjsLib.getDocument({ data }).promise;
    } catch (error) {
      const detail = error?.message || "Unknown PDF parsing error";
      throw new Error(`StudyPDF could not read this PDF: ${detail}`);
    }

    this.onPageCount?.(this.pdf.numPages);
    const firstPage = await this.pdf.getPage(1);
    const baseViewport = firstPage.getViewport({ scale: 1 });
    const availableWidth = Math.max(280, (this._scrollRoot?.clientWidth || window.innerWidth) - 48);
    this.scale = Math.min(1.25, availableWidth / baseViewport.width);

    for (let n = 1; n <= this.pdf.numPages; n++) {
      const wrap = document.createElement("div");
      wrap.className = "pdf-page";
      wrap.dataset.page = n;

      const canvas = document.createElement("canvas");
      const text = document.createElement("div");
      const draw = document.createElement("canvas");
      canvas.className = "pdf-canvas";
      text.className = "textLayer text-layer pdfjs-text-layer";
      draw.className = "draw-layer";

      wrap.append(canvas, text, draw);
      this.container.append(wrap);
      const page = await this.pdf.getPage(n);
      const viewport = page.getViewport({ scale: this.scale });
      wrap.style.width = `${viewport.width}px`;
      wrap.style.height = `${viewport.height}px`;
      for (const layer of [canvas, text, draw]) {
        layer.style.width = `${viewport.width}px`;
        layer.style.height = `${viewport.height}px`;
      }
      this.pages.push({ wrap, canvas, text, draw });
    }

    if ("IntersectionObserver" in window) {
      this._pageObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting || this._zooming) continue;
          const n = Number(entry.target.dataset.page);
          this.renderPage(n).catch(error => console.warn("StudyPDF: page render failed.", error));
        }
      }, { root: this._scrollRoot, rootMargin: "1200px 0px", threshold: 0 });
      this.pages.forEach(page => this._pageObserver.observe(page.wrap));
    } else {
      for (let n = 1; n <= Math.min(this.pages.length, 3); n++) await this.renderPage(n);
    }
    await this.renderPage(1);
  }

  async preparePage(n, scale = this.scale) {
    const p = this.pages[n - 1];
    if (!p || !this.pdf) return null;
    const page = await this.pdf.getPage(n);
    const viewport = page.getViewport({ scale });
    const ratio = window.devicePixelRatio || 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width * ratio);
    canvas.height = Math.ceil(viewport.height * ratio);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    await page.render({ canvasContext: ctx, viewport }).promise;

    const text = document.createElement("div");
    text.className = "textLayer text-layer pdfjs-text-layer";
    text.style.width = `${viewport.width}px`;
    text.style.height = `${viewport.height}px`;
    text.style.setProperty("--scale-factor", String(viewport.scale));
    try {
      const textContent = await page.getTextContent();
      if (typeof pdfjsLib.renderTextLayer === "function") {
        const task = pdfjsLib.renderTextLayer({ textContent, container: text, viewport, textDivs: [] });
        await task.promise;
      }
    } catch (error) {
      console.warn("StudyPDF: text layer could not be prepared for page " + n, error);
    }

    const draw = document.createElement("canvas");
    draw.width = canvas.width;
    draw.height = canvas.height;
    draw.style.width = `${viewport.width}px`;
    draw.style.height = `${viewport.height}px`;
    const oldDraw = p.draw;
    if (oldDraw.width && oldDraw.height) {
      // Copy directly between canvases; avoid a large base64 image and an extra decode.
      draw.getContext("2d").drawImage(oldDraw, 0, 0, draw.width, draw.height);
    }
    draw.getContext("2d").setTransform(ratio, 0, 0, ratio, 0, 0);
    return { p, viewport, canvas, text, draw, ratio };
  }

  commitPreparedPage(item) {
    if (!item) return;
    const { p, viewport, canvas, text, draw } = item;
    p.wrap.style.width = `${viewport.width}px`;
    p.wrap.style.height = `${viewport.height}px`;
    for (const layer of [p.canvas, p.draw, p.text]) {
      layer.style.width = `${viewport.width}px`;
      layer.style.height = `${viewport.height}px`;
    }
    p.canvas.width = canvas.width;
    p.canvas.height = canvas.height;
    p.canvas.getContext("2d").drawImage(canvas, 0, 0);
    p.draw.width = draw.width;
    p.draw.height = draw.height;
    p.draw.getContext("2d").drawImage(draw, 0, 0);
    p.draw.getContext("2d").setTransform(item.ratio, 0, 0, item.ratio, 0, 0);
    p.text.replaceChildren(...text.childNodes);
    p.text.className = text.className;
    p.text.style.width = text.style.width;
    p.text.style.height = text.style.height;
    p.text.style.setProperty("--scale-factor", String(viewport.scale));
    for (const match of this._searchMatches || []) {
      if (match.page !== Number(p.wrap.dataset.page)) continue;
      const span = p.text.querySelectorAll("span")[match.spanIndex];
      span?.classList.add("search-hit");
      if (this._searchMatches[this._searchIndex] === match) span?.classList.add("search-hit-current");
    }
  }

  async renderPage(n) {
    if (this._renderedPages.has(n)) return;
    if (this._renderingPages.has(n)) return this._renderingPages.get(n);
    const task = (async () => {
      const prepared = await this.preparePage(n, this.scale);
      this.commitPreparedPage(prepared);
      if (prepared) this._renderedPages.add(n);
    })();
    this._renderingPages.set(n, task);
    try { await task; }
    finally { this._renderingPages.delete(n); }
  }

  clearSearchHighlights() {
    this.container.querySelectorAll(".search-hit-overlay").forEach(node => node.remove());
    this._searchMatches = [];
    this._searchIndex = -1;
  }

  async findText(query) {
    this.clearSearchHighlights();
    if (!this.pdf || !query?.trim()) return [];
    const normalize = value => {
      let text = "", map = [];
      let inSpace = false;
      for (let i = 0; i < value.length; i++) {
        const ch = value[i];
        if (/\s/.test(ch)) {
          if (!inSpace && text.length) { text += " "; map.push(i); }
          inSpace = true;
        } else {
          text += ch.toLocaleLowerCase();
          map.push(i);
          inSpace = false;
        }
      }
      if (text.endsWith(" ")) { text = text.slice(0, -1); map.pop(); }
      return { text, map };
    };
    const needle = normalize(query.trim()).text;
    if (!needle) return [];
    const matches = [];

    for (let n = 1; n <= this.pdf.numPages; n++) {
      await this.renderPage(n);
      const page = this.pages[n - 1];
      const layer = page.text;
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      const nodes = [];
      let raw = "", node;
      while ((node = walker.nextNode())) {
        const value = node.nodeValue || "";
        if (!value) continue;
        nodes.push({ node, start: raw.length, end: raw.length + value.length });
        raw += value;
      }
      const normalized = normalize(raw);
      if (!normalized.text.includes(needle)) continue;
      let from = 0;
      while (from <= normalized.text.length - needle.length) {
        const at = normalized.text.indexOf(needle, from);
        if (at < 0) break;
        const rawStart = normalized.map[at];
        const rawEnd = normalized.map[at + needle.length - 1] + 1;
        const startNode = nodes.find(item => rawStart >= item.start && rawStart < item.end);
        const endNode = nodes.find(item => rawEnd > item.start && rawEnd <= item.end);
        if (startNode && endNode) {
          const range = document.createRange();
          range.setStart(startNode.node, rawStart - startNode.start);
          range.setEnd(endNode.node, rawEnd - endNode.start);
          const pageRect = page.wrap.getBoundingClientRect();
          const rects = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0).map(rect => ({
            left: (rect.left - pageRect.left) / pageRect.width * 100,
            top: (rect.top - pageRect.top) / pageRect.height * 100,
            width: rect.width / pageRect.width * 100,
            height: rect.height / pageRect.height * 100
          }));
          const overlays = rects.map(rect => {
            const el = document.createElement("div");
            el.className = "search-hit-overlay";
            Object.assign(el.style, {
              left: rect.left + "%",
              top: rect.top + "%",
              width: rect.width + "%",
              height: rect.height + "%"
            });
            page.wrap.append(el);
            return el;
          });
          if (overlays.length) matches.push({ page: n, overlays });
          range.detach?.();
        }
        from = at + Math.max(1, needle.length);
      }
    }
    this._searchMatches = matches;
    return matches;
  }

  async focusSearchMatch(index) {
    const matches = this._searchMatches || [];
    if (!matches.length) return false;
    this._searchIndex = (index + matches.length) % matches.length;
    matches.forEach((match, i) => match.overlays.forEach(el => el.classList.toggle("search-hit-current", i === this._searchIndex)));
    const match = matches[this._searchIndex];
    const root = this._scrollRoot;
    const targets = match.overlays.filter(el => el.isConnected);
    const fallback = this.pages[match.page - 1]?.wrap;
    requestAnimationFrame(() => {
      if (!root?.isConnected) return;
      // Use the full highlighted match (it may span multiple text fragments),
      // and centre it inside the reader's scrollport, below the toolbars and
      // above the footer—not against the physical screen edges.
      const rects = targets.map(el => el.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0);
      const targetRect = rects.length
        ? {
            left: Math.min(...rects.map(rect => rect.left)),
            right: Math.max(...rects.map(rect => rect.right)),
            top: Math.min(...rects.map(rect => rect.top)),
            bottom: Math.max(...rects.map(rect => rect.bottom))
          }
        : fallback?.getBoundingClientRect();
      if (!targetRect) return;
      const rootRect = root.getBoundingClientRect();
      const centerX = rootRect.left + root.clientLeft + root.clientWidth / 2;
      const centerY = rootRect.top + root.clientTop + root.clientHeight / 2;
      const targetX = (targetRect.left + targetRect.right) / 2;
      const targetY = (targetRect.top + targetRect.bottom) / 2;
      root.scrollTo({
        left: root.scrollLeft + targetX - centerX,
        top: root.scrollTop + targetY - centerY,
        behavior: "smooth"
      });
    });
    this.onPage?.(match.page);
    return true;
  }

  goTo(n) {
    n = Math.max(1, Math.min(this.pdf?.numPages || 1, Number(n) || 1));
    this.pages[n - 1]?.wrap.scrollIntoView({ behavior: "smooth", block: "start" });
    this.onPage?.(n);
  }

  previewZoom(factor, focalX, focalY) {
    const root = this._scrollRoot;
    const rect = this.container.getBoundingClientRect();
    const contentX = focalX - rect.left;
    const contentY = focalY - rect.top;
    this._previewAnchor = { contentX, contentY, factor };
    this.container.style.transformOrigin = "0 0";
    this.container.style.transform = `translate(${contentX * (1-factor)}px, ${contentY * (1-factor)}px) scale(${factor})`;
    this.container.style.willChange = "transform";
  }

  clearZoomPreview() {
    this.container.style.transform = "";
    this.container.style.transformOrigin = "";
    this.container.style.willChange = "";
    this._previewAnchor = null;
  }

  async zoom(factor, focalX, focalY) {
    if (this._zooming) return;
    const nextScale = Math.max(0.65, Math.min(2.5, this.scale * factor));
    const ratio = nextScale / this.scale;
    if (Math.abs(nextScale - this.scale) < 0.001) { this.clearZoomPreview(); return; }
    this._zooming = true;
    this._pageObserver?.disconnect();
    const root = this._scrollRoot;
    const rootRect = root?.getBoundingClientRect();
    const fx = Number.isFinite(focalX) ? focalX : (rootRect?.left || 0) + (root?.clientWidth || 0)/2;
    const fy = Number.isFinite(focalY) ? focalY : (rootRect?.top || 0) + 80;
    const containerRect = this.container.getBoundingClientRect();
    const contentX = fx - containerRect.left;
    const contentY = fy - containerRect.top;
    const viewportX = fx - (rootRect?.left || 0);
    const viewportY = fy - (rootRect?.top || 0);
    try {
      const rendered = [...this._renderedPages].sort((a, b) => a - b);
      const prepared = [];
      for (let i = 0; i < this.pages.length; i++) {
        const page = await this.pdf.getPage(i + 1);
        const viewport = page.getViewport({ scale: nextScale });
        const item = this.pages[i];
        item.wrap.style.width = `${viewport.width}px`;
        item.wrap.style.height = `${viewport.height}px`;
        for (const layer of [item.canvas, item.text, item.draw]) {
          layer.style.width = `${viewport.width}px`;
          layer.style.height = `${viewport.height}px`;
        }
        if (rendered.includes(i + 1)) {
          prepared.push(await this.preparePage(i + 1, nextScale));
        }
      }
      await new Promise(resolve => requestAnimationFrame(() => {
        this.clearZoomPreview();
        this.scale = nextScale;
        prepared.forEach(item => this.commitPreparedPage(item));
        if (root) {
          root.scrollLeft = Math.max(0, (contentX * ratio) - viewportX);
          root.scrollTop = Math.max(0, (contentY * ratio) - viewportY);
        }
        resolve();
      }));
      this._updateVisiblePage?.();
    } finally {
      this.clearZoomPreview();
      this._zooming = false;
      if (this._pageObserver) this.pages.forEach(page => this._pageObserver.observe(page.wrap));
    }
  }

  async outline() {
    try {
      const result = await this.pdf?.getOutline();
      return Array.isArray(result) ? result : [];
    } catch (error) {
      console.warn("StudyPDF: PDF outline could not be read; continuing without it.", error);
      return [];
    }
  }
}
