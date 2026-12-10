import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { EditorDraftAddress, EditorDraftData, EditorDraftRequest, EditorDraftResult } from '../workspace/editorDraftProtocol';

interface DraftSession {
  address: EditorDraftAddress;
  id: string;
  draftId: string;
  loaded: boolean;
  data?: EditorDraftData;
  status: string;
  failed?: boolean;
}

export function useEditorDraft(address: EditorDraftAddress | undefined, open: boolean, post: (message: EditorDraftRequest) => void) {
  const key = address ? JSON.stringify(address) : undefined;
  const session = useRef<DraftSession>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [, render] = useState(0);
  const publish = (entry: DraftSession) => {
    if (session.current === entry) render(sequence => sequence + 1);
  };
  const send = (entry: DraftSession, request: EditorDraftRequest): void => {
    entry.draftId = request.draftId;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      entry.status = '等待草稿儲存區回覆逾時，請保留目前內容。';
      entry.failed = true;
      publish(entry);
    }, 15_000);
    try { post(request); }
    catch {
      clearTimeout(timer.current);
      entry.status = '無法連線至本機草稿儲存區，請保留目前內容。';
      entry.failed = true;
    }
    publish(entry);
  };
  const load = (): void => {
    if (!address) return;
    const id = crypto.randomUUID();
    const entry = { address, id, draftId: id, loaded: false, status: '正在載入草稿…' };
    session.current = entry;
    send(entry, { ...address, type: 'loadEditorDraft', draftId: id });
  };
  useLayoutEffect(() => {
    session.current = undefined;
    const receive = (event: MessageEvent<EditorDraftResult>) => {
      const result = event.data, entry = session.current;
      if (result?.type !== 'editorDraftResult' || !entry || result.draftId !== entry.draftId ||
        result.connectedScope !== entry.address.connectedScope || result.epoch !== entry.address.epoch || result.editor !== entry.address.editor) return;
      clearTimeout(timer.current);
      if (result.status === 'loaded') { entry.loaded = true; entry.data = result.data; entry.status = ''; }
      else if (result.status === 'saved') entry.status = '草稿已儲存';
      else { entry.status = result.message; entry.failed = true; }
      publish(entry);
    };
    window.addEventListener('message', receive);
    return () => { window.removeEventListener('message', receive); clearTimeout(timer.current); };
  }, [key]);
  useLayoutEffect(() => { if (open && address && !session.current) load(); }, [key, open]);
  const entry = session.current && JSON.stringify(session.current.address) === key ? session.current : undefined;
  return {
    key, ready: entry?.loaded ?? false, status: entry?.status, loadFailed: !entry?.loaded && entry?.failed === true, retryLoad: load,
    current: () => session.current === entry ? entry?.data : undefined,
    save(data: EditorDraftData, submittingOperationId?: string): void {
      if (!entry?.loaded || session.current !== entry) throw new Error('本機草稿尚未載入。');
      entry.data = data;
      entry.status = '正在儲存草稿…';
      send(entry, { ...entry.address, type: 'saveEditorDraft', draftId: crypto.randomUUID(), draftSessionId: entry.id, data, submittingOperationId });
    }
  };
}
