/** Form descriptions of the verified-profile sections (types: jobsearch/types.ts). Pure; unit-tested. */
export type FieldType = 'text' | 'textarea' | 'lines' | 'csv' | 'number' | 'date';
export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  placeholder?: string;
}

export const SECTION_FIELDS: Record<string, FieldDef[]> = {
  contact: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'headline', label: 'Headline', type: 'text', placeholder: 'Full-stack engineer' },
    { key: 'email', label: 'Email', type: 'text' },
    { key: 'phone', label: 'Phone', type: 'text' },
    { key: 'location', label: 'Location', type: 'text' },
  ],
  employment: [
    { key: 'employer', label: 'Employer', type: 'text', required: true },
    { key: 'title', label: 'Title', type: 'text', required: true },
    { key: 'startDate', label: 'Start (YYYY-MM)', type: 'date', required: true },
    { key: 'endDate', label: 'End (empty = now)', type: 'date' },
    { key: 'location', label: 'Location', type: 'text' },
    { key: 'summary', label: 'Summary', type: 'textarea' },
    { key: 'highlights', label: 'Highlights (one per line)', type: 'lines' },
  ],
  education: [
    { key: 'institution', label: 'Institution', type: 'text', required: true },
    { key: 'degree', label: 'Degree', type: 'text', required: true },
    { key: 'field', label: 'Field', type: 'text' },
    { key: 'startDate', label: 'Start', type: 'date' },
    { key: 'endDate', label: 'End', type: 'date' },
    { key: 'grade', label: 'Grade', type: 'text' },
  ],
  skills: [
    { key: 'name', label: 'Skill', type: 'text', required: true },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'years', label: 'Years', type: 'number' },
  ],
  projects: [
    { key: 'name', label: 'Project', type: 'text', required: true },
    { key: 'role', label: 'Role', type: 'text' },
    { key: 'url', label: 'URL', type: 'text' },
    { key: 'startDate', label: 'Start', type: 'date' },
    { key: 'endDate', label: 'End', type: 'date' },
    { key: 'summary', label: 'Summary', type: 'textarea' },
    { key: 'tech', label: 'Tech (comma separated)', type: 'csv' },
    { key: 'highlights', label: 'Highlights (one per line)', type: 'lines' },
  ],
  achievements: [
    { key: 'text', label: 'Achievement (exact numbers)', type: 'textarea', required: true },
    { key: 'context', label: 'Employment / project id', type: 'text' },
  ],
  links: [
    { key: 'label', label: 'Label', type: 'text', required: true },
    { key: 'url', label: 'URL', type: 'text', required: true },
  ],
};

export const SECTION_LABEL: Record<string, string> = {
  contact: 'Contact',
  employment: 'Employment',
  education: 'Education',
  skills: 'Skills',
  projects: 'Projects',
  achievements: 'Achievements',
  links: 'Links',
};

/** value → form string */
export function toFormValue(type: FieldType, v: unknown): string {
  if (v === null || v === undefined) return '';
  if (type === 'lines' && Array.isArray(v)) return v.join('\n');
  if (type === 'csv' && Array.isArray(v)) return v.join(', ');
  return String(v);
}

/** form strings → the command's item (empty optional fields become null; arrays default to []) */
export function fromForm(section: string, form: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of SECTION_FIELDS[section] ?? []) {
    const raw = (form[f.key] ?? '').trim();
    if (f.type === 'lines')
      out[f.key] = raw
        ? raw
            .split('\n')
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
    else if (f.type === 'csv')
      out[f.key] = raw
        ? raw
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
    else if (f.type === 'number') out[f.key] = raw === '' ? null : Number(raw);
    // an empty required field stays '' so the command names it in its validation message
    else out[f.key] = raw === '' ? (f.required ? '' : null) : raw;
  }
  return out;
}

/** one-line label of a list item */
export function itemTitle(section: string, o: Record<string, unknown>): { title: string; sub: string } {
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
  switch (section) {
    case 'employment':
      return {
        title: `${s('title')} · ${s('employer')}`,
        sub: `${s('startDate')} – ${s('endDate') || 'now'}`,
      };
    case 'education':
      return {
        title: `${s('degree')} · ${s('institution')}`,
        sub: [s('field'), s('endDate')].filter(Boolean).join(' · '),
      };
    case 'skills':
      return {
        title: s('name'),
        sub: [s('category'), o.years != null ? `${String(o.years)} y` : ''].filter(Boolean).join(' · '),
      };
    case 'projects':
      return {
        title: s('name'),
        sub: [s('role'), Array.isArray(o.tech) ? (o.tech as string[]).join(', ') : '']
          .filter(Boolean)
          .join(' · '),
      };
    case 'achievements':
      return { title: s('text'), sub: s('context') };
    case 'links':
      return { title: s('label'), sub: s('url') };
    default:
      return { title: String(o.id ?? ''), sub: '' };
  }
}
