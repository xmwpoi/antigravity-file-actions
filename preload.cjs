;(() => {
  if (!process.isMainFrame || !['https:', 'http:'].includes(location.protocol) ||
      !['127.0.0.1', 'localhost'].includes(location.hostname)) return;

  const { ipcRenderer, webFrame } = require('electron');
  const selector = 'bdi.context-scope-mention > .inline-pill[data-uri^="file:///"]';
  const menu = [
    { id: 'open', label: '打开文件' },
    { id: 'folder', label: '打开所在文件夹' },
    { id: 'open-with', label: '打开方式…' },
    { type: 'separator' },
    { id: 'save', label: '另存为…' },
    { id: 'copy-path', label: '复制路径' },
    { id: 'copy-text', label: '复制文件内容' },
    { id: 'reveal', label: '在 Windows 资源管理器中定位' },
  ];

  webFrame.insertCSS([
    selector + ' { color: #1758b5 !important; }',
    '.dark ' + selector + ', [data-theme="dark"] ' + selector + ' { color: #8abaff !important; }',
    '@media (forced-colors: active) { ' + selector + ' { color: LinkText !important; } }',
  ].join('\n'), { cssOrigin: 'user' });

  document.addEventListener('contextmenu', async event => {
    if (!event.isTrusted || !location.pathname.startsWith('/c/')) return;
    const link = event.target.closest?.(selector);
    const uri = link?.getAttribute('data-uri');
    if (!uri || !/^file:\/\/\/[a-z](?::|%3a)\//i.test(uri)) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    try {
      const action = await ipcRenderer.invoke('window:show-context-menu', menu);
      if (action === 'open' && document.contains(link) && link.getAttribute('data-uri') === uri) {
        link.click();
      } else if (action && action !== 'open') {
        await ipcRenderer.invoke('file-actions:run', action, uri);
      }
    } catch (error) {
      console.warn('Antigravity 文件操作失败', error.message);
    }
  }, true);
})();
