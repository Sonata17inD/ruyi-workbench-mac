export function openZoomableImageViewer({ name = '', url = '', trigger = null, doc = typeof document !== 'undefined' ? document : null, ariaLabel = '', t } = {}) {
  if (!doc || !doc.body || !url) return;
  const MIN_SCALE = 0.1;
  const MAX_SCALE = 20;
  const backdrop = doc.createElement('div');
  backdrop.className = 'attachment-viewer-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', ariaLabel || name || 'Image preview');
  backdrop.tabIndex = -1;

  const figure = doc.createElement('figure');
  figure.className = 'attachment-viewer';
  const img = doc.createElement('img');
  img.src = url;
  img.alt = name || '';
  img.draggable = false;
  figure.appendChild(img);

  const controls = doc.createElement('div');
  controls.className = 'attachment-viewer-controls';
  const mkBtn = (label, title, onClick) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'attachment-viewer-btn';
    b.textContent = label;
    if (title) { b.title = title; b.setAttribute('aria-label', title); }
    b.onclick = e => { e.stopPropagation(); onClick(); };
    controls.appendChild(b);
    return b;
  };

  const footer = doc.createElement('div');
  footer.className = 'attachment-viewer-footer';
  const caption = doc.createElement('span');
  caption.className = 'attachment-viewer-caption';
  caption.textContent = name || '';
  const hint = doc.createElement('span');
  hint.className = 'attachment-viewer-hint';
  hint.textContent = t('archive.zoomHint');
  footer.append(caption, hint);

  let scale = 1, tx = 0, ty = 0, dragging = false, moved = false;
  let pctBtn = null;
  const apply = () => {
    img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    img.style.cursor = dragging ? 'grabbing' : (scale > 1.01 ? 'grab' : 'zoom-in');
    if (pctBtn) pctBtn.textContent = `${Math.round(scale * 100)}%`;
  };
  const reset = () => { scale = 1; tx = 0; ty = 0; apply(); };
  const zoomAt = (cx, cy, nextRaw) => {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, nextRaw));
    if (next === scale) return;
    const rect = img.getBoundingClientRect();
    const icx = rect.left + rect.width / 2;
    const icy = rect.top + rect.height / 2;
    const k = next / scale;
    tx += (cx - icx) * (1 - k);
    ty += (cy - icy) * (1 - k);
    scale = next;
    apply();
  };
  const zoomCenter = nextRaw => {
    const vw = backdrop.clientWidth || globalThis.innerWidth || 960;
    const vh = backdrop.clientHeight || globalThis.innerHeight || 640;
    zoomAt(vw / 2, vh / 2, nextRaw);
  };

  mkBtn('−', t('archive.zoomOut'), () => zoomCenter(scale / 1.25));
  pctBtn = mkBtn('100%', t('archive.zoomReset'), reset);
  mkBtn('+', t('archive.zoomIn'), () => zoomCenter(scale * 1.25));
  const opener = trigger || doc.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('pointermove', onMove, true);
    doc.removeEventListener('pointerup', onUp, true);
    doc.removeEventListener('pointercancel', onUp, true);
    backdrop.remove();
    if (opener && opener.isConnected && typeof opener.focus === 'function') { try { opener.focus(); } catch { /* ignore */ } }
  };
  mkBtn('×', t('common.close') + ' (Esc)', close);

  let sx = 0, sy = 0, btx = 0, bty = 0;
  const onMove = e => {
    if (!dragging) return;
    const dx = (e.clientX || 0) - sx;
    const dy = (e.clientY || 0) - sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
    tx = btx + dx;
    ty = bty + dy;
    apply();
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    apply();
  };
  img.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    moved = false;
    sx = e.clientX || 0; sy = e.clientY || 0;
    btx = tx; bty = ty;
    apply();
  });
  img.addEventListener('dblclick', e => {
    e.preventDefault();
    e.stopPropagation();
    if (Math.abs(scale - 1) > 0.05 || Math.abs(tx) > 2 || Math.abs(ty) > 2) reset();
    else zoomAt(e.clientX || 0, e.clientY || 0, 2);
  });
  backdrop.addEventListener('wheel', e => {
    e.preventDefault();
    e.stopPropagation();
    const delta = (Number(e.deltaY) || 0) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    const factor = Math.min(2, Math.max(0.5, Math.exp(-delta * 0.0018)));
    zoomAt(e.clientX || 0, e.clientY || 0, scale * factor);
  }, { passive: false });

  const onKey = e => {
    if (e.key === 'Tab') { e.preventDefault(); return; }
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); return; }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomCenter(scale * 1.25); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomCenter(scale / 1.25); }
    else if (e.key === '0') { e.preventDefault(); reset(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); tx += 48; apply(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); tx -= 48; apply(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); ty += 48; apply(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); ty -= 48; apply(); }
  };

  backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) close(); });
  doc.addEventListener('pointermove', onMove, true);
  doc.addEventListener('pointerup', onUp, true);
  doc.addEventListener('pointercancel', onUp, true);
  doc.addEventListener('keydown', onKey, true);

  backdrop.append(figure, controls, footer);
  doc.body.appendChild(backdrop);
  apply();
  try { backdrop.focus(); } catch { /* ignore */ }
}
