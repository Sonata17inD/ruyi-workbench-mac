#!/usr/bin/env node
'use strict';

// W7(用户 2026-09-24「如果是如意自己开的工作区,默认不显示在常用工作区中,不要让用户自己感知到」):
// public/js/util.js 里「常用工作区该显示哪几行」的两个纯函数。顶栏选择器的弹层与文件页的快捷条都经
// 侧栏和工作区切换器共用这套过滤。
//
// 钉住的事:
//   ① 数据目录里的路径一律不显示(管家会话自己的目录、子代理临时工作树都在那儿)—— 前缀按整段比;
//   ② 如意为任务开的、用户没收编(adopted !== true)的目录不显示;收编过的照常显示(以用户为准);
//   ③ 用户自己的工作区一行不少、顺序不变;分隔符两种写法、大小写都认;
//   ④ 共享清单过滤默认和内部目录，并保留显示名称与权限。

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PUBLIC_JS = path.resolve(__dirname, '..', '..', 'ruyi-workbench', 'app', 'public', 'js');
let modulePromise;
const load = () => (modulePromise ||= import(pathToFileURL(path.join(PUBLIC_JS, 'util.js')).href));

const DATA_ROOT = '/Users/u/.ruyi-workbench';
const OWNED = [
  { path: '/Users/u/Ruyi/下周A股走势分析', at: '' },
  { path: '/Users/u/Ruyi/英伟达分析', at: '', adopted: true },
];

describe('isRuyiOwnedWorkspace', () => {
  it('① 数据目录本身与其下任何目录都算如意的;前缀按整段比', async () => {
    const { isRuyiOwnedWorkspace } = await load();
    const ctx = { dataRoot: DATA_ROOT, owned: [] };
    assert.equal(isRuyiOwnedWorkspace(DATA_ROOT, ctx), true);
    assert.equal(isRuyiOwnedWorkspace(DATA_ROOT + '/agent-worktrees/run_1', ctx), true);
    assert.equal(isRuyiOwnedWorkspace('/users/u/.ruyi-workbench/tmp/', ctx), false, '目录大小写不同');
    assert.equal(isRuyiOwnedWorkspace(DATA_ROOT + '-backup', ctx), false, '同前缀的兄弟目录不算(整段比,不是字符串前缀)');
  });
  it('② 如意开的、没收编的算;收编过的不算', async () => {
    const { isRuyiOwnedWorkspace } = await load();
    const ctx = { dataRoot: DATA_ROOT, owned: OWNED };
    assert.equal(isRuyiOwnedWorkspace('/Users/u/Ruyi/下周A股走势分析/', ctx), true);
    assert.equal(isRuyiOwnedWorkspace('/Users/u/Ruyi/英伟达分析', ctx), false, '用户亲手加回常用的,以用户为准');
    assert.equal(isRuyiOwnedWorkspace('/Users/u/Ruyi', ctx), false, '如意根本身不在表里,不猜');
  });
  it('③ 空值与缺参不炸', async () => {
    const { isRuyiOwnedWorkspace } = await load();
    assert.equal(isRuyiOwnedWorkspace('', {}), false);
    assert.equal(isRuyiOwnedWorkspace(null), false);
    assert.equal(isRuyiOwnedWorkspace('/Volumes/Data/work', { owned: null }), false);
  });
});

describe('visibleFavoriteWorkspaces', () => {
  it('③ 用户的工作区一行不少、顺序不变;如意的与数据目录里的去掉', async () => {
    const { visibleFavoriteWorkspaces } = await load();
    const rows = [
      { path: '/Users/u' },
      { path: '/Users/u/Ruyi/下周A股走势分析' },
      { path: '/Volumes/Work/Claude/ruyi-workbench-oss' },
      { path: DATA_ROOT },
      { path: '/Users/u/Ruyi/英伟达分析' },
      { path: '' },
    ];
    const shown = visibleFavoriteWorkspaces(rows, { dataRoot: DATA_ROOT, owned: OWNED }).map(r => r.path);
    assert.deepEqual(shown, ['/Users/u', '/Volumes/Work/Claude/ruyi-workbench-oss', '/Users/u/Ruyi/英伟达分析']);
    // 返回的是原对象(不是拷贝):调用方拿它去原表里找位置交换。
    assert.equal(visibleFavoriteWorkspaces(rows, { dataRoot: DATA_ROOT, owned: OWNED })[0], rows[0]);
  });
  it('没有如意痕迹时原样返回', async () => {
    const { visibleFavoriteWorkspaces } = await load();
    const rows = [{ path: '/Volumes/Data/a' }, { path: '/Volumes/Data/b' }];
    assert.deepEqual(visibleFavoriteWorkspaces(rows, { dataRoot: '', owned: [] }), rows);
    assert.deepEqual(visibleFavoriteWorkspaces(null, {}), []);
  });
});

describe('共享工作区清单', () => {
  it('过滤默认目录和应用私有目录，同时保留名称与权限', async () => {
    const { listedWorkspaces, workspaceLabel } = await import(pathToFileURL(path.join(PUBLIC_JS, 'util.js')).href);
    const named = { path: '/work/client', name: '客户报告', read: false };
    const rows = listedWorkspaces({
      status: { dataRoot: '/app-data' },
      workspaceCatalog: { defaultPaths: ['/default'] },
      config: { workspaces: [named, { path: '/default' }, { path: '/app-data/cache' }] },
    });
    assert.deepEqual(rows, [named]);
    assert.equal(workspaceLabel(rows[0]), '客户报告');
  });
});
