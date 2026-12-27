/**
 * The one owner of "the page is at its end": a page read to its end stays there when its end moves. What moves it: the dock changes height (53 px tall, 41 on
 * its side; voice on, typing open, her words), the conversation grows (talk.js: a line, a photo that takes its height late), or a phone is turned (the
 * window's width changes). Anywhere else nothing moves.
 * What is remembered is where the page last stood at its end (stood), by a scroll of theirs or put there: while it stands there, whatever came since came
 * below. Any scroll of theirs away from the end lets it go.
 * The dock's change is read as it comes (keep): the dock is fixed, so until the page makes room for it the page is laid out as before, and whether the
 * user sees its end is true then, whatever opened below or however it is zoomed (a remembered end was stale by then: the final review of home2, F1).
 * A turn's resize comes with the page at its new size and WebKit's scroll clamped to it (and WebKit's documentElement still a frame behind), so a scroll
 * read at another size than the last resize's says nothing, nor does one to where the page was put (its event comes after the next fit). A turned page is
 * put back after the cards' fit (their resize handler runs first) and two frames on. A pinch-zoomed reader is not at its end: iOS's innerWidth follows a
 * pinch, so its scrolls can't be read here.
 * A resize that keeps the width is a toolbar or a keyboard, which come as the user scrolls or types: the page stays where the user has it. Its size
 * is still the one the next scrolls are read at.
 * @param {Window} [win] @returns {{ keep: (change: () => void, whole?: boolean) => void, toEnd: () => void, held: () => boolean }} keep: makes a change of the
 *   dock's height, then puts the page back at its end if the user saw its end (whole: also where all of it is on screen, as a short conversation is); toEnd:
 *   puts the page at its end; held: its end is what they read
 */
export function keepAtEnd(win = window) {
  const d = win.document.documentElement;
  /** The page's end is on screen (innerHeight: what is shown, zoomed too): of one that fits too. */
  const ends = () => win.scrollY + win.innerHeight >= d.scrollHeight - 1;
  /** The user scrolled to it: a page that fits is at its top. */
  const seen = () => win.scrollY > 0 && ends();
  /** Where the page last stood at its end, put or scrolled there: 0 where all of it fits, NaN once a scroll of theirs left it. */
  let stood = NaN;
  const toEnd = () => {
    win.scrollTo(win.scrollX, d.scrollHeight);
    stood = win.scrollY;
  };
  const sizeNow = () => `${win.innerWidth}x${win.innerHeight}`;
  let sizeSeen = sizeNow();
  let width = win.innerWidth;
  const zoomed = () => (win.visualViewport?.scale ?? 1) > 1;
  const turned = () => { if (stood > 0 && !zoomed()) toEnd(); };
  win.addEventListener('scroll', () => {
    if (zoomed()) stood = NaN;
    else if (sizeNow() === sizeSeen && win.scrollY !== stood) stood = ends() ? win.scrollY : NaN;
  }, { passive: true });
  win.addEventListener('resize', () => {
    sizeSeen = sizeNow();
    if (win.innerWidth === width) return;
    width = win.innerWidth;
    turned();
    win.requestAnimationFrame(() => win.requestAnimationFrame(turned));
  });
  return {
    toEnd,
    // Where it last stood, or below that: annai's own cards move a scrolled page down by their height, and while the app is behind another one no scroll is sent.
    held: () => !zoomed() && ((stood > 0 ? win.scrollY >= stood : win.scrollY === stood) || seen()),
    keep(change, whole = false) {
      const was = !zoomed() && (whole ? ends() : seen()); // zoomed in, the window's own scroll says nothing of what the user is reading (Android keeps it at the end)
      change();
      if (was) toEnd();
    },
  };
}
