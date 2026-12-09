export class AnnotationManager {
  constructor(getPages, changed) {
    this.getPages = getPages;
    this.changed = changed;
    this.tool = null;
    this.penColor = "#e53935";
    this.penWidth = 3;
    this.markerColor = "#ffeb3b";
    this.markerWidth = 16;
    this.markerOpacity = 30;
    this.undoStack = [];
    this.redoStack = [];
    this.historyBytes = 0;
    this.maxHistoryBytes = 24 * 1024 * 1024;
    this.active = null;
    this.stylusEnabled = true;
  }

  setStylusEnabled(enabled) { this.stylusEnabled = !!enabled; }

  setTool(tool) { this.tool = tool; }

  attach() {
    for (const page of this.getPages()) {
      const canvas = page.draw;
      canvas.style.touchAction = "pan-y pinch-zoom";
      canvas.addEventListener("pointerdown", event => this.start(event, page));
      canvas.addEventListener("pointermove", event => this.move(event));
      canvas.addEventListener("pointerup", event => this.end(event));
      canvas.addEventListener("pointercancel", event => this.end(event));
    }
  }

  pos(event, canvas) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top
    };
  }

  snapshot(page) {
    // Keep redo history until a stroke is actually committed. A cancelled
    // pointer gesture must not destroy the user's redo chain.
    const data = page.draw.getContext("2d").getImageData(0, 0, page.draw.width, page.draw.height);
    const snapshot = { canvas: page.draw, data, bytes: data.data.byteLength };
    this.undoStack.push(snapshot);
    this.historyBytes += snapshot.bytes;
    this.trimHistory();
    return snapshot;
  }

  trimHistory() {
    while (this.historyBytes > this.maxHistoryBytes) {
      const oldest = this.undoStack.length ? this.undoStack.shift() : this.redoStack.shift();
      if (!oldest) break;
      this.historyBytes -= oldest.bytes || 0;
    }
  }

  start(event, page) {
    if (event.pointerType !== (this.stylusEnabled ? "pen" : "touch") || !["pen", "marker", "eraser"].includes(this.tool)) return;
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    const canvas = page.draw;
    const ctx = canvas.getContext("2d");
    const point = this.pos(event, canvas);
    const snapshot = this.snapshot(page);

    this.active = {
      page, canvas, ctx, pointerId: event.pointerId,
      snapshot,
      points: [point],
      base: snapshot.data,
      tool: this.tool,
      color: this.tool === "marker" ? this.markerColor : this.penColor,
      width: this.tool === "marker" ? this.markerWidth : this.penWidth,
      opacity: this.markerOpacity
    };
    try { canvas.setPointerCapture(event.pointerId); } catch {}
    this.renderActive();
  }

  move(event) {
    const active = this.active;
    if (!active || event.pointerId !== active.pointerId) return;
    event.preventDefault();
    const point = this.pos(event, active.canvas);
    const last = active.points[active.points.length - 1];
    if (Math.hypot(point.x - last.x, point.y - last.y) < 0.6) return;
    active.points.push(point);
    this.renderActive();
  }

  renderActive() {
    const a = this.active;
    if (!a) return;
    const {ctx, canvas, base, points, tool, color, width, opacity} = a;
    ctx.putImageData(base, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
    ctx.globalAlpha = tool === "marker" ? opacity / 100 : 1;
    ctx.strokeStyle = tool === "eraser" ? "#000" : color;
    // A freehand highlighter is broad and translucent, not simply a thick opaque pen.
    ctx.lineWidth = tool === "marker" ? width : tool === "eraser" ? Math.max(width * 5, 12) : width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    if (points.length === 1) {
      ctx.lineTo(points[0].x + 0.5, points[0].y + 0.5);
    } else {
      for (let i = 1; i < points.length; i++) {
        const prev = points[i - 1], curr = points[i];
        const midX = (prev.x + curr.x) / 2;
        const midY = (prev.y + curr.y) / 2;
        ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
      }
      const last = points[points.length - 1];
      ctx.lineTo(last.x, last.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  end(event) {
    const a = this.active;
    if (!a || (event?.pointerId !== undefined && event.pointerId !== a.pointerId)) return;
    this.active = null;
    if (event?.type === "pointercancel") {
      a.ctx.putImageData(a.base, 0, 0);
      const index = this.undoStack.lastIndexOf(a.snapshot);
      if (index !== -1) {
        this.undoStack.splice(index, 1);
        this.historyBytes -= a.snapshot.bytes;
      }
      return;
    }
    for (const item of this.redoStack) this.historyBytes -= item.bytes || 0;
    this.redoStack = [];
    a.canvas.dataset.hasDrawing = "1";
    this.changed();
  }

  undo() {
    const snapshot = this.undoStack.pop();
    if (!snapshot) return;
    const data = snapshot.canvas.getContext("2d").getImageData(0, 0, snapshot.canvas.width, snapshot.canvas.height);
    const redo = { canvas: snapshot.canvas, data, bytes: data.data.byteLength };
    this.redoStack.push(redo);
    this.historyBytes += redo.bytes - (snapshot.bytes || 0);
    this.restore(snapshot);
    this.trimHistory();
  }

  redo() {
    const snapshot = this.redoStack.pop();
    if (!snapshot) return;
    const data = snapshot.canvas.getContext("2d").getImageData(0, 0, snapshot.canvas.width, snapshot.canvas.height);
    const undo = { canvas: snapshot.canvas, data, bytes: data.data.byteLength };
    this.undoStack.push(undo);
    this.historyBytes += undo.bytes - (snapshot.bytes || 0);
    this.restore(snapshot);
    this.trimHistory();
  }

  restore(snapshot) {
    const canvas = snapshot.canvas;
    canvas.getContext("2d").putImageData(snapshot.data, 0, 0);
    canvas.dataset.hasDrawing = "1";
    this.changed();
  }

  serialize() {
    return this.getPages().map((page, index) => ({page: index + 1, draw: page.draw.toDataURL()}));
  }

  async restoreData(items) {
    for (const item of items || []) {
      const canvas = this.getPages()[item.page - 1]?.draw;
      if (!canvas) continue;
      await new Promise(resolve => {
        const image = new Image();
        image.onload = () => {
          const ctx = canvas.getContext("2d");
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          ctx.restore();
          canvas.dataset.hasDrawing = "1";
          resolve();
        };
        image.onerror = resolve;
        image.src = item.draw;
      });
    }
  }
}