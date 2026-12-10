'use strict';

import { $, el, looksAbsolutePath, stripWrappingQuotes, toast, workspaceLabel } from './util.js';
import { api, apiErrorInfo } from './net.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { buildModal } from './modal.js';
import { popover } from './popover.js';

const WORKSPACES_API = '/api/workspace/catalog';

export function createWorkspaceManager({ state, apiErrText, onChanged }) {
  let readSeq = 0;
  let writes = Promise.resolve();
  const errorText = error => {
    const { code } = apiErrorInfo(error);
    return code.startsWith('workspace.') && t(code) !== code ? t(code) : apiErrText(error);
  };

  function applyCatalog(result) {
    if (!result?.workspaces) return;
    const { workspaces, defaultWorkspace, recentWorkspaces, stewardManagedWorkspaces, root, defaultCwd, defaultPaths } = result;
    Object.assign(state.config, { workspaces, defaultWorkspace, recentWorkspaces, stewardManagedWorkspaces });
    if (state.workspaceSelectionPath && !defaultPaths.includes(state.workspaceSelectionPath)
      && !workspaces.some(row => row.path === state.workspaceSelectionPath)) state.workspaceSelectionPath = '';
    state.workspaceCatalog = { root, defaultCwd, defaultPaths };
    state.workspaceRevision = (state.workspaceRevision || 0) + 1;
    onChanged();
  }

  async function refresh() {
    const seq = ++readSeq;
    try {
      await writes;
      const result = await api(WORKSPACES_API);
      if (!result.migrated) return await update({ action: 'initialize' });
      if (seq === readSeq) applyCatalog(result);
      return result;
    } catch (error) {
      if (!state.workspaceCatalog) state.workspaceCatalog = {};
      onChanged();
      return null;
    }
  }

  function update(body) {
    const write = writes.then(async () => {
      const result = await api(WORKSPACES_API, { method: 'POST', body: JSON.stringify(body) });
      if (result.workspaces) {
        ++readSeq;
        applyCatalog(result);
      }
      return result;
    });
    writes = write.catch(() => {});
    return write;
  }

  function openEditor(project) {
    if ($('sidebarProjectForm')) return;
    const editing = Boolean(project);
    const form = el('form', 'project-form');
    form.id = 'sidebarProjectForm';
    const fields = el('fieldset', 'project-fields');
    const name = el('input');
    name.id = 'projectName';
    name.maxLength = 100;
    name.required = true;
    name.value = project?.name || '';
    function field(input, key) {
      const label = el('label', 'project-field-label', t(key));
      label.htmlFor = input.id;
      return label;
    }
    fields.append(field(name, 'workspace.name'), name);

    const source = el('select');
    source.id = 'projectSource';
    const newSource = el('option', '', t('workspace.sourceNew'));
    const existingSource = el('option', '', t('workspace.sourceExisting'));
    newSource.value = 'new';
    existingSource.value = 'existing';
    source.append(newSource, existingSource);

    const newFolder = el('div', 'project-directory');
    const folder = el('input');
    folder.id = 'projectFolder';
    folder.maxLength = 255;
    const base = el('div', 'project-path');
    newFolder.append(field(folder, 'workspace.folderName'), folder, base);

    const existing = el('div', 'project-directory');
    existing.hidden = true;
    const directory = el('input');
    directory.id = 'projectPath';
    directory.placeholder = t('workspace.pastePlaceholder');
    directory.spellcheck = false;
    const browse = el('button', 'btn btn-ic', t('workspace.chooseTitle'));
    browse.type = 'button';
    browse.prepend(icon('folder', 15));
    const picker = el('div', 'project-path-picker');
    picker.append(directory, browse);
    existing.append(field(directory, 'workspace.folderPath'), picker);

    const message = el('p', 'project-error');
    message.setAttribute('role', 'alert');
    message.hidden = true;
    function showError(text = '') {
      message.textContent = text;
      message.hidden = !text;
    }
    function showPath() {
      folder.placeholder = name.value.trim() || t('workspace.folderDefault');
      const root = state.workspaceCatalog?.root;
      base.textContent = root ? root + '/' + (folder.value.trim() || name.value.trim()) : '';
      base.hidden = !root;
    }
    if (!editing) {
      fields.append(field(source, 'workspace.source'), source, newFolder, existing);
      source.onchange = () => {
        newFolder.hidden = source.value !== 'new';
        existing.hidden = source.value !== 'existing';
        showError();
      };
      fields.addEventListener('input', () => { showPath(); showError(); });
      browse.onclick = async () => {
        browse.disabled = true;
        try {
          const picked = await api('/api/pick-folder', { method: 'POST', body: JSON.stringify({
            title: t('workspace.chooseTitle'), initialDir: directory.value || state.currentSession?.cwd || state.config.defaultWorkspace,
          }) });
          if (!form.isConnected || picked.cancelled) return;
          if (!picked.ok || !picked.path) {
            showError(picked.error?.message || picked.error || t('workspace.folderMissing'));
            return;
          }
          directory.value = picked.path;
          if (!name.value.trim()) name.value = workspaceLabel({ path: picked.path });
          showError();
        } catch (error) { showError(errorText(error)); }
        finally { browse.disabled = false; }
      };
      showPath();
      if (!state.workspaceCatalog?.root) void refresh().then(showPath);
    } else {
      base.textContent = project.path;
      fields.appendChild(base);
    }

    form.append(fields, message);
    const foot = el('div', 'project-dialog-actions');
    const cancel = el('button', 'btn', t('common.cancel'));
    const submit = el('button', 'btn primary', t(editing ? 'common.save' : 'workspace.create'));
    submit.setAttribute('form', form.id);
    submit.type = 'submit';
    foot.append(cancel, submit);
    const modal = buildModal({ title: t(editing ? 'workspace.edit' : 'workspace.create'), body: form, foot, size: 'small project-modal' });
    cancel.onclick = modal.cancel;
    form.onkeydown = event => {
      if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) event.preventDefault();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const title = name.value.trim();
      if (!title) { showError(t('workspace.nameInvalid')); name.focus(); return; }
      const path = stripWrappingQuotes(directory.value);
      if (!editing && source.value === 'existing' && !looksAbsolutePath(path)) {
        showError(t('workspace.pathAbsoluteRequired'));
        directory.focus();
        return;
      }
      submit.disabled = fields.disabled = true;
      showError();
      try {
        await update(editing ? { action: 'rename', path: project.path, name: title }
          : { action: 'create', name: title, source: source.value, path, folder: folder.value });
        modal.close();
      } catch (error) { showError(errorText(error)); }
      finally { submit.disabled = fields.disabled = false; }
    };
  }

  function showMenu(project, anchor, onClose) {
    const run = async (action, extra = {}) => {
      try {
        await update({ action, path: project.path, ...extra });
        if (action === 'remove') toast(t('workspace.removed'), 'ok');
      } catch (error) { toast(errorText(error), 'err'); }
    };
    popover(anchor, close => {
      const menu = el('div', 'project-menu');
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', t('workspace.actions', { name: project.name }));
      const actions = [
        [project.pinned ? 'workspace.unpin' : 'archive.pinned', 'pin', () => run('pin', { pinned: !project.pinned })],
        ['workspace.edit', 'settings', () => openEditor(project)],
        ['workspace.reveal', 'folder', () => run('reveal')],
        ['workspace.remove', 'close', () => run('remove')],
      ];
      if (project.path !== state.config.defaultWorkspace) actions.splice(2, 0, ['workspace.makeDefault', 'folder', () => run('default')]);
      for (const [key, glyph, select] of actions) {
        const button = el('button', 'project-menu-item', t(key));
        button.type = 'button';
        button.setAttribute('role', 'menuitem');
        button.prepend(icon(glyph, 16));
        button.onclick = () => { close(); void select(); };
        menu.appendChild(button);
      }
      menu.onkeydown = event => {
        const items = [...menu.children];
        const current = items.indexOf(document.activeElement);
        const index = ({ ArrowDown: (current + 1) % items.length, ArrowUp: (current + items.length - 1) % items.length,
          Home: 0, End: items.length - 1 })[event.key];
        if (!Number.isInteger(index)) return;
        event.preventDefault();
        items[index].focus();
      };
      return menu;
    }, {
      placement: 'bottom-start',
      onOpen(node) {
        anchor.setAttribute('aria-expanded', 'true');
        node.querySelector('[role="menuitem"]')?.focus();
      },
      onClose() { anchor.setAttribute('aria-expanded', 'false'); onClose(); },
    });
  }

  function bind() {
    $('railAddProject').onclick = () => openEditor();
    window.addEventListener('focus', () => { void refresh(); });
  }

  return { bind, refresh, showMenu, update, errorText };
}
