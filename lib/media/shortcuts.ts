import { ACTIONS, isShortcutKey, type KeyAction, type KeyBinding } from '../keybinds/key-actions';
import { getShadowRoot } from './detector';

function isInputElement(element: Element): boolean {
  return (
    (element as HTMLElement).isContentEditable ||
    element.matches(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"]',
    )
  );
}

export function listenForShortcuts(
  dispatch: (action: KeyAction, value: number) => boolean,
  getBindings: () => KeyBinding[],
): () => void {
  const held = new Set<string>();
  const handleKeyDown = (event: KeyboardEvent): void => {
    if (!event.repeat) held.delete(event.code);
    if (!isShortcutKey(event) || document.designMode === 'on') return;

    const binding = getBindings().find(binding => binding.key === event.code);
    if (!binding) return;
    const path = event.composedPath();
    if (path.some(target => target instanceof Element && isInputElement(target))) return;
    let focused = path[0];
    while (focused instanceof Element) {
      const inner = getShadowRoot(focused)?.activeElement;
      if (!inner) break;
      if (isInputElement(inner)) return;
      focused = inner;
    }
    const repeatable = ACTIONS[binding.action].repeat;
    if (event.repeat && !repeatable) {
      if (!held.has(event.code)) return;
    } else {
      if (!dispatch(binding.action, binding.value)) return;
      if (binding.force && !repeatable) held.add(event.code);
    }
    if (!binding.force) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  window.addEventListener('keydown', handleKeyDown, options);
  window.addEventListener('keyup', event => held.delete(event.code), options);
  window.addEventListener('blur', () => held.clear(), { signal: listeners.signal });
  return () => listeners.abort();
}
