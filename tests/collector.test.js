const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const projectRoot = path.resolve(__dirname, '..');
const extractorSource = fs.readFileSync(path.join(projectRoot, 'extractor.js'), 'utf8');
const collectorPath = path.join(projectRoot, 'collector.js');
const collectorSource = fs.existsSync(collectorPath) ? fs.readFileSync(collectorPath, 'utf8') : '';

function message(id, role, text, options = {}) {
  return { id, role, text, ...options };
}

function createFixture({
  pages,
  appendPages = [],
  noIds = false,
  changeUrlAtTop = false,
  cancelAtTop = false,
  title = '滚动采集测试',
  url = 'https://chat.deepseek.com/a/chat/s/collector-test',
}) {
  const dom = new JSDOM(`<!doctype html><html><head><title>${title}</title></head><body>
    <div id="scroll-host" style="overflow-y: auto"><main id="conversation" class="ds-virtual-list-visible-items"></main></div>
  </body></html>`, { url, runScripts: 'outside-only' });
  Object.defineProperty(dom.window, 'TextEncoder', { value: TextEncoder });
  // The collector's waits are asynchronous but do not need wall-clock delay in tests.
  dom.window.setTimeout = (callback, _delay, ...args) => setImmediate(callback, ...args);
  dom.window.clearTimeout = (handle) => clearImmediate(handle);

  const host = dom.window.document.querySelector('#scroll-host');
  const scope = dom.window.document.querySelector('#conversation');
  const allPages = pages.slice();
  const history = [];
  let currentPage = allPages.length - 1;
  let scrollTop = (allPages.length - 1) * 100;
  let appended = false;
  let urlChanged = false;
  let cancelScheduled = false;

  function render(pageIndex) {
    currentPage = Math.max(0, Math.min(pageIndex, allPages.length - 1));
    scope.replaceChildren();
    for (const spec of allPages[currentPage]) {
      const node = dom.window.document.createElement('article');
      node.className = spec.role === 'user' ? '_9663006' : '_4f9bf79';
      node.setAttribute('data-message-author-role', spec.role);
      if (!noIds && spec.id != null) node.setAttribute('data-message-id', spec.id);
      if (spec.index != null) node.setAttribute('data-index', String(spec.index));
      const content = dom.window.document.createElement('div');
      if (spec.role === 'user') {
        content.className = '_9663006';
        content.textContent = spec.text;
      } else {
        const inner = dom.window.document.createElement('div');
        inner.className = 'ds-message';
        if (spec.thought) {
          const thought = dom.window.document.createElement('div');
          thought.className = 'ds-think-content';
          thought.textContent = spec.thought;
          inner.appendChild(thought);
        }
        if (spec.hiddenThought) {
          const hidden = dom.window.document.createElement('div');
          hidden.className = 'ds-think-content';
          hidden.hidden = true;
          hidden.textContent = spec.hiddenThought;
          inner.appendChild(hidden);
        }
        content.className = 'ds-markdown';
        content.textContent = spec.text;
        inner.appendChild(content);
        node.appendChild(inner);
      }
      if (spec.role === 'user') node.appendChild(content);
      const coordinate = spec.coordinate ?? (currentPage * 100 + scope.children.length * 40);
      node.getBoundingClientRect = () => ({
        // getBoundingClientRect is viewport-relative; the collector adds the
        // scroller's scrollTop back to recover the stable content coordinate.
        top: coordinate - scrollTop,
        bottom: coordinate - scrollTop + 40,
        left: 0,
        right: 400,
        width: 400,
        height: 40,
      });
      scope.appendChild(node);
    }
  }

  Object.defineProperty(host, 'clientHeight', { configurable: true, value: 100 });
  Object.defineProperty(host, 'scrollHeight', {
    configurable: true,
    get: () => allPages.length * 100,
  });
  Object.defineProperty(host, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value) => {
      scrollTop = Number(value) || 0;
      history.push(scrollTop);
      const pageIndex = Math.max(0, Math.min(allPages.length - 1, Math.round(scrollTop / 100)));
      render(pageIndex);
      if (changeUrlAtTop && !urlChanged && pageIndex === 0) {
        urlChanged = true;
        dom.window.history.pushState({}, '', '/a/chat/s/changed-during-export');
      }
      if (cancelAtTop && !cancelScheduled && pageIndex === 0) {
        cancelScheduled = true;
        dom.window.setTimeout(() => dom.window.document.querySelector('#deepseek-local-export-progress button')?.click(), 0);
      }
      if (appendPages.length && !appended && pageIndex === allPages.length - 1) {
        appended = true;
        dom.window.setTimeout(() => {
          allPages.push(...appendPages);
          // Keep the currently visible page in place. The collector must
          // observe the larger scrollHeight and scroll down to the new page.
          render(Math.max(0, Math.min(allPages.length - 1, Math.round(scrollTop / 100))));
        }, 0);
      }
    },
  });

  render(currentPage);
  const initialScrollTop = scrollTop;
  return { dom, host, scope, history, initialScrollTop };
}

async function runCollector(fixture) {
  assert.ok(collectorSource, 'collector.js must exist before collector tests can run');
  vm.runInContext(extractorSource, fixture.dom.getInternalVMContext());
  return await vm.runInContext(collectorSource, fixture.dom.getInternalVMContext());
}

function page(...records) {
  return records;
}

test('collects all ID-keyed messages from an initially bottom-scrolled virtual conversation in order', async () => {
  const fixture = createFixture({
    pages: [
      page(message('m1', 'user', '用户一'), message('m2', 'assistant', '回答一')),
      page(message('m3', 'user', '用户二'), message('m4', 'assistant', '回答二')),
      page(message('m5', 'user', '用户三'), message('m6', 'assistant', '回答三')),
    ],
  });
  const result = await runCollector(fixture);

  assert.equal(result.ok, true, result.error);
  assert.equal(result.messageCount, 6);
  const positions = ['用户一', '回答一', '用户二', '回答二', '用户三', '回答三'].map((text) => result.markdown.indexOf(text));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  assert.doesNotMatch(result.warnings.join('\n'), /长对话可能不完整/);
  assert.equal(fixture.host.scrollTop, fixture.initialScrollTop);
});

test('keeps repeated text when message IDs differ', async () => {
  const fixture = createFixture({
    pages: [
      page(message('q1', 'user', '相同文本'), message('a1', 'assistant', '回答一')),
      page(message('q2', 'user', '相同文本'), message('a2', 'assistant', '回答二')),
    ],
  });
  const result = await runCollector(fixture);

  assert.equal(result.ok, true, result.error);
  assert.equal(result.messageCount, 4);
  assert.equal((result.markdown.match(/相同文本/g) || []).length, 2);
  assert.match(result.markdown, /回答一/);
  assert.match(result.markdown, /回答二/);
});

test('keeps no-ID messages once each when their content coordinates are stable', async () => {
  const fixture = createFixture({
    noIds: true,
    pages: [
      page(message(null, 'user', '坐标用户一', { coordinate: 10 }), message(null, 'assistant', '坐标回答一', { coordinate: 50 })),
      page(message(null, 'user', '坐标用户二', { coordinate: 110 }), message(null, 'assistant', '坐标回答二', { coordinate: 150 })),
      page(message(null, 'user', '坐标用户三', { coordinate: 210 }), message(null, 'assistant', '坐标回答三', { coordinate: 250 })),
    ],
  });
  const result = await runCollector(fixture);

  assert.equal(result.ok, true, result.error);
  assert.equal(result.messageCount, 6);
  for (const text of ['坐标用户一', '坐标回答一', '坐标用户二', '坐标回答二', '坐标用户三', '坐标回答三']) {
    assert.equal((result.markdown.match(new RegExp(text, 'g')) || []).length, 1);
  }
});

test('fails when the URL changes during collection without restoring the old conversation position', async () => {
  const fixture = createFixture({
    changeUrlAtTop: true,
    pages: [
      page(message('u1', 'user', '地址不变前'), message('a1', 'assistant', '回答')),
      page(message('u2', 'user', '地址变更后'), message('a2', 'assistant', '回答二')),
    ],
  });
  const result = await runCollector(fixture);

  assert.equal(result.ok, false);
  assert.match(result.error, /URL|地址|页面|会话/i);
  // The old position belongs to the previous conversation and must not be
  // restored after navigation has already moved the tab to a new URL.
  assert.equal(fixture.host.scrollTop, 0);
});

test('returns cancelled, removes the progress overlay, and restores the original scroll position', async () => {
  const fixture = createFixture({
    cancelAtTop: true,
    pages: [
      page(message('c1', 'user', '取消前用户'), message('c2', 'assistant', '取消前回答')),
      page(message('c3', 'user', '取消测试用户'), message('c4', 'assistant', '取消测试回答')),
    ],
  });
  const result = await runCollector(fixture);

  assert.equal(result.ok, false, result.error);
  assert.equal(result.cancelled, true, result.error);
  assert.equal(fixture.host.scrollTop, fixture.initialScrollTop);
  assert.equal(fixture.dom.window.document.querySelector('#deepseek-local-export-progress'), null);
  assert.equal(result.markdown, undefined);
});

test('waits at the bottom and collects messages appended after the first bottom pass', async () => {
  const fixture = createFixture({
    pages: [
      page(message('m1', 'user', '初始用户'), message('m2', 'assistant', '初始回答')),
      page(message('m3', 'user', '底部用户'), message('m4', 'assistant', '底部回答')),
    ],
    appendPages: [page(message('m5', 'user', '延迟用户'), message('m6', 'assistant', '延迟回答'))],
  });
  const result = await runCollector(fixture);

  assert.equal(result.ok, true, result.error);
  assert.equal(result.messageCount, 6);
  assert.match(result.markdown, /延迟用户/);
  assert.match(result.markdown, /延迟回答/);
});

test('rejects a data-index gap without returning partial Markdown', async () => {
  const fixture = createFixture({
    pages: [
      page(message('i0', 'user', '编号零', { index: 0 }), message('i1', 'assistant', '编号一', { index: 1 })),
      page(message('i4', 'user', '编号四', { index: 4 }), message('i5', 'assistant', '编号五', { index: 5 })),
    ],
  });
  const result = await runCollector(fixture);

  assert.equal(result.ok, false);
  assert.match(result.error, /编号|缺口|不完整/i);
  assert.equal(result.markdown, undefined);
});

test('keeps visible thought content and does not open or export hidden thought content', async () => {
  const fixture = createFixture({
    pages: [page(
      message('q1', 'user', '请解释'),
      message('a1', 'assistant', '最终回答', { thought: '可见思考', hiddenThought: '隐藏思考' }),
    )],
  });
  const result = await runCollector(fixture);

  assert.equal(result.ok, true, result.error);
  assert.match(result.markdown, /可见思考/);
  assert.doesNotMatch(result.markdown, /隐藏思考/);
});
