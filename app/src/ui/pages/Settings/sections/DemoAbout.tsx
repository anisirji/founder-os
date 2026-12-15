import { ExternalLink } from 'lucide-react';
import type { SectionMeta } from '../../../lib/collect';
import { DEMO_README_URL, DEMO_RELEASES_URL, DEMO_REPO_URL } from '../../../demo/flags';
import { resetDemo } from '../../../demo/storage';
import { Button } from '../../../components/ui/button';
import { SettingRow } from '../SettingRow';

/** Live demo only (src/ui/demo): what this page is, where the data lives, and where to get the real app. */
export const section: SectionMeta = {
  id: 'demo',
  title: 'About this demo',
  order: 10,
  demoOnly: true,
  group: 'demo',
};

const LINKS = [
  { href: DEMO_REPO_URL, label: 'Source on GitHub' },
  { href: DEMO_README_URL, label: 'README and setup guide' },
  { href: DEMO_RELEASES_URL, label: 'Download the desktop app' },
];

export default function DemoAboutSection() {
  return (
    <div className="flex flex-col gap-4" data-testid="settings-demo-about">
      <p className="max-w-prose text-sm text-muted-foreground">
        This is a live demo of Founder OS with fictional data for “Alex”. The real app runs right here in your
        browser: the same commands, undo, timers and reports, on a SQLite database that is saved in this
        browser only. Nothing is sent anywhere. The AI assistant is scripted for the suggested prompts;
        connect your own key in the desktop app to ask anything.
      </p>
      <SettingRow label="Data" hint="Stored in this browser’s local storage. A new day starts a fresh demo.">
        <Button
          variant="outline"
          size="sm"
          className="h-10 @lg:h-8"
          onClick={() => resetDemo()}
          data-testid="settings-demo-reset"
        >
          Reset demo
        </Button>
      </SettingRow>
      <SettingRow
        label="Not in the demo"
        hint="API keys, Google Calendar, MCP and remote access, backups, import / export, hotkeys and voice capture need the desktop app."
        control="inline"
      >
        <span className="text-xs text-muted-foreground">Desktop only</span>
      </SettingRow>
      <ul className="flex flex-col text-sm @lg:gap-1.5">
        {LINKS.map((l) => (
          <li key={l.href}>
            <a
              href={l.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center gap-1 text-primary hover:underline @lg:min-h-0"
            >
              {l.label} <ExternalLink className="size-3" aria-hidden />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
