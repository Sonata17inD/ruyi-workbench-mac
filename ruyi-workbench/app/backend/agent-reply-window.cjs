'use strict';

// Give an outstanding peer message one bounded chance to receive a reply. Never
// wait for queued nodes: they may need the current node's slot or resource.
function waitForPeerReply(run, node, signal, timeoutMs = 8000) {
  const pending = new Set();
  for (const m of run.messages || []) {
    if (m.dropped || m.createdAt < node.startedAt) continue;
    if (m.sender === node.id && m.target !== 'parent') pending.add(m.target);
    if (m.target === node.id) pending.delete(m.sender);
  }
  const reachable = () => run.nodes.some(n => pending.has(n.id) && n.status === 'running'
    && !n.mailboxClosedReason && n.engine === 'openai');
  if (signal.aborted || !reachable()) return;
  return new Promise(resolve => {
    const check = () => { if (!reachable()) finish(); };
    function finish() {
      clearTimeout(timer);
      for (const event of ['mail', 'steer', 'abort']) signal.removeEventListener(event, finish);
      signal.removeEventListener('peerClosed', check);
      resolve();
    }
    const timer = setTimeout(finish, timeoutMs);
    for (const event of ['mail', 'steer', 'abort']) signal.addEventListener(event, finish);
    signal.addEventListener('peerClosed', check);
  });
}

module.exports = { waitForPeerReply };
