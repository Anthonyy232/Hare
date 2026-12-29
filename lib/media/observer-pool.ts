import { logger } from '../logger';
import { getShadowRoot, scanMediaTree } from './detector';

const IDLE_TIMEOUT_MS = 100;
const SCAN_BUDGET_MS = 5;

export class ObserverPool {
  private readonly observer = new MutationObserver(mutations => this.enqueue(mutations));
  private stopped = false;
  private pending?: Promise<void>;
  private readonly observed = new WeakSet<Document | ShadowRoot>();
  private added = new Set<ParentNode>();
  private hosts = new Set<Element>();
  private removed = false;
  private flushId: number | null = null;

  constructor(
    private onMediaFound: (media: HTMLMediaElement[]) => void,
    private onNodesRemoved: () => void,
    private includeAudio = false,
    private onFrame?: () => void,
  ) {}

  scan(): Promise<void> {
    this.added.clear();
    this.hosts.clear();
    void this.flushPending();
    this.attach(document);
    return this.report([document]);
  }

  flushPending(): Promise<void> | undefined {
    if (this.flushId !== null) {
      cancelIdleCallback(this.flushId);
      this.flush();
    }
    return this.pending;
  }

  private attach(root: Document | ShadowRoot): boolean {
    if (!root.isConnected || this.observed.has(root)) return false;
    this.observer.observe(root, { childList: true, subtree: true });
    this.observed.add(root);
    return true;
  }

  private enqueue(mutations: MutationRecord[]): void {
    for (const { target, addedNodes, removedNodes } of mutations) {
      if (!target.isConnected) continue;
      if (target instanceof Element) this.hosts.add(target);
      for (const node of addedNodes) {
        if (node instanceof Element) this.added.add(node);
      }
      if (this.removed) continue;
      for (const node of removedNodes) {
        if (node instanceof Element) {
          this.removed = true;
          break;
        }
      }
    }
    if (this.flushId !== null || !(this.added.size || this.hosts.size || this.removed)) return;
    this.flushId = requestIdleCallback(() => this.flush(), { timeout: IDLE_TIMEOUT_MS });
  }

  private async walk(roots: ParentNode[]): Promise<void> {
    if (this.stopped) return;
    let start = performance.now();
    for (const media of scanMediaTree(roots, this.includeAudio, shadow => this.attach(shadow), this.onFrame)) {
      if (media.length) this.onMediaFound(media);
      if (performance.now() - start >= SCAN_BUDGET_MS) {
        await scheduler.yield();
        if (this.stopped) return;
        start = performance.now();
      }
    }
  }

  private report(roots: ParentNode[]): Promise<void> {
    const run = () => this.walk(roots);
    const task = this.pending?.then(run) ?? run();
    this.pending = task;
    void task
      .catch(error => logger.warn('Media scan failed:', error))
      .finally(() => {
        if (this.pending === task) this.pending = undefined;
      });
    return task;
  }

  private flush(): void {
    this.flushId = null;
    if (this.removed) {
      this.removed = false;
      this.onNodesRemoved();
    }
    const roots: ParentNode[] = [];
    for (const node of this.added) {
      if (node.isConnected && !this.hasAddedAncestor(node)) roots.push(node);
    }
    // attachShadow itself has no mutation record; a later host mutation can reveal it.
    for (const host of this.hosts) {
      if (!host.isConnected || this.added.has(host)) continue;
      const shadow = getShadowRoot(host);
      if (shadow && this.attach(shadow) && !this.hasAddedAncestor(host)) roots.push(shadow);
    }
    this.added.clear();
    this.hosts.clear();
    if (roots.length) void this.report(roots.reverse());
  }

  private hasAddedAncestor(node: ParentNode): boolean {
    for (let parent = node.parentNode; parent; parent = parent.parentNode) {
      if (parent instanceof ShadowRoot) parent = parent.host;
      if (this.added.has(parent)) return true;
    }
    return false;
  }

  disconnect(): void {
    this.stopped = true;
    if (this.flushId !== null) cancelIdleCallback(this.flushId);
    this.observer.disconnect();
    this.added.clear();
    this.hosts.clear();
    this.removed = false;
    this.flushId = null;
  }
}
