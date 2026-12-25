import { parseInlineTags } from './parse';

/**
 * Staged sends flushed as one user message (#130): the backend writes one
 * unpaired `<staged at="HH:MM">` marker before each send. The timeline draws
 * every send as its own bubble with the marker as a caption outside it.
 */

export interface StagedSection {
  /** Local `HH:MM` of the send; null for text standing before the first marker. */
  at: string | null;
  content: string;
}

/** The sends of a user message, in order; null when it carries no staged marker. */
export function splitStagedSections(content: string): StagedSection[] | null {
  const sections: StagedSection[] = [{ at: null, content: '' }];
  for (const segment of parseInlineTags(content)) {
    if (segment.type === 'tag' && segment.tag.kind === 'staged') {
      sections.push({ at: segment.tag.at, content: '' });
    } else {
      sections[sections.length - 1].content += segment.type === 'text' ? segment.text : segment.raw;
    }
  }
  if (sections.length === 1) return null;
  return sections
    .map(({ at, content: body }) => ({ at, content: body.replace(/^\n+|\n+$/g, '') }))
    .filter(({ at, content: body }) => at !== null || body.trim() !== '');
}

/** User text without staged markers, for copying and the minimap. */
export function withoutStagedMarkers(content: string): string {
  const sections = splitStagedSections(content);
  return sections === null ? content : sections.map((section) => section.content).join('\n\n');
}
