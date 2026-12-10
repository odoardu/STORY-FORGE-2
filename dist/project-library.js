"use strict";
(() => {
  const trigger = document.getElementById('projectLibraryOpen');
  if (!trigger || typeof StudioSession === 'undefined') return;
  const dialog = document.createElement('dialog'); dialog.className = 'project-library project-hub';
  dialog.setAttribute('aria-labelledby', 'libraryTitle');
  dialog.innerHTML = `
    <header class="library-header">
      <img class="hub-brand" src="./assets/pwa/brand.svg" width="733" height="572" alt="Story Forge">
      <div class="hub-welcome" hidden>
        <p class="hub-greeting"><span data-greeting></span><strong data-given-name></strong></p>
      </div>
      <div class="library-header-actions"></div>
    </header>
    <section data-home aria-labelledby="libraryTitle">
      <h2 id="libraryTitle" tabindex="-1">Projetos</h2>
      <div class="library-grid" data-projects></div>
    </section>
    <p class="library-status" data-status role="status" aria-live="polite"></p>`;
  document.body.append(dialog);
  const grid = dialog.querySelector('[data-projects]'), status = dialog.querySelector('[data-status]');
  const team = typeof StoryForgeTeam === 'undefined' ? null : StoryForgeTeam;
  team?.setupMenus(dialog);
  const heading = dialog.querySelector('h2');
  const welcome = dialog.querySelector('.hub-welcome');
  const greeting = dialog.querySelector('[data-greeting]');
  const givenName = dialog.querySelector('[data-given-name]');
  let dbPromise, projects = [], summaries = new Map(), active = null, selected = null, boardIndex = 0, working = false;
  const openDb = () => dbPromise ||= new Promise((resolve, reject) => { const req = indexedDB.open('story-forge-projects', 1); req.onupgradeneeded = () => req.result.createObjectStore('projects', { keyPath: 'id' }); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  async function store(mode, action) { const db = await openDb(); return new Promise((resolve, reject) => { const tx = db.transaction('projects', mode), req = action(tx.objectStore('projects')); tx.oncomplete = () => resolve(req.result); tx.onerror = tx.onabort = () => reject(tx.error || Error('Falha ao salvar projeto.')); }); }
  async function rememberWorkspace() {
    StudioSession.setContext('studio', active ? { project: active.id, board: active.boards[boardIndex].id } : null);
    await StudioSession.save('studio');
  }
  const refresh = async () => {
    projects = (await store('readonly', s => s.getAll())).filter(project => !project.archived).sort((a,b) => b.updatedAt - a.updatedAt);
    for (const project of projects) ensureBoardIds(project);
    render();
  };
  function ensureBoardIds(project) {
    // Older projects had no IDs. Preserve their identities and order across reloads.
    project.boards.forEach((board, index) => { board.id ||= `${project.id}-${index}`; });
    return project;
  }
  function thumbnail(cover) { const area = document.createElement('div'); area.className = 'library-cover'; if (cover) { const img = document.createElement('img'); img.src = cover; img.alt = ''; area.append(img); } else { const placeholder = document.createElement('span'); placeholder.textContent = 'Sem capa'; area.append(placeholder); } return area; }
  function action(label, actionName, index, disabled = false) { const el = document.createElement('button'); el.type = 'button'; el.textContent = label; if (actionName) el.dataset.action = actionName; if (index !== undefined) el.dataset.index = index; el.disabled = disabled; return el; }
  const newPost = action('Novo post', 'new-post');
  newPost.className = 'hub-new-post';
  newPost.innerHTML = '<span class="hub-new-media" aria-hidden="true"><span class="hub-new-icon"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span></span><span class="library-card-info"><strong>Novo post</strong></span>';
  trigger.hidden = false;
  const profile = action('', 'profiles');
  profile.className = 'library-profile';
  profile.setAttribute('aria-label', 'Trocar ou editar perfil');
  profile.title = 'Trocar ou editar perfil';
  dialog.querySelector('.library-header-actions').append(profile);
  dialog.addEventListener('cancel', event => event.preventDefault());
  dialog.addEventListener('close', () => { if (!dialog.open) trigger.hidden = false; });
  const restoreWorkspace = (async () => {
    try {
      if (!StudioSession.ready('studio')) await new Promise(resolve => document.addEventListener('studio-session:studio', resolve, { once: true }));
      const context = StudioSession.context('studio');
      if (!context) return;
      const project = await store('readonly', s => s.get(context.project));
      if (!project || project.archived) return;
      ensureBoardIds(project);
      const index = project.boards.findIndex(board => board.id === context.board);
      if (index < 0) return;
      active = project;
      boardIndex = index;
    } catch { /* The project can still be reopened from the library. */ }
  })();
  function decorateCard(card, project) {
    const summary = summaries.get(project.id);
    const contributors = [...new Set([...(summary?.participants || []), ...(project.participants || [])])];
    const people = team?.avatarStack(summary?.owner || project.creator, contributors);
    if (people) card.querySelector('.library-cover').append(people);
    return summary?.publication ? 'Publicado' : 'Rascunho';
  }
  function projectMenu(project) {
    const summary = summaries.get(project.id);
    const person = team?.current();
    const own = person && (person.admin || (summary?.owner || project.creator) === person.id);
    const menu = document.createElement('details');
    menu.className = 'library-card-menu';
    const toggle = document.createElement('summary');
    if (team) team.menuIcon(toggle, 'dots');
    else toggle.textContent = '···';
    toggle.setAttribute('aria-label', `Opções de ${project.name}`);
    const actions = document.createElement('div');
    const open = action('Abrir', 'project');
    team?.menuIcon(open, 'open');
    open.dataset.id = project.id;
    actions.append(open);
    if (project.boards || own) {
      const rename = action('Renomear');
      team?.menuIcon(rename, 'rename');
      rename.onclick = () => {
        const name = window.prompt('Nome do projeto', project.name)?.trim();
        if (!name || name === project.name) return;
        if (name.length > 100) { status.textContent = 'Use um nome de até 100 caracteres.'; return; }
        void run(async () => {
          if (own && (summary || !project.boards)) await team.manageProject(project.id, 'rename', { name });
          const local = active?.id === project.id ? active : project.boards ? project : null;
          if (local) {
            const updated = { ...local, name, updatedAt: Date.now() };
            await store('readwrite', s => s.put(updated));
            if (active?.id === project.id) active = updated;
          }
          await syncTeam();
        }, rename);
      };
      const remove = action('Excluir');
      remove.className = 'library-delete';
      team?.menuIcon(remove, 'delete');
      remove.onclick = () => {
        const shared = own && (summary || !project.boards);
        const scope = shared ? ' da galeria da equipe' : ' deste dispositivo';
        if (!window.confirm(`Excluir “${project.name}”${scope}?`)) return;
        void run(async () => {
          let local = project.boards ? project : null;
          if (active?.id === project.id) {
            await captureCurrent();
            local = active;
            await StudioSession.restoreBoard(StudioSession.initialBoard('studio'));
            active = null;
            await rememberWorkspace();
          }
          if (shared) await team.manageProject(project.id, 'archive', {});
          if (local) await store('readwrite', s => s.put({ ...local, archived: true }));
          await syncTeam();
          return 'Projeto excluído.';
        }, remove);
      };
      actions.append(rename, remove);
    }
    menu.append(toggle, actions);
    return menu;
  }
  function render() {
    const gallery = new Map(projects.map(project => [project.id, project]));
    for (const shared of summaries.values()) if (!gallery.has(shared.id)) gallery.set(shared.id, shared);
    grid.replaceChildren(newPost);
    const person = team?.current();
    welcome.hidden = !person;
    profile.hidden = !person;
    if (person) {
      const hour = new Date().getHours();
      const salutation = hour < 5 || hour >= 18 ? 'Boa noite' : hour < 12 ? 'Bom dia' : 'Boa tarde';
      greeting.textContent = salutation + ', ';
      givenName.textContent = person.name.trim().split(/\s+/)[0] + '!';
      profile.replaceChildren(team.avatarStack(person.id, team.members().map(member => member.id)));
    }
    for (const project of [...gallery.values()].sort((a, b) => (b.updatedAt ?? b.updated) - (a.updatedAt ?? a.updated))) {
      const card = action('', 'project');
      card.className = 'library-card';
      card.dataset.id = project.id;
      const cover = thumbnail(project.boards?.[0]?.cover || project.cover);
      card.append(cover);
      const stage = decorateCard(card, project);
      const info = document.createElement('div');
      info.className = 'library-card-info';
      const title = document.createElement('strong');
      title.textContent = project.name;
      info.append(title);
      const descriptor = document.createElement('span');
      descriptor.textContent = stage;
      descriptor.dataset.stage = stage === 'Publicado' ? 'published' : 'draft';
      card.setAttribute('aria-label', `Abrir projeto: ${project.name}`);
      if (stage) info.append(descriptor);
      card.append(info);
      const tile = document.createElement('article');
      tile.className = 'library-tile';
      const image = cover.querySelector('img');
      if (image) {
        const fit = () => {
          if (image.naturalHeight) tile.style.setProperty('--cover-ratio', image.naturalWidth / image.naturalHeight);
        };
        if (image.complete) fit();
        else image.addEventListener('load', fit, { once: true });
      }
      tile.append(card, projectMenu(project));
      grid.append(tile);
    }
  }
  async function renderArt(previous = {}, initial = false) {
    const baseline = initial ? {} : (previous.baseline || defaultProjectCovers);
    const saved = new Map(previous.arts?.map(art => [art.key, art]));
    const arts = [];
    let fallback = null;
    for (const entry of projectArtCandidates(initial)) {
      const { source, cover } = projectArtPreview(entry);
      if (!cover) continue;
      if (!fallback || entry.format === state.format) fallback = cover;
      if (initial) { baseline[entry.key] = cover; continue; }
      if (cover === baseline[entry.key]) continue;
      const existing = saved.get(entry.key);
      const image = existing?.cover === cover ? existing.image : await new Promise(resolve => source.toBlob(resolve, 'image/png'));
      arts.push({ key: entry.key, name: entry.label, format: entry.format, index: entry.index, cover, image });
    }
    return { cover: arts[0]?.cover || fallback, mode: state.format, baseline, arts };
  }
  function captureStudio() {
    if (document.body.classList.contains('collage-active') || document.body.classList.contains('vinyl-active')) {
      throw Error('Volte ao editor de posts para trocar de projeto.');
    }
    return StudioSession.captureBoard('studio');
  }
  async function snapshot(previous) { return { snapshot: await captureStudio(), ...await renderArt(previous) }; }
  function syncDraft(project) {
    void team?.syncProject(project).catch(error => setStatus(error.message));
  }
  async function captureCurrent() {
    if (!active) throw Error('Crie ou selecione um projeto primeiro.');
    const result = await snapshot(active.boards[boardIndex]);
    const person = team?.current()?.id;
    const next = { ...active, activeBoard: active.boards[boardIndex].id, updatedAt: Date.now(),
      boards: active.boards.map((board, i) => i === boardIndex ? { ...board, ...result } : board) };
    if (person && person !== next.creator) next.participants = [...new Set([...(next.participants || []), person])];
    await store('readwrite', s => s.put(next));
    if (selected?.id === active.id) selected = next;
    const before = team?.projectReviewBoards(active) || [];
    const after = team?.projectReviewBoards(next) || [];
    active = next;
    if (before.length !== after.length || after.some((art, i) => art.id !== before[i].id || art.cover !== before[i].cover)) syncDraft(next);
  }
  async function startBoard(source) {
    if (source !== 'template') return snapshot();
    const template = StudioSession.initialBoard('studio');
    await StudioSession.restoreBoard(template);
    return { snapshot: template, ...await renderArt({}, true) };
  }
  let summaryRequest = 0;
  async function syncTeam() {
    const request = ++summaryRequest;
    try {
      const next = await team?.projectSummaries() || [];
      if (request === summaryRequest) { summaries = new Map(next.map(project => [project.id, project])); if (dialog.open && !working) render(); }
    } catch { /* Local drafts remain usable when the team server is offline. */ }
  }
  async function run(fn, control) {
    if (working) return;
    working = true;
    if (control) control.disabled = true;
    status.textContent = 'Aguarde…';
    try { await restoreWorkspace; const message = await fn(); await refresh(); status.textContent = typeof message === 'string' ? message : ''; }
    catch (error) { status.textContent = error.message || 'Não foi possível concluir.'; }
    finally { working = false; if (control) control.disabled = false; }
  }
  trigger.addEventListener('click', async event => {
    if (team && !team.current()) {
      if (dialog.open) dialog.close();
      void team.start();
      return;
    }
    if (dialog.open || working) return;
    if (event.isTrusted && active && !document.body.matches('.collage-active,.vinyl-active')) {
      try { if (!await withWorkspaceLock(captureCurrent, trigger)) return; }
      catch (error) { setStatus(error.message); return; }
    }
    status.textContent = '';
    render();
    dialog.showModal();
    trigger.hidden = true;
    heading.focus();
    void run(refresh);
    void syncTeam();
  });
  document.addEventListener('team:profile', () => void syncTeam());
  document.addEventListener('team:projects', () => void syncTeam());
  async function createDraft(name, original) {
    if (!name) {
      const saved = await store('readonly', s => s.getAll());
      const names = new Set(saved.map(project => project.name));
      let number = 1;
      do { name = `Rascunho ${number++}`; } while (names.has(name));
    }
    const project = { id: crypto.randomUUID(), name, creator: team?.current()?.id,
      boards: [{ id: crypto.randomUUID(), name: 'Prancheta 1', ...original }], updatedAt: Date.now() };
    await store('readwrite', s => s.add(project));
    active = project;
    boardIndex = 0;
    syncDraft(project);
    return project;
  }
  async function saveBeforeSwitch() {
    if (active) { await captureCurrent(); return; }
    const original = await captureStudio();
    const template = StudioSession.initialBoard('studio');
    if (JSON.stringify(original.data) !== JSON.stringify(template.data)) {
      await createDraft(null, { snapshot: original, ...await renderArt() });
    }
  }
  async function withWorkspaceLock(task, control) {
    if (working) return false;
    working = true;
    if (control) control.disabled = true;
    try { await restoreWorkspace; await task(); return true; }
    finally { working = false; if (control) control.disabled = false; }
  }
  newPost.addEventListener('click', () => void withWorkspaceLock(async () => {
    await saveBeforeSwitch();
    await createDraft(null, await startBoard('template'));
    await rememberWorkspace();
    await refresh();
    dialog.close();
    setStatus('Novo post aberto.');
  }, newPost).catch(error => { status.textContent = error.message; }));
  async function saveDraft(name) {
    return withWorkspaceLock(async () => {
      if (!active) await createDraft(name, await snapshot());
      else {
        await captureCurrent();
        if (name && name !== active.name) {
          const updated = { ...active, name };
          await store('readwrite', s => s.put(updated));
          active = updated;
        }
      }
      await rememberWorkspace();
      syncDraft(active);
      setStatus('Rascunho salvo em Projetos.');
    });
  }
  async function addBoard(index) {
    const editing = selected.id === active?.id;
    if (editing) await captureCurrent();
    let number = selected.boards.length + 1;
    while (selected.boards.some(board => board.name === `Prancheta ${number}`)) number++;
    const original = selected.boards[index];
    const board = original
      ? { ...original, name: original.name.slice(0, 92) + ' (cópia)' }
      : { name: `Prancheta ${number}`, snapshot: StudioSession.initialBoard('studio'), cover: null };
    if (editing) {
      await StudioSession.restoreBoard(board.snapshot);
      if (!original) Object.assign(board, await renderArt({}, true));
    }
    const next = { ...selected, updatedAt: Date.now(), boards: [...selected.boards, { ...board, id: crypto.randomUUID() }] };
    await store('readwrite', s => s.put(next));
    selected = next;
    if (editing) {
      active = next;
      boardIndex = next.boards.length - 1;
      await rememberWorkspace();
      setStatus('Prancheta adicionada.');
    }
  }
  async function openBoard(index) {
    if (!selected?.boards[index]) return;
    if (selected.id !== active?.id || index !== boardIndex) {
      await saveBeforeSwitch();
      await StudioSession.restoreBoard(selected.boards[index].snapshot);
    }
    active = selected;
    boardIndex = index;
    await rememberWorkspace();
    dialog.close();
  }
  async function openProject(project, origin) {
    if (!team) return;
    if (!project.boards) { await team.postScreen(project, { origin }); return; }
    if (active?.id === project.id) await captureCurrent();
    selected = active?.id === project.id ? active : project;
    const local = selected;
    await team.postScreen(local, {
      origin,
      edit: art => withWorkspaceLock(async () => {
        const id = art?.sourceBoard || art?.id;
        const index = local.boards.findIndex(board => board.id === id);
        await openBoard(index >= 0 ? index : Math.max(0, local.boards.findIndex(board => board.id === local.activeBoard)));
        if (art?.format) {
          applyFormat(art.format, { keepPanel: true });
          if (art.format === 'informative') selectInformativePage(art.index);
          if (art.format === 'polaroid') PolaroidStudio.selectRelative(art.index - PolaroidStudio.session().active);
        }
        await rememberWorkspace();
      }),
      boardAction: (type, id) => withWorkspaceLock(async () => {
        const index = selected.boards.findIndex(board => board.id === id);
        if (type === 'add') await addBoard();
        else if (index < 0) return;
        else if (type === 'duplicate') await addBoard(index);
        else if (type === 'rename') {
          const name = window.prompt('Nome da prancheta', selected.boards[index].name)?.trim();
          if (!name || name.length > 100) return;
          const updated = { ...selected, updatedAt: Date.now(), boards: selected.boards.map((board, i) => i === index ? { ...board, name } : board) };
          await store('readwrite', s => s.put(updated));
          if (active?.id === updated.id) active = updated;
          selected = updated;
        } else await editBoards(type, index);
        await refresh();
        syncDraft(selected);
        await openProject(selected);
      })
    });
  }
  dialog.addEventListener('click', event => {
    const control = event.target.closest('button[data-action]');
    if (!control) return;
    if (working) return;
    if (control.dataset.action === 'profiles') { dialog.close(); void team.start(); return; }
    if (control.dataset.action !== 'project') return;
    const target = projects.find(project => project.id === control.dataset.id) || summaries.get(control.dataset.id);
    if (target) {
      const cover = control.closest('.library-tile')?.querySelector('.library-cover img');
      const origin = cover && { src: cover.src, rect: cover.getBoundingClientRect() };
      void run(() => openProject(target, origin), control);
    }
  });
  async function editBoards(type, index) {
    const editing = selected.id === active?.id;
    if (editing) await captureCurrent();
    const previous = selected.boards[boardIndex];
    const ordered = [...selected.boards];
    const [board] = ordered.splice(index, 1);
    if (type !== 'confirm-remove') ordered.splice(index + (type === 'up' ? -1 : 1), 0, board);
    let nextIndex = ordered.indexOf(previous);
    if (editing && nextIndex === -1) {
      nextIndex = Math.min(index, ordered.length - 1);
      await StudioSession.restoreBoard(ordered[nextIndex].snapshot);
    }
    const updated = { ...selected, boards: ordered, updatedAt: Date.now() };
    await store('readwrite', s => s.put(updated));
    selected = updated;
    if (editing) { active = updated; boardIndex = nextIndex; await rememberWorkspace(); }
  }
  const saveDialog = document.createElement('dialog');
  saveDialog.className = 'project-library project-save-dialog';
  saveDialog.setAttribute('aria-labelledby', 'projectSaveTitle');
  saveDialog.innerHTML = `
    <h2 id="projectSaveTitle">Salvar rascunho</h2>
    <form>
      <label for="workspaceProjectName">Nome do projeto</label>
      <input id="workspaceProjectName" maxlength="100" autocomplete="off">
      <p role="status"></p>
      <div class="library-detail-actions"><button type="submit" class="library-primary">Salvar</button><button type="button">Cancelar</button></div>
    </form>`;
  document.body.append(saveDialog);
  const draftName = saveDialog.querySelector('input');
  const draftStatus = saveDialog.querySelector('[role=status]');
  const saveDraftButton = saveDialog.querySelector('[type=submit]');
  saveDialog.querySelector('[type=button]').addEventListener('click', () => saveDialog.close());
  saveDialog.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault();
    saveDraftButton.disabled = true;
    draftStatus.textContent = 'Salvando…';
    try { if (await saveDraft(draftName.value.trim())) saveDialog.close(); }
    catch (error) { draftStatus.textContent = error.message; }
    finally { saveDraftButton.disabled = false; }
  });
  function requestSave() {
    draftStatus.textContent = '';
    draftName.value = active?.name || '';
    saveDialog.showModal();
    draftName.select();
  }
  const exportChoices = document.createElement('dialog');
  exportChoices.className = 'project-library project-save-dialog';
  exportChoices.setAttribute('aria-labelledby', 'workspaceExportTitle');
  exportChoices.innerHTML = `<h2 id="workspaceExportTitle">Exportar</h2><div class="library-detail-actions">
    <button type="button" class="library-primary" data-export-current>Exportar arte</button>
    <button type="button" data-save-current>Salvar rascunho</button>
  </div>`;
  document.body.append(exportChoices);
  exportChoices.querySelector('[data-save-current]').addEventListener('click', () => { exportChoices.close(); requestSave(); });
  window.StoryForgeWorkspace = {
    requestSave,
    chooseExport(exportArtwork) {
      exportChoices.querySelector('[data-export-current]').onclick = () => { exportChoices.close(); void exportArtwork(); };
      exportChoices.showModal();
    }
  };
  if (team) void team.start();
})();
