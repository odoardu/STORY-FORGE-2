import { Input, BlobSource, ALL_FORMATS, Output, BufferTarget, Mp4OutputFormat, Conversion, VideoSample, Quality, canEncodeAudio, CanvasSource, VideoSampleSink, AudioBufferSink, AudioBufferSource } from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';

// Decode and encode against media timestamps, never the phone's rendering clock.
// A slow effect may take longer to export, but cannot make the output skip frames.
export async function exportVideoFrames({ blob, width, height, start, end, render, onProgress }) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') {
    throw new Error('Atualize o Safari ou Chrome para exportar vídeo com todos os quadros.');
  }
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  let conversion;
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (audio && !(await canEncodeAudio('aac'))) registerAacEncoder();
    if (!video) throw new Error('O arquivo não contém uma faixa de vídeo.');
    const source = document.createElement('canvas');
    const painter = source.getContext('2d');
    conversion = await Conversion.init({
      input, output, tracks: 'primary', trim: { start, end }, tags: {},
      video: {
        codec: 'avc', quality: new Quality({ bitrate: 9_000_000 }),
        frameRate: 30, keyFrameInterval: 2, forceTranscode: true,
        allowTransformationMetadata: false,
        processedWidth: width, processedHeight: height,
        process: async sample => {
          if (source.width !== sample.displayWidth || source.height !== sample.displayHeight) {
            source.width = sample.displayWidth; source.height = sample.displayHeight;
          }
          sample.draw(painter, 0, 0);
          // ArtworkEffects caches by source and media timestamp, including canvas frames.
          source.currentTime = sample.timestamp;
          const frame = render(source);
          // Snapshot before yielding: no mutable shared canvas enters the encoder queue.
          const result = new VideoSample(frame, { timestamp: sample.timestamp, duration: sample.duration });
          await new Promise(resolve => setTimeout(resolve, 0));
          return result;
        },
      },
      audio: { codec: 'aac', quality: new Quality({ bitrate: 192_000 }) },
    });
    if (!conversion.isValid || !conversion.utilizedTracks.includes(video)) {
      throw new Error('Este navegador não conseguiu preparar o vídeo. Atualize o navegador e tente novamente.');
    }
    if (audio && !conversion.utilizedTracks.includes(audio)) {
      throw new Error('Não foi possível preservar o áudio. Tente outro arquivo ou desative o áudio para exportar sem som.');
    }
    conversion.onProgress = onProgress;
    await conversion.execute();
    if (!target.buffer?.byteLength) throw new Error('A exportação ficou vazia. Tente novamente.');
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    if (conversion && conversion.state !== 'done') await conversion.cancel();
    input.dispose();
  }
}

async function mixTimeline(sources, from, duration) {
  const sampleRate = 48000;
  const frames = Math.ceil(duration * sampleRate);
  const context = new OfflineAudioContext(2, frames, sampleRate);
  for (const { track, start, end } of sources) {
    if (!track) continue;
    const offset = start + from;
    const limit = Math.min(end, offset + frames / sampleRate);
    if (limit <= offset) continue;
    const sink = new AudioBufferSink(track);
    for await (const piece of sink.buffers(offset, limit)) {
      const begin = Math.max(offset, piece.timestamp);
      const finish = Math.min(limit, piece.timestamp + piece.duration);
      if (finish <= begin) continue;
      const node = context.createBufferSource();
      node.buffer = piece.buffer;
      if (sources.length > 1) {
        const gain = context.createGain();
        gain.gain.value = .5;
        node.connect(gain).connect(context.destination);
      } else node.connect(context.destination);
      node.start(begin - offset, begin - piece.timestamp, finish - begin);
    }
  }
  return context.startRendering();
}

// An image is held for the selected audio range. A video keeps its own cut
// length and mixes its original audio with the selected soundtrack.
export async function exportArtworkAudio({ blob, soundtrack, width, height, start = 0, end, render, onProgress }) {
  if (typeof VideoEncoder === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    throw Error('Use Chrome ou Safari atualizado para exportar com áudio.');
  }
  const media = blob && new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const music = new Input({ source: new BlobSource(soundtrack.file), formats: ALL_FORMATS });
  let output;
  try {
    const musicTrack = await music.getPrimaryAudioTrack();
    if (!musicTrack || !await musicTrack.canDecode()) throw Error('Não foi possível decodificar a faixa de áudio.');
    const original = media && await media.getPrimaryAudioTrack();
    if (original && !await original.canDecode()) throw Error('Não foi possível ler o áudio original do vídeo.');
    const musicStart = Math.max(0, await musicTrack.getFirstTimestamp()) + soundtrack.from;
    const duration = media ? end - start : soundtrack.to - soundtrack.from;
    if (!(duration > 0)) throw Error('Selecione um trecho de áudio ou vídeo.');
    const sources = [{ track: musicTrack, start: musicStart, end: musicStart + soundtrack.to - soundtrack.from }];
    if (original) sources.push({ track: original, start, end });
    if (!await canEncodeAudio('aac')) registerAacEncoder();
    const target = new BufferTarget();
    output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const frame = document.createElement('canvas');
    frame.width = width;
    frame.height = height;
    const painter = frame.getContext('2d');
    const videoOut = new CanvasSource(frame, { codec: 'avc', bitrate: 9_000_000 });
    const audioOut = new AudioBufferSource({ codec: 'aac', bitrate: 192_000 });
    output.addVideoTrack(videoOut, { frameRate: 30 });
    output.addAudioTrack(audioOut);
    await output.start();
    const count = Math.ceil(duration * 30);
    const source = document.createElement('canvas');
    const sourcePainter = source.getContext('2d');
    const inputVideo = media && await media.getPrimaryVideoTrack();
    if (media && !inputVideo) throw Error('O arquivo não contém vídeo.');
    let framesDone = 0, audioDone = 0, stopped = false;
    function progress() { onProgress?.(Math.min(.99, .85 * framesDone / count + .14 * audioDone / duration)); }
    async function paintFrame(sample, index) {
      if (stopped) return;
      if (sample) {
        if (source.width !== sample.displayWidth || source.height !== sample.displayHeight) {
          source.width = sample.displayWidth;
          source.height = sample.displayHeight;
        }
        sample.draw(sourcePainter, 0, 0);
        source.currentTime = sample.timestamp;
      }
      if (sample || index === 0) {
        const image = render(sample ? source : null);
        painter.drawImage(image, 0, 0, width, height);
      }
      await videoOut.add(index / 30, Math.min(1 / 30, duration - index / 30), { keyFrame: index % 60 === 0 });
      framesDone++;
      progress();
      if (index % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    const jobs = [
      (async () => {
        if (inputVideo) {
          const times = function* () { for (let i = 0; i < count; i++) yield start + i / 30; };
          let i = 0;
          for await (const sample of new VideoSampleSink(inputVideo).samplesAtTimestamps(times())) {
            try { if (stopped) return; await paintFrame(sample, i++); }
            finally { sample?.close(); }
          }
        } else {
          for (let i = 0; i < count && !stopped; i++) await paintFrame(null, i);
        }
        if (!stopped) videoOut.close();
      })(),
      (async () => {
        for (let offset = 0; offset < duration && !stopped; offset += 8) {
          const length = Math.min(8, duration - offset);
          const buffer = await mixTimeline(sources, offset, length);
          if (stopped) return;
          await audioOut.add(buffer);
          audioDone += length;
          progress();
        }
        if (!stopped) audioOut.close();
      })()
    ];
    try { await Promise.all(jobs); }
    catch (error) { stopped = true; await output.cancel().catch(() => {}); await Promise.allSettled(jobs); throw error; }
    await output.finalize();
    if (!target.buffer?.byteLength) throw Error('A exportação ficou vazia.');
    onProgress?.(1);
    return new Blob([target.buffer], { type: 'video/mp4' });
  } catch (error) {
    await output?.cancel().catch(() => {});
    throw error;
  } finally {
    music.dispose();
    media?.dispose();
  }
}
