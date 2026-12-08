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
    media.src = fileOrData.type ? URL.createObjectURL(fileOrData) : URL.createObjectURL(fileOrData.blob);

    const handle = document.createElement("div");
    handle.className = "media-drag-handle";
    handle.textContent = "Move";
    handle.title = "Drag to move this media";
    handle.setAttribute("aria-label", "Drag to move media");

    const remove = document.createElement("button");
    remove.className = "remove-media";
    remove.type = "button";
    remove.textContent = "×";
    remove.title = "Remove media";
    remove.addEventListener("click", event => {
      event.stopPropagation();
      el.remove();
      this.changed();
    });

    el.append(media, handle, remove);
    this.attachDrag(handle, el, page);
    page.wrap.append(el);
    return el;
  }

  attachDrag(handle, el, page) {
    let drag = null;

    handle.addEventListener("pointerdown", event => {
      if (event.button !== undefined && event.button !== 0) return;
      const pageRect = page.wrap.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      if (!pageRect.width || !pageRect.height) return;

      event.preventDefault();
      event.stopPropagation();
      el.classList.add("dragging");
      handle.setPointerCapture?.(event.pointerId);
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        pageWidth: pageRect.width,
        pageHeight: pageRect.height,
        left: (elRect.left - pageRect.left) / pageRect.width * 100,
        top: (elRect.top - pageRect.top) / pageRect.height * 100,
        maxLeft: Math.max(0, (pageRect.width - elRect.width) / pageRect.width * 100),
        maxTop: Math.max(0, (pageRect.height - elRect.height) / pageRect.height * 100)
      };
    });

    handle.addEventListener("pointermove", event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      event.preventDefault();
      const dx = (event.clientX - drag.startX) / drag.pageWidth * 100;
      const dy = (event.clientY - drag.startY) / drag.pageHeight * 100;
      el.style.left = Math.max(0, Math.min(drag.maxLeft, drag.left + dx)) + "%";
      el.style.top = Math.max(0, Math.min(drag.maxTop, drag.top + dy)) + "%";
    });

    const finish = event => {
      if (!drag || (event.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
      const moved = Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) > 2;
      drag = null;
      el.classList.remove("dragging");
      if (moved) this.changed();
    };
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    handle.addEventListener("lostpointercapture", () => {
      if (drag) {
        drag = null;
        el.classList.remove("dragging");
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
    document.addEventListener("pointerdown", event => {
      const el = event.target.closest(".media-item");
      if (!el) return;
      document.querySelectorAll(".media-item.selected").forEach(item => item.classList.remove("selected"));
      el.classList.add("selected");
    });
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
            page: i + 1,
            kind: el.dataset.kind,
            left: el.style.left,
            top: el.style.top,
            width: el.style.width,
            height: el.style.height,
            blob
          });
        } catch (error) {
          console.warn("StudyPDF: inserted media could not be saved.", error);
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
