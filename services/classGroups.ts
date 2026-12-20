import { Class } from '../types';

export type ClassTierFilter = 'ALL' | 'JUNIOR' | 'SENIOR';

export interface ClassGroup {
  key: string;
  label: string;
  tier: 'JUNIOR' | 'SENIOR' | 'OTHER';
  order: number;
  classes: Class[];
}

export function getClassGroupMeta(cls: Class): {
  key: string;
  label: string;
  tier: 'JUNIOR' | 'SENIOR' | 'OTHER';
  order: number;
} {
  const name = (cls.name || cls.id || '').trim().toUpperCase().replace(/\s+/g, '');
  const isJuniorMeta = cls.level === 'JUNIOR' || cls.category === 'JSS' || cls.category === 'JUNIOR';
  const isSeniorMeta = cls.level === 'SENIOR' || cls.category === 'SSS_SCIENCE' || cls.category === 'SSS_BC' || cls.category === 'SENIOR';

  if (/^JSS?1/.test(name)) return { key: 'JSS1', label: 'JSS 1', tier: 'JUNIOR', order: 1 };
  if (/^JSS?2/.test(name)) return { key: 'JSS2', label: 'JSS 2', tier: 'JUNIOR', order: 2 };
  if (/^JSS?3/.test(name)) return { key: 'JSS3', label: 'JSS 3', tier: 'JUNIOR', order: 3 };
  if (/^SSS?1/.test(name)) return { key: 'SSS1', label: 'SSS 1', tier: 'SENIOR', order: 4 };
  if (/^SSS?2/.test(name)) return { key: 'SSS2', label: 'SSS 2', tier: 'SENIOR', order: 5 };
  if (/^SSS?3/.test(name)) return { key: 'SSS3', label: 'SSS 3', tier: 'SENIOR', order: 6 };

  if (isJuniorMeta) return { key: 'JSS_OTHER', label: 'Junior Classes', tier: 'JUNIOR', order: 3.5 };
  if (isSeniorMeta) return { key: 'SSS_OTHER', label: 'Senior Classes', tier: 'SENIOR', order: 6.5 };
  return { key: 'OTHER', label: 'Other Classes', tier: 'OTHER', order: 99 };
}

export function groupClassesByYear(classes: Class[]): ClassGroup[] {
  const map = new Map<string, ClassGroup>();

  for (const cls of classes) {
    const meta = getClassGroupMeta(cls);
    const existing = map.get(meta.key);
    if (existing) {
      existing.classes.push(cls);
    } else {
      map.set(meta.key, {
        ...meta,
        classes: [cls],
      });
    }
  }

  return Array.from(map.values())
    .sort((a, b) => a.order - b.order)
    .map((group) => ({
      ...group,
      classes: [...group.classes].sort((a, b) =>
        (a.name || a.id).localeCompare(b.name || b.id, undefined, {
          numeric: true,
          sensitivity: 'base',
        })
      ),
    }));
}
