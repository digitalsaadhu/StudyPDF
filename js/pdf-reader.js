export class PDFReader {
  constructor({ container, onPageCount, onPage }) {
    this.container = container;
    this.onPageCount = onPageCount;
    this.onPage = onPage;
    this.pdf = null;
    this.scale = 1.25;
    this.pages = [];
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

    for (let n = 1; n <= this.pdf.numPages; n++) {
      const wrap = document.createElement("div");
      wrap.className = "pdf-page";
      wrap.dataset.page = n;

      const canvas = document.createElement("canvas");
      const text = document.createElement("div");
      const draw = document.createElement("canvas");
      canvas.className = "pdf-canvas";
      text.className = "text-layer";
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

    p.canvas.width = viewport.width * ratio;
    p.canvas.height = viewport.height * ratio;
    p.canvas.style.width = `${viewport.width}px`;
    p.canvas.style.height = `${viewport.height}px`;
    p.wrap.style.width = `${viewport.width}px`;
    p.wrap.style.height = `${viewport.height}px`;

    for (const canvas of [p.canvas, p.draw]) {
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      canvas.width = viewport.width * ratio;
      canvas.height = viewport.height * ratio;
      const context = canvas.getContext("2d");
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    p.text.style.width = `${viewport.width}px`;
    p.text.style.height = `${viewport.height}px`;

    await page.render({
      canvasContext: p.canvas.getContext("2d"),
      viewport
    }).promise;

    // Text extraction is optional. Invalid text metadata must not stop
    // an otherwise renderable PDF page from opening.
    p.text.replaceChildren();
    try {
      const textContent = await page.getTextContent();
      const items = Array.isArray(textContent?.items) ? textContent.items : [];

      const measureCanvas=document.createElement("canvas");
      const measure=measureCanvas.getContext("2d");
      for (const item of items) {
        if (typeof item?.str !== "string" || !item.str) continue;
        const transform=item.transform;
        if (!transform || transform.length<6) continue;
        try {
          const tx=pdfjsLib.Util.transform(viewport.transform,transform);
          const fontHeight=Math.hypot(tx[2],tx[3]) || Math.abs((Number(item.height)||10)*this.scale);
          const style=textContent.styles?.[item.fontName]||{};
          const fontFamily=style.fontFamily||"sans-serif";
          measure.font=`${fontHeight}px ${fontFamily}`;
          const chars=[...item.str];
          const measured=chars.map(ch=>Math.max(0.01,measure.measureText(ch).width));
          const total=measured.reduce((a,b)=>a+b,0)||1;
          const itemWidth=Math.abs((Number(item.width)||total/this.scale)*this.scale);
          let cursor=tx[4];
          chars.forEach((ch,i)=>{
            const span=document.createElement("span");
            const width=itemWidth*(measured[i]/total);
            span.textContent=ch;
            span.dataset.char=ch;
            Object.assign(span.style,{left:`${cursor}px`,top:`${tx[5]-fontHeight}px`,width:`${width}px`,height:`${fontHeight*1.2}px`,fontSize:`${fontHeight}px`,fontFamily,transform:"none"});
            p.text.append(span);
            cursor+=width;
          });
        } catch(itemError) {
          console.warn(`StudyPDF: skipped an invalid text item on page ${n}.`,itemError);
        }
      }
    } catch (error) {
      console.warn(`StudyPDF: text layer skipped on page ${n}.`, error);
    }

    this.onPage?.(n);
  }

  goTo(n) {
    n = Math.max(1, Math.min(this.pdf?.numPages || 1, Number(n) || 1));
    this.pages[n - 1]?.wrap.scrollIntoView({ behavior: "smooth", block: "start" });
    this.onPage?.(n);
  }

  async zoom(factor) {
    this.scale = Math.max(0.65, Math.min(2.5, this.scale * factor));
    for (let n = 1; n <= this.pages.length; n++) {
      await this.renderPage(n);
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
