// The one owner of the wet values the race model keeps until the wet estimators exist (simulator switch Task A; R92;
// C43): per tyre type the loss per ms of wetness, per wet type its dry offset against medium, from forecast-field's
// config (C47). `wet-pace.*` is never read: this holds its place.
import type { WetParams } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { FORECAST_FIELD_CONFIG } from './config.ts';

/** The wet term's values (R92): the slick's slope 1 (its zero point), the inter's and wet's slopes and offsets from config. */
export function wetParamsOf(view: { config: EngineView['config'] }): WetParams {
  const c = FORECAST_FIELD_CONFIG.read(view);
  return {
    slopePerMs: { slick: 1, inter: c.interMsPerWetnessMs, wet: c.wetMsPerWetnessMs },
    offsetMs: { inter: c.interOffsetMs, wet: c.wetOffsetMs },
  };
}
