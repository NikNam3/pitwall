// The domain helpers the engine calls per car, corner or segment on every frame, bound once. The domain index
// re-exports them with `export *`; under the test runner's module loader (vite) every read of such a re-export is a
// generic keyed lookup, which the per-frame loops would pay a few hundred times a frame. Reading them through this
// module costs that once. The same functions and values as `@pitwall/domain`'s.
import { OUT_OF_RACE_STATUSES as DOMAIN_OUT_OF_RACE_STATUSES } from '@pitwall/domain/car';
import { actualCompoundFromCode as domainActualCompoundFromCode, visualCompoundFromCode as domainVisualCompoundFromCode } from '@pitwall/domain/compounds';
import { known as domainKnown, unknown as domainUnknown } from '@pitwall/domain/known';

export const known = domainKnown;
export const unknown = domainUnknown;
export const actualCompoundFromCode = domainActualCompoundFromCode;
export const visualCompoundFromCode = domainVisualCompoundFromCode;
export const OUT_OF_RACE_STATUSES = DOMAIN_OUT_OF_RACE_STATUSES;
