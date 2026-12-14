/**
 * Optional nav badges: a page folder may contain `navBadge.ts` exporting `useNavBadge(): number | null`
 * (e.g. Inbox count). Collected here so the shell never needs editing.
 */
const modules = import.meta.glob<{ useNavBadge?: () => number | null }>('../pages/*/navBadge.ts', {
  eager: true,
});

const byPage = new Map<string, () => number | null>();
for (const [path, mod] of Object.entries(modules)) {
  const page = path.split('/').at(-2)!;
  if (mod.useNavBadge) byPage.set(page, mod.useNavBadge);
}

const none = () => null;
/** Stable per page (module-level), so calling it inside a map over fixed nav items is hook-safe. */
export const navBadgeHook = (page: string): (() => number | null) => byPage.get(page) ?? none;
