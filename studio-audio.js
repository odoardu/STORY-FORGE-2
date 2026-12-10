"use strict";
const StudioAudio = (() => {
  const timeline = document.getElementById("audioTimeline");
  const input = document.getElementById("studioAudioFile");
  const upload = document.getElementById("studioAudioUpload");
  const tool = document.getElementById("studioAudioButton");
  const audio = new Audio();
  const find = selector => timeline.querySelector(selector);
  const [start, end, seek] = [".timeline-start", ".timeline-end", ".timeline-seek"].map(find);
  const play = find('[data-audio="play"]');
  const wave = find("canvas");
  const waves = new WeakMap();
  let api, track, url, open = false, loadId = 0;

  function paint() {
    if (!track) return;
    const { duration, from, to } = track;
    for (const control of [start, end, seek]) control.max = duration;
    start.value = from;
    end.value = to;
    seek.value = audio.currentTime;
    const selection = find(".timeline-selection");
    selection.style.left = from / duration * 100 + "%";
    selection.style.right = (1 - to / duration) * 100 + "%";
    find("output").textContent = (to - from).toFixed(1).replace(".", ",") + " s";
  }
  async function waveform(file) {
    if (waves.has(file)) return waves.get(file);
    const peaks = (async () => {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return [];
      const context = new Context();
      try {
        const buffer = await context.decodeAudioData(await file.arrayBuffer());
        const samples = buffer.getChannelData(0);
        return Array.from({ length: 192 }, (_, index) => {
          const from = Math.floor(index * samples.length / 192);
          const to = Math.floor((index + 1) * samples.length / 192);
          let peak = 0;
          const stride = Math.max(1, Math.floor((to - from) / 160));
          for (let i = from; i < to; i += stride) peak = Math.max(peak, Math.abs(samples[i]));
          return peak;
        });
      } finally { await context.close().catch(() => {}); }
    })().catch(() => []);
    waves.set(file, peaks);
    return peaks;
  }
  async function draw(file) {
    const ctx = wave.getContext("2d");
    ctx.clearRect(0, 0, wave.width, wave.height);
    const peaks = await waveform(file);
    if (file !== track?.file || !peaks.length) return;
    const max = Math.max(.01, ...peaks);
    ctx.fillStyle = "#e5a9d0";
    peaks.forEach((peak, i) => {
      const height = Math.max(2, wave.height * .84 * peak / max);
      ctx.fillRect(i * wave.width / peaks.length, (wave.height - height) / 2, 2, height);
    });
  }
  function sync() {
    if (!api) return;
    const current = api.get();
    if (current !== track) {
      audio.pause();
      if (url) URL.revokeObjectURL(url);
      track = current;
      open = !!track;
      if (track) {
        url = URL.createObjectURL(track.file);
        audio.src = url;
        void draw(track.file);
      } else {
        url = undefined;
        audio.removeAttribute("src");
        audio.load();
      }
    }
    const visible = !!track && open;
    timeline.hidden = !visible;
    upload.hidden = !!track;
    tool.hidden = !track;
    tool.setAttribute("aria-expanded", String(visible));
    tool.classList.toggle("has-audio", !!track);
    const label = track ? (visible ? "Fechar linha do tempo do áudio" : "Editar áudio") : "Adicionar áudio";
    tool.setAttribute("aria-label", label);
    tool.dataset.tooltip = label;
    if (track) paint();
    return visible;
  }
  function setPosition(time) {
    if (!track || audio.readyState === 0) return;
    audio.currentTime = Math.max(track.from, Math.min(track.to, time));
    seek.value = audio.currentTime;
  }
  function init(adapter) {
    api = adapter;
    tool.addEventListener("click", () => {
      if (api.busy()) return;
      if (!track) return;
      open = !open;
      if (!open) audio.pause();
      api.refresh(open);
      if (open) play.focus({ preventScroll: true });
    });
    find('[data-audio="replace"]').addEventListener("click", () => { if (!api.busy()) input.click(); });
    find('[data-audio="remove"]').addEventListener("click", () => {
      if (api.busy()) return;
      loadId++;
      api.set(null);
      api.changed();
      api.focusMedia();
    });
    input.addEventListener("change", async () => {
      const file = input.files[0];
      input.value = "";
      if (!file || api.busy()) return;
      const request = ++loadId;
      const owner = api.owner();
      const probe = new Audio();
      const source = URL.createObjectURL(file);
      try {
        const seconds = await new Promise((resolve, reject) => {
          probe.onloadedmetadata = () => resolve(probe.duration);
          probe.onerror = reject;
          probe.preload = "metadata";
          probe.src = source;
        });
        if (!Number.isFinite(seconds) || seconds <= 0) throw Error();
        if (request !== loadId || owner !== api.owner() || api.busy()) return;
        api.set({ file, duration: seconds, from: 0, to: Math.min(30, seconds) });
        api.changed(true);
        play.focus({ preventScroll: true });
      } catch { if (request === loadId) api.status("Não foi possível abrir o áudio. Experimente outro arquivo."); }
      finally {
        probe.removeAttribute("src");
        probe.load();
        URL.revokeObjectURL(source);
      }
    });
    for (const [handle, changed] of [[start, "start"], [end, "end"]]) {
      handle.addEventListener("input", () => {
        if (!track || api.busy()) return;
        const trim = EditorCore.videoTrim(track.duration, Number(start.value), Number(end.value), changed);
        track.from = trim.start;
        track.to = trim.end;
        setPosition(changed === "start" ? track.from : track.to);
        paint();
        api.changed();
      });
    }
    EditorCore.bindTimelineSeek(seek, [start, end]);
    seek.addEventListener("input", () => { if (!api.busy()) setPosition(Number(seek.value)); });
    play.addEventListener("click", () => {
      if (!track || api.busy()) return;
      if (!audio.paused) { audio.pause(); return; }
      if (audio.currentTime < track.from || audio.currentTime >= track.to - .01) setPosition(track.from);
      audio.play().catch(() => api.status("Não foi possível reproduzir o áudio."));
    });
    const playback = () => play.classList.toggle("is-playing", !audio.paused);
    audio.addEventListener("pause", playback);
    audio.addEventListener("play", playback);
    audio.addEventListener("ended", () => { if (track) setPosition(track.from); });
    audio.addEventListener("timeupdate", () => {
      if (!track) return;
      if (audio.currentTime >= track.to && !audio.paused) { audio.pause(); setPosition(track.from); }
      seek.value = audio.currentTime;
    });
  }
  return { init, sync, pause: () => audio.pause() };
})();
