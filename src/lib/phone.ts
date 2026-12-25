/**
 * Whether this is the iPhone interface (docs/design/IPHONE.md §5.1). Outside `src/mobile/` because stores and boot read
 * it; it imports nothing.
 *
 *   desktop release   `VITE_PHONE` unset: always `false`
 *   iPhone app        `VITE_PHONE=only` (src-tauri/tauri.ios.conf.json): always the phone
 *   browser preview   the mock, or the real backend through the bridge: the phone with `?phone=1`
 *
 * Use `isPhone` for behaviour. To keep a phone `import()` out of the desktop bundle, write the environment test out in the
 * file that has the import (app/App.tsx): a constant from here is folded too late for that.
 */

/** A browser preview (never a release): the only builds that read `?phone=1`, `&safe=1`, `&kb=336` and `&type=1.5`. */
export const PHONE_PREVIEW: boolean = import.meta.env.VITE_ALLOW_MOCK === '1' || import.meta.env.VITE_BRIDGE === '1';

export const isPhone: boolean =
  import.meta.env.VITE_PHONE === 'only' ||
  ((import.meta.env.VITE_ALLOW_MOCK === '1' || import.meta.env.VITE_BRIDGE === '1') &&
    typeof location !== 'undefined' &&
    new URLSearchParams(location.search).get('phone') === '1');
