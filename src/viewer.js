const byId = id => document.getElementById(id);
const el = {
  viewport: byId('source-viewer'), name: byId('source-name'), open: byId('source-open'),
  message: byId('source-message'), label: byId('page-label'), prev: byId('page-prev'), next: byId('page-next'),
  zoomOut: byId('zoom-out'), zoomIn: byId('zoom-in'), zoomReset: byId('zoom-reset'),
  jump: byId('page-jump'), jumpGroup: byId('source-pages'),
};
const pdfDir = new URL('../vendor/pdf/', import.meta.url);
let pdfModule;

async function loadPDF() {
  if (!pdfModule) {
    pdfModule = import(new URL('pdf.min.mjs', pdfDir)).then(pdf => {
      pdf.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', pdfDir).href;
      return pdf;
    }).catch(error => {
      pdfModule = undefined;
      throw error;
    });
  }
  return pdfModule;
}

export class SourceViewer {
  page = 1;
  zoom = 1;
  source = null;
  pages = [];
  sequence = 0;
  paintSequence = 0;
  cropHandler = null;

  constructor() {
    el.prev.onclick = () => this.move(this.page - 1);
    el.next.onclick = () => this.move(this.page + 1);
    el.jump.onchange = () => this.move(Number(el.jump.value));
    el.zoomOut.onclick = () => this.setZoom(this.zoom - .25);
    el.zoomIn.onclick = () => this.setZoom(this.zoom + .25);
    el.zoomReset.onclick = () => this.setZoom(1);
    this.resizeTimer = null;
    new ResizeObserver(() => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => { if (!this.cropHandler) void this.paint(); }, 120);
    }).observe(el.viewport);
  }

  async open(source, pages) {
    this.cancelCrop();
    if (source && source.id === this.source?.id && (this.pdf || this.image)) {
      this.pages = pages;
      this.page = this.clamp(pages[0]);
      el.viewport.scrollTo(0, 0);
      await this.paint();
      return;
    }
    this.close();
    this.source = source;
    this.pages = pages;
    const sequence = this.sequence;
    if (!source) {
      this.message('연결된 원본을 이 브라우저에서 찾을 수 없어요.');
      return;
    }
    el.name.textContent = source.name;
    el.name.title = source.name;
    this.url = URL.createObjectURL(source.blob);
    el.open.href = this.url;
    el.open.hidden = false;
    this.message('원본을 여는 중이에요.');
    try {
      if (source.kind === 'pdf') {
        const pdfjs = await loadPDF();
        const bytes = await source.blob.arrayBuffer();
        if (sequence !== this.sequence) return;
        this.loading = pdfjs.getDocument({
          data: new Uint8Array(bytes),
          cMapUrl: new URL('cmaps/', pdfDir).href,
          cMapPacked: true,
          standardFontDataUrl: new URL('standard_fonts/', pdfDir).href,
          wasmUrl: new URL('wasm/', pdfDir).href,
          iccUrl: new URL('iccs/', pdfDir).href,
          isEvalSupported: false,
          stopAtErrors: true,
        });
        const document = await this.loading.promise;
        if (sequence !== this.sequence) return;
        this.pdf = document;
      } else {
        const image = new Image();
        image.src = this.url;
        await image.decode();
        if (sequence !== this.sequence) return;
        this.image = image;
      }
      this.page = this.clamp(pages[0]);
      await this.paint();
    } catch {
      if (sequence === this.sequence) this.message('원본 미리보기를 열 수 없어요. 새 탭에서 파일을 확인해 주세요.');
    }
  }

  close() {
    this.sequence++;
    this.paintSequence++;
    this.cancelCrop();
    this.renderTask?.cancel();
    if (this.loading) void this.loading.destroy().catch(() => {});
    if (this.url) URL.revokeObjectURL(this.url);
    this.loading = this.pdf = this.image = this.url = this.source = this.renderTask = null;
    this.zoom = this.page = 1;
    this.pages = [];
    el.name.textContent = '';
    el.name.removeAttribute('title');
    el.open.hidden = true;
    el.open.removeAttribute('href');
    el.viewport.replaceChildren();
    this.toolbar();
    this.message('');
  }

  setPages(pages) {
    this.pages = pages;
    this.toolbar();
    if (this.pdf || this.image) this.message(this.pageMessage());
  }

  clamp(page) {
    return Math.min(this.pdf?.numPages ?? 1, Math.max(1, page || 1));
  }

  move(page) {
    this.cancelCrop();
    this.page = this.clamp(page);
    el.viewport.scrollTo(0, 0);
    void this.paint();
  }

  setZoom(value) {
    this.cancelCrop();
    this.zoom = Math.max(.5, Math.min(3, value));
    void this.paint();
  }

  toolbar() {
    const total = this.pdf?.numPages;
    const ready = Boolean(this.pdf || this.image);
    el.label.textContent = total ? `${this.page} / ${total}쪽` : (this.image ? '사진' : '–');
    el.prev.disabled = !total || this.page <= 1;
    el.next.disabled = !total || this.page >= total;
    el.zoomIn.disabled = !ready || this.zoom >= 3;
    el.zoomOut.disabled = !ready || this.zoom <= .5;
    el.zoomReset.disabled = !ready;
    el.zoomReset.textContent = `${Math.round(this.zoom * 100)}%`;
    if (total && total > 1) {
      const pages = Array.from({ length: total }, (_, index) => index + 1);
      const fragment = document.createDocumentFragment();
      for (const page of pages) {
        const label = `${page}쪽${this.pages.includes(page) ? ' · 문항' : ''}`;
        fragment.append(new Option(label, String(page), false, page === this.page));
      }
      el.jump.replaceChildren(fragment);
      el.jumpGroup.hidden = false;
    } else el.jumpGroup.hidden = true;
  }

  message(text) {
    el.message.textContent = text;
    el.message.hidden = !text;
  }

  pageMessage() {
    return this.pdf && this.pages.some(page => page > this.pdf.numPages)
      ? 'JSON에 PDF 범위를 벗어난 페이지가 있어요. 편집 화면에서 원본 페이지를 확인해 주세요.' : '';
  }

  async paint() {
    if (!(this.pdf || this.image) || !el.viewport.clientWidth) return;
    const paint = ++this.paintSequence;
    this.renderTask?.cancel();
    this.toolbar();
    this.message(this.pageMessage());
    const width = Math.max(120, (el.viewport.clientWidth - 30) * this.zoom);
    try {
      let pdfPage, ratio, nativeWidth;
      if (this.pdf) {
        pdfPage = await this.pdf.getPage(this.page);
        if (paint !== this.paintSequence) return;
        const view = pdfPage.getViewport({ scale: 1 });
        nativeWidth = view.width;
        ratio = view.height / view.width;
      } else {
        nativeWidth = this.image.naturalWidth;
        ratio = this.image.naturalHeight / nativeWidth;
      }
      const canvas = document.createElement('canvas');
      const pixels = Math.min(Math.max(width * devicePixelRatio, Math.min(nativeWidth, 1500)), 2800, 3600 / ratio);
      canvas.width = Math.max(1, Math.round(pixels));
      canvas.height = Math.max(1, Math.round(pixels * ratio));
      canvas.style.width = `${width}px`;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Canvas is unavailable');
      if (pdfPage) {
        const viewport = pdfPage.getViewport({ scale: canvas.width / nativeWidth });
        this.renderTask = pdfPage.render({ canvas, canvasContext: ctx, viewport });
        await this.renderTask.promise;
      } else {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(this.image, 0, 0, canvas.width, canvas.height);
      }
      if (paint !== this.paintSequence) return;
      canvas.dataset.page = String(this.page);
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', this.image ? '원본 사진' : `원본 PDF ${this.page}쪽`);
      el.viewport.replaceChildren(canvas);
    } catch (error) {
      if (paint === this.paintSequence && error.name !== 'RenderingCancelledException') {
        el.viewport.replaceChildren();
        this.message('이 페이지를 미리 볼 수 없어요. 새 탭에서 원본을 열어 주세요.');
      }
    }
  }

  crop(callback) {
    this.cancelCrop();
    const canvas = el.viewport.querySelector('canvas');
    if (!canvas || Number(canvas.dataset.page) !== this.page) return false;
    const page = this.page;
    const box = document.createElement('div');
    box.className = 'crop-box';
    box.hidden = true;
    document.body.append(box);
    this.message('그림으로 저장할 영역을 원본 위에서 드래그하세요. Esc를 누르면 취소돼요.');
    canvas.classList.add('crop-ready');
    const listeners = new AbortController();
    let start;
    const point = event => {
      const bounds = canvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
        y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)),
        bounds,
      };
    };
    this.cropHandler = () => {
      listeners.abort();
      canvas.classList.remove('crop-ready');
      box.remove();
      this.message(this.pageMessage());
    };
    const options = { signal: listeners.signal };
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      start = point(event);
      canvas.setPointerCapture(event.pointerId);
    }, options);
    canvas.addEventListener('pointermove', event => {
      if (!start) return;
      const end = point(event);
      box.hidden = false;
      Object.assign(box.style, {
        left: `${end.bounds.left + Math.min(start.x, end.x)}px`,
        top: `${end.bounds.top + Math.min(start.y, end.y)}px`,
        width: `${Math.abs(end.x - start.x)}px`,
        height: `${Math.abs(end.y - start.y)}px`,
      });
    }, options);
    canvas.addEventListener('pointerup', event => {
      if (!start) return;
      const end = point(event);
      const w = Math.abs(end.x - start.x);
      const h = Math.abs(end.y - start.y);
      if (w < 8 || h < 8) {
        start = null;
        box.hidden = true;
        return;
      }
      const sx = canvas.width / end.bounds.width;
      const sy = canvas.height / end.bounds.height;
      const cut = document.createElement('canvas');
      const scale = Math.min(1, 1300 / Math.max(w * sx, h * sy));
      cut.width = Math.max(1, Math.round(w * sx * scale));
      cut.height = Math.max(1, Math.round(h * sy * scale));
      cut.getContext('2d').drawImage(canvas, Math.min(start.x, end.x) * sx, Math.min(start.y, end.y) * sy, w * sx, h * sy, 0, 0, cut.width, cut.height);
      this.cancelCrop();
      callback({ page, image: cut.toDataURL('image/png') });
    }, options);
    canvas.addEventListener('pointercancel', () => this.cancelCrop(), options);
    window.addEventListener('keydown', event => { if (event.key === 'Escape') this.cancelCrop(); }, options);
    return true;
  }

  cancelCrop() {
    this.cropHandler?.();
    this.cropHandler = null;
  }
}
