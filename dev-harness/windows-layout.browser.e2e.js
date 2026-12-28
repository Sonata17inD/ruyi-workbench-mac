const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { startBrowserFixture, sleep } = require('./lib/browser-fixture');

async function checkLayout(locale) {
  const fx = await startBrowserFixture({
    ok: (value, label) => assert.ok(value, label),
    config: { locale, theme: 'light', stewardEnabledV1: true, activeProvider: '', providers: [] },
    prepare(f) {
      const folder = path.join(f.home, '.claude');
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'CLAUDE.md'), '# Local test notes\nSample instructions for the migration card.');
    },
  });
  try {
    await fx.setLens('steward');
    const strings = JSON.parse(fs.readFileSync(path.join(__dirname, '../ruyi-workbench/app/public/locales', locale + '.json'), 'utf8'));
    assert.ok(await fx.waitForEval('!!document.querySelector("#migrationCardHost .migration-card")', 300));
    assert.equal(await fx.evaluate('document.querySelector(".model-welcome .steward-say").textContent'), strings['stewardShell.chat.needModel']);
    for (const [w, h] of [[1200,790], [1024,700], [780,620], [500,640]]) {
      await fx.resize(w, h);
      await sleep(320);
      const issues = await fx.evaluate(`(() => {
        const rect = id => document.querySelector(id).getBoundingClientRect();
        const issues = [];
        if (rect('.migration-card').bottom > rect('#stewardHeader').top + 1) issues.push('migration overlaps header');
        for (const selector of ['.tb-left','.tb-mid','.tb-right','#lensSeg','#stewardHeader','#stewardComposer','#appNotices']) {
          const el = document.querySelector(selector);
          if (el.clientWidth && el.scrollWidth > el.clientWidth + 1) issues.push(selector);
        }
        return issues;
      })()`);
      assert.deepEqual(issues, [], locale + ' at ' + w + 'px: ' + issues.join(', '));
      if (w === 1200 && process.env.RUYI_UI_SHOTS) fs.writeFileSync(path.join(process.env.RUYI_UI_SHOTS, locale+'-banner.png'), await fx.screenshot());
    }
    await fx.evaluate('document.querySelector("[data-migration-card=later]").click()');
    await fx.resize(1280, 800);
    for (const [theme, bg] of [['light','rgb(250, 248, 241)'], ['dark','rgb(25, 38, 43)']]) {
      await fx.evaluate('document.documentElement.dataset.theme = ' + JSON.stringify(theme));
      await sleep(350);
      assert.equal(await fx.evaluate('getComputedStyle(document.querySelector("#stewardStage")).backgroundColor'), bg);
      if (process.env.RUYI_UI_SHOTS) fs.writeFileSync(path.join(process.env.RUYI_UI_SHOTS, locale+'-'+theme+'.png'), await fx.screenshot());
    }
    await fx.setLens('classic');
    await sleep(450);
    if (process.env.RUYI_UI_SHOTS) fs.writeFileSync(path.join(process.env.RUYI_UI_SHOTS, locale+'-classic.png'), await fx.screenshot());
    assert.deepEqual(fx.exceptions, []);
    console.log(locale, 'layout checks passed');
  } finally { await fx.close(); }
}
(async () => { for (const locale of ['zh-CN', 'en-US']) await checkLayout(locale); })()
  .catch(error => { console.error(error); process.exitCode = 1; });
