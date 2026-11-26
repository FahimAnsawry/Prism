// What jsdom lacks and the board's code expects (Vitest's setupFiles: apps/client/vitest.config.ts).

// The reveal checks for reduced motion; tests see full motion.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// Text is measured on a canvas, which jsdom doesn't draw: text-layout.ts estimates without one.
HTMLCanvasElement.prototype.getContext = (() => null) as HTMLCanvasElement["getContext"];
