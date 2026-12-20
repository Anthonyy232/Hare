import { ACTIONS, type KeyAction } from '../keybinds/key-actions';

export const CONTROLLER_TAG = 'hare-controller';

const BUTTONS: ReadonlyArray<[action: KeyAction, icon: string]> = [
  ['rewind', 'M11 17 6 12 11 7M18 17 13 12 18 7'],
  ['slower', 'M5 12H19'],
  ['faster', 'M12 5V19M5 12H19'],
  ['advance', 'M13 17 18 12 13 7M6 17 11 12 6 7'],
  ['display', 'M18 6 6 18M6 6 18 18'],
];

function createIcon(data: string): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', data);
  svg.append(path);
  return svg;
}

export function createControllerView() {
  const controllerEl = document.createElement('div');
  controllerEl.className = 'hare-controller';
  const speedDisplay = document.createElement('span');
  speedDisplay.className = 'hare-speed';
  speedDisplay.setAttribute('role', 'status');
  speedDisplay.setAttribute('aria-live', 'polite');
  speedDisplay.setAttribute('aria-label', 'Current playback speed');
  speedDisplay.tabIndex = 0;
  controllerEl.append(speedDisplay);
  return { controllerEl, speedDisplay };
}

export function appendControls(controllerEl: HTMLElement) {
  const controls = document.createElement('span');
  controls.className = 'hare-controls';
  for (const [action, icon] of BUTTONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hare-btn';
    button.setAttribute('data-action', action);
    button.setAttribute('aria-label', action === 'display' ? 'Hide controller' : ACTIONS[action].label);
    button.append(createIcon(icon));
    controls.append(button);
  }
  controllerEl.append(controls);
  return controls;
}

export function applyAppearance(controllerEl: HTMLElement, opacity: number, buttonSize: number): void {
  controllerEl.style.setProperty('--hare-opacity', String(opacity));
  controllerEl.style.setProperty('--hare-font-size', `${buttonSize}px`);
}
