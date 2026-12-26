'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitForPeerReply } = require('../../ruyi-workbench/app/backend/agent-reply-window.cjs');
const { createProviderHttp } = require('../../ruyi-workbench/app/backend/provider-http.cjs');

test('outstanding mail waits only for a live peer in this attempt', async () => {
  const fast = { id: 'a', startedAt: '2026-01-02' };
  const peer = { id: 'b', status: 'queued', engine: 'openai' };
  const run = { nodes: [fast, peer], messages: [{ sender: 'a', target: 'b', createdAt: '2026-01-02' }] };
  const ctrl = new AbortController();
  const wait = () => waitForPeerReply(run, fast, ctrl.signal, 1000);
  assert.equal(wait(), undefined);
  peer.status = 'running';
  for (const event of ['steer', 'mail', 'peerClosed', 'abort']) {
    const waiting = wait();
    assert.ok(waiting instanceof Promise);
    if (event === 'peerClosed') peer.mailboxClosedReason = 'completed';
    if (event === 'abort') ctrl.abort();
    else ctrl.signal.dispatchEvent(new Event(event));
    await waiting;
    delete peer.mailboxClosedReason;
    for (const name of ['steer', 'mail', 'peerClosed', 'abort']) {
      assert.equal(require('node:events').getEventListeners(ctrl.signal, name).length, 0);
    }
  }
  assert.equal(wait(), undefined);
  const fresh = new AbortController();
  await waitForPeerReply(run, fast, fresh.signal, 5);
  run.messages.push({ sender: 'b', target: 'a', createdAt: '2026-01-02' });
  assert.equal(waitForPeerReply(run, fast, fresh.signal), undefined);
  run.messages.pop();
  fast.startedAt = '2026-01-03';
  assert.equal(waitForPeerReply(run, fast, fresh.signal), undefined);
});

test('billing exhaustion is permanent while ordinary 429 still backs off', () => {
  const { providerCallIsTransient } = createProviderHttp({});
  for (const error of ['credit_balance_exhausted', 'insufficient_quota', 'You have no credits remaining.']) {
    assert.equal(providerCallIsTransient({ httpError: 'HTTP 429: ' + error }), false);
  }
  assert.equal(providerCallIsTransient({ httpError: 'HTTP 429: rate_limit_exceeded' }), true);
});
