/* Executed on demand in Chrome's ISOLATED world. Reads rendered DOM only. */
(() => {
  "use strict";

  const USER = '[data-message-author-role="user"], [data-role="user"], ._9663006, .fbb737a4';
  const ASSISTANT = '[data-message-author-role="assistant"], [data-role="assistant"], ._4f9bf79';
  const THOUGHT = '.ds-think-content, [data-role="reasoning"], [data-message-type="reasoning"], .ds-reasoning';
  const MARKDOWN = '.ds-markdown, [data-message-content], .markdown-body';
  const NON_CONVERSATION = 'aside, nav, [role="navigation"], [role="complementary"], dialog, [role="dialog"], [role="menu"], [role="listbox"]';
  const IGNORE = 'script, style, template, noscript, button, input, textarea, select, svg, [role="button"], .ds-think-header, .ds-codeblock--header, [data-code-header], [class*="message-actions"], [class*="message-feedback"]';
  const warnings = new Set();

  function visible(element) {
    for (let el = element; el && el.nodeType === 1; el = el.parentElement) {
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      if (el.parentElement?.tagName === 'DETAILS' && !el.parentElement.open && el.tagName !== 'SUMMARY') return false;
    }
    return true;
  }

  function outermost(nodes) {
    const items = [...new Set(nodes)];
    return items.filter(el => !items.some(other => other !== el && other.contains(el)));
  }

  function all(root, selector) {
    return [...(root.matches?.(selector) ? [root] : []), ...root.querySelectorAll(selector)];
  }

  function messageNodes(root) {
    return outermost(all(root, `${USER}, ${ASSISTANT}, .ds-message`))
      .filter(el => visible(el) && !el.closest(NON_CONVERSATION) && !el.closest('a[href]'));
  }

  function explicitRole(node) {
    return node.closest('[data-message-author-role]')?.getAttribute('data-message-author-role') || node.getAttribute('data-role');
  }

  function conversationScope() {
    // The virtual-list class is shared with sidebar history, search, etc.
    // A list is a conversation candidate only when it actually owns chat messages.
    const inspect = scope => ({scope, nodes: messageNodes(scope).filter(node => {
      const role = explicitRole(node);
      if (role && !['user', 'assistant'].includes(role)) return false;
      return node.matches(`${USER}, ${ASSISTANT}`) || !!node.querySelector(`${USER}, ${ASSISTANT}, ${MARKDOWN}, ${THOUGHT}`);
    })});
    const distinct = entries => entries.filter((entry, index) => !entries.slice(0, index).some(other =>
      entry.nodes.length === other.nodes.length && entry.nodes.every((node, i) => node === other.nodes[i])));
    const virtual = distinct([...document.querySelectorAll('.ds-virtual-list-visible-items')]
      .filter(el => visible(el) && !el.closest(NON_CONVERSATION))
      .map(inspect).filter(entry => entry.nodes.length));
    const mainLists = virtual.filter(entry => entry.scope.closest('main, [role="main"]'));
    const choices = mainLists.length ? mainLists : virtual;
    if (choices.length === 1) return {scope: choices[0].scope, virtual: true};
    if (choices.length > 1) throw new Error('发现多个包含真实消息的对话区域，仍无法唯一定位当前会话。请关闭对话预览后重试。');

    // Some layouts use ordinary message containers next to virtual history lists.
    const mainAreas = distinct([...document.querySelectorAll('main, [role="main"]')]
      .filter(el => visible(el) && !el.closest(NON_CONVERSATION))
      .map(inspect).filter(entry => entry.nodes.length));
    if (mainAreas.length > 1) throw new Error('发现多个包含消息的主区域，无法唯一定位当前会话。');
    return {scope: mainAreas[0]?.scope || document.body, virtual: false};
  }

  function textOf(el) {
    if (!el) return '';
    if (el.nodeType === 3) return el.nodeValue;
    if (el.nodeType !== 1 || !visible(el) || el.matches(IGNORE)) return '';
    if (el.tagName === 'BR') return '\n';
    return [...el.childNodes].map(textOf).join('');
  }

  function safeFilename(title) {
    let name = title.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim().replace(/[. ]+$/g, '');
    name = name.replace(/\.md$/i, '').replace(/[. ]+$/g, '');
    // Limit UTF-8 bytes too: Chinese filenames should work across filesystems.
    while (new TextEncoder().encode(name).length > 180) name = Array.from(name).slice(0, -1).join('');
    name = name.replace(/[. ]+$/g, '') || 'DeepSeek 对话';
    if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) name = '_' + name;
    return name + '.md';
  }

  function escapeText(value) {
    return value.replace(/\\/g, '\\\\').replace(/([`*_\[\]<>])/g, '\\$1')
      .replace(/(^|\n)(\s*)(#{1,6}\s|>\s?|[-+]\s|\d+[.)]\s)/g, '$1$2\\$3');
  }

  function codeBlock(el) {
    const code = el.matches('code') ? el : el.querySelector('pre code, code, pre') || el;
    // Read text nodes without collapsing whitespace; skip hidden spans and controls.
    const value = textOf(code).replace(/\r\n?/g, '\n');
    const wrapper = el.closest('.ds-codeblock, [data-code-block]') || el;
    const hint = [code.className, el.className, wrapper.dataset.language, code.dataset.language]
      .filter(v => typeof v === 'string').join(' ');
    const languageClass = hint.match(/(?:language-|lang-)([\w#+.-]+)/i)?.[1];
    const header = wrapper.querySelector('.ds-codeblock--header, [data-code-header]');
    const headerLanguage = header ? [...header.childNodes].map(textOf).join('').trim() : '';
    const rawLanguage = languageClass || code.dataset.language || wrapper.dataset.language || headerLanguage;
    const language = /^[\w#+.-]{1,40}$/.test(rawLanguage || '') ? rawLanguage.toLowerCase() : '';
    const longest = Math.max(0, ...[...value.matchAll(/`+/g)].map(m => m[0].length));
    const fence = '`'.repeat(Math.max(3, longest + 1));
    return `\n\n${fence}${language}\n${value}${value.endsWith('\n') ? '' : '\n'}${fence}\n\n`;
  }

  function math(el) {
    const source = el.querySelector('annotation[encoding="application/x-tex"], annotation[encoding="application/x-latex"]');
    const latex = (source?.textContent || el.getAttribute('data-tex') || el.getAttribute('data-latex') || '').trim();
    const display = el.matches('.katex-display, [display="block"], [data-display="true"]') || el.getAttribute('display') === 'true';
    if (latex) return display ? `\n\n$$\n${latex}\n$$\n\n` : `$${latex}$`;
    warnings.add('部分公式没有可读取的 LaTeX 标注，已保留可见文本；请核对这些公式。');
    return escapeText((el.querySelector('.katex-html') || el).textContent.trim());
  }

  function convert(root, excluded = new Set()) {
    // Tokens prevent whitespace normalization from changing code and LaTeX source.
    const protectedParts = [];
    const tokenPrefix = '\uE000' + Math.random().toString(36).slice(2) + ':';
    const protect = value => `${tokenPrefix}${protectedParts.push(value) - 1}\uE001`;
    const children = el => [...el.childNodes].map(walk).join('');
    function walk(node) {
      if (node.nodeType === 3) {
        const raw = node.nodeValue.replace(/\r\n?/g, '\n');
        const whiteSpace = getComputedStyle(node.parentElement).whiteSpace;
        return escapeText(/pre|break-spaces/.test(whiteSpace) ? raw : raw.replace(/\s+/g, ' '));
      }
      if (node.nodeType !== 1 || excluded.has(node) || !visible(node) || node.matches(IGNORE)) return '';
      const tag = node.tagName.toLowerCase();
      if (node.matches('.katex-display, .katex, mjx-container, math, [data-tex], [data-latex]')) {
        const value = math(node);
        return value.startsWith('\n\n') ? '\n\n' + protect(value.trim()) + '\n\n' : protect(value);
      }
      if (tag === 'pre' || node.matches('.ds-codeblock, [data-code-block]')) return '\n\n' + protect(codeBlock(node).trim()) + '\n\n';
      if (tag === 'code') {
        const value = textOf(node).replace(/\n/g, ' ');
        const longest = Math.max(0, ...[...value.matchAll(/`+/g)].map(m => m[0].length));
        const fence = '`'.repeat(longest + 1);
        const pad = value.startsWith('`') || value.endsWith('`') || (/^ .* $/.test(value) && value.trim()) ? ' ' : '';
        return protect(fence + pad + value + pad + fence);
      }
      if (tag === 'br') return '\n';
      if (tag === 'hr') return '\n\n---\n\n';
      if (tag === 'img') return escapeText(node.getAttribute('alt') || '');
      if (tag === 'ul' || tag === 'ol') {
        const start = Number(node.getAttribute('start')) || 1;
        const lines = [...node.children].filter(el => el.tagName === 'LI' && visible(el)).map((li, index) => {
          const marker = tag === 'ol' ? `${start + index}. ` : '- ';
          const value = children(li).trim();
          return marker + value.replace(/\n/g, '\n' + ' '.repeat(marker.length));
        });
        return '\n\n' + lines.join('\n') + '\n\n';
      }
      if (tag === 'blockquote') return '\n\n' + children(node).trim().split('\n').map(line => '> ' + line).join('\n') + '\n\n';
      if (tag === 'table') {
        const rows = [...node.querySelectorAll('tr')].filter(row => row.closest('table') === node && visible(row))
          .map(row => [...row.children].filter(cell => /^(TH|TD)$/.test(cell.tagName))
            .map(cell => children(cell).trim().replace(/\|/g, '\\|').replace(/\n+/g, '<br>')));
        if (!rows.length) return '';
        const width = Math.max(...rows.map(row => row.length));
        const rowText = row => '| ' + Array.from({length: width}, (_, i) => row[i] || '').join(' | ') + ' |';
        return '\n\n' + [rowText(rows[0]), rowText(Array(width).fill('---')), ...rows.slice(1).map(rowText)].join('\n') + '\n\n';
      }
      const content = children(node);
      if (tag === 'a') {
        const href = node.getAttribute('href');
        if (!href || !content.trim()) return content;
        try {
          const url = new URL(href, location.href);
          if (!['https:', 'http:', 'mailto:'].includes(url.protocol)) return content;
          return `[${content}](<${url.href.replace(/>/g, '%3E').replace(/</g, '%3C')}>)`;
        } catch { return content; }
      }
      if (tag === 'strong' || tag === 'b') return content.trim() ? `**${content}**` : content;
      if (tag === 'em' || tag === 'i') return content.trim() ? `*${content}*` : content;
      if (tag === 'del' || tag === 's') return `~~${content}~~`;
      if (/^h[1-6]$/.test(tag)) return '\n\n' + '#'.repeat(Number(tag[1])) + ' ' + content.trim() + '\n\n';
      if (['p', 'div', 'section', 'article', 'li'].includes(tag)) return '\n\n' + content + '\n\n';
      return content;
    }
    let result = walk(root).replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+\n/g, '\n\n').replace(/\n{3,}/g, '\n\n').trim();
    // Restore while carrying quote/list indentation into multiline tokens.
    const tokenPattern = new RegExp(tokenPrefix + '(\\d+)\uE001', 'g');
    result = result.replace(tokenPattern, (match, index, offset, whole) => {
      const lineStart = whole.lastIndexOf('\n', offset - 1) + 1;
      const prefix = whole.slice(lineStart, offset);
      const listPrefix = prefix.match(/^(\s*)(?:[-+*]|\d+[.)]) /);
      const indent = /^(?:\s|>)*$/.test(prefix) ? prefix : listPrefix ? ' '.repeat(prefix.length) : '';
      return protectedParts[Number(index)].replace(/\n/g, '\n' + indent);
    });
    return result.trim();
  }

  function titleFor(messages) {
    const explicit = document.querySelector('[data-chat-title], [data-testid="chat-title"], .afa34042.e37a04e4.e0a1edb7');
    if (explicit && visible(explicit) && textOf(explicit).trim()) return textOf(explicit).trim();
    const heading = [...document.querySelectorAll('header h1, main > h1')].find(el => visible(el) && !el.closest('.ds-message'));
    if (heading && textOf(heading).trim()) return textOf(heading).trim();
    const activeLink = [...document.querySelectorAll('a[href]')].find(el => {
      try { return visible(el) && new URL(el.href).pathname === location.pathname && /\/chat\/|\/a\/chat\//.test(location.pathname) && !el.closest('.ds-message'); }
      catch { return false; }
    });
    if (activeLink && textOf(activeLink).trim()) return textOf(activeLink).trim();
    const docTitle = document.title.replace(/\s*[-–—|·]\s*DeepSeek(?:\s*Chat)?\s*$/i, '').trim();
    if (docTitle && !/^DeepSeek(?:\s*[-–—|·]?\s*(?:Chat|深度求索))?$/i.test(docTitle)) return docTitle;
    const firstQuestion = messages.find(message => message.role === 'user');
    warnings.add('未找到明确的对话标题，文件名使用首条提问或默认标题。');
    return firstQuestion ? textOf(firstQuestion.node).trim().slice(0, 60) : 'DeepSeek 对话';
  }

  function identity(node, scope, role) {
    let key = null;
    let index = null;
    for (let el = node; el && el !== scope; el = el.parentElement) {
      for (const attr of ['data-message-id', 'data-messageid', 'data-id']) {
        if (!key && el.getAttribute(attr)) key = `${attr}:${el.getAttribute(attr)}:${role}`;
      }
      if (!key && /^message[-_:]/i.test(el.id || '')) key = `id:${el.id}:${role}`;
      for (const attr of ['data-index', 'data-item-index', 'aria-posinset']) {
        const value = el.getAttribute(attr);
        if (index === null && value !== null && /^\d+$/.test(value)) index = Number(value);
      }
    }
    return {key: key || (index === null ? null : `index:${index}:${role}`), index};
  }

  function read() {
    warnings.clear();
    if (location.protocol !== 'https:' || location.hostname !== 'chat.deepseek.com') {
      throw new Error('请在 chat.deepseek.com 的当前对话页面点击导出。');
    }
    const {scope, virtual} = conversationScope();
    const candidates = messageNodes(scope)
      .filter(el => {
        const role = explicitRole(el);
        if (role && !['user', 'assistant'].includes(role)) {
          warnings.add('已跳过带有未知角色标记的内容，没有将其推测为用户或 DeepSeek 消息。');
          return false;
        }
        return true;
      });
    const messages = candidates.map(node => {
      const user = node.matches(USER) || !!node.querySelector(USER);
      const assistant = node.matches(ASSISTANT) || !!node.querySelector(ASSISTANT) || !!node.querySelector(`${MARKDOWN}, ${THOUGHT}`);
      if (user && (node.matches(ASSISTANT) || node.querySelector(ASSISTANT))) throw new Error('消息容器中混有多个角色，页面结构可能已改变；已停止导出以避免混淆。');
      if (!user && !assistant) throw new Error('发现无法识别角色的消息，页面结构可能已改变；请更新 DOM 适配规则。');
      return {node, role: user ? 'user' : 'assistant'};
    });
    if (!messages.length) throw new Error('没有找到已显示的对话。请先打开一个对话并等待加载完成；页面结构更新也可能导致此问题。');
    if (virtual) warnings.add('本文件仅包含导出时页面 DOM 中已加载的消息。DeepSeek 使用虚拟列表，长对话可能不完整。');
    const streaming = !!document.querySelector('[data-is-streaming="true"], [aria-label="停止生成"], [aria-label="Stop generating"]');
    if (streaming) {
      warnings.add('回答仍在生成，本文件是点击导出时的内容快照。');
    }
    const title = titleFor(messages).replace(/\s+/g, ' ').trim() || 'DeepSeek 对话';
    const records = [];
    for (const {node, role} of messages) {
      const metadata = {node, role, ...identity(node, scope, role)};
      if (role === 'user') {
        const content = node.matches(USER) ? node : node.querySelector(USER) || node;
        const value = convert(content);
        if (value) records.push({...metadata, markdown: `## 我\n\n${value}`});
        continue;
      }
      const thoughts = outermost(all(node, THOUGHT));
      if (thoughts.some(el => !visible(el)) || node.querySelector('[aria-expanded="false"][class*="think"]')) {
        warnings.add('网页中折叠或隐藏的思考内容未导出；如需保留，请在网页展开后重新导出。');
      }
      const thinking = thoughts.filter(visible).map(el => convert(el)).filter(Boolean).join('\n\n');
      const answerRoots = outermost(all(node, MARKDOWN)).filter(el => !thoughts.some(thought => thought.contains(el)));
      const excluded = new Set(thoughts);
      const answer = answerRoots.length ? answerRoots.map(el => convert(el, excluded)).filter(Boolean).join('\n\n') : convert(node, excluded);
      const thoughtCallout = thinking ? '> [!thought]- 思考过程\n' + thinking.split('\n').map(line => line ? '> ' + line : '>').join('\n') : '';
      if (thinking || answer) records.push({...metadata, markdown: `## DeepSeek\n\n${[thoughtCallout, answer].filter(Boolean).join('\n\n')}`});
    }
    if (!records.length) throw new Error('已识别消息容器，但没有可导出的可见文本。');
    return {scope, virtual, streaming, title, filename: safeFilename(title), records, warnings: [...warnings]};
  }

  function build(snapshot, records = snapshot.records, extraWarnings = []) {
    const notes = [...new Set([...snapshot.warnings, ...extraWarnings])];
    let markdown = '# ' + escapeText(snapshot.title) + '\n\n';
    if (notes.length) markdown += '> [!info] 导出范围\n' + notes.map(w => '> ' + w).join('\n') + '\n\n';
    markdown += records.map((block, index) => (index && block.role === 'user' ? '---\n\n' : '') + block.markdown).join('\n\n') + '\n';
    return {ok: true, title: snapshot.title, filename: snapshot.filename, markdown, messageCount: records.length, warnings: notes};
  }

  // Only the extension's isolated world can access this DOM adapter.
  globalThis.__deepseekLocalExporter = Object.freeze({read, build});
  try {
    return build(read());
  } catch (error) {
    return {ok: false, error: error instanceof Error ? error.message : String(error)};
  }
})();
