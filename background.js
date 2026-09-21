import {saveWithPicker} from './save.mjs';

const busyTabs = new Set();

async function status(tabId, text, title, color = '#355dcd') {
  await Promise.allSettled([
    chrome.action.setBadgeText({tabId, text}),
    chrome.action.setBadgeBackgroundColor({tabId, color}),
    chrome.action.setTitle({tabId, title})
  ]);
}

async function showError(tabId, message) {
  await status(tabId, '!', message, '#b42318');
  try {
    await chrome.scripting.executeScript({target: {tabId}, func: message => alert('DeepSeek 本地导出\n\n' + message), args: [message]});
  } catch { /* Chrome internal pages cannot be injected; toolbar tooltip still explains the error. */ }
}

chrome.action.onClicked.addListener(async tab => {
  if (!tab.id || busyTabs.has(tab.id)) return;
  let url;
  try { url = new URL(tab.url); } catch { /* No readable active tab URL. */ }
  if (url?.protocol !== 'https:' || url?.hostname !== 'chat.deepseek.com') {
    await showError(tab.id, '请先打开 https://chat.deepseek.com 的一个对话，再点击扩展图标。');
    return;
  }
  busyTabs.add(tab.id);
  // Keep an MV3 worker alive while the user is choosing a file. No polling at idle.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo().catch(() => {}), 20000);
  try {
    await status(tab.id, '…', '正在从头到尾收集当前对话，请暂勿滚动或切换会话');
    const [capture] = await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ['extractor.js', 'collector.js']});
    const payload = capture?.result;
    if (payload?.cancelled) {
      await status(tab.id, '', '已取消导出，未保存文件');
      return;
    }
    if (!payload?.ok) throw new Error(payload?.error || '读取当前对话失败，请刷新 DeepSeek 页面后重试。');
    const [saved] = await chrome.scripting.executeScript({
      target: {tabId: tab.id, documentIds: [capture.documentId]},
      func: saveWithPicker,
      args: [payload, tab.url]
    });
    const result = saved?.result;
    if (result?.status === 'cancelled') {
      await status(tab.id, '', '已取消保存；点击可重新导出');
    } else if (result?.status === 'saved') {
      const detail = payload.warnings.length ? '；注意导出文件中的范围提示' : '';
      await status(tab.id, payload.warnings.length ? '注意' : '✓', `已保存 ${payload.filename}（${payload.messageCount} 条消息）${detail}`, payload.warnings.length ? '#946200' : '#16803c');
    } else if (result?.status === 'fallback') {
      // Data URL is built locally; downloads never requests a remote server.
      await chrome.downloads.download({
        url: 'data:text/markdown;charset=utf-8,' + encodeURIComponent(payload.markdown),
        filename: payload.filename,
        saveAs: true,
        conflictAction: 'uniquify'
      });
      await status(tab.id, '↓', `已交给 Chrome 保存：${payload.filename}。最终状态请查看下载列表。${payload.warnings.length ? '注意文件中的导出范围提示。' : ''}`);
    } else {
      throw new Error(result?.error || '保存未完成，请重试。');
    }
  } catch (error) {
    if (/USER_CANCELED|cancelled|canceled/i.test(error.message || '')) await status(tab.id, '', '已取消保存；点击可重新导出');
    else await showError(tab.id, error.message || '导出失败，请刷新页面后重试。');
  } finally {
    clearInterval(keepAlive);
    busyTabs.delete(tab.id);
  }
});
