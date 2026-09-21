# DeepSeek to Obsidian

[English](README.md)

一个小巧、纯本地运行的 Chrome 扩展，用于将 DeepSeek 网页版的当前对话导出为适合 Obsidian 的 Markdown 文件。

不需要服务器、扩展账号、API Key、云同步或远程处理。扩展只读取当前 `chat.deepseek.com` 标签页中已经渲染出来的对话，并将结果保存到本机。

![DeepSeek 对话导入 Obsidian 后的效果](docs/images/deepseek-to-obsidian.png)

## 功能

- 一键导出当前对话。
- 自动使用 DeepSeek 对话标题命名文件。
- 自动清理 Windows 文件名中的无效字符和保留名称。
- 优先使用浏览器文件选择器，受限时退化为 Chrome「另存为」。
- 将网页中可见的思考过程转换为默认折叠的 Obsidian Callout：

  ```markdown
  > [!thought]- 思考过程
  > 网页中可见的思考内容……
  ```

- 保留代码块的语言、缩进、空行和代码内部反引号。
- 从 KaTeX DOM 中恢复行内与块级 LaTeX。
- 自动从顶部遍历到末尾，收集采用虚拟列表渲染的长对话。
- 不会因为两轮消息文字相同而误删其中一轮。
- 权限保持精简：`activeTab`、`scripting` 和 `downloads`。

## 安装

1. 下载或克隆本仓库。
2. 在 Chrome 中打开 `chrome://extensions`。
3. 开启右上角「开发者模式」。
4. 点击「加载已解压的扩展程序」。
5. 选择包含 `manifest.json` 的仓库目录。
6. 可以将扩展固定到 Chrome 工具栏。

日常使用无需构建，也不需要安装 Node.js。

## 使用方法

1. 在 [DeepSeek](https://chat.deepseek.com/) 打开需要导出的对话。
2. 等待回答生成完毕。
3. 如果需要导出页面可见的思考内容，请先展开对应区域。
4. 点击扩展图标。
5. 收集过程中保持标签页打开，不要滚动、改变窗口大小或切换对话。
6. 选择 `.md` 文件的保存目录，例如：

   ```text
   D:\Obsidian\Vault\AI\DeepSeek\
   ```

收集完成后，扩展会恢复原来的滚动位置。可以点击进度框中的「取消导出」或按 `Esc` 中止；取消或检测到不完整时不会保存局部文件。

## 导出结构

```markdown
# 对话标题

## 我

提问……

## DeepSeek

> [!thought]- 思考过程
> 网页上可见的思考内容……

包含 `行内代码`、代码块和 $LaTeX$ 的正式回答。
```

## 分支对话

扩展只导出 DeepSeek 当前显示的对话分支，不会自动发现、切换或合并其他分支。需要保存其他分支时，请在 DeepSeek 中手动切换后分别导出。

## 隐私与权限

所有转换都发生在当前标签页和扩展本地 Service Worker 中。扩展不会上传、同步或持久缓存对话，也不使用 API Key。

| 权限 | 用途 |
| --- | --- |
| `activeTab` | 点击扩展后临时访问当前 DeepSeek 标签页。 |
| `scripting` | 运行扩展自带的 DOM 提取与长对话收集脚本。 |
| `downloads` | 文件系统 API 不可用时打开 Chrome「另存为」。 |

扩展没有持久站点权限，也不会从远程加载运行时代码。

## 已知限制

- 仅支持 `https://chat.deepseek.com`。
- 仅导出当前选中的对话分支。
- 只保留网页已经渲染并显示的思考内容；不会访问隐藏或未公开的内部推理。
- 不导出附件及上传文件的正文。
- DeepSeek 可能更新页面 DOM。如果导出失效，请提交 Issue，并附上扩展版本、浏览器版本以及不包含私人信息的截图。
- 收集器会检查对话顶部、底部、内容稳定状态，以及页面可用的消息序号，但无法恢复网站从未提供给页面的内容。

## 开发与测试

扩展运行时没有第三方依赖。开发测试使用 Node.js 和 jsdom：

```bash
npm install
npm test
```

测试覆盖 DOM 转换、代码块、KaTeX、文件名、列表识别、虚拟长对话、重复消息、延迟加载、取消操作、消息序号缺口以及保存降级流程。

## 项目结构

```text
manifest.json     Chrome 扩展配置
background.js     工具栏点击与保存流程
extractor.js      DeepSeek DOM 到 Markdown 的转换
collector.js      长对话遍历与完整性检查
save.mjs          文件系统 API 保存流程
tests/            自动化测试
```

## 当前状态

`1.1.0` 是早期版本，已通过自动化测试和本地浏览器虚拟列表验证，但兼容性仍取决于 DeepSeek 当前网页结构。欢迎提交错误报告和经过验证的 DOM 适配修复。
