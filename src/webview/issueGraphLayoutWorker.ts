import { initSync, IssueGraphLayout } from 'gitlab-workspace-issue-layout';

export interface LayoutNode { id: string; x: number; y: number; isRoot: boolean; }
export interface LayoutEdge { source: string; target: string; }

export type LayoutRequest =
  | { type: 'start'; epoch: number; module: WebAssembly.Module; nodes: LayoutNode[]; links: LayoutEdge[]; width: number; height: number; active: boolean }
  | { type: 'activity'; epoch: number; active: boolean }
  | { type: 'pin'; epoch: number; id: string; x: number; y: number; release: boolean }
  | { type: 'reset'; epoch: number };

export interface LayoutFrame { epoch: number; positions: Float32Array; settled: boolean; }

let epoch = 0;
let active = false;
let lastFrame = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let layout: IssueGraphLayout | undefined;

function publish(settled: boolean): void {
  if (!layout) return;
  lastFrame = performance.now();
  const positions = layout.positions();
  postMessage({ epoch, positions, settled } satisfies LayoutFrame, { transfer: [positions.buffer] });
}

function schedule(): void {
  if (active && timer === undefined) timer = setTimeout(tick, 16);
}

function stop(): void {
  active = false;
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
}

function tick(): void {
  timer = undefined;
  if (!active || !layout) return;
  const running = layout.tick();
  if (!running || performance.now() - lastFrame >= 32) publish(!running);
  if (running) schedule();
}

self.onmessage = (event: MessageEvent<LayoutRequest>) => {
  const message = event.data;
  if (message.type === 'start') {
    stop();
    layout?.free();
    initSync({ module: message.module });
    layout = new IssueGraphLayout(message.nodes, message.links, message.width, message.height);
    epoch = message.epoch;
    active = message.active;
    publish(true);
    schedule();
    return;
  }
  if (!layout || message.epoch !== epoch) return;

  if (message.type === 'activity') {
    if (!message.active) { stop(); return; }
    active = true;
    layout.wake();
  } else {
    if (message.type === 'pin') layout.pin(message.id, message.x, message.y, message.release);
    else layout.reset();
    publish(true);
  }
  schedule();
};
