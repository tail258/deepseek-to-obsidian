const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const payload = {filename: '标题.md', markdown: '# 标题\n\n中文 $x^2$\n'};
const url = 'https://chat.deepseek.com/a/chat/s/test';

async function run(picker, extra = {}) {
  const {saveWithPicker} = await import('../save.mjs');
  const context = vm.createContext({window: {showSaveFilePicker: picker}, location: {href: url}, Blob, payload, url, ...extra});
  return vm.runInContext(`(${saveWithPicker.toString()})(payload, url)`, context);
}

test('picker saves UTF-8 markdown and waits for writable close', async () => {
  const calls = [];
  const result = await run(async options => {
    assert.equal(options.suggestedName, '标题.md');
    assert.equal(options.types[0].accept['text/markdown'][0], '.md');
    return {createWritable: async () => ({
      write: async blob => calls.push(await blob.text()),
      close: async () => calls.push('closed')
    })};
  });
  assert.equal(result.status, 'saved');
  assert.deepEqual(calls, [payload.markdown, 'closed']);
});

test('picker cancellation is final and never requests fallback', async () => {
  const result = await run(async () => { throw Object.assign(new Error('dismissed'), {name: 'AbortError'}); });
  assert.equal(result.status, 'cancelled');
});

test('missing API or user-activation restriction permits Chrome save-as fallback', async () => {
  assert.equal((await run(undefined)).status, 'fallback');
  for (const name of ['SecurityError', 'NotAllowedError', 'NotSupportedError']) {
    const result = await run(async () => { throw Object.assign(new Error(name), {name}); });
    assert.equal(result.status, 'fallback');
  }
});

test('write failure aborts the stream and does not save twice', async () => {
  let aborted = false;
  const result = await run(async () => ({createWritable: async () => ({
    write: async () => { throw new Error('disk full'); },
    abort: async () => { aborted = true; },
    close: async () => { assert.fail('must not close failed write'); }
  })}));
  assert.equal(result.status, 'error');
  assert.match(result.error, /disk full/);
  assert.equal(aborted, true);
});

test('SPA navigation prevents saving under the wrong conversation', async () => {
  const result = await run(() => assert.fail('must not open picker'), {location: {href: url + '-changed'}});
  assert.equal(result.status, 'error');
});
