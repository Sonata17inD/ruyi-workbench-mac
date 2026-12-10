'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { apiFailure, json, readJsonBody, send } = require('./http-protocol.cjs');
const { sanitizeFsSegmentName } = require('./attachment-store.cjs');
const { managedWorkspacePath } = require('./config-defaults.cjs');
const { pathWithinRoot } = require('./path-containment.cjs');

const { WORKSPACE_NAME_LIMIT, WORKSPACE_CATALOG_CAP } = require('./config-workspaces.cjs');

function dedicatedWorkspacePath() {
  const docs = path.join(os.homedir(), 'Documents');
  return path.join(fs.existsSync(docs) ? docs : os.homedir(), '如意工作区');
}

function workspacePath(raw) {
  return typeof raw === 'string' && raw.length <= 1000 && !raw.includes('\0') && path.isAbsolute(raw) ? path.resolve(raw) : '';
}

function workspacePaths(row) {
  return [row?.path, ...(Array.isArray(row?.aliases) ? row.aliases : [])].map(workspacePath).filter(Boolean);
}

function workspaceCatalog(config) {
  const root = dedicatedWorkspacePath();
  const managed = managedWorkspacePath(config.stewardWorkspaceRoot);
  const defaults = [...new Set([root, path.join(os.homedir(), '如意工作区'), managed])];
  const reserved = new Set([...defaults, os.homedir()]);
  const defaultRow = config.workspaces.find(row => row.path === config.defaultWorkspace);
  for (const row of config.workspaces) {
    const paths = workspacePaths(row);
    if (paths.some(path => reserved.has(path))) for (const path of paths) reserved.add(path);
  }
  return {
    root,
    defaultCwd: [config.defaultWorkspace, ...(defaultRow?.aliases || [])].some(path => defaults.includes(path)) ? config.defaultWorkspace : managed,
    defaultPaths: [...reserved],
    defaultWorkspace: config.defaultWorkspace,
    workspaces: config.workspaces,
    recentWorkspaces: config.recentWorkspaces,
    stewardManagedWorkspaces: config.stewardManagedWorkspaces,
    migrated: config.workspaceCatalogV1 === true,
  };
}

function createWorkspaceRoutes({
  readConfig, mutateConfig, listSessions, dataRoot, dataRootAliases, resolveWorkspace, resolveContainmentPath, guardWorkspacePath, DesktopShell,
}) {
  async function workspaceBoundaries(catalog) {
    const canonical = paths => Promise.all(paths.map(async p => (await resolveContainmentPath(p)).path));
    const [defaults, internal] = await Promise.all([canonical(catalog.defaultPaths), canonical([dataRoot(), ...dataRootAliases()])]);
    return { defaults, internal };
  }

  function insideData(dir, boundaries) {
    return boundaries.internal.some(root => pathWithinRoot(dir, root));
  }

  async function migrateWorkspaceCatalog(config) {
    if (config.workspaceCatalogV1 === true) return false;
    const catalog = workspaceCatalog(config);
    const boundaries = await workspaceBoundaries(catalog);
    const legacy = Array.isArray(config.sidebarProjects) ? config.sidebarProjects : [];
    const byPath = new Map();
    const suppressed = new Set();
    async function gatherPaths(row) {
      const keys = new Set(workspacePaths(row));
      for (const dir of [...keys]) {
        const resolved = await resolveContainmentPath(dir);
        if (!resolved.unresolvable) keys.add(resolved.path);
      }
      return keys;
    }
    for (const row of legacy) {
      if (row?.hidden !== true) continue;
      for (const key of await gatherPaths(row)) suppressed.add(key);
    }
    const rows = [];
    const add = (row, keys) => {
      rows.push(row);
      for (const key of keys) byPath.set(key, row);
    };
    for (const row of config.workspaces) {
      const keys = await gatherPaths(row);
      if ([...keys].some(key => suppressed.has(key))) continue;
      const aliases = [...keys].filter(key => key !== row.path);
      if (aliases.length) row.aliases = aliases;
      add(row, keys);
    }
    const managed = new Set((config.stewardManagedWorkspaces || []).filter(row => !row.adopted).map(row => workspacePath(row.path)));
    async function inherit(row) {
      const dir = workspacePath(row?.path);
      if (!dir || managed.has(dir)) return;
      const keys = await gatherPaths(row);
      if ([...keys].some(key => suppressed.has(key) || boundaries.defaults.includes(key) || insideData(key, boundaries))) return;
      let existing = [...keys].map(key => byPath.get(key)).find(Boolean);
      if (!existing) {
        if (rows.length >= WORKSPACE_CATALOG_CAP) return;
        existing = { path: dir, read: false, write: false, execute: true, sessionOnly: true };
        add(existing, keys);
      }
      if (typeof row.name === 'string' && row.name.trim()) existing.name = row.name;
      if (row.pinned === true) existing.pinned = true;
      const aliases = [...new Set([...workspacePaths(existing), ...keys])].filter(key => key !== existing.path);
      if (aliases.length) existing.aliases = aliases;
      for (const key of keys) byPath.set(key, existing);
    }
    for (const row of legacy) if (!row?.hidden) await inherit(row);
    for (const session of await listSessions()) {
      if (rows.length >= WORKSPACE_CATALOG_CAP) break;
      const dir = workspacePath(session.cwd);
      if (dir && !byPath.has(dir)) await inherit({ path: dir });
    }
    if (suppressed.has(workspacePath(config.defaultWorkspace))) config.defaultWorkspace = catalog.defaultCwd;
    config.recentWorkspaces = (config.recentWorkspaces || []).filter(dir => !suppressed.has(workspacePath(dir)));
    config.stewardManagedWorkspaces = (config.stewardManagedWorkspaces || []).filter(row => !suppressed.has(workspacePath(row.path)));
    config.workspaces = rows;
    config.workspaceCatalogV1 = true;
    delete config.sidebarProjects;
    return true;
  }

  async function updateWorkspace(body) {
    const { action, source } = body || {};
    const dir = workspacePath(body?.path);
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (['create', 'rename'].includes(action) && (!name || name.length > WORKSPACE_NAME_LIMIT || /[\x00-\x1F]/.test(name))) {
      return apiFailure('workspace.nameInvalid');
    }
    const folder = typeof body?.folder === 'string' ? body.folder.trim() || name : name;
    if (action === 'create' && source === 'new' && (!folder || folder === '.' || folder === '..'
      || Buffer.byteLength(folder) > 255 || sanitizeFsSegmentName(folder) !== folder)) return apiFailure('workspace.folderInvalid');
    if (action === 'create' ? !['new', 'existing'].includes(source) || (source === 'existing' && !dir)
      : action !== 'initialize' && (!['pin', 'rename', 'remove', 'reveal', 'default', 'setupDefault', 'permission'].includes(action) || !dir)) return apiFailure('workspace.invalidRequest');
    if (action === 'permission' && (!['read', 'write', 'execute'].includes(body.key) || typeof body.enabled !== 'boolean')) {
      return apiFailure('workspace.invalidRequest');
    }

    if (action === 'reveal') {
      const config = await readConfig();
      const row = config.workspaces.find(row => workspacePaths(row).includes(dir));
      if (!row) return apiFailure('workspace.notFound', {}, '', 404);
      const target = await guardWorkspacePath(row.path, { cwd: row.path }, config);
      const stat = target.ok && await fsp.stat(target.absPath).catch(() => null);
      if (!stat?.isDirectory() || !await DesktopShell.revealInFinder(target.absPath, 'select')) return apiFailure('workspace.revealFailed');
      return json({ ok: true });
    }

    let created = '';
    try {
      const saved = await mutateConfig(async config => {
        const migrated = await migrateWorkspaceCatalog(config);
        if (action === 'initialize') return migrated ? {} : { abort: null };
        const catalog = workspaceCatalog(config);
        let target = dir;
        let aliases = [];
        if (action === 'create' && source === 'new') {
          target = workspacePath(path.join(catalog.root, folder));
          if (!target) return { abort: apiFailure('workspace.folderInvalid') };
        } else if (action === 'create' || action === 'setupDefault') {
          const found = await resolveWorkspace({ selectedPath: dir }, config).catch(() => null);
          if (!found?.ok || !workspacePath(found.path)) return { abort: apiFailure('workspace.folderMissing') };
          target = workspacePath(found.path);
          aliases = (found.aliases || []).map(workspacePath).filter(Boolean);
        }

        const paths = new Set([target, ...aliases]);
        const index = config.workspaces.findIndex(row => workspacePaths(row).some(key => paths.has(key)));
        const previous = config.workspaces[index];
        if (action === 'create' || action === 'setupDefault') {
          const boundaries = await workspaceBoundaries(catalog);
          const resolved = await resolveContainmentPath(target);
          if (resolved.unresolvable || insideData(resolved.path, boundaries)) return { abort: apiFailure('workspace.folderReserved') };
          if (action === 'create' && boundaries.defaults.includes(resolved.path)) return { abort: apiFailure('workspace.folderReserved') };
          if (action === 'setupDefault') {
            const base = catalog.defaultPaths[boundaries.defaults.indexOf(resolved.path)];
            if (base) paths.add(base);
          }
          if (action === 'create' && previous && !previous.sessionOnly) return { abort: apiFailure('workspace.alreadyAdded', {}, '', 409) };
          if (!previous && config.workspaces.length >= WORKSPACE_CATALOG_CAP) return { abort: apiFailure('workspace.limit') };
        } else if (!previous) return { abort: apiFailure('workspace.notFound', {}, '', 404) };

        if (action === 'remove') {
          const keys = new Set(workspacePaths(previous));
          config.workspaces.splice(index, 1);
          config.recentWorkspaces = (config.recentWorkspaces || []).filter(path => !keys.has(workspacePath(path)));
          config.stewardManagedWorkspaces = (config.stewardManagedWorkspaces || []).filter(row => !keys.has(workspacePath(row.path)));
          if (keys.has(workspacePath(config.defaultWorkspace))) config.defaultWorkspace = catalog.defaultCwd === previous.path
            ? managedWorkspacePath(config.stewardWorkspaceRoot) : catalog.defaultCwd;
          return {};
        }
        if (action === 'create' && source === 'new') {
          try {
            await fsp.mkdir(catalog.root, { recursive: true });
            await fsp.mkdir(target);
            created = target;
          } catch (error) {
            return { abort: error.code === 'EEXIST' ? apiFailure('workspace.folderExists', {}, '', 409) : apiFailure('workspace.createFailed') };
          }
        }

        const row = previous || { path: target, read: true, write: true, execute: true };
        if (action === 'create') {
          row.name = name;
          if (row.sessionOnly) {
            delete row.sessionOnly;
            row.read = row.write = true;
          }
        }
        if (action === 'create' || action === 'setupDefault') row.aliases = [...new Set([...workspacePaths(row), ...paths])].filter(path => path !== row.path);
        if (action === 'rename') row.name = name;
        if (action === 'pin') row.pinned = body.pinned === true;
        if (action === 'permission') {
          row[body.key] = body.enabled;
          if (body.enabled && body.key !== 'execute') delete row.sessionOnly;
        }
        if (action === 'default' || action === 'setupDefault') config.defaultWorkspace = row.path;
        if (!previous) config.workspaces.push(row);
        return { value: row };
      });
      return saved.ok || saved.value === null ? json({ ok: true, ...workspaceCatalog(saved.config) }) : saved.value;
    } catch {
      if (created) await fsp.rmdir(created).catch(() => {});
      return apiFailure('workspace.saveFailed', {}, '', 500);
    }
  }

  async function handleWorkspaceApiRoutes(req, res, pathname) {
    if (pathname === '/api/workspace/catalog') {
      if (req.method === 'GET') return send(res, json({ ok: true, ...workspaceCatalog(await readConfig()) }));
      if (req.method === 'POST') return send(res, await updateWorkspace(await readJsonBody(req)));
    }
    // ── v0.9-S3 (C3) Workspace-by-fingerprint + native folder picker ────────────────────────────────────
    // POST /api/workspace/resolve {name, children[]} — locate the dropped folder's real absolute path by
    // fingerprint (basename + first-level child names). Token-gated (whitelisted above). Never throws.
    if (req.method === 'POST' && pathname === '/api/workspace/resolve') {
      const body = await readJsonBody(req);
      const config = await readConfig();
      try {
        const r = await resolveWorkspace({ name: body && body.name, children: body && body.children, selectedPath: body && body.selectedPath }, config);
        return send(res, json(r));
      } catch (e) {
        return send(res, json({ ok: false, error: String(e && e.message || e), matches: [] }));
      }
    }
    // POST /api/pick-folder {title?, initialDir?} — native Mac folder picker.
    if (req.method === 'POST' && pathname === '/api/pick-folder') {
      const body = await readJsonBody(req);
      return send(res, json(await DesktopShell.pickFolder({ title: body && body.title, initialDir: body && body.initialDir })));
    }
    // 体验走查 #7: POST /api/workspace/dedicated —— 默认工作文件夹是整个用户目录(读/写/执行全开)时,向导给一枚
    // 「用一个专用文件夹」:建(已有就复用)「文档\如意工作区」(没有「文档」就放在用户目录下)并回它的路径。
    // 只建这一个固定名字的目录,不收任何路径参数;设成默认工作区仍走前端既有的 setWorkspace(带护栏)。
    if (req.method === 'POST' && pathname === '/api/workspace/dedicated') {
      const dir = dedicatedWorkspacePath();
      try { await fsp.mkdir(dir, { recursive: true }); } catch (e) { return send(res, json({ ok: false, error: String(e && e.message || e) }, 500)); }
      return send(res, json({ ok: true, path: dir }));
    }
    // POST /api/pick-file — native Mac file picker.
    if (req.method === 'POST' && pathname === '/api/pick-file') {
      const body = await readJsonBody(req);
      return send(res, json(await DesktopShell.pickFile(body && body.filter)));
    }
  }

  return handleWorkspaceApiRoutes;
}

module.exports = { createWorkspaceRoutes };
