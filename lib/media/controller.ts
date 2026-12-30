import controllerCSS from '../../assets/controller.css?inline';
import { isKeyAction, type KeyAction } from '../keybinds/key-actions';
import { logger } from '../logger';
import { clamp } from '../math';
import type { Settings } from '../settings/schema';
import { clampRate, clampSpeed, formatSpeed, SPEED, sameSpeed } from '../speed';
import type { HitmapButton, PointerTarget } from './controller-contracts';
import { appendControls, applyAppearance, CONTROLLER_TAG, createControllerView } from './controller-view';
import { safeMedia } from './safe-media';
import type { SiteHandler } from './site-handlers';

let sharedStyleSheet: CSSStyleSheet | null = null;

function getStyleSheet(): CSSStyleSheet {
  if (!sharedStyleSheet) {
    sharedStyleSheet = new CSSStyleSheet();
    sharedStyleSheet.replaceSync(controllerCSS);
  }
  return sharedStyleSheet;
}

let controllerIdCounter = 0;
const positionedParents = new WeakMap<HTMLElement, { count: number; value: string; priority: string }>();
const SPEED_BLOCKED = 'Speed control blocked';
const ENFORCEMENT_DEBOUNCE_MS = 500;
const RESIZE_INTERVAL_MS = 50;
const OSD_FADE_MS = 800;
const DEFAULT_OFFSET = 10;
const BOUNDARY_PADDING = 10;

type Bounds = { minX: number; maxX: number; minY: number; maxY: number };
type PlayerBox = Bounds & { left: number; top: number; scaleX: number; scaleY: number };

export class VideoController implements PointerTarget {
  private static readonly pendingResize = new Set<VideoController>();
  private static resizeTimer?: ReturnType<typeof setTimeout>;

  readonly id = `hare-${++controllerIdCounter}`;

  private readonly wrapper = document.createElement(CONTROLLER_TAG);
  private readonly view = createControllerView();
  private controls?: HTMLSpanElement;
  private readonly osdEl = document.createElement('div');
  private readonly listeners = new AbortController();
  private readonly resizeObserver = new ResizeObserver(() => this.scheduleResize());
  private osdTimeout?: ReturnType<typeof setTimeout>;

  private hidden: boolean;
  private destroyed = false;
  private positionedParent: HTMLElement | null = null;
  private positionX = DEFAULT_OFFSET;
  private positionY = DEFAULT_OFFSET;
  private drag: {
    pointerId: number;
    offsetX: number;
    offsetY: number;
    bounds: Bounds;
    listeners: AbortController;
  } | null = null;

  private targetSpeed: number;
  private isEnforcingSpeed = false;
  private suppressRateEnforcementCount = 0;
  private lastEnforcementTime = 0;
  private speedRequest = 0;
  private intendedSpeedListener: ((speed: number) => void) | null = null;

  constructor(
    readonly media: HTMLMediaElement,
    private settings: Settings,
    private readonly siteHandler: SiteHandler,
    onSourceChange?: (media: HTMLMediaElement) => void,
    private readonly onControlsVisibilityChange?: () => void,
  ) {
    this.hidden = settings.startHidden;
    this.targetSpeed = safeMedia.getPlaybackRate(media);

    const shadow = this.wrapper.attachShadow({ mode: 'open' });
    shadow.adoptedStyleSheets = [getStyleSheet()];
    this.wrapper.id = this.id;

    const { signal } = this.listeners;
    this.view.speedDisplay.addEventListener('pointerdown', this.handleDragStart, { signal });
    this.updateSpeedDisplay();

    this.view.controllerEl.addEventListener('mouseenter', this.expand, { signal });
    this.view.controllerEl.addEventListener('focusin', this.expand, { signal });
    applyAppearance(this.view.controllerEl, this.settings.controllerOpacity, this.settings.controllerButtonSize);
    this.renderVisibility();

    this.osdEl.className = 'hare-osd';
    this.osdEl.setAttribute('role', 'status');
    shadow.append(this.view.controllerEl, this.osdEl);

    media.addEventListener('ratechange', this.handleRateChange, { capture: true, signal });
    const handleSourceChange = () => {
      this.updateSpeedDisplay();
      onSourceChange?.(media);
    };
    for (const type of ['loadstart', 'emptied', 'error']) {
      media.addEventListener(type, handleSourceChange, { signal });
    }
    this.applyPosition();
  }

  static mountAll(controllers: VideoController[]): void {
    const placements = controllers.map(controller => {
      const parent = controller.getParent();
      const position = parent instanceof HTMLElement ? getComputedStyle(parent).position : undefined;
      return { controller, parent, position };
    });
    for (const { controller, parent, position } of placements) controller.insertController(parent, position);
  }

  get speed(): number {
    return safeMedia.getPlaybackRate(this.media);
  }

  get intendedSpeed(): number {
    return this.targetSpeed;
  }

  setIntendedSpeedListener(listener: ((speed: number) => void) | null): void {
    this.intendedSpeedListener = listener;
  }

  updateSettings(settings: Settings): void {
    const { controllerButtonSize, controllerOpacity } = this.settings;
    this.settings = settings;
    if (controllerOpacity !== settings.controllerOpacity || controllerButtonSize !== settings.controllerButtonSize) {
      applyAppearance(this.view.controllerEl, settings.controllerOpacity, settings.controllerButtonSize);
      if (controllerButtonSize !== settings.controllerButtonSize) this.scheduleResize();
    }
  }

  setSpeed(speed: number): boolean {
    if (this.destroyed || !Number.isFinite(speed)) return false;
    const roundedSpeed = clampSpeed(speed);
    const previousSpeed = this.speed;
    try {
      safeMedia.setPlaybackRate(this.media, roundedSpeed);
    } catch {
      this.showOSD(SPEED_BLOCKED);
      return false;
    }
    this.targetSpeed = roundedSpeed;
    this.isEnforcingSpeed = roundedSpeed !== SPEED.DEFAULT;
    this.updateSpeedDisplay();
    this.intendedSpeedListener?.(roundedSpeed);

    const request = ++this.speedRequest;
    requestAnimationFrame(() => {
      if (this.destroyed || request !== this.speedRequest) return;
      const actualSpeed = this.speed;
      if (sameSpeed(actualSpeed, roundedSpeed)) return;
      this.showOSD(
        sameSpeed(actualSpeed, previousSpeed) ? SPEED_BLOCKED : `Speed limited to ${formatSpeed(actualSpeed)}`,
      );
    });
    return true;
  }

  applyTransientRate(speed: number): void {
    if (this.destroyed) return;
    const clampedSpeed = clampRate(speed);
    if (this.speed !== clampedSpeed) {
      this.suppressRateEnforcementCount++;
      try {
        safeMedia.setPlaybackRate(this.media, clampedSpeed);
      } catch (error) {
        this.suppressRateEnforcementCount--;
        throw error;
      }
    }
    this.updateSpeedDisplay();
  }

  perform(action: KeyAction, value: number): void {
    if (this.executeAction(action, value)) this.showOSD(formatSpeed(this.speed));
  }

  press(action: KeyAction): void {
    this.executeAction(action, this.valueFor(action));
  }

  private executeAction(action: KeyAction, value: number): boolean {
    switch (action) {
      case 'slower':
        return this.setSpeed(this.speed - value);
      case 'faster':
        return this.setSpeed(this.speed + value);
      case 'reset':
        return this.setSpeed(value);
      case 'rewind':
        this.seek(-value);
        return false;
      case 'advance':
        this.seek(value);
        return false;
      case 'display':
        this.hidden = !this.hidden;
        this.renderVisibility();
        if (this.controls) this.onControlsVisibilityChange?.();
        return false;
    }
  }

  get canSeek(): boolean {
    return !this.destroyed && this.media.readyState >= HTMLMediaElement.HAVE_METADATA;
  }

  private seek(seconds: number): void {
    if (!this.canSeek) return;
    safeMedia.setCurrentTime(this.media, safeMedia.getCurrentTime(this.media) + seconds);
  }

  private updateSpeedDisplay(): void {
    const text = formatSpeed(this.speed);
    if (this.view.speedDisplay.textContent !== text) this.view.speedDisplay.textContent = text;
  }

  private showOSD(message: string): void {
    clearTimeout(this.osdTimeout);
    this.osdEl.textContent = message;
    this.osdEl.classList.add('show');
    this.osdTimeout = setTimeout(() => this.osdEl.classList.remove('show'), OSD_FADE_MS);
  }

  getButtonHitmap(): HitmapButton[] {
    const buttons: HitmapButton[] = [];
    if (this.destroyed || this.hidden || !this.controls?.checkVisibility()) return buttons;
    for (const button of this.controls.children) {
      const action = button.getAttribute('data-action');
      if (!isKeyAction(action)) continue;
      const { left, top, width, height } = button.getBoundingClientRect();
      if (width > 0 && height > 0)
        buttons.push({ controllerId: this.id, action, x: left, y: top, w: width, h: height });
    }
    return buttons;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.handleDragEnd();
    this.destroyed = true;
    this.isEnforcingSpeed = false;
    this.intendedSpeedListener = null;
    this.listeners.abort();
    this.stopObservingSize();
    clearTimeout(this.osdTimeout);
    this.wrapper.remove();
    this.releasePositioningContext();
    if (this.controls) this.onControlsVisibilityChange?.();
  }

  private valueFor(action: KeyAction): number {
    return this.settings.keyBindings.find(binding => binding.action === action)!.value;
  }

  private renderVisibility(): void {
    this.view.controllerEl.classList.toggle('hidden', this.hidden);
    this.controls?.querySelector('[data-action="display"]')?.setAttribute('aria-pressed', String(this.hidden));
  }

  private expand = (): void => {
    if (!this.controls) {
      this.controls = appendControls(this.view.controllerEl);
      this.renderVisibility();
      this.controls.addEventListener(
        'click',
        event => {
          if (!(event.target instanceof Element)) return;
          const action = event.target.closest('button')?.getAttribute('data-action');
          if (!isKeyAction(action)) return;
          event.preventDefault();
          event.stopPropagation();
          this.press(action);
        },
        { signal: this.listeners.signal },
      );
    }
    VideoController.resizeAll([this]);
    this.onControlsVisibilityChange?.();
  };

  private applyPosition(): void {
    this.wrapper.style.transform = `translate(${this.positionX}px, ${this.positionY}px)`;
  }

  private enforceSpeedIfNeeded(): void {
    const now = Date.now();
    if (now - this.lastEnforcementTime < ENFORCEMENT_DEBOUNCE_MS) return;
    if (sameSpeed(this.speed, this.targetSpeed)) return;
    this.lastEnforcementTime = now;
    try {
      safeMedia.setPlaybackRate(this.media, this.targetSpeed);
    } catch (error) {
      logger.debug('Speed enforcement failed (may be DRM-protected):', error);
    }
  }

  private handleRateChange = (event: Event): void => {
    const isTransient = this.suppressRateEnforcementCount > 0;
    if (isTransient) this.suppressRateEnforcementCount--;
    if (this.isEnforcingSpeed || isTransient) this.keepPagePlayerFromResettingRate(event);
    this.updateSpeedDisplay();
    if (isTransient) return;
    if (this.isEnforcingSpeed) {
      this.enforceSpeedIfNeeded();
      return;
    }
    const speed = this.speed;
    if (this.targetSpeed === speed) return;
    this.targetSpeed = speed;
    this.intendedSpeedListener?.(speed);
  };

  private keepPagePlayerFromResettingRate(rateChange: Event): void {
    rateChange.stopImmediatePropagation();
  }

  verifyAndRepairPosition(): void {
    if (this.destroyed || !this.media.isConnected) return;
    const parent = this.getParent();
    if (!parent) return;
    if (this.wrapper.parentNode !== parent) {
      this.insertController(parent);
      return;
    }
    if (!(parent instanceof ShadowRoot) && parent !== document.body && this.wrapper.offsetParent !== parent) {
      this.ensurePositioningContext(parent);
    }
  }

  private getParent(): HTMLElement | ShadowRoot | null {
    const fullscreen = document.fullscreenElement;
    if (fullscreen instanceof HTMLElement && fullscreen !== this.media && fullscreen.contains(this.media))
      return fullscreen;
    const container = this.media instanceof HTMLVideoElement ? this.siteHandler.findContainer(this.media) : null;
    if (container instanceof HTMLElement) return container;
    const root = this.media.parentNode;
    return root instanceof ShadowRoot ? root : this.media.parentElement;
  }

  private insertController(parent: HTMLElement | ShadowRoot | null, position?: string): void {
    if (!parent) return;
    if (parent instanceof ShadowRoot) this.releasePositioningContext();
    else this.ensurePositioningContext(parent, position);
    if (this.wrapper.parentNode !== parent) {
      if (parent instanceof ShadowRoot) this.media.before(this.wrapper);
      else if (parent === document.fullscreenElement) parent.append(this.wrapper);
      else parent.prepend(this.wrapper);
    }

    this.stopObservingSize();
    this.resizeObserver.observe(this.media);
    if (!(parent instanceof ShadowRoot)) this.resizeObserver.observe(parent);
  }

  private stopObservingSize(): void {
    this.resizeObserver.disconnect();
    if (VideoController.pendingResize.delete(this) && !VideoController.pendingResize.size) {
      clearTimeout(VideoController.resizeTimer);
      VideoController.resizeTimer = undefined;
    }
  }

  private scheduleResize(): void {
    VideoController.pendingResize.add(this);
    VideoController.resizeTimer ??= setTimeout(() => {
      VideoController.resizeTimer = undefined;
      VideoController.resizeAll(VideoController.pendingResize);
      VideoController.pendingResize.clear();
    }, RESIZE_INTERVAL_MS);
  }

  private static resizeAll(controllers: Iterable<VideoController>): void {
    const boxes: { controller: VideoController; box: PlayerBox }[] = [];
    for (const controller of controllers) {
      if (controller.drag || controller.destroyed) continue;
      const box = controller.measurePlayer();
      if (box) boxes.push({ controller, box });
    }
    for (const { controller, box } of boxes) controller.fitWidth(box);
    const placements = boxes.map(({ controller, box }) => ({ controller, bounds: controller.getClampedBounds(box) }));
    for (const { controller, bounds } of placements) controller.clampPosition(bounds);
  }

  private ensurePositioningContext(parent: HTMLElement, position = getComputedStyle(parent).position): void {
    if (this.positionedParent !== parent) {
      this.releasePositioningContext();
      const existing = positionedParents.get(parent);
      if (existing) {
        existing.count++;
        this.positionedParent = parent;
      }
    }
    if (position !== 'static') return;
    if (!this.positionedParent) {
      positionedParents.set(parent, {
        count: 1,
        value: parent.style.getPropertyValue('position'),
        priority: parent.style.getPropertyPriority('position'),
      });
      this.positionedParent = parent;
    }
    parent.style.position = 'relative';
  }

  private releasePositioningContext(): void {
    const parent = this.positionedParent;
    this.positionedParent = null;
    if (!parent) return;
    const lease = positionedParents.get(parent);
    if (!lease || --lease.count > 0) return;
    if (parent.style.position === 'relative' && parent.style.getPropertyPriority('position') === '') {
      if (lease.value) parent.style.setProperty('position', lease.value, lease.priority);
      else parent.style.removeProperty('position');
    }
    positionedParents.delete(parent);
  }

  private getPositionGeometry() {
    const offsetParent = this.wrapper.offsetParent;
    const parent = offsetParent instanceof HTMLElement ? offsetParent : this.wrapper.parentElement;
    if (!parent) return null;
    const rect = parent.getBoundingClientRect();
    const { offsetWidth, offsetHeight } = parent;
    const scaleX = offsetWidth && rect.width ? rect.width / offsetWidth : 1;
    const scaleY = offsetHeight && rect.height ? rect.height / offsetHeight : 1;
    return {
      parent,
      scaleX,
      scaleY,
      left: rect.left + (parent.clientLeft - parent.scrollLeft) * scaleX,
      top: rect.top + (parent.clientTop - parent.scrollTop) * scaleY,
    };
  }

  private measurePlayer(): PlayerBox | null {
    const geometry = this.getPositionGeometry();
    if (!geometry) return null;
    const { parent, scaleX, scaleY, left, top } = geometry;
    let minX = parent.scrollLeft;
    let minY = parent.scrollTop;
    let maxX = minX + (parent.clientWidth || parent.offsetWidth || window.innerWidth / scaleX);
    let maxY = minY + (parent.clientHeight || parent.offsetHeight || window.innerHeight / scaleY);

    const videoRect = this.media.getBoundingClientRect();
    if (videoRect.width > 0 && videoRect.height > 0) {
      minX = Math.max(minX, (videoRect.left - left) / scaleX);
      minY = Math.max(minY, (videoRect.top - top) / scaleY);
      maxX = Math.min(maxX, (videoRect.right - left) / scaleX);
      maxY = Math.min(maxY, (videoRect.bottom - top) / scaleY);
    }

    return { minX, minY, maxX, maxY, left, top, scaleX, scaleY };
  }

  private fitWidth({ minX, maxX }: PlayerBox): void {
    const width = Math.max(0, maxX - minX - BOUNDARY_PADDING * 2);
    this.view.controllerEl.style.setProperty('--hare-max-width', `${width}px`);
  }

  private getClampedBounds({ minX, minY, maxX, maxY, scaleX, scaleY }: PlayerBox): Bounds {
    const padding = BOUNDARY_PADDING;
    const controllerRect = this.view.controllerEl.getBoundingClientRect();
    return {
      minX: minX + padding,
      maxX: Math.max(minX + padding, maxX - controllerRect.width / scaleX - padding),
      minY: minY + padding,
      maxY: Math.max(minY + padding, maxY - controllerRect.height / scaleY - padding),
    };
  }

  private clampPosition(bounds: Bounds): void {
    const x = clamp(this.positionX, bounds.minX, bounds.maxX);
    const y = clamp(this.positionY, bounds.minY, bounds.maxY);
    if (x === this.positionX && y === this.positionY) return;
    this.positionX = x;
    this.positionY = y;
    this.applyPosition();
  }

  private handleDragStart = (event: PointerEvent): void => {
    if (event.button !== 0 || this.drag || !this.media.isConnected) return;
    const box = this.measurePlayer();
    if (!box) return;
    event.preventDefault();
    event.stopPropagation();
    this.view.speedDisplay.setPointerCapture(event.pointerId);
    const listeners = new AbortController();
    const { signal } = listeners;
    window.addEventListener('blur', this.handleDragEnd, { signal });
    this.view.speedDisplay.addEventListener('pointermove', this.handleDragMove, { signal });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.view.speedDisplay.addEventListener(type, this.handleDragEnd, { signal });
    }
    this.view.controllerEl.classList.add('dragging');
    this.fitWidth(box);
    this.drag = {
      listeners,
      pointerId: event.pointerId,
      offsetX: (event.clientX - box.left) / box.scaleX - this.positionX,
      offsetY: (event.clientY - box.top) / box.scaleY - this.positionY,
      bounds: this.getClampedBounds(box),
    };
  };

  private handleDragMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (event.pointerId !== drag?.pointerId) return;
    if (!this.media.isConnected) {
      this.handleDragEnd();
      return;
    }
    event.preventDefault();
    const geometry = this.getPositionGeometry();
    if (!geometry) return;
    this.positionX = clamp(
      (event.clientX - geometry.left) / geometry.scaleX - drag.offsetX,
      drag.bounds.minX,
      drag.bounds.maxX,
    );
    this.positionY = clamp(
      (event.clientY - geometry.top) / geometry.scaleY - drag.offsetY,
      drag.bounds.minY,
      drag.bounds.maxY,
    );
    this.applyPosition();
  };

  private handleDragEnd = (event?: Event): void => {
    if (!this.drag) return;
    const { pointerId, listeners } = this.drag;
    if (event instanceof PointerEvent && event.pointerId !== pointerId) return;
    this.drag = null;
    listeners.abort();
    this.view.controllerEl.classList.remove('dragging');
    if (this.view.speedDisplay.hasPointerCapture(pointerId)) this.view.speedDisplay.releasePointerCapture(pointerId);
    this.scheduleResize();
  };
}
