import React from 'react';
import { toSvg } from 'html-to-image';

type SvgOptions = NonNullable<Parameters<typeof toSvg>[1]>;

export interface CapturePngOptions extends SvgOptions {
  pixelRatio?: number;
  backgroundColor?: string;
  skipAutoScale?: boolean;
}

const WORKER_SCRIPT = `
const intervals = new Map();
self.onmessage = function(e) {
  const data = e.data || {};
  if (data.type === 'delay') {
    setTimeout(function() {
      self.postMessage({ type: 'delay', id: data.id });
    }, Math.max(0, Number(data.ms) || 0));
  } else if (data.type === 'startHeartbeat') {
    if (intervals.has(data.id)) clearInterval(intervals.get(data.id));
    const timer = setInterval(function() {
      self.postMessage({ type: 'ping', id: data.id });
    }, Math.max(100, Number(data.ms) || 250));
    intervals.set(data.id, timer);
  } else if (data.type === 'stopHeartbeat') {
    if (intervals.has(data.id)) {
      clearInterval(intervals.get(data.id));
      intervals.delete(data.id);
    }
  }
};
`;

let sharedWorker: Worker | null = null;
let sharedWorkerFailed = false;
let nextRequestId = 1;
const pendingDelays = new Map<number, () => void>();

function getTimerWorker(): Worker | null {
  if (sharedWorkerFailed) return null;
  if (sharedWorker) return sharedWorker;
  if (typeof window === 'undefined' || typeof Worker === 'undefined' || typeof Blob === 'undefined') {
    sharedWorkerFailed = true;
    return null;
  }

  try {
    const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    const worker = new Worker(workerUrl);
    URL.revokeObjectURL(workerUrl);

    worker.onmessage = (event: MessageEvent) => {
      const data = event.data;
      if (data?.type === 'delay') {
        const resolver = pendingDelays.get(data.id);
        if (resolver) {
          pendingDelays.delete(data.id);
          resolver();
        }
      }
    };

    worker.onerror = () => {
      // Fall back safely if worker errors at runtime
      sharedWorkerFailed = true;
      sharedWorker = null;
      pendingDelays.forEach((resolve) => resolve());
      pendingDelays.clear();
    };

    sharedWorker = worker;
    return sharedWorker;
  } catch {
    sharedWorkerFailed = true;
    return null;
  }
}

/**
 * Yields to the browser event loop using MessageChannel so React commits,
 * useLayoutEffect, and microtasks flush immediately even when the page is in background
 * (where requestAnimationFrame is completely suspended).
 */
export function yieldToEventLoop(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise((resolve) => {
      try {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel.port1.close();
          channel.port2.close();
          resolve();
        };
        channel.port2.postMessage(null);
      } catch {
        setTimeout(resolve, 0);
      }
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Background-safe timer backed by a Web Worker so background-tab setTimeout throttling
 * (1s–60s clamping in Chrome/Edge) does not stall timetable exports.
 */
export function waitBackgroundSafe(ms: number): Promise<void> {
  const duration = Math.max(0, ms);
  const worker = getTimerWorker();
  if (!worker) {
    return new Promise((resolve) => setTimeout(resolve, duration));
  }

  return new Promise((resolve) => {
    const id = nextRequestId++;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      pendingDelays.delete(id);
      resolve();
    };

    pendingDelays.set(id, done);
    try {
      worker.postMessage({ type: 'delay', id, ms: duration });
    } catch {
      pendingDelays.delete(id);
      setTimeout(done, duration);
    }
  });
}

function startWorkerHeartbeat(intervalMs = 250): () => void {
  const worker = getTimerWorker();
  if (!worker) return () => {};
  const id = nextRequestId++;
  try {
    worker.postMessage({ type: 'startHeartbeat', id, ms: intervalMs });
  } catch {
    return () => {};
  }
  return () => {
    try {
      worker.postMessage({ type: 'stopHeartbeat', id });
    } catch {
      // ignore
    }
  };
}

/**
 * Runs an async export job inside a Web Lock + Worker heartbeat session so Chromium
 * keeps the page active instead of freezing or aggressively throttling it in background tabs.
 */
export async function runWithBackgroundExportSession<T>(task: () => Promise<T>): Promise<T> {
  const stopHeartbeat = startWorkerHeartbeat(250);
  const lockName = `vialivre_timetable_export_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  try {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return await navigator.locks.request(lockName, { mode: 'exclusive' }, async () => {
        return await task();
      });
    }
    return await task();
  } finally {
    stopHeartbeat();
  }
}

/**
 * Waits via MessageChannel until React has mounted/updated the target ref with the expected
 * `data-render-seq` attribute (zero requestAnimationFrame dependency).
 */
export async function waitForRenderSequence(
  ref: React.RefObject<HTMLElement | null>,
  expectedSeq: number,
  maxWaitMs = 2500
): Promise<HTMLElement | null> {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    const el = ref.current;
    if (el && el.getAttribute('data-render-seq') === String(expectedSeq)) {
      // Flush one more macrotask so AutoFitText's follow-up state update settles
      await yieldToEventLoop();
      return ref.current || el;
    }
    await yieldToEventLoop();
  }
  return ref.current;
}

/**
 * Waits for fonts and <img> elements inside a poster node to finish loading without using
 * requestAnimationFrame or throttled main-thread timers.
 */
export async function waitForNodeReadyForCapture(
  node: HTMLElement,
  options?: { settleMs?: number; imageTimeoutMs?: number }
): Promise<void> {
  const settleMs = options?.settleMs ?? 45;
  const imageTimeoutMs = options?.imageTimeoutMs ?? 3000;

  await yieldToEventLoop();

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => undefined),
      waitBackgroundSafe(800),
    ]);
  }

  const images = Array.from(node.querySelectorAll('img')).filter((img) => !img.complete);
  if (images.length > 0) {
    await Promise.race([
      Promise.all(
        images.map(
          (img) =>
            new Promise<void>((resolve) => {
              const onDone = () => {
                img.removeEventListener('load', onDone);
                img.removeEventListener('error', onDone);
                resolve();
              };
              img.addEventListener('load', onDone, { once: true });
              img.addEventListener('error', onDone, { once: true });
            })
        )
      ),
      waitBackgroundSafe(imageTimeoutMs),
    ]);
  }

  if (settleMs > 0) {
    await waitBackgroundSafe(settleMs);
  }
}

function getElementDimensions(node: HTMLElement, options: CapturePngOptions): { width: number; height: number } {
  const win = node.ownerDocument?.defaultView || window;
  const style = win.getComputedStyle(node);
  const leftBorder = parseFloat(style.borderLeftWidth || '0') || 0;
  const rightBorder = parseFloat(style.borderRightWidth || '0') || 0;
  const topBorder = parseFloat(style.borderTopWidth || '0') || 0;
  const bottomBorder = parseFloat(style.borderBottomWidth || '0') || 0;

  const width = options.width || node.clientWidth + leftBorder + rightBorder;
  const height = options.height || node.clientHeight + topBorder + bottomBorder;
  return { width, height };
}

function clampCanvasDimensions(canvas: HTMLCanvasElement): void {
  const MAX_DIM = 16384;
  if (canvas.width > MAX_DIM || canvas.height > MAX_DIM) {
    if (canvas.width > MAX_DIM && canvas.height > MAX_DIM) {
      if (canvas.width > canvas.height) {
        canvas.height *= MAX_DIM / canvas.width;
        canvas.width = MAX_DIM;
      } else {
        canvas.width *= MAX_DIM / canvas.height;
        canvas.height = MAX_DIM;
      }
    } else if (canvas.width > MAX_DIM) {
      canvas.height *= MAX_DIM / canvas.width;
      canvas.width = MAX_DIM;
    } else {
      canvas.width *= MAX_DIM / canvas.height;
      canvas.height = MAX_DIM;
    }
  }
}

function loadImageBackgroundSafe(svgDataUrl: string, timeoutMs = 15000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(img);
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error('Erro ao decodificar imagem da grade'));
    };

    img.onload = () => {
      const decodePromise =
        typeof img.decode === 'function'
          ? img.decode().catch(() => undefined)
          : Promise.resolve();
      decodePromise.then(() => {
        yieldToEventLoop().then(finish);
      });
    };

    img.onerror = (event) => fail(event);
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.src = svgDataUrl;

    waitBackgroundSafe(timeoutMs).then(() => {
      if (!settled) {
        if (img.complete && img.naturalWidth > 0) {
          finish();
        } else {
          fail(new Error('Tempo limite excedido ao renderizar grade horária'));
        }
      }
    });
  });
}

/**
 * Captures a DOM element to a high-resolution PNG Data URL without using `requestAnimationFrame`
 * (html-to-image's built-in `toPng` waits on `requestAnimationFrame` inside `createImage`, which
 * stalls indefinitely whenever the browser tab is in the background).
 */
export async function captureElementToPngDataUrl(
  node: HTMLElement,
  options: CapturePngOptions = {}
): Promise<string> {
  const { width, height } = getElementDimensions(node, options);
  const svgDataUrl = await toSvg(node, options);
  const img = await loadImageBackgroundSafe(svgDataUrl);

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Contexto Canvas 2D indisponível');
  }

  const ratio = options.pixelRatio || (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;
  const canvasWidth = options.canvasWidth || width;
  const canvasHeight = options.canvasHeight || height;

  canvas.width = canvasWidth * ratio;
  canvas.height = canvasHeight * ratio;

  if (!options.skipAutoScale) {
    clampCanvasDimensions(canvas);
  }

  if (options.backgroundColor) {
    context.fillStyle = options.backgroundColor;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  context.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0]?.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binaryString = window.atob(parts[1] || '');
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Triggers a file download from a Blob or Data URL and defers revoking the Object URL so
 * background-tab downloads are never cut off mid-stream.
 */
export function triggerSafeFileDownload(file: Blob | string, filename: string): void {
  const blob = typeof file === 'string' ? dataUrlToBlob(file) : file;
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // Delay revoking Object URL so browser download manager finishes reading in background
  waitBackgroundSafe(60000).then(() => {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {
      // ignore
    }
  });
}

/**
 * Updates `document.title` with live batch progress while exporting, and safely restores the
 * original title once finished (or when the user returns to the tab).
 */
export function createDocumentTitleProgressTracker() {
  const originalTitle = typeof document !== 'undefined' ? document.title : '';
  let restored = false;

  const update = (text: string) => {
    if (typeof document !== 'undefined' && !restored) {
      document.title = text;
    }
  };

  const restore = () => {
    if (restored) return;
    restored = true;
    if (typeof document !== 'undefined') {
      document.title = originalTitle;
    }
  };

  const complete = (summaryText: string) => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      document.title = summaryText;
      const onVisChange = () => {
        if (!document.hidden) {
          document.removeEventListener('visibilitychange', onVisChange);
          restore();
        }
      };
      document.addEventListener('visibilitychange', onVisChange);
      waitBackgroundSafe(8000).then(() => {
        document.removeEventListener('visibilitychange', onVisChange);
        restore();
      });
    } else {
      restore();
    }
  };

  return { update, complete, restore };
}
