import { Minus, MoveHorizontal, Plus } from "lucide-react";
import {
  GlobalWorkerOptions,
  getDocument,
  PDFDataRangeTransport,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { scrollParentOf } from "../../scrollParent";
import { NearView } from "./nearView";

GlobalWorkerOptions.workerSrc = workerUrl;

/** The PDF's own zoom: 1 fits a page to the panel's width; pinch and the buttons go up to 4. */
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
/** Each press of Zoom in or Zoom out. */
const ZOOM_STEP = 1.25;

/** Pixels per CSS pixel a page is drawn with at least: sharp on a 1x screen too, and when pinch-zoomed. */
const MIN_PIXEL_RATIO = 2;
/** The most pixels one canvas gets: WebKit (iOS) draws nothing on a canvas above about 16.7 million. */
const MAX_CANVAS_PIXELS = 16_000_000;
/**
 * A page longer than this, by its own width and in pixels of the screen, is drawn in bands, each as it comes near: on
 * one canvas a sheet of 900 rows was blurred.
 */
const BAND_SHAPE = 1.5;
const BAND_HEIGHT = 1000;
/** Browsers draw nothing on a canvas longer than this on one side. */
const MAX_CANVAS_SIDE = 16_000;
/** A workbook's sheet at 100%, as in Excel: this many pixels of the screen for each of its points. */
const SHEET_SIZE = 4 / 3;
/** How long the panel's width and the screen's density must hold before drawn pages are drawn again. */
const REDRAW_AFTER_MS = 200;
/** A drawn page is drawn again when its canvas has less than this share of the pixels its place needs now. */
const REDRAW_BELOW = 0.95;
/**
 * The bytes PDF.js asks for at a time (its own default). Small, because before the first page PDF.js looks up the last
 * one, which in a flat page list means reading every page's entry: with 512 KB a read, a 40-page scan cost 21 MB first.
 */
const RANGE_CHUNK = 64 * 1024;

/** A PDF's bytes, read as PDF.js asks for them: its size, and any part of it. */
export interface PdfSource {
  readonly size: number;
  readonly read: (begin: number, end: number) => Promise<Uint8Array>;
}

/** The panel's edge around the pages (`p-2`). */
const EDGE_PX = 8;

/** The pages' width at a zoom; `sheetWidth` as in the component. */
const widthAt = (zoom: number, sheetWidth: number | null): string =>
  sheetWidth === null ? `${zoom * 100}%` : `${zoom * sheetWidth}px`;

/** A workbook's sheet: its name, and its first and last page. */
export interface PdfSheet {
  readonly name: string;
  readonly from: number;
  readonly to: number;
}

/** The sheets of a workbook's PDF, from its outline; none when it has no outline that PDF.js can follow. */
async function sheetsOf(pdf: PDFDocumentProxy): Promise<readonly PdfSheet[]> {
  const outline = (await pdf.getOutline()) ?? [];
  const begins = await Promise.all(
    outline.map(async ({ title, dest }) => {
      const [page] = (typeof dest === "string" ? await pdf.getDestination(dest) : dest) ?? [];
      return page == null ? [] : [{ name: title, from: (await pdf.getPageIndex(page)) + 1 }];
    }),
  );
  return begins
    .flat()
    .map((sheet, index, all) => ({ ...sheet, to: (all[index + 1]?.from ?? pdf.numPages + 1) - 1 }));
}

/**
 * A PDF drawn by the app with PDF.js (#2785), the same in every window: the desktop window showed a frame with the
 * file blank, and iOS shows no PDF inside a page. Each page is a canvas as wide as the panel, drawn when it comes
 * near the view and let go of far from it; one not drawn holds its place, at the first page's shape at first. A drawn
 * page is drawn again when the panel grows or the screen's density changes (zoom, another screen): one drawn for a
 * narrower panel was stretched, blurred.
 * PDF.js reads only the parts of the file it needs, as it needs them: the file's index and the pages drawn, so the
 * first page of a large PDF shows after a few reads, not after the whole file came over the link.
 */
export default function PdfView({
  source,
  name,
  onSheets,
  sheet,
  onFailed,
}: {
  readonly source: PdfSource;
  readonly name: string;
  /** For a workbook's PDF: hears its sheets, and shows one at a time, `sheet`, in its own size. */
  readonly onSheets?: (sheets: readonly PdfSheet[]) => void;
  readonly sheet?: PdfSheet;
  /** PDF.js could not read or draw it: the viewer offers Open and Download instead. */
  readonly onFailed: (reason: string) => void;
}): ReactNode {
  const root = useRef<HTMLDivElement | null>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const zoomNow = useRef(MIN_ZOOM);
  /** The shown sheet's width at 100%; null for any other PDF, whose pages are as wide as the panel then. */
  const [sheetWidth, setSheetWidth] = useState<number | null>(null);
  const sheetWidthNow = useRef<number | null>(null);

  /**
   * Sets the PDF's zoom (the pages' width against the panel's, a sheet's against its own), keeping the point `at` (a
   * screen point; the middle of the view without one) where it is. The pages are drawn again, sharp, once the new width
   * holds.
   */
  const zoomTo = useCallback((next: number, at?: { readonly x: number; readonly y: number }) => {
    const element = host.current;
    if (element === null) return;
    const before = zoomNow.current;
    const sheet = sheetWidthNow.current;
    // A sheet wider than the panel can be made smaller, until it fits.
    const scroller = scrollParentOf(element);
    const room = scroller?.clientWidth ?? window.innerWidth;
    const least = sheet === null ? MIN_ZOOM : Math.min(MIN_ZOOM, (room - 2 * EDGE_PX) / sheet);
    const after = Math.min(MAX_ZOOM, Math.max(least, next));
    if (after === before) return;
    const box = scroller?.getBoundingClientRect();
    const anchor =
      box === undefined
        ? { x: 0, y: 0 }
        : at === undefined
          ? { x: box.width / 2, y: box.height / 2 }
          : { x: at.x - box.left, y: at.y - box.top };
    const left = (scroller?.scrollLeft ?? 0) + anchor.x;
    const top = (scroller?.scrollTop ?? 0) + anchor.y;
    zoomNow.current = after;
    element.style.width = widthAt(after, sheet);
    if (scroller !== null) {
      scroller.scrollLeft = (left * after) / before - anchor.x;
      scroller.scrollTop = (top * after) / before - anchor.y;
    }
    setZoom(after);
  }, []);

  // Two fingers zoom the PDF, not the screen: the screen's own zoom (stopped by `touch-action` below) took the viewer's
  // Back off the screen on an iPhone, with no way back but pinching out (#93).
  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    let start: { readonly distance: number; readonly zoom: number } | null = null;
    const fingers = (touches: TouchList) => {
      const a = touches.item(0);
      const b = touches.item(1);
      if (a === null || b === null) return null;
      return {
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        middle: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 },
      };
    };
    const onStart = (event: TouchEvent): void => {
      const two = event.touches.length === 2 ? fingers(event.touches) : null;
      start =
        two === null || two.distance === 0
          ? null
          : { distance: two.distance, zoom: zoomNow.current };
    };
    const onMove = (event: TouchEvent): void => {
      if (start === null || event.touches.length !== 2) return;
      const two = fingers(event.touches);
      if (two !== null) zoomTo((start.zoom * two.distance) / start.distance, two.middle);
    };
    const onEnd = (event: TouchEvent): void => {
      if (event.touches.length < 2) start = null;
    };
    element.addEventListener("touchstart", onStart, { passive: true });
    element.addEventListener("touchmove", onMove, { passive: true });
    element.addEventListener("touchend", onEnd, { passive: true });
    element.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      element.removeEventListener("touchstart", onStart);
      element.removeEventListener("touchmove", onMove);
      element.removeEventListener("touchend", onEnd);
      element.removeEventListener("touchcancel", onEnd);
    };
  }, [zoomTo]);

  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    let stopped = false;
    const failed = (failure: unknown): void => {
      if (!stopped) onFailed(failure instanceof Error ? failure.message : String(failure));
    };
    const view = new NearView(scrollParentOf(element));
    let resized: ResizeObserver | null = null;
    let redrawTimer: ReturnType<typeof setTimeout> | null = null;
    /** Each drawn page's latest draw: an older one that ends later does not replace it. */
    const draws = new Map<number, number>();
    const ratio = (): number => Math.max(window.devicePixelRatio, MIN_PIXEL_RATIO);
    const draw = async (
      pdf: PDFDocumentProxy,
      number: number,
      slot: HTMLElement,
    ): Promise<void> => {
      const turn = (draws.get(number) ?? 0) + 1;
      draws.set(number, turn);
      const page = await pdf.getPage(number);
      if (stopped || draws.get(number) !== turn) return;
      const width = Math.max(1, slot.clientWidth);
      const natural = page.getViewport({ scale: 1 });
      const height = (width * natural.height) / natural.width;
      const bands = Math.ceil(height / Math.max(width * BAND_SHAPE, BAND_HEIGHT));
      let scale = (width / natural.width) * ratio();
      const pixels = (natural.width * natural.height * scale * scale) / bands;
      if (pixels > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
      scale = Math.min(scale, MAX_CANVAS_SIDE / natural.width);
      const whole = page.getViewport({ scale });
      const tall = Math.ceil(whole.height / bands);
      const drawBand = async (band: number): Promise<HTMLCanvasElement> => {
        const canvas = window.document.createElement("canvas");
        canvas.width = Math.floor(whole.width);
        canvas.height = Math.floor(Math.min(tall, whole.height - band * tall));
        canvas.className = "block h-auto w-full";
        const viewport = page.getViewport({ scale, offsetY: -band * tall });
        await page.render({ canvas, viewport }).promise;
        return canvas;
      };
      const drawn: HTMLElement[] = bands === 1 ? [await drawBand(0)] : [];
      if (stopped || draws.get(number) !== turn) return;
      for (const old of slot.children) view.forget(old);
      slot.style.aspectRatio = `${whole.width} / ${whole.height}`;
      slot.dataset.drawn = String(Math.floor(whole.width));
      if (bands > 1)
        for (let band = 0; band < bands; band += 1) {
          const place = window.document.createElement("div");
          place.style.aspectRatio = `${whole.width} / ${Math.min(tall, whole.height - band * tall)}`;
          drawn.push(place);
          view.whenNear(place, () => {
            drawBand(band).then((canvas) => {
              if (!stopped) place.replaceChildren(canvas);
            }, failed);
          });
        }
      slot.replaceChildren(...drawn);
    };
    /**
     * Draws a page as it comes near the view, and lets go of it far away: each takes some 10 MB, up to 60 when zoomed in,
     * so a long PDF read to its end held gigabytes, and a zoom drew all of it again at once.
     */
    const drawNear = (pdf: PDFDocumentProxy, number: number, slot: HTMLElement): void =>
      view.whenNear(slot, () => {
        draw(pdf, number, slot).catch(failed);
        view.whenFar(slot, () => {
          draws.set(number, (draws.get(number) ?? 0) + 1);
          for (const old of slot.children) view.forget(old);
          // WebKit gives a canvas's memory back at once only when it has no size.
          for (const canvas of slot.querySelectorAll("canvas")) canvas.width = 0;
          slot.replaceChildren();
          slot.removeAttribute("data-drawn");
          pdf.getPage(number).then(
            (page) => page.cleanup(),
            () => undefined,
          );
          drawNear(pdf, number, slot);
        });
      });
    /** Draws again each drawn page whose canvas has too few pixels for its place now. */
    const redrawSharp = (pdf: PDFDocumentProxy): void => {
      for (const slot of element.querySelectorAll<HTMLElement>("[data-page]")) {
        if (slot.dataset.drawn === undefined) continue;
        const needed = Math.min(slot.clientWidth * ratio(), Math.sqrt(MAX_CANVAS_PIXELS));
        if (Number(slot.dataset.drawn) >= needed * REDRAW_BELOW) continue;
        draw(pdf, Number(slot.dataset.page), slot).catch(failed);
      }
    };
    const watchDensity = (pdf: PDFDocumentProxy): void => {
      // Fires once when the density leaves this value (zoom, another screen); then it watches the new one.
      window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
        "change",
        () => {
          if (stopped) return;
          redrawSharp(pdf);
          watchDensity(pdf);
        },
        { once: true },
      );
    };
    // PDF.js asks for the parts it needs (the file's index at its end, then each drawn page's objects), and only those:
    // no fetching of the rest ahead, which on a phone would hold the whole file in memory for pages never looked at.
    const transport = new PDFDataRangeTransport(source.size, null);
    transport.requestDataRange = (begin: number, end: number): void => {
      source.read(begin, end).then((chunk) => {
        if (!stopped) transport.onDataRange(begin, chunk);
      }, failed);
    };
    const loading = getDocument({
      range: transport,
      rangeChunkSize: RANGE_CHUNK,
      disableAutoFetch: true,
      disableStream: true,
    });
    loading.promise
      .then(async (pdf) => {
        if (stopped) return;
        const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
        const sheets = onSheets === undefined ? [] : await sheetsOf(pdf);
        if (stopped) return;
        const slots = Array.from({ length: pdf.numPages }, (_, index) => {
          const slot = window.document.createElement("div");
          slot.dataset.page = String(index + 1);
          slot.setAttribute("role", "img");
          slot.setAttribute("aria-label", `Page ${index + 1} of ${pdf.numPages}`);
          slot.className = "w-full bg-white shadow-sm";
          slot.style.aspectRatio = `${first.width} / ${first.height}`;
          slot.hidden = sheets.length > 0;
          drawNear(pdf, index + 1, slot);
          return slot;
        });
        element.replaceChildren(...slots);
        setPdf(pdf);
        onSheets?.(sheets);
        // The panel grew (or the window, or the app's zoom changed its width): drawn pages are drawn again once it holds.
        let width = element.clientWidth;
        resized = new ResizeObserver(() => {
          const before = width;
          width = element.clientWidth;
          if (width <= before) return;
          if (redrawTimer !== null) clearTimeout(redrawTimer);
          redrawTimer = setTimeout(() => {
            redrawTimer = null;
            if (!stopped) redrawSharp(pdf);
          }, REDRAW_AFTER_MS);
        });
        resized.observe(element);
        watchDensity(pdf);
      })
      .catch(failed);
    return () => {
      stopped = true;
      view.stop();
      resized?.disconnect();
      if (redrawTimer !== null) clearTimeout(redrawTimer);
      void loading.destroy();
      // Destroying the loading task closes the document and its worker.
    };
  }, [source, onSheets, onFailed]);

  // Only the pages of the sheet are there, from its top left and in its own size.
  useEffect(() => {
    const element = host.current;
    if (element === null || pdf === null || sheet === undefined) return;
    let stopped = false;
    pdf.getPage(sheet.from).then(
      (page) => {
        if (stopped) return;
        const { width, height } = page.getViewport({ scale: 1 });
        for (const slot of element.querySelectorAll<HTMLElement>("[data-page]")) {
          const number = Number(slot.dataset.page);
          slot.hidden = number < sheet.from || number > sheet.to;
          if (!slot.hidden && slot.dataset.drawn === undefined)
            slot.style.aspectRatio = `${width} / ${height}`;
        }
        zoomNow.current = MIN_ZOOM;
        sheetWidthNow.current = width * SHEET_SIZE;
        element.style.width = widthAt(MIN_ZOOM, sheetWidthNow.current);
        setZoom(MIN_ZOOM);
        setSheetWidth(sheetWidthNow.current);
        scrollParentOf(element)?.scrollTo({ top: 0, left: 0 });
      },
      (failure: unknown) => {
        if (!stopped) onFailed(failure instanceof Error ? failure.message : String(failure));
      },
    );
    return () => {
      stopped = true;
    };
  }, [pdf, sheet, onFailed]);

  return (
    <div
      ref={root}
      role="document"
      aria-label={name}
      className="flex touch-pan-x touch-pan-y flex-col gap-2 p-2"
    >
      {pdf === null && <p className="text-sm text-t3">Drawing the PDF…</p>}
      {pdf !== null && (
        <div
          role="toolbar"
          aria-label="Zoom"
          className="sticky top-0 left-0 z-10 flex w-fit items-center gap-0.5 self-start rounded-md border border-l2 bg-panel p-0.5 shadow-sm"
        >
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="Zoom out"
            disabled={sheetWidth === null && zoom <= MIN_ZOOM}
            onClick={() => zoomTo(zoom / ZOOM_STEP)}
          >
            <Minus />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`Fit to width (now ${Math.round(zoom * 100)}%)`}
            disabled={sheetWidth === null && zoom === MIN_ZOOM}
            onClick={() => zoomTo(sheetWidth === null ? MIN_ZOOM : 0)}
          >
            <MoveHorizontal /> {Math.round(zoom * 100)}%
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="Zoom in"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => zoomTo(zoom * ZOOM_STEP)}
          >
            <Plus />
          </Button>
        </div>
      )}
      <div
        ref={host}
        className="flex flex-col gap-2"
        style={{ width: widthAt(zoom, sheetWidth) }}
      />
    </div>
  );
}
