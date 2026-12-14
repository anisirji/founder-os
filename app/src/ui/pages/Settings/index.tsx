import { collectSections } from '../../lib/collect';
import { PageFrame } from '../../components/PagePlaceholder';

/**
 * Settings: ONE scrolling page made of ./sections/*.tsx files (auto-collected, sorted by `section.order`).
 * Add a section by adding a file — never edit this page.
 */
const sections = collectSections(import.meta.glob('./sections/*.tsx', { eager: true }));

export default function SettingsPage() {
  return (
    <PageFrame title="Settings">
      <div className="flex flex-col gap-10">
        {sections.map(({ id, title, Component }) => (
          <section
            key={id}
            id={`settings-${id}`}
            aria-labelledby={`settings-${id}-title`}
            className="flex flex-col gap-4"
          >
            <h2
              id={`settings-${id}-title`}
              className="text-sm font-semibold uppercase tracking-wide text-muted-foreground"
            >
              {title}
            </h2>
            <Component />
          </section>
        ))}
      </div>
    </PageFrame>
  );
}
