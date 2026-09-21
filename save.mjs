// Self-contained because chrome.scripting serializes this function into the page.
export async function saveWithPicker(payload, expectedUrl) {
  if (location.href !== expectedUrl) return {status: 'error', error: '对话页面已经切换，请在目标对话重新点击导出。'};
  if (typeof window.showSaveFilePicker !== 'function') return {status: 'fallback'};
  let handle;
  try {
    // No asynchronous work before the picker: preserve Chrome's user activation.
    handle = await window.showSaveFilePicker({
      id: 'deepseek-markdown',
      suggestedName: payload.filename,
      types: [{description: 'Markdown 文档', accept: {'text/markdown': ['.md']}}],
      excludeAcceptAllOption: true
    });
  } catch (error) {
    if (error.name === 'AbortError') return {status: 'cancelled'};
    if (['SecurityError', 'NotAllowedError', 'NotSupportedError', 'TypeError'].includes(error.name)) return {status: 'fallback'};
    return {status: 'error', error: '打开保存窗口失败：' + error.message};
  }
  let writable;
  try {
    writable = await handle.createWritable();
    await writable.write(new Blob([payload.markdown], {type: 'text/markdown;charset=utf-8'}));
    await writable.close();
    return {status: 'saved'};
  } catch (error) {
    // A write failure must be explicit, never silently report success or save twice.
    try { await writable?.abort(); } catch { /* The stream may already be closed. */ }
    return {status: 'error', error: '文件写入失败：' + error.message + '。请检查目录权限或磁盘空间后重试。'};
  }
}
