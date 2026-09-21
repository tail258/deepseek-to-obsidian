const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const projectRoot = path.resolve(__dirname, '..');
const extractorSource = fs.readFileSync(path.join(projectRoot, 'extractor.js'), 'utf8');

test('HTML formatting whitespace does not add indentation to code or display math', () => {
  const { result } = runExtractor(`<main>
    <div class="ds-message"><div class="ds-markdown">
      <p>示例</p>
      <pre><code class="language-python">if True:\n    print("hello")\n\n</code></pre>
      <span class="katex-display"><span class="katex"><math><annotation encoding="application/x-tex">x^2</annotation></math></span></span>
    </div></div></main>`, { title: '排版测试' });
  assert.equal(result.ok, true);
  assert.match(result.markdown, /\n```python\nif True:\n    print\("hello"\)\n\n```\n/);
  assert.match(result.markdown, /\n\$\$\nx\^2\n\$\$\n/);
});

function runExtractor(body, {
  url = 'https://chat.deepseek.com/a/chat/s/chat-123',
  title = 'DeepSeek',
} = {}) {
  const dom = new JSDOM(
    `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`,
    { url, runScripts: 'outside-only' },
  );
  // Real browser windows expose TextEncoder; some jsdom versions do not.
  Object.defineProperty(dom.window, 'TextEncoder', { value: TextEncoder });
  const result = vm.runInContext(extractorSource, dom.getInternalVMContext());
  return { result, dom, api: dom.window.__deepseekLocalExporter };
}

function chatList(inner) {
  return `<main class="ds-virtual-list-visible-items">${inner}</main>`;
}

function user(text, extra = '') {
  return `<article data-message-author-role="user" ${extra}><div class="_9663006">${text}</div></article>`;
}

function assistant(markdown, extra = '') {
  return `<article data-message-author-role="assistant" ${extra}><div class="_4f9bf79"><div class="ds-markdown">${markdown}</div></div></article>`;
}

test('exposes a live read/build API while preserving the synchronous snapshot payload', () => {
  const { result, dom, api } = runExtractor(chatList([
    user('API 用户消息', 'data-message-id="q-api"'),
    assistant('API 助手消息', 'data-message-id="a-api"'),
  ].join('')), { title: 'API 契约测试' });

  assert.ok(api);
  assert.equal(typeof api.read, 'function');
  assert.equal(typeof api.build, 'function');
  const snapshot = api.read();
  assert.equal(snapshot.scope.ownerDocument, dom.window.document);
  assert.equal(snapshot.virtual, true);
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot.records.map(({ role, index }) => ({ role, index })))), [
    { role: 'user', index: null },
    { role: 'assistant', index: null },
  ]);
  assert.match(snapshot.records[0].key, /q-api/);
  assert.match(snapshot.records[1].key, /a-api/);
  for (const record of snapshot.records) {
    assert.equal(record.node.ownerDocument, dom.window.document);
    assert.equal(typeof record.markdown, 'string');
    assert.ok(record.key === null || typeof record.key === 'string');
    assert.ok(record.index === null || typeof record.index === 'number');
  }
  const payload = api.build(snapshot, snapshot.records);
  assert.equal(payload.ok, true);
  assert.equal(payload.title, result.title);
  assert.equal(payload.filename, result.filename);
  assert.equal(payload.messageCount, 2);
  assert.match(payload.markdown, /API 用户消息/);
  assert.match(payload.markdown, /API 助手消息/);
});

test('extracts the real DeepSeek message structure and preserves fenced code', () => {
  const { result } = runExtractor(chatList([
    user('请给我一段代码'),
    assistant([
      '<p>下面是代码：</p>',
      '<pre><code class="language-js">function greet() {',
      '  return "hi";',
      '}',
      '',
      '</code></pre>',
    ].join('\n')),
  ].join('')), {
    title: 'DeepSeek · 测试会话',
  });

  assert.equal(result.ok, true);
  assert.match(result.markdown, /^# .*测试会话/m);
  assert.match(result.markdown, /## 我/);
  assert.match(result.markdown, /## DeepSeek/);
  assert.match(result.markdown, /```js\n[ ]*function greet\(\) \{\n[ ]+return "hi";\n[ ]*\}\n[ ]*\n[ ]*```/);
  assert.equal(result.messageCount, 2);
});

test('uses a fence longer than embedded backticks and preserves code blank lines', () => {
  const { result } = runExtractor(chatList([
    user('保留代码格式'),
    assistant('<pre><code class="language-python">line 1\n\nvalue = ```inside\n\nline 4</code></pre>'),
  ].join('')), { title: '代码围栏测试' });

  assert.equal(result.ok, true);
  assert.match(result.markdown, /````python\nline 1\n\nvalue = ```inside\n\nline 4\n````/);
});

test('does not deduplicate repeated message text', () => {
  const repeated = '这是一段重复文本';
  const { result } = runExtractor(chatList([
    user(repeated),
    user(repeated),
    assistant(repeated),
  ].join('')), { title: '重复消息测试' });

  assert.equal(result.ok, true);
  assert.equal((result.markdown.match(new RegExp(repeated, 'g')) || []).length, 3);
  assert.equal(result.messageCount, 3);
});

test('omits hidden thought content and exports visible thought content as an admonition', () => {
  const { result } = runExtractor(chatList([
    user('解释一下'),
    `<article data-message-author-role="assistant">
      <div class="_4f9bf79">
        <div hidden><div class="ds-think-content">父节点隐藏的思考</div></div>
        <div class="ds-think-content" style="display: none">不应导出的隐藏思考</div>
        <div class="ds-think-content">可见思考</div>
        <div class="ds-markdown">最终答案</div>
      </div>
    </article>`,
  ].join('')));

  assert.equal(result.ok, true);
  assert.doesNotMatch(result.markdown, /父节点隐藏的思考/);
  assert.doesNotMatch(result.markdown, /不应导出的隐藏思考/);
  assert.match(result.markdown, /> \[!thought\]- 思考过程/);
  assert.match(result.markdown, /可见思考/);
  assert.match(result.markdown, /最终答案/);
});

test('restores KaTeX annotations once, including display math', () => {
  const { result } = runExtractor(chatList([
    user('计算 x'),
    assistant([
      '<p>行内 <span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span aria-hidden="true">x²</span></span></p>',
      '<span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">\\frac{1}{2}</annotation></semantics></math></span><span aria-hidden="true">1/2</span></span></span>',
    ].join('')),
  ].join('')));

  assert.equal(result.ok, true);
  assert.equal((result.markdown.match(/\$x\^2\$/g) || []).length, 1);
  assert.equal((result.markdown.match(/\$\$\n\\frac\{1\}\{2\}\n\$\$/g) || []).length, 1);
  assert.doesNotMatch(result.markdown, /x²/);
  assert.doesNotMatch(result.markdown, /1\/2/);
});

test('uses chat title and never imports unrelated sidebar text', () => {
  const { result } = runExtractor([
    '<aside><a href="/a/other">侧栏里的另一会话</a><a href="/a/chat/s/chat-123">当前侧栏标题</a></aside>',
    '<h1>页面上的标题</h1>',
    chatList([user('首问')].join('')),
  ].join(''), {
    title: 'DeepSeek',
  });

  assert.equal(result.ok, true);
  assert.match(result.markdown, /^# 当前侧栏标题/m);
  assert.doesNotMatch(result.markdown, /另一会话/);
  assert.doesNotMatch(result.markdown, /页面上的标题/);
});

test('rejects non-DeepSeek URLs and pages with no exportable messages', () => {
  const wrongDomain = runExtractor(chatList(user('不应读取').toString()), {
    url: 'https://example.com/a/chat-123',
  }).result;
  assert.equal(wrongDomain.ok, false);
  assert.match(wrongDomain.error, /DeepSeek|域名|页面|URL/i);

  const noMessages = runExtractor(chatList('<div>只是页面装饰</div>')).result;
  assert.equal(noMessages.ok, false);
  assert.match(noMessages.error, /没有找到|消息|message/i);
});

test('reports that the visible virtual list may be incomplete', () => {
  const { result } = runExtractor(chatList(user('当前可见消息')));

  assert.equal(result.ok, true);
  assert.ok(Array.isArray(result.warnings));
  assert.ok(result.warnings.some((warning) => /虚拟|visible|virtual/i.test(warning)));
});

test('does not guess unknown author roles', () => {
  const { result } = runExtractor(chatList([
    '<article data-message-author-role="system"><div class="ds-markdown">系统内部指令，不应伪装成对话</div></article>',
    user('正常用户消息'),
  ].join('')));

  assert.equal(result.ok, true);
  assert.doesNotMatch(result.markdown, /系统内部指令/);
  assert.match(result.markdown, /正常用户消息/);
  assert.equal((result.markdown.match(/## DeepSeek/g) || []).length, 0);
});

test('does not infer assistant role from a nested .ds-message under explicit system role', () => {
  const { result } = runExtractor(chatList([
    '<article data-message-author-role="system"><div class="ds-message"><div class="ds-markdown">系统内部内容</div></div></article>',
    user('仍然可导出的用户消息'),
  ].join('')));

  assert.equal(result.ok, true);
  assert.doesNotMatch(result.markdown, /系统内部内容/);
  assert.match(result.markdown, /仍然可导出的用户消息/);
});

test('sanitizes Windows-invalid and reserved filename components', () => {
  const { result } = runExtractor(chatList(user('文件名测试')), {
    title: 'CON: 项目<>/报告*?  ',
  });

  assert.equal(result.ok, true);
  assert.match(result.filename, /\.md$/i);
  assert.doesNotMatch(result.filename, /[<>:"/\\|?*\x00-\x1f]/);
  assert.doesNotMatch(result.filename, /[. ]\.md$/);
  assert.notEqual(result.filename.toLowerCase(), 'con.md');
});

test('prefixes a filename that is exactly a Windows device name', () => {
  const { result } = runExtractor(chatList(user('设备名测试')), { title: 'CON' });

  assert.equal(result.ok, true);
  assert.equal(result.filename.toLowerCase(), '_con.md');
});

test('supports the alternate role and message selectors', () => {
  const { result } = runExtractor(chatList([
    '<article data-role="user"><div class="fbb737a4">备用用户选择器</div></article>',
    '<article data-role="assistant"><div class="ds-message"><div class="ds-markdown">备用 AI 选择器</div></div></article>',
  ].join('')));

  assert.equal(result.ok, true);
  assert.match(result.markdown, /备用用户选择器/);
  assert.match(result.markdown, /备用 AI 选择器/);
  assert.equal(result.messageCount, 2);
});

test('extracts the real class-only structure with nested thought and code block header', () => {
  const { result } = runExtractor(`
    <main class="ds-virtual-list-visible-items">
      <div class="_9663006">仅通过用户 class 识别</div>
      <div class="_4f9bf79">
        <div class="ds-message">
          <div class="ds-think-content">嵌套且可见的思考</div>
          <div class="ds-markdown">
            <p>嵌套回答正文</p>
            <div class="ds-codeblock" data-code-block>
              <div class="ds-codeblock--header"><span>Python</span></div>
              <pre><code>print("ok")</code></pre>
            </div>
          </div>
        </div>
      </div>
    </main>
  `, { title: 'class 结构测试' });

  assert.equal(result.ok, true);
  assert.equal(result.messageCount, 2);
  assert.match(result.markdown, /仅通过用户 class 识别/);
  assert.match(result.markdown, /> \[!thought\]- 思考过程/);
  assert.match(result.markdown, /嵌套且可见的思考/);
  assert.match(result.markdown, /嵌套回答正文/);
  assert.match(result.markdown, /```python\n[ ]*print\("ok"\)\n[ ]*```/);
});

test('ignores a virtual history list in aside/nav and selects the current main conversation', () => {
  const result = runExtractor(`
    <aside><nav><div class="ds-virtual-list-visible-items">
      <a href="/a/chat/s/old">历史会话不应导出</a>
    </div></nav></aside>
    <main class="ds-virtual-list-visible-items">
      ${user('当前问题')} ${assistant('当前回答')}
    </main>
  `, { title: '当前会话' }).result;

  assert.equal(result.ok, true);
  assert.equal(result.messageCount, 2);
  assert.match(result.markdown, /当前问题/);
  assert.match(result.markdown, /当前回答/);
  assert.doesNotMatch(result.markdown, /历史会话不应导出/);
});

test('selects a message-bearing virtual list when history is in an ordinary div without aside semantics', () => {
  const result = runExtractor(`
    <div class="history-panel"><div class="ds-virtual-list-visible-items">
      <a href="/a/chat/s/old">普通 div 历史链接不应导出</a>
    </div></div>
    <section class="ds-virtual-list-visible-items">
      ${user('无 main 的当前问题')} ${assistant('无 main 的当前回答')}
    </section>
  `, { title: '无 main 当前会话' }).result;

  assert.equal(result.ok, true);
  assert.equal(result.messageCount, 2);
  assert.match(result.markdown, /无 main 的当前问题/);
  assert.match(result.markdown, /无 main 的当前回答/);
  assert.doesNotMatch(result.markdown, /普通 div 历史链接不应导出/);
});

test('ignores multiple virtual history groups when the current main conversation is non-virtual', () => {
  const result = runExtractor(`
    <div class="history-panel">
      <div class="ds-virtual-list-visible-items"><a href="/a/chat/s/old-a">历史分组 A</a></div>
      <div class="ds-virtual-list-visible-items"><a href="/a/chat/s/old-b">历史分组 B</a></div>
    </div>
    <main class="current-chat">
      ${user('非虚拟当前问题')} ${assistant('非虚拟当前回答')}
    </main>
  `, { title: '非虚拟当前会话' }).result;

  assert.equal(result.ok, true);
  assert.equal(result.messageCount, 2);
  assert.match(result.markdown, /非虚拟当前问题/);
  assert.match(result.markdown, /非虚拟当前回答/);
  assert.doesNotMatch(result.markdown, /历史分组 [AB]/);
});

test('does not duplicate messages when virtual lists are nested around one actual conversation', () => {
  const result = runExtractor(`
    <main class="ds-virtual-list-visible-items"><div class="scroll-wrapper">
      <div class="ds-virtual-list-visible-items">
        ${user('嵌套列表问题')} ${assistant('嵌套列表回答')}
      </div>
    </div></main>
  `, { title: '嵌套列表会话' }).result;

  assert.equal(result.ok, true);
  assert.equal(result.messageCount, 2);
  assert.equal((result.markdown.match(/嵌套列表问题/g) || []).length, 1);
  assert.equal((result.markdown.match(/嵌套列表回答/g) || []).length, 1);
});

test('rejects two independent visible virtual lists that both contain real messages', () => {
  const result = runExtractor(`
    <main>
      <section class="ds-virtual-list-visible-items">${user('独立列表一问题')} ${assistant('独立列表一回答')}</section>
      <section class="ds-virtual-list-visible-items">${user('独立列表二问题')} ${assistant('独立列表二回答')}</section>
    </main>
  `, { title: '歧义会话' }).result;

  assert.equal(result.ok, false);
  assert.match(result.error, /多个|列表|歧义|无法安全判断/i);
});

test('ignores hidden virtual lists while selecting the visible current conversation', () => {
  const result = runExtractor(`
    <div hidden><div class="ds-virtual-list-visible-items">
      ${user('隐藏历史问题')} ${assistant('隐藏历史回答')}
    </div></div>
    <main class="ds-virtual-list-visible-items">
      ${user('显示当前问题')} ${assistant('显示当前回答')}
    </main>
  `, { title: '隐藏列表测试' }).result;

  assert.equal(result.ok, true);
  assert.equal(result.messageCount, 2);
  assert.match(result.markdown, /显示当前问题/);
  assert.match(result.markdown, /显示当前回答/);
  assert.doesNotMatch(result.markdown, /隐藏历史/);
});
