import type { EstimateSource } from '@pitwall/domain';
import { profileValueMark, profileValueWord, sourceHover, sourceMark, sourceWord } from '../text.ts';

/**
 * The source badge's hover in words (spec 4.4), the kit's one switch on the source kind: `SourceBadge` shows it, and a
 * display that names the source in words gives its cell the same hover. The unit decided the kind (C43).
 */
export function sourceTitle(source: EstimateSource): string {
  switch (source.kind) {
    case 'session':
      return sourceHover.session(source.parts);
    case 'calibration':
      return sourceHover.calibration(source.setName, source.sources, source.parts);
    case 'profile':
      return 'person' in source ? sourceHover.profile(source.person, source.laps, source.parts) : sourceHover.profileValue(source.value, source.parts);
    case 'default':
      return sourceHover.default(source.note);
  }
}

/** The source's mark after a value: a profile value's by its resolution, every other kind's by its kind (kit's one lookup, Task U Q1 b). */
export function sourceMarkOf(source: EstimateSource): string {
  return source.kind === 'profile' && !('person' in source) ? profileValueMark[source.value] : sourceMark[source.kind];
}

/** The source in words (a SOURCE column): a profile value's by its resolution, every other kind's by its kind. */
export function sourceWordOf(source: EstimateSource): string {
  return source.kind === 'profile' && !('person' in source) ? profileValueWord[source.value] : sourceWord[source.kind];
}
