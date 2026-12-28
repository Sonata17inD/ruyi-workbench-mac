'use strict';
const assert = require('node:assert/strict');
const { startBrowserFixture } = require('./lib/browser-fixture');

(async () => {
  const requests = [];
  const fx = await startBrowserFixture({
    ok: (pass, message) => assert.ok(pass, message),
    prefix: 'ruyi-windows-ui-',
    async provider(ctx) { requests.push(ctx.body); ctx.text('Ruyi'); ctx.stop(); },
    beforeServe(fx) {
      const fs = require('node:fs');
      const file = require('node:path').join(fx.home, 'config.json');
      const config = JSON.parse(fs.readFileSync(file, 'utf8'));
      config.providers[0].reasoning = true;
      fs.writeFileSync(file, JSON.stringify(config));
    },
    config: { stewardEnabledV1: false, theme: 'light' },
  });
  try {
    await fx.setLens('classic');
    const click = selector => fx.evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
    const wait = async expression => assert.ok(await fx.waitForEval(expression, 5000), expression);
    await wait('document.querySelector("#composerModel button:not(:disabled)")');
    await click('#composerModel button');
    await wait('document.querySelector("#composerModel button").getAttribute("aria-expanded") === "true"');
    await fx.escape();
    const id = await fx.evaluate('window.state.currentSession.id');
    // Send in the same task as the preference click. The provider must see the saved override.
    await fx.evaluate(`(() => {
      const input = document.getElementById('promptInput');
      input.value = 'Windows UI check';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#composerEffort [data-effort="high"]').click();
      document.getElementById('sendBtn').click();
    })()`);
    await wait('window.state.currentSession.engineRoute?.reasoningEffort === "high"');
    await wait('document.querySelector("#messages .message.assistant")?.textContent.includes("Ruyi") && !window.state.streaming');
    assert.ok(requests.some(body => body.reasoning_effort === 'high'));
    const saved = await fx.request('GET', '/api/sessions/' + id);
    assert.equal(saved.json.session.engineRoute.reasoningEffort, 'high');
    const summary = await fx.evaluate(`(async () => {
      const { createSessionExperienceDomain } = await import('/js/session-experience.js');
      const card = createSessionExperienceDomain().turnSummaryCard({
        turnSeq: 7, commands: 12, filesChanged: [{ path: 'C:/synthetic/report.txt', op: 'modify', revertible: true, entrySeq: 1 }]
      });
      document.querySelector('#messages .message.assistant .bubble').appendChild(card);
      const width = card.offsetWidth, expanded = card.offsetHeight;
      card.querySelector('.ts-toggle').click();
      const collapsed = card.offsetHeight;
      card.remove();
      return { width, expanded, collapsed };
    })()`);
    assert.ok(summary.width > 250 && summary.expanded < 200, JSON.stringify(summary));
    assert.ok(summary.collapsed < 80 && summary.collapsed < summary.expanded);
    await click('#newSessionBtn');
    await wait('window.state.currentSession.id !== ' + JSON.stringify(id));
    assert.ok(await fx.evaluate('!window.state.currentSession.engineRoute?.reasoningEffort && !window.state.config.providers[0].reasoningEffort'));
    await click('.thread-options summary');
    await wait('document.querySelector("#threadChips button").getBoundingClientRect().width > 0');
    for (const width of [1488, 760, 480]) {
      await fx.resize(width, 840);
      await click('#threadChips [data-chip="permission"]');
      await wait('document.querySelector("#threadChips .steward-chip-menu:not([hidden])")');
      const metrics = await fx.evaluate(`(() => {
        const menu = document.querySelector('#threadChips .steward-chip-menu:not([hidden])');
        const rows = [...menu.querySelectorAll('.steward-chip-option')];
        const rect = menu.getBoundingClientRect();
        return { count: rows.length, compressed: rows.filter(r => r.scrollHeight > r.clientHeight + 1).length,
          top: rect.top, bottom: rect.bottom, width: rect.width, overflow: menu.scrollWidth - menu.clientWidth };
      })()`);
      assert.ok(metrics.count >= 5 && metrics.width > 200);
      assert.equal(metrics.compressed, 0, 'permission rows must not overlap at ' + width);
      assert.equal(metrics.overflow, 0);
      assert.ok(metrics.top > 0);
      assert.ok(await fx.evaluate(`(() => {
        const row = [...document.querySelectorAll('#threadChips .steward-chip-menu:not([hidden]) .steward-chip-option')].at(-1);
        row.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        const r = row.getBoundingClientRect();
        return row.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
      })()`), 'last permission must be reachable');
      await fx.escape();
      await wait('!document.querySelector("#threadChips .steward-chip-menu:not([hidden])")');
    }
    await fx.resize(1280,900);
    await click('.thread-options summary');
    await click('#railBoardBtn');
    await wait('document.getElementById("appFrame").classList.contains("rail-board")');
    await click('#railBoardBtn');
    await click('#archiveSettingsBtn');
    await fx.evaluate('window.settingsSearch.value = "zzzz-not-found"; window.settingsSearch.dispatchEvent(new Event("input"))');
    await wait('!document.getElementById("settingsNoMatch").hidden');
    await fx.evaluate('window.settingsSearch.value = ""; window.settingsSearch.dispatchEvent(new Event("input"))');
    await click('.archive-back');
    await wait('document.getElementById("settingsModal").classList.contains("hidden")');
    await fx.resize(760, 700);
    await click('#railIndexToggle');
    await wait('getComputedStyle(document.getElementById("sidebar")).visibility === "visible"');
    await fx.escape();
    await wait('getComputedStyle(document.getElementById("sidebar")).visibility === "hidden"');
    await fx.evaluate(`(async () => {
      const { openZoomableImageViewer } = await import('/js/image-viewer.js');
      openZoomableImageViewer({ url: '/brand/mark-light.svg', name: 'Ruyi', t: key => key });
    })()`);
    await click('.attachment-viewer-btn:nth-child(3)');
    await wait('document.querySelector(".attachment-viewer-btn:nth-child(2)").textContent === "125%"');
    await fx.escape();
    await wait('!document.querySelector(".attachment-viewer-backdrop")');
    assert.deepEqual(fx.exceptions, []);
    console.log('Windows UI browser checks passed');
  } finally { await fx.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
