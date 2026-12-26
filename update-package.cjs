'use strict';
const {KeyObject, createPrivateKey, createPublicKey, sign, verify} = require('node:crypto');
const {gzipSync, gunzipSync} = require('node:zlib');

// The signature covers the format, target runtime and exact compressed bytes.
// The stream has no file modes, symlinks, directory entries or extraction commands.
const HEADER = Buffer.from('xinsink/XUP/1\0win32-x64\0electron-45\0');
const SIGNATURE_BYTES = 64;
const MAX_PACKAGE = 8 * 1024 * 1024;
const MAX_DECODED = 24 * 1024 * 1024;
const MAX_FILES = 512;
const REQUIRED = ['package.json', 'main.cjs', 'preload.cjs', 'ui/app.js', 'ui/index.html'];
const INVALID = '업데이트 파일 형식이 올바르지 않습니다.';
const LARGE = '업데이트 파일이 허용 크기를 초과했습니다.';
const BAD_SIGNATURE = '업데이트 서명을 확인할 수 없습니다.';

function versionParts(value) {
  if (typeof value !== 'string' || value.length > 50 ||
      !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(value)) {
    throw new Error('업데이트 버전 형식이 올바르지 않습니다.');
  }
  const parts = value.split('.').map(Number);
  if (!parts.every(Number.isSafeInteger)) throw new Error('업데이트 버전 범위를 초과했습니다.');
  return parts;
}

function compareVersions(a, b) {
  const left = versionParts(a), right = versionParts(b);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return 0;
}

function keyFor(key, type) {
  const object = key instanceof KeyObject ? key :
    type === 'private' ? createPrivateKey(key) : createPublicKey(key);
  if (object.asymmetricKeyType !== 'ed25519' || object.type !== type) throw new Error(BAD_SIGNATURE);
  return object;
}

function checkName(name, seen) {
  // Narrow ASCII paths also exclude ADS, alternate separators, trailing dots,
  // DOS short-name aliases, and device names with apparently ordinary extensions.
  if (typeof name !== 'string' || name.length > 128 ||
      !/^(?:package\.json|icon\.(?:ico|png)|[a-zA-Z0-9_-]+\.cjs|ui\/[a-zA-Z0-9_-]+\.(?:css|js|html|json|mjs))$/.test(name) ||
      /^(?:ui\/)?(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(name) ||
      seen.has(name.toLowerCase())) throw new Error('업데이트에 잘못되거나 중복된 파일 경로가 있습니다.');
  seen.add(name.toLowerCase());
}

function manifestVersion(files) {
  if (REQUIRED.some(name => !files.get(name)?.length)) throw new Error('업데이트에 필수 파일이 없습니다.');
  const json = files.get('package.json');
  if (json.length > 32768) throw new Error(INVALID);
  let meta;
  try { meta = JSON.parse(json.toString('utf8')); } catch { throw new Error(INVALID); }
  if (meta?.name !== 'xinsink' || meta.main !== 'bootstrap.cjs') throw new Error(INVALID);
  versionParts(meta.version);
  return meta.version;
}

// Records are [u16 name length][u32 payload length][ASCII name][payload].
// Sorting makes the same release independent of filesystem enumeration order.
function signedPackage({version, files}, privateKey) {
  if (!(files instanceof Map) || files.size > MAX_FILES) throw new Error(INVALID);
  const seen = new Set(), chunks = [];
  let size = 0;
  for (const name of files.keys()) checkName(name, seen);
  for (const name of [...files.keys()].sort()) {
    const data = files.get(name);
    if (!Buffer.isBuffer(data)) throw new Error(INVALID);
    size += 6 + name.length + data.length;
    if (size > MAX_DECODED) throw new Error(LARGE);
    const prefix = Buffer.alloc(6);
    prefix.writeUInt16BE(name.length);
    prefix.writeUInt32BE(data.length, 2);
    chunks.push(prefix, Buffer.from(name), data);
  }
  if (manifestVersion(files) !== version) throw new Error('업데이트와 앱 버전이 일치하지 않습니다.');
  const compressed = gzipSync(Buffer.concat(chunks, size), {level: 9});
  if (HEADER.length + compressed.length + SIGNATURE_BYTES > MAX_PACKAGE) throw new Error(LARGE);
  const message = Buffer.concat([HEADER, compressed]);
  return Buffer.concat([message, sign(null, message, keyFor(privateKey, 'private'))]);
}

function readPackage(bytes, publicKey) {
  if (!Buffer.isBuffer(bytes) || bytes.length <= HEADER.length + SIGNATURE_BYTES) throw new Error(INVALID);
  if (bytes.length > MAX_PACKAGE) throw new Error(LARGE);
  const message = bytes.subarray(0, -SIGNATURE_BYTES);
  if (!message.subarray(0, HEADER.length).equals(HEADER)) throw new Error('이 앱과 호환되지 않는 업데이트입니다.');
  if (!verify(null, message, keyFor(publicKey, 'public'), bytes.subarray(-SIGNATURE_BYTES))) {
    throw new Error(BAD_SIGNATURE);
  }
  let decoded;
  try {
    decoded = gunzipSync(message.subarray(HEADER.length), {maxOutputLength: MAX_DECODED});
  } catch (error) {
    throw new Error(error.code === 'ERR_BUFFER_TOO_LARGE' ? LARGE : INVALID);
  }
  const files = new Map(), seen = new Set();
  let offset = 0;
  while (offset < decoded.length) {
    if (files.size >= MAX_FILES || offset + 6 > decoded.length) throw new Error(INVALID);
    const nameSize = decoded.readUInt16BE(offset), size = decoded.readUInt32BE(offset + 2);
    offset += 6;
    if (nameSize > 128 || offset + nameSize + size > decoded.length) throw new Error(INVALID);
    const name = decoded.toString('latin1', offset, offset + nameSize);
    checkName(name, seen);
    offset += nameSize;
    files.set(name, decoded.subarray(offset, offset + size));
    offset += size;
  }
  return {version: manifestVersion(files), files};
}

module.exports = {compareVersions, signedPackage, readPackage};
