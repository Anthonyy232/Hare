import { ACTIONS, isShortcutKey, type KeyBinding } from '../keybinds/key-actions';
import type { ActionTarget } from './controller-contracts';
import { getShadowRoot } from './detector';
import { dispatchAction } from './frame-actions';

function isInputElement(element: Element): boolean {
  return (
    (element as HTMLElement).isContentEditable ||
    element.matches(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"]',
    )
  );
}

export function listenForShortcuts(getControllers: () => ActionTarget[], getBindings: () => KeyBinding[]): () => void {
  const handleKeyDown = (event: KeyboardEvent): void => {
    if (!isShortcutKey(event) || document.designMode === 'on') return;

    const binding = getBindings().find(binding => binding.key === event.code);
    if (!binding) return;
    if (event.repeat && !ACTIONS[binding.action].repeat) return;
    const path = event.composedPath();
    if (path.some(target => target instanceof Element && isInputElement(target))) return;
    let focused = path[0];
    while (focused instanceof Element) {
      const inner = getShadowRoot(focused)?.activeElement;
      if (!inner) break;
      if (isInputElement(inner)) return;
      focused = inner;
    }
    if (!dispatchAction(getControllers(), binding.action, binding.value)) return;

    if (binding.force) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  window.addEventListener('keydown', handleKeyDown, { capture: true });
  return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
}
