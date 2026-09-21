/* Visit the CURRENT conversation through its normal scroll UI. No app state or requests. */
(async () => {
  'use strict';
  const exporter = globalThis.__deepseekLocalExporter;
  const originalUrl = location.href;
  const deadline = performance.now() + 180000;
  let cancelled = false;
  let scroller;
  let originalTop = 0;
  let originalBehavior = '';
  let behaviorPriority = '';
  let progress;
  let label;
  let width;
  let height;
  const collected = [];
  const keyed = new Map();
  const notes = new Set();

  function findScroller(scope) {
    let fittingContainer = null;
    for (let el = scope; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (/(auto|scroll|overlay)/.test(style.overflowY || style.overflow) && el.clientHeight > 0) {
        if (el.scrollHeight > el.clientHeight + 2) return el;
        fittingContainer ||= el;
      }
    }
    const root = document.scrollingElement;
    if (root && root.contains(scope) && root.clientHeight > 0 && root.scrollHeight > root.clientHeight + 2) return root;
    return fittingContainer || (root?.clientHeight > 0 ? root : null);
  }

  function guard() {
    if (cancelled) throw new Error('已取消导出，未保存文件。');
    if (location.href !== originalUrl) throw new Error('导出期间切换了会话，已停止保存。请在目标会话重新导出。');
    if (performance.now() > deadline) throw new Error('遍历对话超时，未保存局部内容。请等待页面加载完成后重试。');
    if (scroller && (!scroller.isConnected || scroller.clientWidth !== width || scroller.clientHeight !== height)) {
      throw new Error('对话布局或窗口大小发生变化，无法可靠合并消息。请保持窗口大小不变后重试。');
    }
  }

  function addProgress() {
    progress = document.createElement('div');
    progress.id = 'deepseek-local-export-progress';
    progress.setAttribute('role', 'status');
    progress.setAttribute('aria-live', 'polite');
    progress.style.cssText = 'position:fixed;right:20px;top:20px;z-index:2147483647;max-width:360px;padding:16px 18px;background:#17233b;color:#fff;border-radius:12px;box-shadow:0 8px 32px #0004;font:14px/1.6 system-ui,sans-serif;';
    label = document.createElement('div');
    label.textContent = '正在回到会话开头…';
    const hint = document.createElement('div');
    hint.textContent = '导出期间请暂勿滚动或切换会话。完成后恢复原位置。';
    hint.style.cssText = 'margin:6px 0 10px;color:#d4deee;font-size:12px;';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = '取消导出';
    cancel.style.cssText = 'cursor:pointer;border:1px solid #8697b6;border-radius:6px;background:transparent;color:inherit;padding:4px 12px;font:inherit;';
    cancel.addEventListener('click', () => { cancelled = true; });
    progress.append(label, hint, cancel);
    document.body.append(progress);
  }

  const onKey = event => { if (event.key === 'Escape') cancelled = true; };
  const sleep = () => new Promise(resolve => window.setTimeout(resolve, 150));
  const maxScroll = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  function measure(record) {
    const rect = record.node.getBoundingClientRect();
    const origin = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
    const top = rect.top - origin + scroller.scrollTop - (scroller.clientTop || 0);
    return {...record, top, bottom: top + rect.height};
  }

  async function settle(boundary = false) {
    let previous = '';
    let quiet = 0;
    for (let attempt = 0; attempt < 45; attempt++) {
      await sleep();
      guard();
      let snapshot;
      try { snapshot = exporter.read(); }
      catch (error) {
        // Virtual rows can briefly unmount while the page renders the next window.
        if (!/没有找到已显示|已识别消息容器/.test(error.message)) throw error;
        quiet = 0;
        continue;
      }
      if (!scroller.contains(snapshot.scope)) throw new Error('当前对话容器已改变，已停止导出。');
      if (snapshot.streaming) throw new Error('回答仍在生成。请等待回答完成，再导出整个对话。');
      const loading = [snapshot.scope, ...snapshot.scope.querySelectorAll('[aria-busy="true"], [role="progressbar"]')]
        .some(el => (el.getAttribute('aria-busy') === 'true' || el.getAttribute('role') === 'progressbar') && !el.hidden && getComputedStyle(el).display !== 'none');
      const viewportTop = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
      const renderedAtPosition = snapshot.records.some(record => {
        const rect = record.node.getBoundingClientRect();
        return rect.bottom > viewportTop && rect.top < viewportTop + height;
      });
      const signature = JSON.stringify([scroller.scrollTop, scroller.scrollHeight,
        snapshot.records.map(record => [record.key, record.role, record.markdown, Math.round(measure(record).top)])]);
      quiet = !loading && renderedAtPosition && signature === previous ? quiet + 1 : 0;
      previous = signature;
      if (quiet >= (boundary ? 8 : 2)) return snapshot;
    }
    throw new Error('页面消息仍在变化或加载，未保存不完整文件。请等页面稳定后重试。');
  }

  function incorporate(snapshot) {
    snapshot.warnings.filter(note => !note.includes('本文件仅包含导出时页面 DOM')).forEach(note => notes.add(note));
    const batch = snapshot.records.map(measure);
    const used = new Set();
    for (const record of batch) {
      let existing = record.key ? keyed.get(record.key) : collected.find(item =>
        !item.key && item.role === record.role && Math.abs(item.top - record.top) <= 3);
      if (existing && used.has(existing)) throw new Error('页面重复使用了消息标识，无法可靠合并；未保存局部文件。');
      if (existing) {
        // A stable DOM id should never identify two unrelated rows far apart.
        if (Math.abs(existing.top - record.top) > Math.max(height * 2, existing.bottom - existing.top + record.bottom - record.top)) {
          throw new Error('消息位置发生大幅变化，无法确认顺序。请等待页面稳定后重试。');
        }
        if (record.markdown.length >= existing.markdown.length) existing.markdown = record.markdown;
        existing.bottom = record.bottom;
        used.add(existing);
      } else {
        const tail = collected.at(-1);
        if (tail && record.top < tail.top - 3) throw new Error('页面在已收集内容之前插入了新消息；请等待加载完成后重新导出。');
        if (!record.key && !Number.isFinite(record.top)) throw new Error('无法读取消息位置，未保存局部文件。');
        const item = {...record};
        collected.push(item);
        if (item.key) keyed.set(item.key, item);
        used.add(item);
      }
    }
    label.textContent = `正在遍历当前会话，已收集 ${collected.length} 条消息…`;
  }

  try {
    if (!exporter) throw new Error('导出脚本没有加载成功，请重新加载扩展。');
    const initial = exporter.read();
    if (initial.streaming) throw new Error('回答仍在生成。请等待回答完成，再导出整个对话。');
    scroller = findScroller(initial.scope);
    if (!scroller) {
      if (initial.virtual) throw new Error('未找到可遍历的对话滚动区域，未保存局部内容。请保持 DeepSeek 标签页可见并重试。');
      return exporter.build(initial);
    }
    originalTop = scroller.scrollTop;
    originalBehavior = scroller.style.getPropertyValue('scroll-behavior');
    behaviorPriority = scroller.style.getPropertyPriority('scroll-behavior');
    scroller.style.setProperty('scroll-behavior', 'auto', 'important');
    width = scroller.clientWidth;
    height = scroller.clientHeight;
    addProgress();
    document.addEventListener('keydown', onKey, true);

    let first;
    // Lazy loading at the top can prepend rows and move the scroll anchor. Return
    // to zero again until both the content and the actual scroll position settle.
    for (let attempt = 0; attempt < 6; attempt++) {
      guard();
      scroller.scrollTop = 0;
      first = await settle(true);
      if (scroller.scrollTop <= 2) break;
    }
    if (scroller.scrollTop > 2) throw new Error('无法到达会话开头，未保存局部内容。');
    if (first.records[0].role !== 'user') throw new Error('到达顶部后仍未找到首轮提问，无法确认开头完整。请等待页面加载完成后重试。');
    incorporate(first);
    let reachedBottom = false;
    for (let step = 0; step < 2000; step++) {
      guard();
      if (scroller.scrollTop >= maxScroll() - 2) {
        const bottom = await settle(true);
        incorporate(bottom);
        if (scroller.scrollTop >= maxScroll() - 2) { reachedBottom = true; break; }
      }
      const before = scroller.scrollTop;
      scroller.scrollTop = Math.min(maxScroll(), before + Math.max(1, Math.floor(height * 0.45)));
      const next = await settle();
      if (scroller.scrollTop <= before + 0.5) throw new Error('对话没有继续滚动，未保存局部内容。');
      if (scroller.scrollTop - before > height + 2) throw new Error('滚动位置出现跳跃，无法确认中间消息完整。请重试。');
      incorporate(next);
    }
    if (!reachedBottom) throw new Error('对话过长，尚未遍历到底部；未保存局部文件。');

    const indices = collected.map(record => record.index);
    if (indices.every(Number.isInteger)) {
      const ordered = [...new Set(indices)].sort((a, b) => a - b);
      if (ordered[0] > 1 || ordered.some((value, i) => i && value !== ordered[i - 1] + 1)) {
        throw new Error('页面消息编号存在缺口，未保存不完整文件。请等待加载完成后重试。');
      }
    }

    // Revisit the start to catch older rows that arrived after the first pass.
    label.textContent = `已收集 ${collected.length} 条消息，正在核对会话开头…`;
    scroller.scrollTop = 0;
    const verifyStart = await settle(true);
    const start = measure(verifyStart.records[0]);
    const firstCollected = collected[0];
    if (scroller.scrollTop > 2 || (start.key ? start.key !== firstCollected.key : start.role !== firstCollected.role || Math.abs(start.top - firstCollected.top) > 3 || start.markdown !== firstCollected.markdown)) {
      throw new Error('遍历过程中加载了更早的消息，请再次导出；本次未保存局部文件。');
    }
    guard();
    const result = exporter.build({...first, warnings: []}, collected, [...notes]);
    return {...result, coverage: 'scrolled-top-to-bottom'};
  } catch (error) {
    return {ok: false, cancelled, error: error.message || String(error)};
  } finally {
    document.removeEventListener('keydown', onKey, true);
    if (scroller && scroller.isConnected && width !== undefined) {
      // Do not apply the previous conversation's position to a different page.
      if (location.href === originalUrl) scroller.scrollTop = originalTop;
      if (originalBehavior) scroller.style.setProperty('scroll-behavior', originalBehavior, behaviorPriority);
      else scroller.style.removeProperty('scroll-behavior');
    }
    progress?.remove();
  }
})();
