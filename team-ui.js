"use strict";
const StoryForgeTeam = (() => {
  const panel = document.createElement('dialog');
  panel.className = 'project-library team-panel';
  panel.setAttribute('aria-labelledby', 'teamTitle');
  panel.innerHTML = `<img class="team-entry-brand" src="./assets/pwa/brand.svg" width="733" height="572" alt="Story Forge">
  <header class="library-header">
    <div class="team-entry-portrait" hidden></div>
    <h2 id="teamTitle" tabindex="-1">Equipe</h2>
    <button class="library-close" type="button" aria-label="Fechar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
  </header><div class="team-body"></div><p class="library-status" role="status"></p>`;
  document.body.append(panel);
  const title = panel.querySelector('h2');
  const portrait = panel.querySelector('.team-entry-portrait');
  const content = panel.querySelector('.team-body');
  const status = panel.querySelector('[role=status]');
  let directory, version = 0, atEntrance = false;

  const el = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  function button(label, handler, primary = false) {
    const control = el('button', label, primary ? 'library-primary' : '');
    control.type = 'button';
    control.addEventListener('click', handler);
    return control;
  }
  function menuIcon(control, kind) {
    const paths = {
      dots: 'M5 12h.01M12 12h.01M19 12h.01',
      open: 'M6 18 18 6M8 6h10v10',
      back: 'm14 6-6 6 6 6',
      rename: 'm15 5 4 4M4 20l4-1L20 7l-3-3L5 16z',
      delete: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v6m4-6v6',
      reply: 'm9 6-5 5 5 5M4 11h9a5 5 0 0 1 5 5v2',
      add: 'M12 5v14M5 12h14',
      duplicate: 'M8 5h11v11M5 8h11v11H5z',
      up: 'm6 14 6-6 6 6',
      down: 'm6 10 6 6 6-6'
    };
    control.insertAdjacentHTML('afterbegin', `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[kind]}"/></svg>`);
  }
  function setupMenus(surface) {
    const selector = '.library-card-menu[open], .team-board-menu[open]';
    surface.addEventListener('click', event => {
      for (const menu of surface.querySelectorAll(selector)) if (!menu.contains(event.target)) menu.open = false;
    });
    surface.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      const menu = surface.querySelector(selector);
      if (!menu) return;
      event.preventDefault();
      menu.open = false;
      menu.querySelector('summary').focus();
    });
  }
  setupMenus(panel);
  function formButton(label) {
    const control = el('button', label, 'library-primary');
    control.type = 'submit';
    return control;
  }
  function field(label, input, parent) {
    const wrapper = el('label', label);
    wrapper.append(input);
    parent.append(wrapper);
    return input;
  }
  function input(type, options = {}) { return Object.assign(el('input'), { type, ...options }); }
  function submit(form, action, feedback) {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      await run(action, event.submitter, feedback);
    });
  }
  async function run(action, control, feedback = status) {
    if (control?.disabled) return;
    const view = version;
    if (control) control.disabled = true;
    feedback.textContent = 'Aguarde…';
    try {
      await action();
      if (version === view && feedback.textContent === 'Aguarde…') feedback.textContent = '';
    } catch (error) {
      if (version === view) feedback.textContent = error.message || 'Não foi possível concluir.';
    } finally { if (control) control.disabled = false; }
  }
  async function api(path, data) {
    let response;
    try {
      response = await fetch('/api/team/' + path, {
        cache: 'no-store', credentials: 'same-origin',
        ...(data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      });
    } catch { throw Error('Sem conexão com a equipe. Tente novamente quando o servidor estiver disponível.'); }
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw Error('O serviço da equipe está indisponível neste endereço.');
    }
    const value = await response.json();
    if (!response.ok) throw Object.assign(Error(value.error || 'Serviço indisponível.'), { status: response.status });
    return value;
  }
  function syncAuthState() {
    const authenticated = Boolean(directory?.current);
    document.documentElement.dataset.teamAuth = authenticated ? 'authenticated' : 'locked';
    const shell = document.querySelector('.experience-shell');
    if (shell) shell.inert = !authenticated;
  }
  syncAuthState();
  const loadProfiles = async () => {
    const before = directory?.current?.id;
    directory = await api('profiles');
    syncAuthState();
    if (directory.current?.id !== before) document.dispatchEvent(new Event('team:profile'));
    return directory;
  };
  function screen(heading) {
    version++;
    if (!panel.open) panel.showModal();
    content.replaceChildren();
    panel.classList.remove('team-profile-screen', 'team-card-screen', 'team-signin', 'team-create');
    portrait.hidden = true;
    portrait.replaceChildren();
    title.textContent = heading;
    status.textContent = '';
    title.focus({ preventScroll: true });
    return version;
  }
  panel.querySelector('.library-close').addEventListener('click', () => {
    if (atEntrance || !directory?.current) return;
    panel.close();
  });
  panel.addEventListener('cancel', event => {
    if (atEntrance || !directory?.current) event.preventDefault();
  });
  panel.addEventListener('close', () => {
    version++;
    content.replaceChildren();
    status.textContent = '';
    if (!directory?.current) {
      queueMicrotask(() => { if (!directory?.current) void start(); });
    }
  });
  function avatar(profile) {
    const tile = el('span', '', 'team-avatar');
    tile.setAttribute('aria-hidden', 'true');
    if (/^data:image\/(png|jpeg|webp);base64,/.test(profile.avatar)) {
      tile.append(Object.assign(el('img'), { src: profile.avatar, alt: '' }));
    } else {
      tile.dataset.color = profile.avatar?.match(/^color:([0-5])$/)?.[1] || '0';
      tile.textContent = profile.name?.trim().split(/\s+/).slice(0, 2).map(word => [...word][0]).join('').toUpperCase() || 'SF';
    }
    return tile;
  }
  function avatarStack(owner, participants = []) {
    const people = [owner, ...participants.filter(id => id !== owner)]
      .filter(Boolean).map(id => directory?.profiles.find(profile => profile.id === id) ||
        { id, name: 'Perfil removido', avatar: 'color:5' });
    if (!people.length) return null;
    const stack = el('span', '', 'team-avatar-stack');
    const names = people.map(profile => (profile.id === owner ? 'Criado por ' : 'Participou: ') + profile.name);
    stack.title = names.join(' · ');
    stack.setAttribute('role', 'img');
    stack.setAttribute('aria-label', stack.title);
    for (const person of people.slice(0, 3)) {
      const image = avatar(person);
      if (person.id === owner) image.classList.add('team-creator');
      stack.append(image);
    }
    if (people.length > 3) stack.append(el('span', '+' + (people.length - 3), 'team-avatar team-more'));
    return stack;
  }
  async function start() {
    atEntrance = true;
    panel.classList.add('team-entrance');
    syncAuthState();
    const finish = () => {
      if (!directory?.current) return;
      atEntrance = false;
      panel.classList.remove('team-entrance');
      syncAuthState();
      panel.close();
      document.getElementById('projectLibraryOpen')?.click();
    };
    await profiles(finish);
  }
  async function photoData(file) {
    if (file.size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw Error('Escolha uma foto JPEG, PNG ou WebP de até 8 MB.');
    const image = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 224;
      const side = Math.min(image.width, image.height);
      canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 224, 224);
      return canvas.toDataURL('image/jpeg', .85);
    } finally { image.close(); }
  }
  async function profiles(after, editing = false, selectedId) {
    const view = screen(editing ? 'Editar perfis' : 'Escolha seu perfil');
    panel.classList.add('team-profile-screen');
    status.textContent = 'Carregando perfis…';
    try { await loadProfiles(); } catch (error) {
      syncAuthState();
      if (view === version) {
        status.textContent = error.message;
        const actions = el('div', '', 'team-actions');
        actions.append(button('Tentar novamente', () => void profiles(after)));
        content.append(actions);
      }
      return;
    }
    if (view !== version) return;
    status.textContent = '';
    const { current, profiles: entries } = directory;
    const grid = el('div', '', 'team-profile-grid');
    for (const profile of entries) {
      const card = button('', event => {
        const origin = event.currentTarget.querySelector('.team-avatar').getBoundingClientRect();
        if (editing) {
          if (profile.id === current?.id || current?.admin) profileForm(profile, after);
          else signIn(profile, () => profileForm(directory.current, after), () => void profiles(after, true, profile.id), origin);
        } else if (profile.id === current?.id) after ? void after() : panel.close();
        else signIn(profile, after, () => void profiles(after, false, profile.id), origin);
      });
      card.className = 'team-profile-card';
      const face = el('span', '', 'team-profile-face');
      face.append(avatar(profile));
      if (editing) face.insertAdjacentHTML('beforeend', '<span class="team-profile-pencil" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m14 5 5 5M4 20l4-.8L20 7l-3-3L5 16z"/></svg></span>');
      card.append(face, el('strong', profile.name));
      if (current?.id === profile.id) card.setAttribute('aria-current', 'true');
      grid.append(card);
    }
    const add = button('', () => profileForm(null, after));
    add.className = 'team-profile-card team-profile-add';
    const addIcon = el('span', '', 'team-avatar team-add-icon');
    addIcon.setAttribute('aria-hidden', 'true');
    add.append(addIcon, el('strong', directory.needsSetup ? 'Criar primeiro perfil' : 'Criar perfil'));
    if (!editing) grid.append(add);
    content.append(grid);
    const actions = el('div', '', 'team-actions team-profile-tools');
    if (entries.length) actions.append(button(editing ? 'Concluir' : 'Editar perfis', () => void profiles(after, !editing)));
    if (actions.childElementCount) content.append(actions);
    const selectedIndex = entries.findIndex(profile => profile.id === selectedId);
    if (selectedIndex >= 0) grid.children[selectedIndex]?.focus({ preventScroll: true });
  }
  function signIn(profile, after, back, origin) {
    screen(profile.name);
    panel.classList.add('team-profile-screen', 'team-signin');
    const face = avatar(profile);
    portrait.replaceChildren(face);
    portrait.hidden = false;
    const form = el('form', '', 'team-signin-form');
    const password = field('Senha', input('password', { required: true, maxLength: 128, autocomplete: 'current-password' }), form);
    const actions = el('div', '', 'team-actions');
    actions.append(formButton('Entrar'), button('Voltar aos perfis', back));
    form.append(actions);
    submit(form, async () => {
      await api('login', { id: profile.id, password: password.value });
      password.value = '';
      await loadProfiles();
      if (after) await after(); else panel.close();
    });
    content.append(form);
    password.focus({ preventScroll: true });
    StudioMotion.fromRect(face, origin);
  }
  function confirmRemoval(profile, after) {
    screen('Remover perfil');
    panel.classList.add('team-profile-screen');
    const form = el('form');
    form.append(el('p', 'Seu perfil e suas sessões serão removidos. Projetos e comentários permanecem na equipe.'));
    const others = directory.profiles.filter(entry => entry.id !== profile.id);
    let successor;
    if (profile.admin && others.length && !others.some(entry => entry.admin)) {
      successor = el('select');
      successor.required = true;
      successor.add(new Option('Escolher perfil', ''));
      for (const entry of others) successor.add(new Option(entry.name, entry.id));
      field('Novo administrador', successor, form);
    }
    const password = field('Sua senha', input('password', { required: true, maxLength: 128, autocomplete: 'current-password' }), form);
    const actions = el('div', '', 'team-actions');
    const remove = formButton('Confirmar remoção');
    remove.className = 'team-danger';
    actions.append(remove, button('Cancelar', () => profileForm(profile, after)));
    form.append(actions);
    submit(form, async () => {
      await api('profile/remove', { password: password.value, successor: successor?.value });
      password.value = '';
      directory = null;
      syncAuthState();
      await start();
      status.textContent = 'Perfil removido.';
    });
    content.append(form);
    password.focus();
  }
  function profileForm(profile, after) {
    screen(profile ? 'Editar perfil' : 'Criar perfil');
    panel.classList.add('team-profile-screen');
    if (!profile) panel.classList.add('team-create');
    const form = el('form', '', 'team-profile-form');
    const appearance = el('div', '', 'team-appearance');
    const fields = el('div', '', 'team-profile-fields');
    const name = field('Nome de exibição', input('text', { required: true, maxLength: 60, value: profile?.name || '', autocomplete: 'name' }), fields);
    const preview = el('div', '', 'team-preview');
    appearance.append(preview);
    const photo = input('file', { accept: 'image/jpeg,image/png,image/webp', className: 'sr-only', id: 'teamAvatarFile' });
    const photoLabel = el('label', 'Escolher foto', 'team-photo-label');
    photoLabel.htmlFor = photo.id;
    appearance.append(photo, photoLabel);
    let selection = profile?.avatar || 'color:0';
    const renderAvatar = () => preview.replaceChildren(avatar({ name: name.value, avatar: selection }));
    name.addEventListener('input', renderAvatar);
    photo.addEventListener('change', () => {
      const file = photo.files[0];
      if (!file) return;
      void run(async () => {
        const next = await photoData(file);
        if (photo.files[0] === file) { selection = next; renderAvatar(); }
      });
    });
    renderAvatar();
    const needsCode = !profile && (!directory.needsSetup || directory.needsKey);
    const code = needsCode ? field(directory.needsSetup ? 'Chave de configuração' : 'Código de convite', input('password', { required: true, maxLength: 256, autocomplete: 'off' }), fields) : null;
    const password = !profile ? field('Senha', input('password', { required: true, minLength: 8, maxLength: 128, autocomplete: 'new-password', placeholder: 'Mínimo de 8 caracteres' }), fields) : null;
    const actions = el('div', '', 'team-actions');
    actions.append(formButton(profile ? 'Salvar perfil' : 'Criar perfil'), button('Cancelar', () => void profiles(after, !!profile)));
    fields.append(actions);
    form.append(appearance, fields);
    submit(form, async () => {
      await api(profile ? `profile/${profile.id}` : 'register', {
        name: name.value, avatar: photo.files[0] ? await photoData(photo.files[0]) : selection,
        ...(password ? { password: password.value, code: code?.value || '' } : {})
      });
      if (password) password.value = '';
      if (after && !profile) { await loadProfiles(); await after(); }
      else await profiles(after);
    });
    content.append(form);
    if (profile && profile.id === directory.current?.id) {
      const remove = button('Remover perfil', () => confirmRemoval(profile, after));
      remove.className = 'team-remove-link';
      fields.append(remove);
      const account = el('details', '', 'team-account');
      account.append(
        el('summary', 'Conta'),
        button('Sair', event => void run(async () => {
          await api('logout', {});
          directory = null;
          syncAuthState();
          await start();
        }, event.currentTarget))
      );
      if (profile.admin) account.append(button('Gerar convite', event => void run(async () => {
        const { code } = await api('invites', {});
        account.querySelector('.team-invite')?.remove();
        const invite = el('div', '', 'team-invite');
        const codeField = input('text', { value: code, readOnly: true });
        field('Convite de uso único · válido por 24 h', codeField, invite);
        invite.append(button('Copiar', click => void run(async () => {
          await navigator.clipboard.writeText(code);
          status.textContent = 'Convite copiado.';
        }, click.currentTarget)));
        account.append(invite);
        codeField.select();
      }, event.currentTarget)));
      content.append(account);
    }
    name.focus();
  }
  async function authorized(next, view) {
    await loadProfiles();
    if (view !== undefined && view !== version) return false;
    if (!directory.current) { await profiles(next); return false; }
    return true;
  }
  function projectReviewBoards(project) {
    const active = project.boards.find(board => board.id === project.activeBoard) || project.boards[0];
    const standalone = ['reels', 'stories'].includes(active?.mode) ? active.mode : null;
    const entries = (standalone ? [active] : project.boards).flatMap(board => {
      if (!board.arts) return board.cover ? [{ id: board.id, name: board.name, sourceBoard: board.id, cover: board.cover, image: board.image }] : [];
      return board.arts.map(art => ({
        id: board.id + '-' + art.key, sourceBoard: board.id, name: art.name, cover: art.cover,
        format: art.format, index: art.index, image: art.image
      }));
    });
    return standalone ? entries.filter(art => art.format === standalone) : entries.filter(art => art.format !== 'reels' && art.format !== 'stories');
  }
  async function getProject(project) {
    const base = `projects/${project.id}`;
    try { return await api(base); }
    catch (error) {
      if (error.status !== 404 || !project.boards || (project.creator && project.creator !== current()?.id)) throw error;
    }
    await api(base + '/draft', { name: project.name });
    document.dispatchEvent(new Event('team:projects'));
    return api(base);
  }
  const projectSync = new Map();
  function syncProject(project, { initialize = false } = {}) {
    const person = current();
    if (!person) return Promise.resolve();
    const pending = (projectSync.get(project.id) || Promise.resolve()).catch(() => {}).then(async () => {
      if (current()?.id !== person.id) return;
      const saved = await getProject(project);
      if (saved.owner !== person.id && !person.admin) return;
      if (initialize && saved.boards.length) return;
      const assets = projectReviewBoards(project);
      const existing = new Map(saved.boards.map(board => [board.id, board]));
      const boards = await Promise.all(assets.map(async ({ image, ...board }) => {
        if (!(image instanceof Blob)) return board;
        const digest = await crypto.subtle.digest('SHA-256', await image.arrayBuffer());
        const checksum = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
        if (checksum !== existing.get(board.id)?.imageChecksum) {
          board.png = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.onerror = () => reject(Error('Não foi possível preparar a imagem.'));
            reader.readAsDataURL(image);
          });
        }
        return board;
      }));
      const changed = project.name !== saved.name || boards.length !== saved.boards.length ||
        boards.some((board, i) => {
          const prior = saved.boards[i];
          return board.png || board.id !== prior.id || board.name !== prior.name || board.cover !== (prior.cover || null) ||
            (board.format || null) !== (prior.format || null);
        });
      if (!changed || current()?.id !== person.id) return;
      await api(`projects/${project.id}/version`, { name: project.name, expected: saved.updated, boards });
      document.dispatchEvent(new Event('team:projects'));
    });
    projectSync.set(project.id, pending);
    return pending.finally(() => {
      if (projectSync.get(project.id) === pending) projectSync.delete(project.id);
    });
  }
  async function postScreen(project, options = {}) {
    const { edit, boardAction, origin } = options;
    const resume = () => postScreen(project, options);
    const view = screen(project.name);
    panel.classList.add('team-card-screen');
    const path = `projects/${project.id}/review`;
    await run(async () => {
      if (!await authorized(resume, view)) return;
      const saved = await getProject(project);
      const item = await api(path);
      if (view !== version) return;
      const trail = el('div', '', 'team-card-trail');
      const stage = el('span', saved.publication ? 'Publicado' : 'Rascunho', 'team-review-stage');
      stage.dataset.stage = saved.publication ? 'published' : 'draft';
      trail.append(stage);
      content.append(trail);
      const layout = el('div', '', 'team-item');
      const post = el('div', '', 'team-post-content');
      const local = edit ? projectReviewBoards(project) : [];
      const activeBoard = renderBoardPreview(post, local.length ? local : saved.boards, saved);
      content.append(layout);
      layout.append(post);
      const stack = avatarStack(saved.owner, [...new Set([...saved.participants, ...(project.participants || [])])]);
      const controls = el('div', '', 'team-actions');
      if (stack) controls.append(stack);
      if (edit) controls.append(button('Editar projeto', event => void run(async () => {
        if (await edit(activeBoard())) panel.close();
      }, event.currentTarget), true));
      if (controls.childElementCount) trail.append(controls);
      if (boardAction) {
        renderBoardActions(post, () => project.boards.find(board => board.id === (activeBoard()?.sourceBoard || activeBoard()?.id)),
          project.boards, boardAction);
      }
      const discussion = el('section', '', 'team-discussion');
      const details = el('div', '', 'team-review-details');
      renderDiscussion(discussion, path, item.comments, view);
      renderNotes(details, path, item);
      renderPublication(details, path, saved, view, stage);
      layout.append(discussion, details);
      const cover = post.querySelector('.team-art-card img');
      if (cover?.src === origin?.src) StudioMotion.fromRect(cover, origin?.rect);
      if (local.length && !saved.boards.length) {
        void syncProject(project, { initialize: true }).catch(error => {
          if (view === version) status.textContent = error.message;
        });
      }
    });
  }
  function renderBoardActions(post, activeBoard, boards, boardAction) {
    const menu = el('details', '', 'team-board-menu');
    const toggle = el('summary');
    menuIcon(toggle, 'dots');
    toggle.setAttribute('aria-label', 'Opções da prancheta');
    const actions = el('div');
    menu.append(toggle, actions);
    toggle.addEventListener('click', () => {
      const board = activeBoard();
      const index = boards.indexOf(board);
      const entries = [['Nova prancheta', 'add'], ['Renomear', 'rename'], ['Duplicar', 'duplicate']];
      if (index > 0) entries.push(['Mover antes', 'up']);
      if (index >= 0 && index + 1 < boards.length) entries.push(['Mover depois', 'down']);
      if (!board) entries.splice(1);
      if (board && boards.length > 1) entries.push(['Excluir prancheta', 'confirm-remove']);
      actions.replaceChildren(...entries.map(([label, action]) => {
        const control = button(label, event => {
          if (action === 'confirm-remove' && !window.confirm(`Excluir “${board.name}”?`)) return;
          void run(() => boardAction(action, board?.id), event.currentTarget);
        });
        if (action === 'confirm-remove') control.className = 'library-delete';
        menuIcon(control, action === 'confirm-remove' ? 'delete' : action);
        return control;
      }));
    });
    post.querySelector('.team-board-actions').append(menu);
  }
  function renderBoardPreview(post, boards, project) {
    const gallery = el('div', '', 'team-art-grid');
    gallery.setAttribute('role', 'group');
    gallery.setAttribute('aria-label', 'Artes do projeto');
    const preview = el('dialog', '', 'team-art-preview');
    preview.id = 'selectedProjectArt';
    preview.setAttribute('aria-labelledby', 'selectedProjectArtTitle');
    const figure = el('figure', '', 'team-board-preview');
    const back = button('Voltar', closePreview);
    back.className = 'team-preview-back';
    back.autofocus = true;
    menuIcon(back, 'back');
    const media = el('div', '', 'team-board-media');
    const caption = el('figcaption');
    caption.id = 'selectedProjectArtTitle';
    const feedback = el('p', '', 'team-preview-status');
    feedback.setAttribute('role', 'status');
    let selection, source, imageRequest, opening;
    const individual = button('Baixar arte', event => void run(async () => {
      const board = selection;
      const { blob, extension } = await file(board);
      download(blob, fileName(project.name + ' - ' + board.name) + '.' + extension);
    }, event.currentTarget, feedback));
    const footer = el('div', '', 'team-preview-footer');
    footer.append(caption, individual, feedback);
    figure.append(media, footer);
    preview.append(back, figure);
    preview.addEventListener('cancel', event => {
      event.preventDefault();
      closePreview();
    });
    preview.addEventListener('close', () => {
      if (preview.open) return;
      delete preview.dataset.closing;
      opening?.cancel();
      opening = undefined;
      imageRequest?.abort();
      media.replaceChildren();
      source?.focus({ preventScroll: true });
    });
    function closePreview() {
      if (preview.dataset.closing) return;
      const image = media.querySelector('img');
      let exit;
      if (opening?.playState === 'running') {
        opening.reverse();
        opening.updatePlaybackRate(-1.5);
        exit = opening;
      } else if (image) {
        exit = StudioMotion.toRect(media, source?.querySelector('img')?.getBoundingClientRect(), image);
      }
      if (!exit) { preview.close(); return; }
      preview.dataset.closing = 'true';
      const close = () => { if (preview.open) preview.close(); };
      void exit.finished.then(close, close);
    }
    const actions = el('div', '', 'team-actions team-board-actions');
    const hasCover = board => typeof board.cover === 'string' && /^data:image\/jpeg;base64,/.test(board.cover);
    const available = board => board.image instanceof Blob || board.downloadable || hasCover(board);
    const fileName = name => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 150);
    async function file(board, signal) {
      if (board.image instanceof Blob) return { blob: board.image, extension: 'png' };
      if (board.downloadable) {
        const path = '/api/team/projects/' + project.id + '/' + board.id + '/image?checksum=' + board.imageChecksum;
        const response = await fetch(path, { signal });
        if (!response.ok) throw Error((await response.json().catch(() => ({}))).error || 'Não foi possível baixar a imagem.');
        return { blob: await response.blob(), extension: 'png' };
      }
      return { blob: await (await fetch(board.cover)).blob(), extension: 'jpg' };
    }
    function download(blob, name) {
      const url = URL.createObjectURL(blob);
      const link = el('a');
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
    const downloadProject = button('Baixar projeto', event => void run(async () => {
      const files = [];
      for (const [index, board] of boards.entries()) {
        if (!available(board)) continue;
        const { blob, extension } = await file(board);
        files.push({ blob, name: String(index + 1).padStart(2, '0') + ' - ' + fileName(board.name) + '.' + extension });
      }
      download(await makeProjectZip(files), fileName(project.name) + '.zip');
    }, event.currentTarget), true);
    downloadProject.hidden = !boards.some(available);
    actions.append(downloadProject);
    for (const board of boards) {
      const card = button('', event => {
        selection = board;
        source = event.currentTarget;
        const thumb = source.querySelector('img');
        const origin = thumb?.getBoundingClientRect();
        caption.textContent = board.name;
        feedback.textContent = '';
        individual.hidden = !available(board);
        const image = el('img');
        image.alt = board.name;
        const fallback = el('p', 'Prévia indisponível');
        if (hasCover(board)) {
          if (thumb?.naturalWidth) {
            image.width = thumb.naturalWidth;
            image.height = thumb.naturalHeight;
          }
          image.src = board.cover;
          media.replaceChildren(image);
        } else {
          media.replaceChildren(available(board) ? el('p', 'Carregando arte…') : fallback);
        }
        preview.showModal();
        opening = image.isConnected ? StudioMotion.fromRect(media, origin, image) : undefined;
        if (!(board.image instanceof Blob) && !board.downloadable) return;
        imageRequest?.abort();
        const { signal } = imageRequest = new AbortController();
        void file(board, signal).then(({ blob }) => {
          if (signal.aborted || !preview.open || !preview.isConnected) return;
          const url = URL.createObjectURL(blob);
          const full = el('img');
          full.alt = board.name;
          full.onload = () => {
            URL.revokeObjectURL(url);
            if (!signal.aborted && preview.open && preview.isConnected) media.replaceChildren(full);
          };
          full.onerror = () => {
            URL.revokeObjectURL(url);
            if (!signal.aborted && preview.open && !hasCover(board)) media.replaceChildren(fallback);
          };
          full.src = url;
        }).catch(() => {
          if (!signal.aborted && preview.open && !hasCover(board)) media.replaceChildren(fallback);
        });
      });
      card.className = 'team-art-card';
      card.setAttribute('aria-haspopup', 'dialog');
      card.setAttribute('aria-controls', figure.id);
      if (hasCover(board)) card.append(Object.assign(el('img'), { src: board.cover, alt: '', loading: 'lazy' }));
      card.append(el('span', board.name));
      gallery.append(card);
    }
    post.append(actions, boards.length ? gallery : el('p', 'As artes alteradas aparecem aqui.'), preview);
    return () => selection;
  }
  function renderPublication(post, path, project, view, stage) {
    const area = el('section', '', 'team-publication');
    post.append(area);
    const canPublish = directory.current.id === project.owner || directory.current.admin;
    function render() {
      area.replaceChildren();
      if (project.publication) {
        area.append(Object.assign(el('a', 'Ver publicação'), {
          href: project.publication.url, target: '_blank', rel: 'noopener noreferrer'
        }));
      }
      if (!canPublish) return;
      const details = el('details');
      details.append(el('summary', project.publication ? 'Editar link' : 'Registrar publicação'));
      const form = el('form');
      const link = field('Link do post publicado', input('url', {
        required: true, maxLength: 2048, placeholder: 'https://', value: project.publication?.url || ''
      }), form);
      form.append(formButton('Salvar link'));
      submit(form, async () => {
        await api(path + '/publication', { url: link.value });
        if (view !== version) return;
        project.publication = { url: new URL(link.value).href };
        if (stage) { stage.textContent = 'Publicado'; stage.dataset.stage = 'published'; }
        document.dispatchEvent(new Event('team:projects'));
        render();
        status.textContent = 'Publicação registrada.';
      });
      details.append(form);
      area.append(details);
    }
    render();
  }
  function renderNotes(layout, path, item) {
    const form = el('form', '', 'team-notes');
    const caption = field('Legenda', Object.assign(el('textarea'), { rows: 3, maxLength: 4000, value: item.caption }), form);
    const save = formButton('Salvar');
    save.hidden = true;
    form.addEventListener('input', () => { save.hidden = false; });
    form.append(save);
    submit(form, async () => {
      const draft = caption.value;
      await api(path, { caption: draft, links: item.links, revision: item.revision });
      const saved = await api(path);
      Object.assign(item, saved);
      save.hidden = caption.value === draft;
      status.textContent = 'Post atualizado.';
    });
    layout.append(form);
  }
  function renderDiscussion(discussion, path, comments, view) {
    discussion.append(el('h3', 'Comentários'));
    const list = el('div', '', 'team-comments');
    list.setAttribute('role', 'region');
    list.setAttribute('aria-label', 'Conversa do post');
    list.tabIndex = 0;
    const form = el('form', '', 'team-composer');
    const reply = el('div', '', 'team-actions team-reply-target');
    reply.hidden = true;
    form.append(reply);
    const body = Object.assign(el('textarea'), { rows: 2, required: true, maxLength: 2000, placeholder: 'Escreva um comentário…' });
    body.setAttribute('aria-label', 'Comentário');
    form.append(body);
    bindMentionSuggestions(form, body);
    const actions = el('div', '', 'team-actions');
    const send = formButton('Comentar');
    actions.append(send);
    form.append(actions);
    const feedback = el('p', '', 'team-comment-feedback');
    feedback.setAttribute('role', 'status');
    form.append(feedback);
    let parent = null;
    function chooseReply(comment) {
      parent = comment?.id || null;
      send.textContent = parent ? 'Enviar resposta' : 'Comentar';
      reply.hidden = !parent;
      reply.replaceChildren();
      if (parent) {
        reply.append(el('span', 'Respondendo a ' + (findPerson(comment.author)?.name || 'perfil')), button('Cancelar resposta', () => chooseReply(null)));
        body.focus();
      }
    }
    const findPerson = id => directory.profiles.find(profile => profile.id === id);
    const commentTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    function renderComments(items) {
      list.replaceChildren();
      const byId = new Map(items.map(comment => [comment.id, comment]));
      if (!items.length) list.append(el('p', 'Seja o primeiro a comentar.', 'team-comment-empty'));
      const entries = new Map();
      for (const comment of items) {
        const person = findPerson(comment.author);
        const entry = el('article', '', 'team-comment');
        entry.id = `project-comment-${comment.id}`;
        const header = el('div', '', 'team-identity');
        if (person) header.append(avatar(person));
        header.append(el('strong', person?.name || 'Perfil'));
        if (Number.isFinite(comment.created)) {
          const date = new Date(comment.created);
          const time = el('time', commentTime.format(date));
          time.dateTime = date.toISOString();
          header.append(time);
        }
        if (comment.parent) {
          const original = byId.get(comment.parent);
          const parentLink = el('a', 'Em resposta a ' + (findPerson(original?.author)?.name || 'perfil'), 'team-parent-link');
          if (original) {
            parentLink.href = '#project-comment-' + original.id;
            parentLink.addEventListener('click', event => {
              event.preventDefault();
              const previous = entries.get(original.id);
              if (previous) { previous.tabIndex = -1; previous.focus(); }
            });
          }
          entry.classList.add('team-comment-reply');
          entry.append(parentLink);
        }
        entry.prepend(header);
        const text = el('p');
        let offset = 0;
        for (const match of comment.body.matchAll(/(?<![\p{L}\p{N}_@])@([a-z0-9_]{3,24})(?![\p{L}\p{N}_])/giu)) {
          text.append(comment.body.slice(offset, match.index));
          const handle = match[1].toLowerCase();
          const target = Object.hasOwn(comment.mentions, handle) ? findPerson(comment.mentions[handle]) : null;
          if (!target) text.append(match[0]);
          else {
            const mention = button('@' + target.handle, event => {
              const profile = event.currentTarget.nextElementSibling;
              profile.hidden = !profile.hidden;
              event.currentTarget.setAttribute('aria-expanded', String(!profile.hidden));
            });
            mention.className = 'team-mention';
            mention.setAttribute('aria-expanded', 'false');
            const info = el('span', target.name, 'team-mention-name');
            info.hidden = true;
            text.append(mention, info);
          }
          offset = match.index + match[0].length;
        }
        text.append(comment.body.slice(offset));
        const replyButton = button('Responder', () => chooseReply(comment));
        replyButton.className = 'team-reply-link';
        menuIcon(replyButton, 'reply');
        entry.append(text, replyButton);
        entries.set(comment.id, entry);
        list.append(entry);
      }
    }
    renderComments(comments);
    submit(form, async () => {
      await api(path + '/comments', { parent, body: body.value });
      body.value = '';
      chooseReply(null);
      const updated = await api(path);
      if (view === version) {
        renderComments(updated.comments);
        list.lastElementChild?.classList.add('team-comment-new');
        list.scrollTop = list.scrollHeight;
        feedback.textContent = 'Comentário enviado.';
      }
    }, feedback);
    discussion.append(list, form);
  }
  function bindMentionSuggestions(form, field) {
    const popup = el('div', '', 'team-mention-options');
    popup.id = 'teamMentionSuggestions';
    popup.hidden = true;
    popup.setAttribute('role', 'listbox');
    popup.setAttribute('aria-label', 'Pessoas para mencionar');
    field.setAttribute('aria-controls', popup.id);
    field.setAttribute('aria-autocomplete', 'list');
    form.append(popup);
    let matches = [], selected = 0, start = 0;
    const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    function close() {
      popup.hidden = true;
      matches = [];
      field.removeAttribute('aria-activedescendant');
    }
    function highlight(index) {
      selected = (index + matches.length) % matches.length;
      Array.from(popup.children).forEach((option, i) => option.setAttribute('aria-selected', String(i === selected)));
      field.setAttribute('aria-activedescendant', popup.children[selected].id);
    }
    function pick(profile) {
      const end = field.selectionEnd;
      const rest = field.value.slice(end).match(/^[\p{L}\p{N}_]*/u)[0];
      field.setRangeText(`@${profile.handle} `, start, end + rest.length, 'end');
      close();
      field.focus();
    }
    function update() {
      if (field.selectionStart !== field.selectionEnd) return close();
      const before = field.value.slice(0, field.selectionEnd);
      const token = /(?<![\p{L}\p{N}_@])@([\p{L}\p{N}_]{0,24})$/u.exec(before);
      if (!token) return close();
      start = token.index;
      const query = normalize(token[1]);
      matches = directory.profiles.filter(person => person.handle.includes(query) || normalize(person.name).includes(query)).slice(0, 6);
      if (!matches.length) return close();
      popup.replaceChildren();
      matches.forEach((profile, index) => {
        const option = button('', () => pick(profile));
        option.id = popup.id + '-' + index;
        option.setAttribute('role', 'option');
        option.tabIndex = -1;
        option.append(avatar(profile), el('strong', profile.name), el('small', '@' + profile.handle));
        option.addEventListener('mousedown', event => event.preventDefault());
        popup.append(option);
      });
      popup.hidden = false;
      highlight(0);
    }
    field.addEventListener('input', update);
    field.addEventListener('click', update);
    field.addEventListener('blur', () => requestAnimationFrame(() => {
      if (!popup.contains(document.activeElement) && document.activeElement !== field) close();
    }));
    field.addEventListener('keydown', event => {
      if (!matches.length) return;
      if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') close();
      else if (event.key === 'Enter') pick(matches[selected]);
      else highlight(selected + (event.key === 'ArrowDown' ? 1 : -1));
    });
    form.addEventListener('submit', close);
  }
  const current = () => directory?.current;
  const members = () => directory?.profiles || [];
  const projectSummaries = async () => {
    if (!current()) return [];
    const { projects } = await api('projects');
    return projects;
  };
  return {
    start, postScreen, syncProject, projectReviewBoards, current, members, projectSummaries, avatar, avatarStack, menuIcon, setupMenus,
    manageProject: (id, operation, data) => api(`projects/${id}/${operation}`, data)
  };
})();
