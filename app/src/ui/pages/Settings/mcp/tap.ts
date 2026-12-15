/**
 * Phone sizes for the Remote & MCP controls: 40px tap targets below `sm`, the compact desktop sizes from `sm` up.
 * Merged over the kit classes with `cn` (tailwind-merge), so the phone height wins only on phones.
 */
export const TAP = {
  /** `size="sm"` buttons (h-8 on desktop) */
  sm: 'h-10 sm:h-8',
  /** `size="xs"` buttons (h-6 on desktop) */
  xs: 'h-10 px-3 sm:h-6 sm:px-2',
  /** native selects */
  select: 'h-10 sm:h-8',
  /** text inputs (h-9 on desktop) */
  input: 'h-10 sm:h-9',
  /** checkbox labels: a full-height row to tap on phones */
  check: 'flex min-h-10 items-center gap-1.5 sm:min-h-0 sm:gap-1',
  /** small switches: an invisible larger hit area on phones */
  switch: 'relative max-sm:after:absolute max-sm:after:-inset-2.5',
} as const;
