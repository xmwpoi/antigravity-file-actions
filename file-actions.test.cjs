const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

for (const protocol of ['https:', 'http:']) test(protocol + ' local conversation file opens the native menu and keeps the original click action', async () => {
  const listeners = new Map();
  const calls = [];
  let selected = 'open';
  const document = {
    addEventListener(name, callback) { listeners.set(name, callback); },
    contains() { return true; },
  };
  const uri = 'file:///e%3A/work/%E6%96%87%E4%BB%B6.md#L17';
  const link = {
    closest(selector) {
      assert.match(selector, /context-scope-mention/);
      return this;
    },
    getAttribute(name) {
      assert.equal(name, 'data-uri');
      return uri;
    },
    click() { calls.push('clicked'); },
  };
  const electron = {
    webFrame: { insertCSS(css) { calls.push(css); return 'inserted-css-key'; } },
    ipcRenderer: {
      async invoke(channel, argument, file) {
        calls.push([channel, argument, file]);
        return selected;
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('./preload.cjs'), 'utf8'), {
    document,
    location: { hostname: '127.0.0.1', protocol, pathname: '/c/example' },
    process: { isMainFrame: true },
    require() { return electron; },
  });
  assert.match(calls.shift(), /#1758b5/);
  const handler = listeners.get('contextmenu');
  const event = {
    isTrusted: true,
    target: link,
    preventDefault() { calls.push('prevented'); },
    stopImmediatePropagation() { calls.push('stopped'); },
  };
  await handler({ ...event, isTrusted: false });
  await handler({ ...event, target: { closest() { return null; } } });
  assert.deepEqual(calls, []);
  await handler(event);
  assert.deepEqual(calls.slice(0, 2), ['prevented', 'stopped']);
  assert.equal(calls[2][0], 'window:show-context-menu');
  assert.equal(calls[2][1].map(item => item.id).filter(Boolean).join(','), 'open,folder,open-with,save,copy-path,copy-text,reveal');
  assert.equal(calls[3], 'clicked');
  calls.length = 0;
  selected = null;
  await handler(event);
  assert.equal(calls.includes('clicked'), false);
  for (selected of ['folder', 'open-with', 'save', 'copy-path', 'copy-text', 'reveal']) {
    calls.length = 0;
    await handler(event);
    assert.deepEqual(calls[3], ['file-actions:run', selected, uri]);
    assert.equal(calls.length, 4);
  }
});

test('file menu stays inactive outside local top-level windows', () => {
  const source = fs.readFileSync(require.resolve('./preload.cjs'), 'utf8');
  for (const [protocol, hostname, isMainFrame] of [
    ['http:', 'example.com', true], ['https:', '127.0.0.1.example.com', true],
    ['file:', 'localhost', true], ['http:', '127.0.0.1', false],
  ]) {
    vm.runInNewContext(source, { process: { isMainFrame }, location: { protocol, hostname } });
  }
});

test('native actions reject nonlocal paths and decode Windows paths exactly once', () => {
  const { localFilePath } = require('./main.cjs');
  assert.equal(localFilePath('file:///e%3A/work/%E6%96%87%E4%BB%B6%20%25.md#L17'), 'e:\\work\\文件 %.md');
  for (const uri of [
    'https://example.org/file.md', 'file://host/share/file.md',
    'file:///e:/work/a%2Fb.md', 'file:///e:/work/a%5Cb.md',
    'file:///e:/work/a.md:stream', 'file:///e:/work/COM1.txt',
    'file:///e:/work/file.md?query=1', 'file:///e:/work/a%00b.md',
  ]) {
    assert.equal(localFilePath(uri), null, uri);
  }
});

test('content copying accepts Unicode text and rejects binary files', () => {
  const { decodeText } = require('./main.cjs');
  assert.equal(decodeText(Buffer.from('文件内容\r\n')), '文件内容\r\n');
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('文件', 'utf16le')])), '文件');
  assert.throws(() => decodeText(Buffer.from([0xff, 0x89, 0x00, 0x03])));
  assert.throws(() => decodeText(Buffer.from('binary\0data')));
});

test('menu actions copy a file path, Unicode text and a separate saved copy', async () => {
  const path = require('node:path');
  const { pathToFileURL } = require('node:url');
  const filename = require.resolve('./preload.cjs');
  const uri = pathToFileURL(filename).href;
  const origin = 'http://127.0.0.1:4000';
  const win = { isDestroyed: () => false };
  const writes = [];
  const copies = [];
  let handler;
  const electron = {
    ipcMain: { handle(channel, fn) { assert.equal(channel, 'file-actions:run'); handler = fn; } },
    clipboard: { writeText(value) { writes.push(value); } },
    dialog: { async showSaveDialog() { return { filePath: filename + '.copy' }; } },
  };
  const modules = {
    electron,
    'node:fs/promises': {
      ...require('node:fs/promises'),
      async copyFile(from, to) { copies.push([from, to]); },
    },
    './externalUrl': { isSameOrigin: (url, base) => new URL(url).origin === base },
    './languageServer': { getLsBaseUrl: () => origin },
    './wcvIpcHandlers': { isAuthorizedHubMainFrameEvent: e => e.authorized },
    './utils': { resolveHubWindowFromWebContents: () => win },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('./main.cjs'), 'utf8'), {
    Buffer, TextDecoder, URL, process: { versions: { electron: 'test' }, platform: 'win32' },
    require: id => modules[id] ?? require(id),
  });
  const event = { authorized: true, senderFrame: { url: origin + '/c/demo' } };
  await handler({ ...event, authorized: false }, 'copy-path', uri);
  await handler({ ...event, senderFrame: { url: 'https://example.com/' } }, 'copy-path', uri);
  assert.deepEqual(writes, []);
  await handler(event, 'copy-path', uri);
  await handler(event, 'copy-text', uri);
  await handler(event, 'save', uri);
  assert.deepEqual(writes, [path.win32.normalize(filename), fs.readFileSync(filename, 'utf8')]);
  assert.deepEqual(copies, [[filename, filename + '.copy']]);
});
