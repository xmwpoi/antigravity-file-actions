const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const marker = '// LOCAL CONVERSATION FILE ACTIONS ';
const supportedVersions = ['2.34.0', '2.35.0', '2.35.1', '2.41.2', '2.43.1'];
const sources = new Map([
  ['dist/main.js', 'main.cjs'],
  ['dist/preload.js', 'preload.cjs'],
]);
const buildDirectory = path.join(__dirname, 'build');
const manifestPath = path.join(buildDirectory, 'manifest.json');
const candidatePath = path.join(buildDirectory, 'app.asar');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function archive(buffer) {
  const header = JSON.parse(buffer.subarray(16, 16 + buffer.readUInt32LE(12)));
  const start = 8 + buffer.readUInt32LE(4);
  const packed = new Map();
  function walk(entries, prefix = '') {
    for (const [name, entry] of Object.entries(entries)) {
      const filename = prefix + name;
      if (entry.files) walk(entry.files, filename + '/');
      else if (entry.offset !== undefined && !entry.unpacked) {
        const offset = start + Number(entry.offset);
        const bytes = buffer.subarray(offset, offset + entry.size);
        if (bytes.length !== entry.size) throw new Error('Invalid archive entry: ' + filename);
        packed.set(filename, { entry, bytes });
      }
    }
  }
  walk(header.files);
  return { header, packed };
}

function build(installation) {
  const current = fs.readFileSync(installation);
  const { header, packed } = archive(current);
  const version = JSON.parse(packed.get('package.json').bytes).version;
  if (!supportedVersions.includes(version)) {
    throw new Error(`Antigravity ${version} is unsupported. Expected one of: ${supportedVersions.join(', ')}.`);
  }
  for (const name of sources.keys()) {
    if (!packed.has(name)) throw new Error('Missing Antigravity entry: ' + name);
  }
  const requirements = {
    'dist/externalUrl.js': 'exports.isSameOrigin',
    'dist/languageServer.js': 'exports.getLsBaseUrl',
    'dist/wcvIpcHandlers.js': 'exports.isAuthorizedHubMainFrameEvent',
    'dist/utils.js': 'exports.resolveHubWindowFromWebContents',
    'dist/ipcHandlers.js': 'window:show-context-menu',
  };
  for (const [name, symbol] of Object.entries(requirements)) {
    if (!packed.get(name)?.bytes.includes(symbol)) {
      throw new Error('Incompatible Antigravity entry: ' + name + ' (missing ' + symbol + ')');
    }
  }
  const chunks = [];
  let offset = 0;
  for (const [name, file] of packed) {
    let { bytes } = file;
    const { entry } = file;
    const source = sources.get(name);
    if (source) {
      const original = bytes.toString('utf8');
      if (original.includes(marker)) throw new Error('The input is already patched. Build from its backup.');
      const extension = fs.readFileSync(path.join(__dirname, source));
      bytes = Buffer.concat([bytes, Buffer.from('\n' + marker + '1.0.5\n'), extension]);
      new vm.Script(bytes.toString('utf8'), { filename: name });
      const blockSize = entry.integrity?.blockSize ?? 4194304;
      const blocks = [];
      for (let i = 0; i < bytes.length; i += blockSize) blocks.push(hash(bytes.subarray(i, i + blockSize)));
      entry.integrity = { algorithm: 'SHA256', hash: hash(bytes), blockSize, blocks };
      entry.size = bytes.length;
    }
    entry.offset = String(offset);
    chunks.push(bytes);
    offset += bytes.length;
  }
  const json = Buffer.from(JSON.stringify(header));
  const headerBytes = Buffer.alloc(16 + Math.ceil(json.length / 4) * 4);
  headerBytes.writeUInt32LE(4, 0);
  headerBytes.writeUInt32LE(headerBytes.length - 8, 4);
  headerBytes.writeUInt32LE(headerBytes.length - 12, 8);
  headerBytes.writeUInt32LE(json.length, 12);
  json.copy(headerBytes, 16);
  const candidate = Buffer.concat([headerBytes, ...chunks]);
  const before = archive(current);
  const after = archive(candidate);
  for (const [name, { bytes }] of before.packed) {
    const actual = after.packed.get(name).bytes;
    const preserved = sources.has(name) ? actual.subarray(0, bytes.length) : actual;
    if (!preserved.equals(bytes)) throw new Error('Unexpected archive change: ' + name);
  }

  const manifest = {
    version,
    installation,
    original: hash(current),
    candidate: hash(candidate),
    preservedEntries: before.packed.size - sources.size,
  };
  fs.mkdirSync(buildDirectory, { recursive: true });
  fs.writeFileSync(candidatePath, candidate);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(manifest);
}

function replace(installation, replacement) {
  const stage = installation + '.' + randomUUID() + '.staged';
  fs.writeFileSync(stage, replacement, { flag: 'wx' });
  try {
    fs.renameSync(stage, installation);
  } catch (error) {
    fs.unlinkSync(stage);
    throw error;
  }
}

function deploy(mode) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const { installation, original, candidate } = manifest;
  const exe = path.join(path.dirname(installation), '..', 'Antigravity.exe');
  if (path.basename(installation) !== 'app.asar' || !fs.existsSync(exe)) {
    throw new Error('The manifest must point to an installed Antigravity app.asar.');
  }
  const current = fs.readFileSync(installation);
  const expected = mode === 'install' ? original : candidate;
  const target = mode === 'install' ? candidate : original;
  if (hash(current) === target) {
    console.log(mode + ': already applied.');
    return;
  }
  if (hash(current) !== expected) {
    throw new Error('The installation changed since the candidate was built. No files replaced.');
  }

  const running = execFileSync(path.join(process.env.SystemRoot, 'System32', 'tasklist.exe'), [
    '/FI', 'IMAGENAME eq Antigravity.exe', '/FO', 'CSV', '/NH',
  ], { encoding: 'utf8', windowsHide: true });
  if (/^"Antigravity\.exe",/im.test(running)) {
    throw new Error('Quit Antigravity fully before replacing its application archive.');
  }
  const backup = installation + '.file-actions-' + original.slice(0, 12) + '.backup';
  const bytes = fs.readFileSync(mode === 'install' ? candidatePath : backup);
  if (hash(bytes) !== target) throw new Error('Candidate or backup hash mismatch.');
  if (mode === 'install') {
    if (!fs.existsSync(backup)) fs.copyFileSync(installation, backup, fs.constants.COPYFILE_EXCL);
    if (hash(fs.readFileSync(backup)) !== original) throw new Error('Backup hash mismatch.');
  }
  replace(installation, bytes);
  if (hash(fs.readFileSync(installation)) !== target) throw new Error('Installed archive hash mismatch.');
  console.log(mode + ': ' + target + '\nBackup: ' + backup);
}

const [mode, input] = process.argv.slice(2);
if (mode === 'build') {
  const installation = path.resolve(input ?? path.join(
    process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'resources', 'app.asar',
  ));
  build(installation);
} else if (mode === 'install' || mode === 'rollback') {
  deploy(mode);
} else {
  throw new Error('Usage: node patch.cjs build [app.asar] | install | rollback');
}
