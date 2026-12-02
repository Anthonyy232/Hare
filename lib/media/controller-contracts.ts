import type { KeyAction } from '../keybinds/key-actions';

export interface ActionTarget {
  perform(action: KeyAction, value: number): void;
}

export interface HitmapButton {
  controllerId: string;
  action: KeyAction;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PointerTarget extends ActionTarget {
  readonly id: string;
  press(action: KeyAction): void;
  getButtonHitmap(): HitmapButton[];
}
