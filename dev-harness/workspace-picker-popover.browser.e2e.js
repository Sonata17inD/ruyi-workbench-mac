#!/usr/bin/env node
'use strict';
require('./lib/self-isolate-home.js');

const fs = require('node:fs');
const path = require('node:path');
const { startBrowserFixture } = require('./lib/browser-fixture');
const { createRunner } = require('./lib/harness');

const t = createRunner('WORKSPACE PICKER POPOVER BROWSER');
const { ok } = t;
const switcher = '.popover .wp-pop';

(async () => {
  let fx;
  try {
    fx = await startBrowserFixture({ ok, prefix: 'ruyi-wspick-', separateUserHome: true, async prepare({ root, request }) {
      const alpha = path.join(root, 'alpha');
      const report = path.join(root, 'Project files', 'report');
      const recent = path.join(root, 'old');
      for (const dir of [alpha, report, recent]) fs.mkdirSync(dir, { recursive: true });
      await request('POST', '/api/config', {
        defaultWorkspace: alpha,
        workspaces: [{ path: alpha, name: '调研' }, { path: report, name: '财务报告', read: false }],
        recentWorkspaces: [recent],
      });
    } });
    const report = path.join(fx.root, 'Project files', 'report');
    const openPicker = async () => {
      await fx.waitForEval("!document.getElementById('workspacePicker').disabled", 100);
      await fx.evaluate("document.getElementById('workspacePicker').click(), true");
      return fx.waitForEval(`Boolean(document.querySelector('${switcher} .wp-fav-main'))`, 100);
    };
    ok(Boolean(await openPicker()), 'P1 顶部工作区下拉可打开');
    const shape = await fx.evaluate(`(() => {
      const popup = document.querySelector('${switcher}');
      return {
        names: [...popup.querySelectorAll('.wp-fav-name')].map(node => node.textContent),
        active: document.activeElement?.querySelector('.wp-fav-name')?.textContent,
        switchOnly: !popup.querySelector('input, .wp-pop-browse, .wp-fav-btn'),
        reportPath: Array.from(popup.querySelectorAll('.wp-fav-path')).find(node => node.textContent.endsWith('/report'))?.textContent,
      };
    })()`);
    ok(JSON.stringify(shape.names) === JSON.stringify(['默认', '调研', '财务报告']) && shape.switchOnly,
      `P2 下拉显示与侧栏一致的工作区，最近路径和管理控件不再出现 (${JSON.stringify(shape)})`);
    ok(shape.active === '调研' && shape.reportPath === report, 'P3 当前条目接收焦点，名称和完整路径可见');
    const before = (await fx.request('GET', '/api/workspace/catalog')).json;
    await fx.evaluate(`[...document.querySelectorAll('${switcher} .wp-fav-main')].find(button => button.title === ${JSON.stringify(report)}).click(), true`);
    ok(Boolean(await fx.waitForEval(`window.state.workspaceSelectionPath === ${JSON.stringify(report)} && !document.querySelector('${switcher}')`, 100)),
      'P4 无对话时切换下一个对话的工作区');
    const after = (await fx.request('GET', '/api/workspace/catalog')).json;
    ok(JSON.stringify(before) === JSON.stringify(after), 'P5 切换不会改动工作区默认值、权限或清单');
    await fx.evaluate("document.getElementById('newSessionBtn').click(), true");
    ok(Boolean(await fx.waitForEval(`window.state.currentSession?.cwd === ${JSON.stringify(report)}`, 100)), 'P6 新对话使用刚切换的工作区');
    await openPicker();
    await fx.evaluate(`[...document.querySelectorAll('${switcher} .wp-fav-main')].find(button => button.title === ${JSON.stringify(before.defaultWorkspace)}).click(), true`);
    ok(Boolean(await fx.waitForEval(`window.state.currentSession?.cwd === ${JSON.stringify(before.defaultWorkspace)}`, 100)),
      'P7 有对话时，下拉切换会话工作目录');
    for (const row of before.workspaces) await fx.request('POST', '/api/workspace/catalog', { action: 'remove', path: row.path });
    const empty = (await fx.request('GET', '/api/workspace/catalog')).json;
    ok(empty.workspaces.length === 0 && empty.defaultWorkspace === empty.defaultCwd
      && !empty.recentWorkspaces.includes(report) && fs.existsSync(report), 'P8 删除最后一个工作区后切回默认，保留本机目录');
    ok(fx.exceptions.length === 0, 'P9 界面无未捕获异常');
  } catch (error) {
    t.fail('fatal: ' + (error?.stack || error));
  } finally {
    if (fx) await fx.close({ keepRoot: t.failures > 0 });
  }
  t.done({ exit: true });
})();
