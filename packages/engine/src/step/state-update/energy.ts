import { pick } from '../pick.ts';
import { knownUnlessRestricted } from './restricted.ts';
import { maskForRealism } from './realism.ts';
import { visibilityIn } from './identity.ts';
import type { StateUpdate } from './types.ts';

// Code tables from the struct comments of Car Status.
const FUEL_MIX = ['lean', 'standard', 'rich', 'max'] as const;
const ERS_DEPLOY_MODE = ['none', 'medium', 'hotlap', 'overtake'] as const;

/**
 * Fuel, ERS and power unit output from Car Status (kg, J, W as sent), every car's as received, online or offline.
 * Restricted for a human who withholds their telemetry. Whether a networked AI car's lap fuel is its tank is the laps
 * recorder's judgement, per lap (AIFUEL round 2, user decision 2026-12-02).
 */
export const energyUpdate: StateUpdate = { id: 'energy', apply: (frame, live, signals, out) => {
  const { status } = frame;
  if (!status) return maskForRealism(live, 'energy');
  const at = frame.sessionTime;
  for (const car of live.cars) {
    const s = status.carStatusData[car.id];
    if (!s) continue;
    car.updatedAt.status = at;
    const visibility = visibilityIn(frame, car, signals);
    car.energy = {
      fuel: knownUnlessRestricted(
        visibility,
        { kg: s.fuelInTank, capacityKg: s.fuelCapacity, remainingLaps: s.fuelRemainingLaps, mix: pick(FUEL_MIX, s.fuelMix) },
        at,
      ),
      ers: knownUnlessRestricted(
        visibility,
        {
          storeJ: s.ersStoreEnergy,
          mode: pick(ERS_DEPLOY_MODE, s.ersDeployMode),
          harvestedMgukJ: s.ersHarvestedThisLapMguk,
          harvestedMguhJ: s.ersHarvestedThisLapMguh,
          deployedJ: s.ersDeployedThisLap,
        },
        at,
      ),
      power: knownUnlessRestricted(visibility, { iceW: s.enginePowerIce, mgukW: s.enginePowerMguk }, at),
    };
  }
  out.changed.add('energy');
  maskForRealism(live, 'energy');
} };
