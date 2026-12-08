import { initSync, initialPositions, IssueGraphLayout } from 'gitlab-workspace-issue-layout';
import GraphWorker from './issueGraphLayoutWorker.ts?worker&inline';
import type { LayoutEdge, LayoutFrame, LayoutNode, LayoutRequest } from './issueGraphLayoutWorker';

let layoutModule: WebAssembly.Module | undefined;
let generation = 0;

export async function initializeIssueGraphLayout(): Promise<void> {
  if (layoutModule) return;
  const url = new URL('../../.tmp/wasm/web/issue_graph_layout_bg.wasm', import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Issue graph WASM could not load (${response.status}).`);
  const module = await WebAssembly.compile(await response.arrayBuffer());
  initSync({ module });
  layoutModule = module;
}

export { initialPositions };

interface GraphLayoutHandle {
  setActive(active: boolean): void;
  pin(id: string, x: number, y: number, release?: boolean): void;
  reset(): void;
  dispose(): void;
}

interface GraphLayoutOptions {
  nodes: LayoutNode[];
  links: LayoutEdge[];
  width: number;
  height: number;
  active: boolean;
  useWorker: boolean;
  render(positions: Float32Array, settled: boolean): void;
}

export function startIssueGraphLayout(options: GraphLayoutOptions): GraphLayoutHandle {
  const { nodes, links, width, height, render } = options;
  const epoch = ++generation;
  let active = options.active;
  let worker: Worker | undefined;
  let local: IssueGraphLayout | undefined;
  let frame: number | undefined;
  let pin: { id: string; x: number; y: number } | undefined;

  const cancelFrame = () => {
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
  };
  const schedule = () => { if (active && frame === undefined) frame = window.requestAnimationFrame(tick); };
  function tick() {
    frame = undefined;
    if (!local || !active) return;
    const running = local.tick();
    render(local.positions(), !running);
    if (running) schedule();
  }
  const startLocal = () => {
    worker?.terminate();
    worker = undefined;
    local = new IssueGraphLayout(nodes, links, width, height);
    if (pin) local.pin(pin.id, pin.x, pin.y, false);
    schedule();
  };

  if (options.useWorker && layoutModule && typeof Worker !== 'undefined') {
    try {
      // VS Code Webviews load workers from Blob URLs. The compiled WASM module is supplied by the Webview.
      const instance = new GraphWorker();
      worker = instance;
      instance.onmessage = (event: MessageEvent<LayoutFrame>) => {
        if (worker === instance && event.data.epoch === epoch && event.data.positions.length === nodes.length * 2) {
          render(event.data.positions, event.data.settled);
        }
      };
      instance.onerror = event => {
        if (worker !== instance) return;
        event.preventDefault();
        startLocal();
      };
      instance.postMessage({ type: 'start', epoch, module: layoutModule, nodes: nodes.map(({ id, x, y, isRoot }) => ({ id, x, y, isRoot })),
        links, width, height, active } satisfies LayoutRequest);
    } catch { startLocal(); }
  } else startLocal();

  return {
    setActive(value) {
      active = value;
      if (worker) worker.postMessage({ type: 'activity', epoch, active } satisfies LayoutRequest);
      else if (active) { local?.wake(); schedule(); }
      else cancelFrame();
    },
    pin(id, x, y, release = false) {
      pin = release ? undefined : { id, x, y };
      if (worker) worker.postMessage({ type: 'pin', epoch, id, x, y, release } satisfies LayoutRequest);
      else { local?.pin(id, x, y, release); schedule(); }
    },
    reset() {
      pin = undefined;
      if (worker) worker.postMessage({ type: 'reset', epoch } satisfies LayoutRequest);
      else if (local) { local.reset(); render(local.positions(), true); schedule(); }
    },
    dispose() {
      cancelFrame();
      worker?.terminate();
      worker = undefined;
      local?.free();
      local = undefined;
    }
  };
}
