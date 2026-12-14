/** Helpers for reading the *current* plan out of versioned plan_blocks rows. */
import type { PlanBlock } from './types';
import { isActive } from './time';

/** A block is part of the current plan when it is not soft-deleted and not superseded. */
export function isCurrentBlock(b: PlanBlock): boolean {
  return isActive(b) && b.superseded_by == null;
}

export function currentBlocks(blocks: readonly PlanBlock[]): PlanBlock[] {
  return blocks.filter(isCurrentBlock);
}

/** Work blocks = current blocks of kind fixed / flexible / meeting (breaks are not work). */
export function isWorkBlock(b: PlanBlock): boolean {
  return isCurrentBlock(b) && b.kind !== 'break';
}

/** Blocks during which check-ins are suppressed (SPEC §5.2): meeting, break, or protected. */
export function suppressionReason(b: PlanBlock): 'meeting' | 'break' | 'protected' | null {
  if (!isCurrentBlock(b)) return null;
  if (b.kind === 'meeting') return 'meeting';
  if (b.kind === 'break') return 'break';
  if (b.protected) return 'protected';
  return null;
}
