import { attachment, frame, sixel, preview } from '../src/images.ts';
import { renderer, decorate, renderCard } from '../src/render.ts';
// Private to this test entry; the package manifest only loads index.ts.
export default function () {
  (globalThis as any).__renderTests = { attachment, frame, sixel, preview, renderer, decorate, renderCard };
}
