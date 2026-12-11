// Type-only stub (simulator switch Task F2, test phase): the whole stop against the green laps moves here from
// `pit-loss/whole-stop.ts` (Task F ruling Q1 b: `stop-cost` owns a stop's cost; C43). The implement phase replaces
// these declarations with the moved module.
import type { CarId, Known, Ms, NoiseCompound, StopValues } from '@pitwall/domain';
import type { DeepReadonly, Dependency, EngineView } from '@pitwall/engine/readers';
import type { SetValues } from '../lap-model/from-profiles.ts';
import type { LapValues } from '../shared/lap-formula/index.ts';

export declare function wholeStopMs(stop: DeepReadonly<StopValues>, lap: Pick<LapValues, 'baseMs'>, newSet: SetValues, stretchEndFraction: number): Ms;
export declare const noiseCompound: (c: string) => NoiseCompound | undefined;
export declare const stretchEndReads: Dependency[];
export declare const wholeStopReads: Dependency[];
export declare function stretchEndFractionOf(view: DeepReadonly<EngineView>): Known<number>;
export declare function wholeStopsOf(view: DeepReadonly<EngineView>): (car: CarId, compound: NoiseCompound, stretchEndFraction: Known<number>) => Known<Ms>;
