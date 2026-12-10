'use strict';

// EC-D：主题、界面密度、工作区选择与最近工作区领域。
import { state } from './state.js';
import { api } from './net.js';
import { $, el, toast, listedWorkspaces, workspaceKey, workspacePaths, workspaceLabel } from './util.js';
import { t } from './i18n.js';
import { icon } from './icons.js';

export function createWorkspacePreferencesDomain({
  apiErrText = error => String(error && error.message || error || ''),
  setDefaultWorkspace = async () => {},
  iconTextBtn = () => {},
  syncMoreMenuLabels = () => {},
  patchSession = async () => {},
  loadFileTree = async () => {},
  popover = () => null,
} = {}) {
function effectiveTheme(pref) {
  return pref === 'system'
    ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : (pref === 'light' ? 'light' : 'dark');
}
function themeOverrideFromUrl() {
  try {
    const value = new URLSearchParams(window.location.search).get('theme');
    return value === 'dark' || value === 'light' ? value : '';
  } catch { return ''; }
}
let _themeMediaWired = false;
function applyTheme(theme) {
  // Deterministic visual-regression entry point. It affects only this page load and never broadens the
  // persisted three-state preference contract.
  const forced = themeOverrideFromUrl();
  const pref = forced || (theme === 'light' || theme === 'dark' ? theme : 'system');   // 体验走查 #17：没存过／未知值＝跟随系统
  const eff = effectiveTheme(pref);
  // 主题预绘(index.html)默认 'system',与 server defaultConfig().theme 一致(体验走查 #17),新装机无闪;此处仅回写 localStorage。
  if (document.documentElement.getAttribute('data-theme') !== eff) document.documentElement.setAttribute('data-theme', eff);
  const favicon = $('ruyiFavicon');
  if (favicon) favicon.setAttribute('href', '/brand/tile-' + eff + '.svg');
  const tbtn = $('themeToggle');
  if (tbtn) {
    iconTextBtn(tbtn, pref === 'system' ? 'monitor' : 'theme', '');
    tbtn.title = t('navigation.switchTheme') + ' · ' + t('navigation.theme.' + pref);
    tbtn.setAttribute('aria-label', tbtn.title);
  }
  // system 档监听 OS 主题变更(注册一次;非 system 档变更时无害——applyTheme 只在 pref=system 时响应)。
  if (!_themeMediaWired && window.matchMedia) {
    _themeMediaWired = true;
    try {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        let cur = 'dark'; try { cur = localStorage.getItem('wcw.theme') || 'dark'; } catch { /* ignore */ }
        if (cur === 'system') applyTheme('system');
      });
    } catch { /* ignore */ }
  }
  if (!forced) { try { localStorage.setItem('wcw.theme', pref); } catch { /* ignore */ } }
  syncMoreMenuLabels();
}
function toggleTheme() {
  const cur = (() => { try { return localStorage.getItem('wcw.theme') || 'system'; } catch { return 'system'; } })();
  const next = cur === 'dark' ? 'light' : cur === 'light' ? 'system' : 'dark';
  applyTheme(next);
  saveConfigPartial({ theme: next });
}

/* ---------------- v0.9-S3 (C3): working-folder ---------------- */
function currentWorkspace() {
  return state.currentSession?.cwd || state.workspaceSelectionPath || state.config.defaultWorkspace || '';
}

function switchableWorkspaces() {
  const rows = listedWorkspaces(state).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  const path = state.workspaceCatalog?.defaultCwd;
  return path ? [{ path, name: t('archive.default'), aliases: state.workspaceCatalog.defaultPaths }, ...rows] : rows;
}

function renderWorkspacePicker() {
  const btn = $('workspacePicker'); if (!btn) return;
  btn.disabled = state.workspaceCatalog === null;
  const full = currentWorkspace();
  const row = switchableWorkspaces().find(item => workspacePaths(item).includes(workspaceKey(full)));
  const nameEl = btn.querySelector('.wp-name');
  if (nameEl) nameEl.textContent = full ? workspaceLabel(row || { path: full }) : t('navigation.workbench');
  btn.title = full || t('workspace.select');
  renderWorkspaceFavChips();
}

let workspaceSelection = 0;
let workspaceWrites = Promise.resolve();
async function setWorkspace(dir, { alsoDefault = false, useDefaultFolder = false } = {}) {
  dir = workspaceKey(dir);
  if (!dir) return;
  const selection = ++workspaceSelection;
  const targetSession = state.currentSession;
  const current = () => selection === workspaceSelection && state.currentSession === targetSession;
  try {
    const resolved = await api('/api/workspace/resolve', { method: 'POST', body: JSON.stringify({ selectedPath: dir }) });
    if (!current()) return;
    if (resolved?.ok && resolved.path) dir = resolved.path;
    else if (useDefaultFolder) {
      const dedicated = await api('/api/workspace/dedicated', { method: 'POST', body: '{}' });
      if (!dedicated?.ok || !dedicated.path) throw new Error(dedicated?.error || t('common.unknown'));
      dir = dedicated.path;
    } else throw new Error(resolved?.error || t('common.unknown'));
  } catch (error) {
    if (current()) toast(t('workspace.switch.failed', { reason: apiErrText(error) }), 'err');
    return;
  }
  const commit = async () => {
    if (!current()) return;
    try {
      if (alsoDefault) await setDefaultWorkspace(dir);
      if (!current()) return;
      if (targetSession) await patchSession(targetSession.id, { cwd: dir });
      else state.workspaceSelectionPath = dir;
      if (!current()) return;
      renderWorkspacePicker();
      if (document.querySelector('.tool-pane .tool-tabs button[data-tab="files"]')?.classList.contains('active')) loadFileTree();
      toast(t('workspace.switch.success', { directory: dir }), 'ok');
      return dir;
    } catch (error) {
      if (current()) toast(t('workspace.switch.failed', { reason: apiErrText(error) }), 'err');
    }
  };
  const pending = workspaceWrites.then(commit);
  workspaceWrites = pending.catch(() => {});
  return pending;
}
// Native folder dialog → on success, switch the workspace. Shared by the picker popover's 浏览 button.
// 返回 { ok, path?, cancelled?, error?, hint? } —— 向导据此就地说清「为什么没弹出来、该怎么办」并露出手填框
// （走查 #8：修前失败只有一闪而过的 toast，被向导弹层盖着，看起来就是「点了没反应」）。
async function pickWorkspaceNative({ alsoDefault = false } = {}) {
  toast(t('workspace.picker.opening'), '');
  let r;
  // 3.0 收口:对话框从【当前工作文件夹】打开(服务端只认本机盘符绝对路径,别的忽略),标题说清这一次在选什么。
  const body = JSON.stringify({ title: t('workspace.chooseTitle'), initialDir: currentWorkspace() });
  try { r = await api('/api/pick-folder', { method: 'POST', body }); }
  catch (e) { toast(t('workspace.picker.failed', { reason: apiErrText(e) }), 'err'); return { ok: false, error: apiErrText(e) }; }
  if (!r || !r.ok) {
    // 服务端把错误包成 {code, message} 信封：取人话那一句（修前 toast 里是「[object Object]」）。
    const raw = r && r.error;
    const error = typeof raw === 'string' ? raw : (raw && typeof raw.message === 'string' ? raw.message : '');
    toast(t('workspace.picker.failed', { reason: `${error || t('common.unknown')}${r && r.hint ? ' (' + r.hint + ')' : ''}` }), 'err');
    return { ok: false, error, hint: String((r && r.hint) || '') };
  }
  if (r.cancelled) return { ok: true, cancelled: true }; // silent — user backed out
  const path = r.path && await setWorkspace(r.path, { alsoDefault });
  return path ? { ok: true, path } : { ok: false, error: t('workspace.folderMissing') };
}
function workspaceRow(row, current, select) {
  const item = el('div', 'wp-fav-item' + (current ? ' current' : ''));
  const button = el('button', 'wp-fav-main');
  button.type = 'button';
  button.title = row.path;
  const glyph = icon('folder', 16);
  glyph.classList.add('wp-fav-icon');
  const text = el('span', 'wp-fav-text');
  const name = el('span', 'wp-fav-nameline');
  name.append(el('span', 'wp-fav-name', workspaceLabel(row)));
  if (current) {
    name.append(el('span', 'wp-fav-badge', t('workspace.currentBadge')));
    button.setAttribute('aria-current', 'true');
  }
  const path = el('span', 'wp-fav-path');
  path.append(el('bdi', '', row.path));
  text.append(name, path);
  button.append(glyph, text);
  button.onclick = select;
  item.append(button);
  return item;
}

function switchToRow(row) {
  return setWorkspace(row.path, { useDefaultFolder: row.path === state.workspaceCatalog?.defaultCwd });
}

function renderWorkspaceFavChips() {
  const box = $('workspaceFavChips'); if (!box) return;
  const current = workspaceKey(currentWorkspace());
  box.textContent = '';
  for (const row of switchableWorkspaces()) {
    const chip = el('button', 'ws-fav-chip' + (workspacePaths(row).includes(current) ? ' current' : ''), workspaceLabel(row));
    chip.type = 'button';
    chip.title = row.path;
    chip.onclick = () => switchToRow(row);
    box.append(chip);
  }
}

function pickWorkspace(anchor) {
  const button = anchor?.nodeType === 1 ? anchor : $('workspacePicker');
  if (!button) return;
  popover(button, close => {
    const wrap = el('div', 'wp-pop');
    const list = el('div', 'wp-fav-list');
    const current = workspaceKey(currentWorkspace());
    const rows = switchableWorkspaces();
    wrap.append(el('div', 'wp-fav-title', t('workspace.select')), list);
    for (const row of rows) {
      list.append(workspaceRow(row, workspacePaths(row).includes(current), () => {
        close();
        void switchToRow(row);
      }));
    }
    if (!rows.length) list.append(el('p', 'wp-fav-empty', t('workspace.switchEmpty')));
    return wrap;
  }, {
    placement: 'bottom-start',
    onOpen(node) { (node.querySelector('[aria-current="true"]') || node.querySelector('.wp-fav-main'))?.focus(); },
  });
}

/* ---------------- sessions ---------------- */
  return Object.freeze({
    applyTheme,
    currentWorkspace,
    pickWorkspace,
    pickWorkspaceNative,
    renderWorkspaceFavChips,
    renderWorkspacePicker,
    setWorkspace,
    toggleTheme,
  });
}
