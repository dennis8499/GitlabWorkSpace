import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicNetworkJson } from '../api/localNetworkLease';
import { acquireStorageControl } from '../storage/controlLease';
import { ownedStoragePath } from '../storage/ownedStorage';
import type { EditorDraftAddress, EditorDraftData } from './editorDraftProtocol';

const maxBytes = 8 * 1024 * 1024;
const schema = 'gitlab-workspace/editor-draft/v1';
type RecordValue = { revision: number; data?: EditorDraftData };

export class EditorDraftConflict extends Error {
  constructor() {
    super('另一個視窗已更新此草稿。請先複製目前內容，再重新開啟工作台讀取已儲存的版本。');
  }
}

export class EditorDraftStore {
  private readonly directory: string;

  constructor(private readonly storage: string) {
    this.directory = path.join(storage, 'editor-drafts-v1');
  }

  private file({ connectedScope, editor }: EditorDraftAddress): string {
    const key = createHash('sha256').update(JSON.stringify([connectedScope, editor])).digest('hex');
    return path.join(this.directory, key + '.json');
  }

  private async read(file: string): Promise<RecordValue> {
    if (!await ownedStoragePath(this.storage, file)) return { revision: 0 };
    const info = await lstat(file);
    if (!info.isFile() || info.size > maxBytes) throw new Error('無法讀取草稿檔。');
    const record = JSON.parse(await readFile(file, 'utf8'));
    if (record?.schema !== schema || !Number.isSafeInteger(record.revision) || record.revision < 1 ||
      !['issue', 'mr'].includes(record.data?.kind) || !record.data?.value || typeof record.data.value !== 'object') {
      throw new Error('草稿檔格式無效。');
    }
    return { revision: record.revision, data: record.data };
  }

  load(address: EditorDraftAddress): Promise<RecordValue> {
    return this.read(this.file(address));
  }

  async save(address: EditorDraftAddress, expected: number, data: EditorDraftData): Promise<number> {
    const revision = expected + 1;
    const record = { schema, revision, data };
    if (Buffer.byteLength(JSON.stringify(record)) > maxBytes) throw new Error('草稿超過本機儲存上限。');
    await mkdir(this.storage, { recursive: true, mode: 0o700 });
    await ownedStoragePath(this.storage, this.directory);
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const file = this.file(address);
    const lock = file + '.control';
    await ownedStoragePath(this.storage, lock);
    const lease = await acquireStorageControl(lock, 'editor-draft', { recoverable: true, timeoutMs: 5_000 });
    try {
      if ((await this.read(file)).revision !== expected) throw new EditorDraftConflict();
      await atomicNetworkJson(file, record, { flush: true });
      return revision;
    } finally {
      await lease.release().catch(() => undefined);
    }
  }
}
