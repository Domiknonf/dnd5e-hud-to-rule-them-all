/**
 * Art that does not load falls back to the item's own art.
 *
 * A split slot (one activity of Monk's Focus) wears its activity's icon, and an
 * activity's `img` is whatever the content that made it wrote there. Content built for
 * another Foundry version can point at files that are not there any more, and the
 * slot then shows the browser's broken-image glyph. There is no way to ask, while the
 * entries are built, whether a path loads; so every <img> that has a better second
 * choice carries it in `data-fallback`, and one capturing listener swaps it in when
 * the first choice fails. The bar, the hover card and the config dialog all get it,
 * including the hover card, which is a string of HTML no render hook ever sees.
 *
 * Paths that failed once are remembered, so the next render of the same slot asks for
 * the fallback straight away instead of flashing the broken glyph again.
 */
const broken = new Set();

/** The art to put in `src`: the first choice, unless it is known not to load. */
export function artFor(img, fallback) {
  if (img && fallback && broken.has(img)) return fallback;
  return img || fallback || null;
}

/** Install the listener. Once, at init. */
export function registerImageFallback() {
  document.addEventListener("error", (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    const fallback = img.dataset.fallback;
    if (!fallback) return;
    broken.add(img.getAttribute("src"));
    // Removed BEFORE the swap: a fallback that fails too must not loop.
    delete img.dataset.fallback;
    if (img.getAttribute("src") !== fallback) img.src = fallback;
  }, true);
}
