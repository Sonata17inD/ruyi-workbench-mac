#!/usr/bin/env node
'use strict';
require('./lib/self-isolate-home.js'); // 直跑时家目录自隔离（见 lib 头注）
// 浏览器 e2e:项目侧栏可展开较早的历史，搜索能穿透折叠和工作区内分页，并显示正文匹配的摘录。
const fs = require('fs');
const path = require('path');
const { startBrowserFixture, sleep } = require('./lib/browser-fixture');
const { createRunner } = require('./lib/harness');

const t = createRunner('RAIL SESSION SEARCH BROWSER');
const { ok } = t;

(async () => {
  let fx = null;
  try {
    fx = await startBrowserFixture({ ok, prefix: 'ruyi-rail-search-', separateUserHome: true });
    const catalog = (await fx.request('GET', '/api/workspace/catalog')).json;
    const managedProject = path.join(catalog.root, '客户报告');
    const report = path.join(fx.root, 'reports');
    const newFolder = path.join(fx.root, 'new-project');
    for (const dir of [report, newFolder]) fs.mkdirSync(dir);
    const added = fs.realpathSync(newFolder);
    const create = async (title, cwd = fx.work) => {
      const r = await fx.request('POST', '/api/sessions', { title, cwd });
      return r && r.json && r.json.session ? r.json.session.id : '';
    };
    const oldId = await create('很早以前的一条');
    const defaultId = await create('默认里的旧对话', catalog.root);
    ok(Boolean(oldId), 'S0 建出那条老会话');
    // 老会话的正文:关键词在第 3 条,后面还有 10 条闲聊(v1 索引只收首条 user 与末尾 6 条)
    const rows = [
      { role: 'user', content: '先帮我看看项目结构' },
      { role: 'assistant', content: '项目分三层。' },
      { role: 'user', content: '下载器要支持断点续传,中断后从已下载的字节接着拉' },
      { role: 'assistant', content: '用 Range 请求头实现了。' },
      ...Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `后续闲聊第 ${i} 条` })),
    ];
    // 先完整读一次老会话:修前新会话的第一次装载会补默认字段并回写(还把 updatedAt 推到现在)。那一次回写要是落在
    // 下面改盘【之后】,老会话就被顶回列表最上面,S1 的前提不成立(Windows CI 上偶发红)。现在装载不再回写,
    // 这一读仍留着:改盘之前把「第一次装载」的一切副作用都了结掉,后面读到的头就是我们写下的那一份。
    const firstRead = await fx.request('GET', `/api/sessions/${oldId}`);
    ok(Boolean(firstRead && firstRead.json && firstRead.json.session && firstRead.json.session.id === oldId), 'S0 改盘前先读一次老会话');
    const sessionsDir = path.join(fx.home, 'sessions');
    const headFile = path.join(sessionsDir, `${oldId}.json`);
    const head = JSON.parse(fs.readFileSync(headFile, 'utf8'));
    const fillerIds = [];
    for (let i = 0; i < 34; i++) fillerIds.push(await create(`填充会话 ${i}`));
    const titled = await create('断点续传方案评审', report);   // S3:标题里就有查询词
    const missing = fillerIds.filter(id => !id).length + (titled ? 0 : 1);
    ok(missing === 0, `S0 填充/标题会话均已创建（失败 ${missing} 条）`);
    await fx.request('GET', '/api/missions'); // 先让新对话的索引写入归并，再模拟外部更新旧会话。
    fs.writeFileSync(path.join(sessionsDir, `${oldId}.messages.ndjson`), rows.map(m => JSON.stringify({ ...m, createdAt: head.createdAt, turnSeq: 1 })).join('\n') + '\n');
    const oldDate = new Date('2020-01-01T00:00:00.000Z');
    const tempHead = `${headFile}.tmp`;
    fs.writeFileSync(tempHead, JSON.stringify({ ...head, updatedAt: oldDate.toISOString(), messageCount: rows.length }, null, 2));
    fs.utimesSync(tempHead, oldDate, oldDate); // 活动索引的最近窗口按会话头文件的 mtime 排序。
    fs.renameSync(tempHead, headFile);
    fs.rmSync(path.join(sessionsDir, 'index.json'), { force: true });   // 让 listSessions 重扫,读到老会话的新 messageCount
    const activity = await fx.request('GET', `/api/missions?sessionIds=${oldId}`);
    ok(activity?.json?.missions?.length === 0, 'S0 老会话已超出任务活动窗口');
    const legacyConfig = await fx.request('POST', '/api/config', {
      workspaceCatalogV1: false, workspaces: [{ path: fx.work, read: false, write: true, execute: false }],
      sidebarProjects: [{ path: fx.work, name: '原项目名称' }, { path: report, name: '历史报告' }],
    });
    ok(legacyConfig.status === 200, 'P0 写入旧版分别保存的工作区和项目');
    await fx.evaluate('location.reload(), true');
    const project = cwd => `[...document.querySelectorAll('#railList .rail-project')].find(n => n.dataset.group === ${JSON.stringify('project:' + cwd)})`;
    const work = `(${project(fx.work)})`;
    const reports = `(${project(report)})`;
    const defaultGroup = `(${project('')})`;
    const oldRow = `document.querySelector('#railList li[data-session-id="${oldId}"]')`;
    ok(Boolean(await fx.waitForEval(`${work} && ${reports}?.querySelector('li[data-session-id="${titled}"]')`, 200)),
      'P1 旧会话按已保存的目录分到各自工作区');
    const migrated = (await fx.request('GET', '/api/workspace/catalog')).json;
    ok(migrated.workspaces.some(row => row.path === fx.work && row.name === '原项目名称' && row.read === false && row.write === true && row.execute === false)
      && migrated.workspaces.some(row => row.path === report && row.name === '历史报告' && row.sessionOnly && !row.read && !row.write)
      && !Object.hasOwn(JSON.parse(fs.readFileSync(path.join(fx.home, 'config.json'))), 'sidebarProjects'),
      'P1a 迁移合并原项目名称和旧工作区权限，历史目录保持会话范围');
    ok(await fx.evaluate(`${defaultGroup}.querySelector('.rail-project-name').textContent === '默认'
      && Boolean(${defaultGroup}.querySelector('li[data-session-id="${defaultId}"]'))
      && !document.querySelector('#railList .rail-project .rail-gh-n')`), 'P1b 如意工作区的旧对话归入默认，项目头不显示数量');
    ok(await fx.evaluate(`(() => {
      const chat = document.getElementById('newSessionBtn');
      const project = document.getElementById('railAddProject');
      const chatBox = chat.getBoundingClientRect(), projectBox = project.getBoundingClientRect();
      const chatStyle = getComputedStyle(chat), projectStyle = getComputedStyle(project);
      const glyph = button => button.querySelector('svg path')?.getAttribute('d');
      return chat.nextElementSibling === project && projectBox.top > chatBox.bottom
        && chatBox.x === projectBox.x && chatBox.width === projectBox.width && chatBox.height === projectBox.height
        && ['borderRadius', 'borderColor', 'fontSize', 'fontWeight', 'padding'].every(key => chatStyle[key] === projectStyle[key])
        && Boolean(glyph(chat)) && glyph(project) === glyph(chat)
        && Array.from(document.querySelectorAll('.rail-project-new')).every(button => glyph(button) === glyph(chat));
    })()`), 'P1c 新建工作区位于新建对话正下方，两者同尺寸同样式，工作区行使用原加号');
    ok(Boolean(await fx.waitForEval(`window.state.sessions.some(row => row.id === '${oldId}')
      && ${work}.querySelectorAll('li[data-session-id]').length === 10 && !${oldRow}`, 100)), 'P2 每个工作区先显示十条');
    for (let i = 0; i < 3; i++) await fx.evaluate(`${work}.querySelector('.rail-project-more button').click(), true`);
    ok(await fx.evaluate(`Boolean(${oldRow})`), 'P3 可在工作区内浏览更早的历史');
    await fx.evaluate(`${work}.querySelector('.rail-gh-toggle').click(), location.reload(), true`);
    await sleep(500);
    ok(Boolean(await fx.waitForEval(`${work}?.classList.contains('is-collapsed')`, 200)), 'P4 折叠状态刷新后保留');

    await fx.evaluate(`(() => { const s = document.getElementById('sessionSearch'); s.value = '断点续传'; s.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    const found = await fx.waitForEval(`(() => {
      const row = document.querySelector('#railList [data-session-id="${oldId}"]');
      if (!row) return null;
      const snip = row.querySelector('.rail-search-snippet');
      return { snippet: snip ? snip.textContent : '' };
    })()`, 400);
    ok(Boolean(found), 'S1 可搜到折叠工作区里的老会话及其中间一轮');
    ok(found && /断点续传/.test(found.snippet), `S2 命中行下挂着摘录(${found && found.snippet})`);
    const titledShown = await fx.evaluate(`Boolean(document.querySelector('#railList [data-session-id="${titled}"]'))`);
    ok(titledShown, 'S3 标题含查询词的会话留在左栏');
    const filler = await fx.evaluate(`new Set([...document.querySelectorAll('#railList [data-session-id]')].map(n => n.dataset.sessionId)).size`);
    ok(filler === 2, `S4 搜索时只剩命中的两条会话(${filler} 条)`);
    await fx.evaluate(`(() => {
      const input = document.getElementById('sessionSearch');
      input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true }));
      const fetch = window.fetch;
      window.fetch = (url, ...args) => String(url).includes('/api/pick-folder')
        ? Promise.resolve(Response.json({ ok: true, path: ${JSON.stringify(added)} })) : fetch(url, ...args);
      document.getElementById('railAddProject').click();
      return true;
    })()`);
    const addedGroup = `(${project(added)})`;
    const input = (id, value) => `(() => { const field = document.getElementById(${JSON.stringify(id)});
      field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
    const submit = `document.querySelector('button[form="sidebarProjectForm"]').click(), true`;
    ok(Boolean(await fx.waitForEval(`document.activeElement.id === 'projectName'`, 100)), 'P5 新建工作区表单打开后聚焦名称');
    await fx.evaluate(`document.getElementById('projectSource').value = 'existing', document.getElementById('projectSource').dispatchEvent(new Event('change')), document.querySelector('.project-path-picker button').click(), true`);
    ok(Boolean(await fx.waitForEval(`document.getElementById('projectPath').value === ${JSON.stringify(added)}`, 100)), 'P5b 使用本机文件夹选择器回填路径');
    await fx.evaluate(input('projectName', '本机项目'));
    await fx.evaluate(submit);
    ok(Boolean(await fx.waitForEval(`${addedGroup}?.querySelector('.rail-project-name')?.textContent === '本机项目'`, 200)), 'P5c 已登记本机文件夹及自定义名称');
    ok(await fx.evaluate(`${work}.classList.contains('is-collapsed')`), 'P6 清空搜索后恢复工作区折叠');
    await fx.evaluate(`${addedGroup}?.querySelector('.rail-project-new')?.click(), true`);
    ok(Boolean(await fx.waitForEval(`Boolean(${addedGroup}?.querySelector('.is-sel[data-session-id]'))`, 200)), 'P7 工作区的新建按钮在目录下创建并选中对话');
    ok(await fx.evaluate(`window.state.currentSession.cwd === ${JSON.stringify(added)}`), 'P8 新对话保存了项目的工作目录');
    const openProjectMenu = `${addedGroup}.querySelector('.rail-project-menu').click(), true`;
    const chooseMenu = text => `Array.from(document.querySelectorAll('.project-menu-item')).find(n => n.textContent === ${JSON.stringify(text)}).click(), true`;
    await fx.evaluate(openProjectMenu);
    await fx.evaluate(chooseMenu('置顶'));
    ok(Boolean(await fx.waitForEval(`document.querySelectorAll('#railList .rail-project')[1] === ${addedGroup}`, 100)), 'P9 置顶工作区排在默认下方');
    await fx.evaluate(openProjectMenu);
    await fx.evaluate(chooseMenu('编辑工作区名称'));
    await fx.evaluate(input('projectName', '改名后的项目'));
    await fx.evaluate(submit);
    ok(Boolean(await fx.waitForEval(`${addedGroup}?.querySelector('.rail-project-name')?.textContent === '改名后的项目'`, 100)), 'P10 工作区菜单可以编辑名称');
    await fx.evaluate('location.reload(), true');
    ok(Boolean(await fx.waitForEval(`Boolean(${addedGroup}?.querySelector('.is-sel[data-session-id]'))`, 200)),
      'P11 添加的工作区及其中的对话重载后仍可打开');
    const newId = await fx.evaluate('window.state.currentSession.id');
    const pickerRows = `[...document.querySelectorAll('.wp-pop .wp-fav-name')].map(el => el.textContent)`;
    await fx.evaluate("document.getElementById('workspacePicker').click(), true");
    ok(await fx.evaluate(`${pickerRows}.includes('改名后的项目')
      && ${pickerRows}.includes('历史报告')
      && !document.querySelector('.wp-pop input, .wp-pop .wp-fav-btn, .wp-pop .wp-pop-browse')`), 'P11b 顶部只能切换统一清单里的工作区');
    await fx.escape();
    ok(await fx.evaluate("document.querySelector('#workspacePicker .wp-name').textContent === '改名后的项目' && Array.from(document.querySelectorAll('#workspacePermList strong')).some(node => node.textContent === '改名后的项目') && Array.from(document.querySelectorAll('#workspaceFavChips button')).some(node => node.textContent === '改名后的项目')"), 'P11c 顶栏、权限设置和文件面板同步显示新名称');
    await fx.evaluate(openProjectMenu);
    await fx.evaluate(chooseMenu('移除工作区'));
    ok(Boolean(await fx.waitForEval(`!${addedGroup} && Boolean(${defaultGroup}.querySelector('li[data-session-id="${newId}"]'))`, 100))
      && fs.existsSync(added), 'P12 移除工作区后，对话归入默认，目录仍在');

    await fx.evaluate("document.getElementById('workspacePicker').click(), true");
    ok(await fx.evaluate(`!${pickerRows}.includes('改名后的项目')
      && !Array.from(document.querySelectorAll('#workspacePermList strong')).some(node => node.textContent === '改名后的项目')`), 'P12b 移除后顶部和全局权限清单同步移除');
    await fx.escape();

    await fx.evaluate(`document.getElementById('railAddProject').click(), true`);
    await fx.evaluate(input('projectName', '新建的报告项目'));
    await fx.evaluate(input('projectFolder', '../outside'));
    await fx.evaluate(submit);
    ok(Boolean(await fx.waitForEval(`Boolean(document.querySelector('.project-error:not([hidden])'))`, 100))
      && !fs.existsSync(path.join(catalog.root, '..', 'outside')), 'P13 自建文件夹仅允许如意工作区下的名称');
    await fx.evaluate(input('projectFolder', '客户报告'));
    await fx.evaluate(submit);
    const createdGroup = `(${project(managedProject)})`;
    ok(Boolean(await fx.waitForEval(`${createdGroup}?.querySelector('.rail-project-name')?.textContent === '新建的报告项目'`, 100))
      && fs.statSync(managedProject).isDirectory(), 'P14 在如意工作区创建自定义文件夹并登记工作区');
    await fx.evaluate(`${createdGroup}.querySelector('.rail-project-new').click(), true`);
    ok(Boolean(await fx.waitForEval(`window.state.currentSession.cwd === ${JSON.stringify(managedProject)}`, 100)), 'P15 在自建工作区下新建对话');
    ok(fx.exceptions.length === 0, `S5 页面无未捕获异常(${JSON.stringify(fx.exceptions.slice(0, 2))})`);
  } catch (error) {
    t.fail('fatal: ' + (error && error.stack || error));
  } finally {
    if (fx) await fx.close({ keepRoot: t.failures > 0 });
  }
  t.done({ exit: true });
})();
