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
    await click('#newSessionBtn');
    await wait('window.state.currentSession.id !== ' + JSON.stringify(id));
    assert.ok(await fx.evaluate('!window.state.currentSession.engineRoute?.reasoningEffort && !window.state.config.providers[0].reasoningEffort'));
    await click('.thread-options summary');
    await wait('document.querySelector("#threadChips button").getBoundingClientRect().width > 0');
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
