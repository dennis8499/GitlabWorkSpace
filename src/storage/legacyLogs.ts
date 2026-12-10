import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { missingFile, ownedStoragePath, removeOwnedStorage } from './ownedStorage';

/** This version uses VS Code's native log sink; only its obsolete JSONL format is reclaimed. */
export async function cleanupLegacyLogs(storage: string): Promise<boolean> {
  const directory = path.join(storage, 'logs');
  let pending = false;
  try {
    if (!await ownedStoragePath(storage, directory)) return false;
    const names = await readdir(directory); pending = names.length > 100;
    for (const name of names.slice(0, 100)) {
      if (!/^\d{13}-[a-f0-9-]{36}\.jsonl$/i.test(name)) { pending = true; continue; }
      const file = path.join(directory, name);
      try {
        await ownedStoragePath(storage, file);
        const before = await lstat(file);
        if (!before.isFile() || before.size === 0 || before.size > 16 * 1024 * 1024) { pending = true; continue; }
        if (!await isLegacyLog(file, before.size)) { pending = true; continue; }
        const after = await lstat(file);
        if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) { pending = true; continue; }
        await removeOwnedStorage(storage, file);
      } catch (error) { if (!missingFile(error)) pending = true; }
    }
  } catch (error) { if (!missingFile(error)) pending = true; }
  return pending;
}

async function isLegacyLog(file: string, size: number): Promise<boolean> {
  let previous: string | undefined;
  let trailingWhitespace = false;
  // Only the ends of the complete file allow whitespace-only lines.
  for await (const line of logLines(file, size)) {
    if (!line.trim()) {
      if (previous !== undefined) trailingWhitespace = true;
      continue;
    }
    if (previous === undefined) {
      previous = line.trimStart();
      continue;
    }
    if (trailingWhitespace || !isLegacyLogEntry(previous)) return false;
    previous = line;
  }
  return previous !== undefined && isLegacyLogEntry(previous.trimEnd());
}

async function* logLines(file: string, size: number): AsyncGenerator<string> {
  let fragments: string[] = [];
  // Bound the read to the original size. The subsequent lstat catches edits.
  for await (const chunk of createReadStream(file, { encoding: 'utf8', end: size - 1 })) {
    const lines = (chunk as string).split('\n');
    const remainder = lines.pop()!;
    if (lines.length) {
      yield fragments.length ? fragments.join('') + lines[0] : lines[0];
      fragments = [];
      for (const line of lines.slice(1)) yield line;
    }
    if (remainder) fragments.push(remainder);
  }
  if (fragments.length) yield fragments.join('');
}

function isLegacyLogEntry(line: string): boolean {
  const entry = JSON.parse(line);
  return !!entry && typeof entry.id === 'string' && typeof entry.timestamp === 'string' && typeof entry.operationId === 'string' &&
    typeof entry.feature === 'string' && typeof entry.action === 'string' && ['info', 'warn', 'error'].includes(entry.level) &&
    ['started', 'success', 'error', 'cancelled'].includes(entry.result);
}
