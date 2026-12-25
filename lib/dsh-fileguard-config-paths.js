import fs from 'node:fs';
import path from 'node:path';

/** 文件守卫只比较归一化后的具体文件；解析 junction，并兼容尚未创建的目标。 */
function pathKey(value, base) {
  let text = String(value ?? '').trim().replace(/^["']|["']$/g, '');
  if (!text || /[\r\n]/.test(text)) return '';
  if (/^\/[A-Za-z]\//.test(text)) text = text[1] + ':' + text.slice(2);
  let resolved = path.resolve(base, text);
  const missing = [];
  while (true) {
    try {
      resolved = path.join(fs.realpathSync.native(resolved), ...missing);
      break;
    } catch {
      const parent = path.dirname(resolved);
      if (parent === resolved) {
        resolved = path.resolve(base, text);
        break;
      }
      missing.unshift(path.basename(resolved));
      resolved = parent;
    }
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** 接收已抽出的路径，不检查正文内容；普通同名文件不会命中。 */
export function createConfigProtection({ pluginDir, profileDir, homeDir }) {
  const files = [
    path.join(pluginDir, 'package.json'),
    path.join(pluginDir, 'dsh-fileguard.patch.yml'),
    // 升级时旧文件仍可能存在，只兼容本插件目录内的旧名。
    path.join(pluginDir, 'cordis.patch.yml'),
    ...(profileDir ? [path.join(profileDir, 'cordis.patch.yml')] : []),
    ...(homeDir ? [path.join(homeDir, 'cordis.patch.yml')] : []),
  ];
  return (candidates, base = process.cwd()) => {
    const protectedKeys = new Map(files.map((file) => [pathKey(file, pluginDir), file]));
    for (const candidate of candidates) {
      const match = protectedKeys.get(pathKey(candidate, base));
      if (match) return match;
    }
    return null;
  };
}

/** 小范围分词：保留引号内的逗号/分隔符，不执行变量、表达式或脚本。 */
function shellWords(command) {
  const tokens = [];
  const pattern = /"(?:[^"]|"")*"|'(?:[^']|'')*'|#[^\r\n]*|(?:\d+|\*)?>>?&[\d-]+|(?:\d+|\*)?>>?|&&|\|\||[;&|\n,()]|[^\s"';&|,<>()]+/g;
  for (const match of command.matchAll(pattern)) {
    const raw = match[0];
    if (raw.startsWith('#')) continue;
    const quoted = raw[0] === '"' || raw[0] === "'";
    const value = quoted ? raw.slice(1, -1).replace(raw[0] === '"' ? /""/g : /''/g, raw[0]) : raw;
    const kind = !quoted && /^(?:&&|\|\||[;&|\n])$/.test(raw) ? 'separator'
      : !quoted && /^(?:\d+|\*)?>/.test(raw) ? 'redirect'
        : !quoted && /^[,()]$/.test(raw) ? 'punctuation' : 'word';
    tokens.push({ value, raw, quoted, kind });
  }
  return tokens;
}

const PATH_OPTIONS = new Set(['path', 'literalpath', 'filepath', 'destination', 'newname', 'name']);
const SWITCH_OPTIONS = new Set(['force', 'recurse', 'recursive', 'append', 'noclobber', 'nonewline', 'whatif', 'confirm', 'verbose', 'debug', 'passthru', 'f', 'r', 'rf', 'fr', 'p', 'a', 'q']);
const CONTENT_COMMANDS = new Set(['set-content', 'add-content', 'out-file', 'tee-object', 'new-item', 'ni']);
const DELETE_COMMANDS = new Set(['remove-item', 'ri', 'del', 'erase', 'rmdir', 'rd', 'rm', 'unlink', 'clear-content', 'clear-item']);
const COPY_COMMANDS = new Set(['copy-item', 'copy', 'cp']);
const MOVE_COMMANDS = new Set(['move-item', 'move', 'mv', 'rename-item', 'rename', 'ren']);
const SIMPLE_COMMANDS = new Set(['touch', 'mkdir', 'md', 'tee', 'truncate']);
const READ_COMMANDS = /^(?:get-|test-|select-|measure-|format-|write-(?:output|host|verbose|warning|error)|echo$|printf$|cat$|type$|ls$|dir$|pwd$|stat$|head$|tail$)/i;

/** 按命令参数角色区分路径、内容和开关，支持 -Path:值 及逗号列表。 */
function literalArguments(words) {
  const named = new Map();
  const positional = [];
  let role = null;
  let lastPathRole = null;
  for (const word of words) {
    if (word.kind === 'punctuation') {
      if (word.value === ',' && lastPathRole !== null) role = lastPathRole;
      continue;
    }
    const option = !word.quoted && /^--?([a-z][\w-]*)(?::(.*))?$/i.exec(word.value);
    if (option) {
      const name = option[1].toLowerCase();
      role = SWITCH_OPTIONS.has(name) ? null : name;
      lastPathRole = null;
      if (option[2]) {
        if (role !== null) {
          named.set(role, [...(named.get(role) ?? []), option[2]]);
          lastPathRole = PATH_OPTIONS.has(role) ? role : null;
          role = null;
        }
      }
      continue;
    }
    if (!word.quoted && /^\/(?:d|f|q|s|y|b|a)$/i.test(word.value)) continue;
    if (role !== null) {
      // 未知选项的值也消耗掉，不能把 -Value/-Encoding 等内容误当成路径。
      named.set(role, [...(named.get(role) ?? []), word.value]);
      lastPathRole = PATH_OPTIONS.has(role) ? role : null;
      role = null;
    } else {
      positional.push(word.value);
      lastPathRole = null;
    }
  }
  return { named, positional };
}

/** 只提取常见命令的实际写入/删除目标；复杂脚本保留绝对路径兜底，仍是软约束。 */
export function shellConfigTargets(command, workdir) {
  const expand = (value) => /^\/[A-Za-z]\//.test(value) ? value[1] + ':' + value.slice(2) : value;
  const base = path.resolve(expand(typeof workdir === 'string' && workdir.trim() ? workdir : process.cwd()));
  let current = base;
  const candidates = [];
  const unparsed = [];
  const add = (value) => {
    if (!value || /[$`]/.test(value) || /^(?:&\d+|nul|\/dev\/null)$/i.test(value)) return;
    candidates.push(path.resolve(current, expand(value)));
  };
  let segment = [];
  const flush = () => {
    if (!segment.length) return;
    const words = [];
    for (let i = 0; i < segment.length; i++) {
      const token = segment[i];
      if (token.kind === 'redirect') {
        if (!token.value.includes('&') && segment[i + 1]?.kind === 'word') add(segment[++i].value);
      } else words.push(token);
    }
    const verb = words[0]?.value.toLowerCase();
    const { named, positional } = literalArguments(words.slice(1));
    const paths = named.get('literalpath') ?? named.get('path') ?? named.get('filepath') ?? [];
    if (verb === 'cd' || verb === 'set-location') {
      const target = paths[0] ?? positional[0];
      if (target && !/[$`]/.test(target)) current = path.resolve(current, expand(target));
    } else if (CONTENT_COMMANDS.has(verb)) {
      const targets = paths.length ? paths : positional.slice(0, 1);
      const name = named.get('name')?.[0];
      for (const target of targets) add(name ? path.join(target, name) : target);
    } else if (DELETE_COMMANDS.has(verb) || SIMPLE_COMMANDS.has(verb)) {
      for (const target of paths.length ? paths : positional) add(target);
    } else if (COPY_COMMANDS.has(verb) || MOVE_COMMANDS.has(verb)) {
      const hasDestination = named.has('destination') || named.has('newname');
      const sources = paths.length ? paths : hasDestination ? positional : positional.slice(0, -1);
      const destinations = named.get('destination') ?? named.get('newname') ?? positional.slice(-1);
      if (MOVE_COMMANDS.has(verb)) for (const source of sources) add(source);
      for (const target of destinations) {
        // Rename-Item 的新名字相对于源所在目录，不是当前工作目录。
        if (/^(?:rename-item|rename|ren)$/.test(verb) && sources.length === 1) add(path.join(path.dirname(sources[0]), target));
        else add(target);
      }
    } else if (verb && !READ_COMMANDS.test(verb)) {
      unparsed.push(segment.map((token) => token.raw).join(' '));
    }
    segment = [];
  };
  for (const token of shellWords(command)) {
    if (token.kind === 'separator') flush();
    else segment.push(token);
  }
  flush();
  return { candidates, base, unparsed: unparsed.join('\n') };
}
