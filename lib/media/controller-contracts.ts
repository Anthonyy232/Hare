import type { KeyAction } from '../keybinds/key-actions';

export interface HitmapButton {
  controllerId: string;
  action: KeyAction;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PointerTarget {
  readonly id: string;
  readonly canSeek: boolean;
  perform(action: KeyAction, value: number): void;
  press(action: KeyAction): void;
  getButtonHitmap(): HitmapButton[];
}
