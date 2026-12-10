import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function setup(reduced = false, workbench = false, mobileFlow = false) {
  const frames = new Map(), animations = [], boards = [];
  let serial = 0;
  const context = {
    matchMedia: () => ({ matches: reduced, addEventListener() {} }),
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
    requestAnimationFrame: callback => { frames.set(++serial, callback); return serial; },
    cancelAnimationFrame: id => frames.delete(id),
    document: { body: { classList: { contains: () => workbench } }, getElementById: () => null, querySelector: () => null, querySelectorAll: () => boards },
  };
  const motion = vm.runInNewContext(readFileSync(new URL("../studio-motion.js", import.meta.url), "utf8") + "; StudioMotion", context);
  const flush = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback()); };
  flush();
  function board(key, visible, x, width) {
    const element = {
      dataset: { boardMotionKey: key }, visible, rect: { x, y: 0, width, height: width * 1.25 },
      getClientRects() { return this.visible ? [this.rect] : []; },
      closest() { return mobileFlow ? {} : null; },
      getBoundingClientRect() { return { left: this.rect.x, top: this.rect.y, ...this.rect }; },
      animate(keyframes) { animations.push({ key, keyframes }); return { cancel() {} }; },
    };
    boards.push(element); return element;
  }
  return { motion, board, animations, flush };
}

test("returning to grid animates only the previously visible board from its expanded position", () => {
  const { motion, board, animations, flush } = setup();
  const first = board("first", false, 100, 400);
  const selected = board("selected", true, 100, 400);
  motion.captureBoards();
  // Revealing the grid changes old DOM geometry before the nested render runs.
  first.visible = true; first.rect = { x: 0, y: 0, width: 200, height: 250 };
  selected.rect = { x: 220, y: 0, width: 200, height: 250 };
  motion.captureBoards();
  motion.settleBoards(); flush();
  const restored = animations.find(animation => animation.key === "selected");
  assert.equal(restored.keyframes[0].transform, "translate(-120px, 0px) scale(2, 2)");
  const revealed = animations.find(animation => animation.key === "first");
  assert.equal(revealed.keyframes[0].opacity, .35);
  assert.equal(revealed.keyframes[0].transform, undefined);
  // The next interaction must take a fresh snapshot instead of reusing the old one.
  animations.length = 0; motion.captureBoards(); motion.settleBoards(); flush();
  assert.equal(animations.length, 0);
});

test("reduced motion skips grid animations", () => {
  const { motion, board, animations, flush } = setup(true);
  const item = board("one", true, 0, 400);
  motion.captureBoards(); item.rect.width = 200; motion.settleBoards(); flush();
  assert.equal(animations.length, 0);
});

test("an expanded image moves between the same centers in either direction", () => {
  const { motion, board, animations } = setup();
  const expanded = board("expanded", true, 200, 400);
  const thumb = { left: 20, top: 80, width: 100, height: 125 };
  motion.fromRect(expanded, thumb);
  motion.toRect(expanded, thumb);
  assert.equal(animations[0].keyframes[0].transform, "translate(-330px, -107.5px) scale(0.25)");
  assert.equal(animations[0].keyframes[1].transform, "none");
  assert.equal(animations[1].keyframes[0].transform, "none");
  assert.equal(animations[1].keyframes[1].transform, animations[0].keyframes[0].transform);
});

test("mobile scroll restoration never animates a page through the previous grid coordinates", () => {
  const { motion, board, animations, flush } = setup(false, true, true);
  const page = board("selected", true, 30, 330);
  motion.captureBoards();
  page.rect = { x: 30, y: 581, width: 330, height: 413 };
  motion.settleBoards(); flush();
  assert.equal(animations.length, 1);
  assert.equal(animations[0].keyframes[0].transform, undefined);
  assert.equal(animations[0].keyframes[0].translate, undefined);
  assert.equal(animations[0].keyframes.at(-1).opacity, 1);
});
