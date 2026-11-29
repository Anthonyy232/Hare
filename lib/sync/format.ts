export function formatStep(step: number): string {
  return `${Math.round(step * 1000)} ms`;
}

export function offsetLabel(offset: number): { magnitude: string; direction: string } {
  const absMs = Math.round(Math.abs(offset) * 1000);
  if (absMs === 0) return { magnitude: 'in sync', direction: '' };
  const magnitude = absMs < 1000 ? `${absMs} ms` : `${(absMs / 1000).toFixed(3)} s`;
  return { magnitude, direction: offset > 0 ? 'ahead' : 'behind' };
}
