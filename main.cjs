;(() => {
  const { execFile } = require('node:child_process');
  const fs = require('node:fs/promises');
  const path = require('node:path').win32;
  const { fileURLToPath } = require('node:url');

  function localFilePath(uri) {
    if (typeof uri !== 'string' || !/^file:\/\/\/[a-z](?::|%3a)\//i.test(uri)) return null;
    try {
      const url = new URL(uri);
      if (url.hostname || url.search) return null;
      const filename = fileURLToPath(url, { windows: true });
      if (!/^[a-z]:\\/i.test(filename)) return null;
      const components = filename.slice(3).split('\\').filter(Boolean);
      if (components.some(part => /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) return null;
      return filename;
    } catch {
      return null;
    }
  }

  function decodeText(bytes) {
    let encoding = 'utf-8';
    if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
    if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
    let text;
    try {
      text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      throw new Error('复制文件内容支持 UTF-8 和带 BOM 的 UTF-16 文本。');
    }
    if (/[\u0000-\u0008\u000e-\u001f]/.test(text)) {
      throw new Error('这个文件包含二进制数据，无法复制为文本。');
    }
    return text;
  }

  if (!process.versions.electron) {
    module.exports = { decodeText, localFilePath };
    return;
  }
  if (process.platform !== 'win32') return;

  const { clipboard, dialog, ipcMain, shell } = require('electron');
  const { isSameOrigin } = require('./externalUrl');
  const { getLsBaseUrl } = require('./languageServer');
  const { isAuthorizedHubMainFrameEvent } = require('./wcvIpcHandlers');
  const { resolveHubWindowFromWebContents } = require('./utils');
  const actions = new Set(['folder', 'open-with', 'save', 'copy-path', 'copy-text', 'reveal']);
  const maxTextBytes = 8 * 1024 * 1024;

  ipcMain.handle('file-actions:run', async (event, action, uri) => {
    if (!actions.has(action) || !isAuthorizedHubMainFrameEvent(event)) return;
    const origin = getLsBaseUrl();
    if (!origin || !isSameOrigin(event.senderFrame.url, origin)) return;
    const win = resolveHubWindowFromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    const filename = localFilePath(uri);
    if (!filename) return;

    try {
      if (action === 'copy-path') {
        clipboard.writeText(filename);
        return;
      }

      const stat = await fs.stat(filename);
      if (!stat.isFile() && !stat.isDirectory()) throw new Error('该路径不是普通文件或文件夹。');
      if (action === 'folder') {
        const error = await shell.openPath(stat.isDirectory() ? filename : path.dirname(filename));
        if (error) throw new Error(error);
        return;
      }
      if (action === 'reveal') {
        shell.showItemInFolder(filename);
        return;
      }
      if (!stat.isFile()) throw new Error('请选择文件。');

      if (action === 'open-with') {
        const system = process.env.SystemRoot || 'C:\\Windows';
        await new Promise((resolve, reject) => {
          execFile(path.join(system, 'System32', 'OpenWith.exe'), [filename], error => {
            if (error) reject(new Error('Windows 无法启动「打开方式」。'));
            else resolve();
          });
        });
      } else if (action === 'save') {
        const { canceled, filePath } = await dialog.showSaveDialog(win, {
          title: '另存为',
          defaultPath: filename,
        });
        if (!canceled && filePath && path.resolve(filePath).toLowerCase() !== path.resolve(filename).toLowerCase()) {
          await fs.copyFile(filename, filePath);
        }
      } else if (action === 'copy-text') {
        if (stat.size > maxTextBytes) throw new Error('复制文件内容支持 8 MiB 以内的文本。');
        const handle = await fs.open(filename, 'r');
        try {
          const buffer = Buffer.allocUnsafe(maxTextBytes + 1);
          let size = 0;
          while (size < buffer.length) {
            const { bytesRead } = await handle.read(buffer, size, buffer.length - size);
            if (!bytesRead) break;
            size += bytesRead;
          }
          if (size > maxTextBytes) throw new Error('复制文件内容支持 8 MiB 以内的文本。');
          clipboard.writeText(decodeText(buffer.subarray(0, size)));
        } finally {
          await handle.close();
        }
      }
    } catch (error) {
      if (!win.isDestroyed()) {
        await dialog.showMessageBox(win, {
          type: 'error',
          title: '文件操作失败',
          message: error.code === 'ENOENT' ? '找不到这个文件或文件夹。' : error.message,
        });
      }
    }
  });
})();
