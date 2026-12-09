import { clamp } from './math';

export const SPEED = {
  MIN: 0.07,
  MAX: 16,
  DEFAULT: 1,
  STEP: 0.1,
} as const;

export function clampRate(rate: number): number {
  return clamp(rate, SPEED.MIN, SPEED.MAX);
}

export function clampSpeed(speed: number): number {
  return Math.round(clampRate(speed) * 100) / 100;
}

export function formatSpeed(speed: number): string {
  return `${speed.toFixed(2)}×`;
}

export function sameSpeed(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005;
}
