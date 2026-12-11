// The one owner of the wet values the race model keeps until the wet estimators exist (simulator switch Task A; R92;
// C43): per tyre type the loss per ms of wetness, per wet type its dry offset against medium, from forecast-field's
// config. Type-only stub of the test phase: the implement phase gives it its body.
import type { WetParams } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';

/** The wet term's values (R92): the slick's slope 1 (its zero point), the inter's and wet's slopes and offsets from config. */
export declare function wetParamsOf(view: { config: EngineView['config'] }): WetParams;
