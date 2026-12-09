export class MediaManager {
  constructor(getPages, changed) {
    this.getPages = getPages;
    this.changed = changed;
  }

  createElement(fileOrData, page) {
    const kind = fileOrData.type
      ? (fileOrData.type.startsWith("video/") ? "video" : "image")
      : fileOrData.kind;
    const el = document.createElement("div");
    el.className = "media-item";
    el.dataset.kind = kind;
    Object.assign(el.style, {
      left: fileOrData.left || "12%",
      top: fileOrData.top || "12%",
      width: fileOrData.width || "38%",
      height: fileOrData.height || "28%"
    });

    const media = document.createElement(kind === "video" ? "video" : "img");
    if (kind === "video") {
      media.controls = true;
      media.playsInline = true;
      media.preload = "metadata";
    } else {
      media.alt = "Inserted image or GIF";
      media.draggable = false;
    }
    const objectUrl = URL.createObjectURL(fileOrData.type ? fileOrData : fileOrData.blob);
    el.dataset.objectUrl = objectUrl;
    media.src = objectUrl;

    const remove = document.createElement("button");
    remove.className = "remove-media";
    remove.type = "button";
    remove.textContent = "×";
    remove.title = "Delete media";
    remove.setAttribute("aria-label", "Delete media");
    remove.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      el.remove();
      if (el.dataset.objectUrl) URL.revokeObjectURL(el.dataset.objectUrl);
      this.changed();
    });

    const move = kind === "video" ? document.createElement("div") : null;
    if (move) {
      move.className = "media-move-handle";
      move.textContent = "↔ Move";
      move.title = "Drag to move video";
      move.setAttribute("aria-label", "Move video");
    }

    const resize = document.createElement("div");
    resize.className = "media-resize-handle";
    resize.title = "Drag corner to resize";
    resize.setAttribute("aria-label", "Resize media");

    el.append(media, remove);
    if (move) el.append(move);
    el.append(resize);
    this.attachManipulation(el, resize, page, move);
    page.wrap.append(el);
    return el;
  }

  attachManipulation(el, resize, page, move = null) {
    let gesture = null;
    let pendingVideoDrag = null;
    const begin = (event, mode) => {
      if (event.button !== undefined && event.button !== 0) return;
      const pageRect = page.wrap.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      if (!pageRect.width || !pageRect.height) return;
      event.preventDefault();
      event.stopPropagation();
      el.classList.add("selected", "manipulating");
      el.setPointerCapture?.(event.pointerId);
      gesture = {
        pointerId: event.pointerId,
        mode,
        x: event.clientX,
        y: event.clientY,
        pageW: pageRect.width,
        pageH: pageRect.height,
        left: (rect.left - pageRect.left) / pageRect.width * 100,
        top: (rect.top - pageRect.top) / pageRect.height * 100,
        width: rect.width / pageRect.width * 100,
        height: rect.height / pageRect.height * 100
      };
    };

    el.addEventListener("pointerdown", event => {
      if (event.target.closest(".remove-media,.media-resize-handle")) return;
      // For video, defer drag until the pointer actually moves so a tap still
      // reaches the native play/pause controls.
      if (event.target.closest("video")) {
        pendingVideoDrag = { id: event.pointerId, x: event.clientX, y: event.clientY };
        return;
      }
      begin(event, "move");
    });

    resize.addEventListener("pointerdown", event => begin(event, "resize"));
    move?.addEventListener("pointerdown", event => begin(event, "move"));

    el.addEventListener("pointermove", event => {
      if (!gesture && pendingVideoDrag && event.pointerId === pendingVideoDrag.id) {
        const dx = event.clientX - pendingVideoDrag.x;
        const dy = event.clientY - pendingVideoDrag.y;
        if (Math.hypot(dx, dy) < 7) return;
        const start = pendingVideoDrag;
        pendingVideoDrag = null;
        begin(event, "move");
        if (gesture) { gesture.x = start.x; gesture.y = start.y; }
      }
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      event.preventDefault();
      const dx = (event.clientX - gesture.x) / gesture.pageW * 100;
      const dy = (event.clientY - gesture.y) / gesture.pageH * 100;
      if (gesture.mode === "move") {
        const maxLeft = Math.max(0, 100 - gesture.width);
        const maxTop = Math.max(0, 100 - gesture.height);
        el.style.left = Math.max(0, Math.min(maxLeft, gesture.left + dx)) + "%";
        el.style.top = Math.max(0, Math.min(maxTop, gesture.top + dy)) + "%";
      } else {
        el.style.width = Math.max(8, Math.min(100 - gesture.left, gesture.width + dx)) + "%";
        el.style.height = Math.max(6, Math.min(100 - gesture.top, gesture.height + dy)) + "%";
      }
    });

    const finish = event => {
      if (pendingVideoDrag && (event.pointerId === undefined || event.pointerId === pendingVideoDrag.id)) pendingVideoDrag = null;
      if (!gesture || (event.pointerId !== undefined && event.pointerId !== gesture.pointerId)) return;
      const changed = Math.abs(event.clientX - gesture.x) + Math.abs(event.clientY - gesture.y) > 2;
      gesture = null;
      el.classList.remove("manipulating");
      if (changed) this.changed();
    };
    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);
    el.addEventListener("lostpointercapture", () => {
      if (gesture) {
        gesture = null;
        el.classList.remove("manipulating");
        this.changed();
      }
    });
  }

  add(file, pageNo) {
    const page = this.getPages()[pageNo - 1];
    if (!page) return;
    const el = this.createElement(file, page);
    el.classList.add("selected");
    this.changed();
  }

  attachSelection() {
    this._selectionHandler = event => {
      const el = event.target.closest(".media-item");
      if (!el) {
        document.querySelectorAll(".media-item.selected").forEach(item => item.classList.remove("selected"));
        return;
      }
      document.querySelectorAll(".media-item.selected").forEach(item => item.classList.remove("selected"));
      el.classList.add("selected");
    };
    document.addEventListener("pointerdown", this._selectionHandler);
  }

  dispose() {
    if (this._selectionHandler) {
      document.removeEventListener("pointerdown", this._selectionHandler);
      this._selectionHandler = null;
    }
    for (const page of this.getPages()) {
      for (const el of page.wrap.querySelectorAll(".media-item")) {
        if (el.dataset.objectUrl) {
          URL.revokeObjectURL(el.dataset.objectUrl);
          delete el.dataset.objectUrl;
        }
      }
    }
  }

  async serialize() {
    const items = [];
    for (let i = 0; i < this.getPages().length; i++) {
      const page = this.getPages()[i];
      for (const el of page.wrap.querySelectorAll(".media-item")) {
        const media = el.querySelector("img,video");
        try {
          const blob = await fetch(media.src).then(response => {
            if (!response.ok) throw new Error("Could not read inserted media");
            return response.blob();
          });
          items.push({
            page: i + 1, kind: el.dataset.kind,
            left: el.style.left, top: el.style.top,
            width: el.style.width, height: el.style.height, blob
          });
        } catch (error) {
          throw new Error("Could not save inserted media on page " + (i + 1) + ": " + (error?.message || "media data unavailable"));
        }
      }
    }
    return items;
  }

  restore(items) {
    for (const item of items || []) {
      const page = this.getPages()[item.page - 1];
      if (!page || !item.blob) continue;
      this.createElement(item, page);
    }
  }
}
