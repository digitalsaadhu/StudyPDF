export class PDFReader {
  constructor({ container, onPageCount, onPage }) {
    this.container = container;
    this.onPageCount = onPageCount;
    this.onPage = onPage;
    this.pdf = null;
    this.scale = 1;
    this.pages = [];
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

  async load(data) {
    if (!window.pdfjsLib) {
      throw new Error("PDF.js did not load. Check your internet connection and reload StudyPDF.");
    }
    if (!(data instanceof Uint8Array) || data.byteLength === 0) {
      throw new Error("The selected file is empty or could not be read. Please choose the PDF again.");
    }

    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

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
      this.pages.push({ wrap, canvas, text, draw });

      await this.renderPage(n);
    }
  }

  async renderPage(n) {
    const p = this.pages[n - 1];
    if (!p || !this.pdf) return;

    const page = await this.pdf.getPage(n);
    const viewport = page.getViewport({ scale: this.scale });
    const ratio = window.devicePixelRatio || 1;

    const previousDraw = p.draw.width && p.draw.height ? p.draw.toDataURL() : null;
    const renderCanvas = document.createElement("canvas");
    renderCanvas.width = Math.ceil(viewport.width * ratio);
    renderCanvas.height = Math.ceil(viewport.height * ratio);
    const renderContext = renderCanvas.getContext("2d");
    renderContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    p.wrap.style.width = `${viewport.width}px`;
    p.wrap.style.height = `${viewport.height}px`;
    p.canvas.style.width = `${viewport.width}px`;
    p.canvas.style.height = `${viewport.height}px`;
    p.draw.style.width = `${viewport.width}px`;
    p.draw.style.height = `${viewport.height}px`;

    p.text.style.width = `${viewport.width}px`;
    p.text.style.height = `${viewport.height}px`;

    await page.render({
      canvasContext: renderContext,
      viewport
    }).promise;
    p.canvas.width = renderCanvas.width;
    p.canvas.height = renderCanvas.height;
    p.canvas.getContext("2d").drawImage(renderCanvas, 0, 0);
    p.draw.width = renderCanvas.width;
    p.draw.height = renderCanvas.height;
    p.draw.getContext("2d").setTransform(ratio, 0, 0, ratio, 0, 0);

    // Use PDF.js's native text layer so character geometry follows the
    // actual PDF glyph transforms instead of estimated canvas measurements.
    p.text.replaceChildren();
    p.text.className = "textLayer text-layer pdfjs-text-layer";
    p.text.style.setProperty("--scale-factor", String(viewport.scale));
    try {
      const textContent = await page.getTextContent();
      if (typeof pdfjsLib.renderTextLayer === "function") {
        p.text.classList.add("pdfjs-text-layer");
        const task = pdfjsLib.renderTextLayer({
          textContent,
          container: p.text,
          viewport,
          textDivs: []
        });
        await task.promise;
      } else {
        throw new Error("PDF.js native text-layer renderer is unavailable.");
      }
    } catch (error) {
      console.warn("StudyPDF: native text layer could not be rendered on page " + n, error);
    }
    if (previousDraw) await new Promise(resolve => { const image = new Image(); image.onload = () => { p.draw.getContext("2d").drawImage(image,0,0,viewport.width,viewport.height); resolve(); }; image.onerror = resolve; image.src = previousDraw; });
  }

  goTo(n) {
    n = Math.max(1, Math.min(this.pdf?.numPages || 1, Number(n) || 1));
    this.pages[n - 1]?.wrap.scrollIntoView({ behavior: "smooth", block: "start" });
    this.onPage?.(n);
  }

  previewZoom(factor, focalX, focalY) {
    const rect=this.container.getBoundingClientRect();
    this.container.style.transformOrigin=`${focalX-rect.left}px ${focalY-rect.top}px`;
    this.container.style.transform=`scale(${factor})`;
    this.container.style.willChange="transform";
  }

  clearZoomPreview() {
    this.container.style.transform="";
    this.container.style.transformOrigin="";
    this.container.style.willChange="";
  }

  async zoom(factor, focalX, focalY) {
    const root = this._scrollRoot;
    const rootRect = root?.getBoundingClientRect();
    const fx = Number.isFinite(focalX) ? focalX : (rootRect?.left || 0) + (root?.clientWidth || 0)/2;
    const fy = Number.isFinite(focalY) ? focalY : (rootRect?.top || 0) + 80;
    const anchor = this.pages.find(p => { const r=p.wrap.getBoundingClientRect(); return fx>=r.left&&fx<=r.right&&fy>=r.top&&fy<=r.bottom; }) || this.pages.find(p => { const r=p.wrap.getBoundingClientRect(); return r.bottom > fy; });
    const anchorRect = anchor?.wrap.getBoundingClientRect();
    const anchorOffsetX = anchorRect ? fx-anchorRect.left : 0;
    const anchorOffsetY = anchorRect ? fy-anchorRect.top : 0;
    const oldScale = this.scale;
    this.scale = Math.max(0.65, Math.min(2.5, this.scale * factor));
    for (let n = 1; n <= this.pages.length; n++) {
      await this.renderPage(n);
    }
    if (root && anchor) { const nextRect=anchor.wrap.getBoundingClientRect(); const ratio=this.scale/oldScale; root.scrollLeft += (nextRect.left+anchorOffsetX*ratio-fx); root.scrollTop += (nextRect.top+anchorOffsetY*ratio-fy); }
    this._updateVisiblePage?.();
    this.clearZoomPreview();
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
