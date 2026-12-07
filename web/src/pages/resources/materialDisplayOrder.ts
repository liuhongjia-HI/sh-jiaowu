type NumberedFile = { fileName?: string };
type LessonNumber = { family: 'dotted' | 'lesson'; parts: number[] };

// Only accept numbers at the beginning or after the established upload prefix.
export function parseMaterialLessonNumber(name: string): LessonNumber | null {
  let text = name.replace(/\.[a-z][a-z0-9]{1,9}$/i, '').trim();
  text = text.replace(/^\[(?:HW|HD|Blank|Exam|Special|MAP Quiz)\][\s_-]*/i, '');
  text = text.replace(/^(?:HW|HD|Blank|Exam|Special)[\s_-]+/i, '');
  const coursePrefix = text.match(/^(?:20\d{2}-20\d{2}[_\s]+)?G\d+S\d+Q\d+[_\s]+/i);
  if (coursePrefix) {
    text = text.slice(coursePrefix[0].length)
      .replace(/^(?:Eng|His|Geo|Sci|Math|Phy|Chem|Bio)[_\s]+/i, '')
      .replace(/^[SH](?:&[SH])?\+?[_\s]+/i, '');
  }
  // An explicit unit heading can precede the lesson number. Require the same unit.
  const unitLesson = text.match(/^Unit\s*(\d+)\s+[^_]+_(\d+)(?=\.\d)/i);
  if (unitLesson && Number(unitLesson[1]) === Number(unitLesson[2])) {
    text = text.slice(unitLesson[0].length - unitLesson[2].length);
  }
  const topicLesson = text.match(/^Topic\s*(\d+)[_\s]+Lesson\s*(\d+)(?=$|[\s_-])/i);
  if (topicLesson) return { family: 'dotted', parts: [Number(topicLesson[1]), Number(topicLesson[2])] };
  const dotted = text.match(/^(?:(?:Topic|Lesson)\s*)?(\d+(?:\.\d+)+)(?=$|[\s_-])/i);
  if (dotted) return { family: 'dotted', parts: dotted[1].split('.').map(Number) };
  const lesson = text.match(/^L(\d+)(?=$|[\s_-])/i);
  if (lesson) return { family: 'lesson', parts: [Number(lesson[1])] };
  return null;
}

export function orderMaterialsByLessonNumber<T extends NumberedFile>(items: T[]): T[] {
  const result = [...items];
  const entries = items.flatMap((item, index) => {
    const number = parseMaterialLessonNumber(item.fileName || '');
    return number ? [{ item, index, number }] : [];
  });
  for (const family of ['dotted', 'lesson'] as const) {
    const numbered = entries.filter((entry) => entry.number.family === family);
    const sorted = [...numbered].sort((a, b) => {
      const left = a.number.parts;
      const right = b.number.parts;
      for (let i = 0; i < Math.max(left.length, right.length); i++) {
        if (i >= left.length) return -1;
        if (i >= right.length) return 1;
        if (left[i] !== right[i]) return left[i] - right[i];
      }
      return a.index - b.index;
    });
    numbered.forEach((entry, index) => { result[entry.index] = sorted[index].item; });
  }
  return result;
}

const filenameCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const defaultTagOrder = new Map([['HD', 0], ['BLANK', 1], ['HW', 2]]);

export function orderMaterialsByFilename<T extends { fileName?: string; title?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => filenameCollator.compare(a.fileName || a.title || '', b.fileName || b.title || ''));
}

export function orderMaterialsByDefault<T extends { tagCode?: string; fileName?: string; title?: string }>(items: T[]): T[] {
  const tagRank = (item: T) => defaultTagOrder.get(item.tagCode?.trim().toUpperCase() ?? '') ?? defaultTagOrder.size;
  return orderMaterialsByFilename(items).sort((a, b) => tagRank(a) - tagRank(b));
}
