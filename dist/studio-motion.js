"use strict";
const StudioMotion = (() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const ease = "cubic-bezier(.22, 1, .36, 1)";
  const running = new Map(), identities = new WeakMap();
  let serial = 0, queued = false, gridFrame = 0, boardSnapshotPending = false, previousBoards = new Map();
  function key(object) {
    if (!identities.has(object)) identities.set(object, String(++serial));
    return identities.get(object);
  }
  function animate(element, frames, duration = 360) {
    if (!element || reduced.matches || !element.getClientRects().length) return;
    running.get(element)?.cancel();
    const animation = element.animate(frames, { duration, easing: ease });
    running.set(element, animation);
    const clean = () => { if (running.get(element) === animation) running.delete(element); };
    animation.onfinish = clean; animation.oncancel = clean;
    return animation;
  }
  function moveBetween(element, other, anchor, entering) {
    if (reduced.matches || !other?.width || !other.height) return;
    const end = anchor.getBoundingClientRect();
    if (!end.width || !end.height) return;
    const x = other.left + (other.width - end.width) / 2 - end.left;
    const y = other.top + (other.height - end.height) / 2 - end.top;
    const scale = Math.min(other.width / end.width, other.height / end.height);
    const midpoint = element.getBoundingClientRect();
    const center = `${end.left - midpoint.left + end.width / 2}px ${end.top - midpoint.top + end.height / 2}px`;
    const frames = [
      { transformOrigin: center, transform: `translate(${x}px, ${y}px) scale(${scale})` },
      { transformOrigin: center, transform: 'none' }
    ];
    return animate(element, entering ? frames : frames.reverse(), entering ? 350 : 200);
  }
  function captureBoards() {
    // Keep the first visual state until layout settles, even across nested renders.
    if (boardSnapshotPending) return;
    boardSnapshotPending = true;
    previousBoards = new Map();
    if (reduced.matches) return;
    document.querySelectorAll("[data-board-motion-key]").forEach(element => {
      if (element.getClientRects().length) previousBoards.set(element.dataset.boardMotionKey, element.getBoundingClientRect());
      running.get(element)?.cancel();
    });
  }
  function settleBoards() {
    cancelAnimationFrame(gridFrame);
    gridFrame = requestAnimationFrame(() => {
      boardSnapshotPending = false;
      if (reduced.matches) return;
      const workbench = document.body.classList.contains("studio-workbench");
      document.querySelectorAll("[data-board-motion-key]").forEach(element => {
        if (!element.getClientRects().length) return;
        const before = previousBoards.get(element.dataset.boardMotionKey), after = element.getBoundingClientRect();
        // Touch pages are a scroll flow; grid FLIP transforms would fight scroll restoration.
        if (workbench && element.closest(".mobile-board-flow")) {
          if (!before || before.y !== after.y || before.width !== after.width) {
            animate(element, [{ opacity: .82 }, { opacity: 1 }], 150);
          }
          return;
        }
        if (!before) {
          animate(element, [{ opacity: .35, translate: "0 10px", scale: ".97" }, { opacity: 1, translate: "0 0", scale: "1" }], workbench ? 240 : 360);
        } else if (Math.abs(before.x - after.x) + Math.abs(before.y - after.y) + Math.abs(before.width - after.width) > 1 && after.width && after.height) {
          animate(element, [
            { transformOrigin: "0 0", transform: `translate(${before.x - after.x}px, ${before.y - after.y}px) scale(${before.width / after.width}, ${before.height / after.height})` },
            { transformOrigin: "0 0", transform: "none" }
          ], workbench ? 300 : 420);
        }
      });
      previousBoards.clear();
    });
  }
  function formatChanged() {
    const format = document.querySelector(".experience-shell").dataset.format;
    const target = document.getElementById(format === "informative" ? "informativeArtboards" : format === "polaroid" ? "polaroidArtboards" : "stageFrame");
    if (document.body.classList.contains("studio-workbench")) {
      animate(target, [{ opacity: .75, translate: "0 5px" }, { opacity: 1, translate: "0 0" }], 225);
      return;
    }
    animate(target, [{ opacity: .5, translate: "0 12px" }, { opacity: 1, translate: "0 0" }], 400);
  }
  const surfaces = ["mediaPopover", "textEditPopover", "circlePopover", "effectsPopover"]
    .map(id => document.getElementById(id)).filter(Boolean);
  const dock = document.querySelector(".glass-dock");
  const visibility = new Map();
  function sync() {
    queued = false;
    surfaces.forEach(element => {
      const { id } = element;
      const visible = !element.hidden && (id !== "mediaPopover" || document.body.classList.contains("mobile-controls-open")) && getComputedStyle(element).display !== "none";
      if (visible && !visibility.get(id)) {
        if (document.body.classList.contains("studio-workbench")) {
          if (!element.matches(".studio-panel, #mediaPopover")) animate(element, [{ opacity: .72, translate: "0 4px" }, { opacity: 1, translate: "0 0" }], 170);
        } else animate(element, [{ opacity: .58, translate: "0 8px" }, { opacity: 1, translate: "0 0" }], 210);
      }
      if (!visible) running.get(element)?.cancel();
      visibility.set(id, visible);
    });
    const formats = document.querySelector(".glass-dock .dock-formats"), selected = formats?.querySelector('.format-option[aria-pressed="true"]');
    if (selected && selected.getClientRects().length) {
      const root = formats.getBoundingClientRect(), rect = selected.getBoundingClientRect();
      formats.style.setProperty("--selection-x", `${rect.x - root.x}px`);
      formats.style.setProperty("--selection-y", `${rect.y - root.y}px`);
      formats.style.setProperty("--selection-width", `${rect.width}px`);
      formats.style.setProperty("--selection-height", `${rect.height}px`);
    }
  }
  function schedule() { if (!queued) { queued = true; requestAnimationFrame(sync); } }
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { attributeFilter: ["class"] });
  for (const surface of surfaces) observer.observe(surface, { attributeFilter: ["hidden", "class"] });
  if (dock) {
    observer.observe(dock, { subtree: true, attributeFilter: ["hidden", "aria-pressed", "class"] });
    new ResizeObserver(schedule).observe(dock);
  }
  reduced.addEventListener("change", () => { if (reduced.matches) { running.forEach(animation => animation.cancel()); running.clear(); } schedule(); });
  schedule();
  return {
    animate,
    fromRect: (element, rect, anchor = element) => moveBetween(element, rect, anchor, true),
    toRect: (element, rect, anchor = element) => moveBetween(element, rect, anchor, false),
    key, captureBoards, settleBoards, formatChanged
  };
})();
