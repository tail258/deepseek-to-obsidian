const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8').replace(/^import .*;\s*/m, '');
const tab = {id: 7, url: 'https://chat.deepseek.com/a/chat/s/test'};
const payload = {ok: true, filename: '本地.md', markdown: '# 本地\n\n## 我\n\n你好', messageCount: 1, warnings: []};

function setup({capture = payload, save = {status: 'saved'}, downloadError} = {}) {
  const calls = {scripts: [], downloads: [], badges: [], titles: []};
  let click;
  const chrome = {
    action: {
      onClicked: {addListener: handler => { click = handler; }},
      setBadgeText: async data => calls.badges.push(data),
      setBadgeBackgroundColor: async () => {},
      setTitle: async data => calls.titles.push(data)
    },
    runtime: {getPlatformInfo: async () => ({})},
    scripting: {executeScript: async args => {
      calls.scripts.push(args);
      if (args.files) return [{result: capture, documentId: 'original-document'}];
      if (args.args?.length === 2) return [{result: save}];
      return [];
    }},
    downloads: {download: async args => {
      calls.downloads.push(args);
      if (downloadError) throw new Error(downloadError);
      return 42;
    }}
  };
  vm.runInNewContext(source, {chrome, URL, setInterval, clearInterval, saveWithPicker: () => {}});
  return {click, calls};
}

test('toolbar action captures once and targets the same document when saving', async () => {
  const {click, calls} = setup();
  await click(tab);
  assert.equal(calls.scripts.length, 2);
  assert.equal(calls.scripts[0].files[0], 'extractor.js');
  assert.equal(calls.scripts[0].files[1], 'collector.js');
  assert.equal(calls.scripts[1].target.documentIds[0], 'original-document');
  assert.equal(calls.downloads.length, 0);
  assert.equal(calls.badges.at(-1).text, '✓');
});

test('restricted picker falls back to a local data URL and explicit saveAs', async () => {
  const {click, calls} = setup({save: {status: 'fallback'}});
  await click(tab);
  assert.equal(calls.downloads.length, 1);
  const download = calls.downloads[0];
  assert.equal(download.saveAs, true);
  assert.equal(download.filename, '本地.md');
  assert.equal(download.conflictAction, 'uniquify');
  assert.equal(decodeURIComponent(download.url.split(',').slice(1).join(',')), payload.markdown);
  assert.match(download.url, /^data:text\/markdown/);
  assert.equal(calls.badges.at(-1).text, '↓');
});

test('cancellation never triggers a second save dialog', async () => {
  const {click, calls} = setup({save: {status: 'cancelled'}});
  await click(tab);
  assert.equal(calls.downloads.length, 0);
  assert.equal(calls.badges.at(-1).text, '');
});

test('capture failure stops before all saving operations', async () => {
  const {click, calls} = setup({capture: {ok: false, error: '页面没有对话'}});
  await click(tab);
  assert.equal(calls.downloads.length, 0);
  assert.equal(calls.scripts.filter(s => s.args?.length === 2).length, 0);
  assert.equal(calls.badges.at(-1).text, '!');
});

test('cancelling a scroll collection does not open a save or error dialog', async () => {
  const {click, calls} = setup({capture: {ok: false, cancelled: true, error: '已取消导出'}});
  await click(tab);
  assert.equal(calls.downloads.length, 0);
  assert.equal(calls.scripts.length, 1);
  assert.equal(calls.badges.at(-1).text, '');
});

test('wrong host and deceptive subdomain never get extracted', async () => {
  for (const url of ['https://example.com', 'https://chat.deepseek.com.example.com', 'http://chat.deepseek.com']) {
    const {click, calls} = setup();
    await click({...tab, url});
    assert.equal(calls.scripts.filter(s => s.files).length, 0);
    assert.equal(calls.downloads.length, 0);
  }
});

test('duplicate clicks are ignored while one export is running', async () => {
  const {click, calls} = setup();
  await Promise.all([click(tab), click(tab)]);
  assert.equal(calls.scripts.filter(s => s.files).length, 1);
});

test('Chrome download errors are reported without a success badge', async () => {
  const {click, calls} = setup({save: {status: 'fallback'}, downloadError: 'FILE_ACCESS_DENIED'});
  await click(tab);
  assert.equal(calls.badges.at(-1).text, '!');
  assert.match(calls.titles.at(-1).title, /FILE_ACCESS_DENIED/);
});

test('manifest has no persistent site permission, remote code, or background content script', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'downloads']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.action.default_popup, undefined);
});
