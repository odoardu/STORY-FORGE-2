import './build-mask.mjs';
import './build-video.mjs';
import './build-vinyl.mjs';
import { mkdir, readdir, stat, copyFile, cp, rm, writeFile } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';
const root = process.cwd();
const output = resolve(root, 'dist');
await rm(output, { recursive: true, force: true });
await mkdir(join(output, 'catalog'), { recursive: true });
await copyFile(join(root, 'project-library.css'), join(output, 'project-library.css'));
await copyFile(join(root, 'team-ui.js'), join(output, 'team-ui.js'));
await copyFile(join(root, 'project-zip.js'), join(output, 'project-zip.js'));
for (const file of ['project-library.js', 'collage-test.html', 'collage-layout.js', 'collage-shell.js', 'collage-test.js', 'collage-workbench.css', 'favicon.ico', 'apple-touch-icon-152-20261028.png', 'apple-touch-icon-167-20261028.png', 'apple-touch-icon-180-20261028.png', 'atualizar-pwa.html', 'pwa-reset.js', 'apple-touch-icon-ed148eba-v2.png', 'apple-touch-icon.png', 'apple-touch-icon-precomposed.png', 'index.html', 'content-ideas.js', 'polaroid.js', 'studio-session.js', 'editor-history.js', 'export-checks.js', 'export-checks.css', 'export-review.js', 'export-review.css', 'editor-core.js', 'app.js', 'studio-audio.js', 'styles.css', 'studio-ui.css', 'studio-refinement.css', 'workbench-preview-ui.js', 'studio-motion.js', 'artwork-effects.js', 'pwa.js', 'manifest.webmanifest', 'service-worker.js']) {
  await copyFile(join(root, file), join(output, file));
}
await cp(join(root, 'assets'), join(output, 'assets'), { recursive: true });
for (const file of ['vinyl-test.html', 'vinyl-test.css', 'vinyl-test.js', 'vinyl-shell.js', 'vinyl-workbench.css', 'vinyl-timeline.js', 'vinyl-timeline.css', 'vinyl-video-export.js', 'vinyl-video-export.js.LEGAL.txt']) {
  await copyFile(join(root, file), join(output, file));
}
for (const file of ['mobile-text-preview.js', 'mobile-text-preview.css']) await copyFile(join(root, file), join(output, file));
for (const file of ['inline-text-editor.js', 'inline-text-editor.css']) await copyFile(join(root, file), join(output, file));
await copyFile(join(root, 'media-loading-border.js'), join(output, 'media-loading-border.js'));
async function catalog(directories, extensions) {
  const files = [];
  for (const directory of directories) {
    let entries;
    try { entries = await readdir(join(root, 'assets', directory), { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    for (const entry of entries) {
      if (!entry.isFile() || !extensions.includes(extname(entry.name).toLowerCase())) continue;
      const info = await stat(join(root, 'assets', directory, entry.name));
      files.push({ name: entry.name, path: `/assets/${directory}/${encodeURIComponent(entry.name)}`, size: info.size });
    }
  }
  files.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return { ok: true, files };
}
await writeFile(join(output, 'catalog/logos.json'), JSON.stringify(await catalog(['logos'], ['.svg', '.png'])));
await writeFile(join(output, 'catalog/textures.json'), JSON.stringify(await catalog(['textures', 'texture'], ['.png', '.jpg', '.jpeg', '.webp', '.svg'])));
await copyFile(join(root, 'data/content-ideas.json'), join(output, 'catalog/content-ideas.json'));
console.log('Site e catalogos gerados em dist.');
