import { pick } from '../pick.ts';
import { unknown } from '../../util/hot-domain.ts';
import type { Frame } from '../../frame/frame.ts';
import type { LiveState } from '../../state/live-state.ts';
import { knownUnlessRestricted } from './restricted.ts';
import { maskForRealism } from './realism.ts';
import { aiControlled, visibilityIn } from './identity.ts';
import type { StateUpdate } from './types.ts';

// Code tables from the struct comments of Car Status.
const FUEL_MIX = ['lean', 'standard', 'rich', 'max'] as const;
const ERS_DEPLOY_MODE = ['none', 'medium', 'hotlap', 'overtake'] as const;

/**
 * Whether the session is networked (Session `networkGame`, a value): this frame's Session packet, else the live
 * state's, which the session module wrote from earlier packets (read from the input, so in any module order, C11).
 */
const networked = (frame: Frame, live: LiveState): boolean =>
  frame.session ? frame.session.networkGame === 1 : live.session.networkGame;

/**
 * Fuel, ERS and power unit output from Car Status (kg, J, W as sent). Restricted for a human who withholds their
 * telemetry. In a networked session an AI-driven car's fuel is `unknown('notReceived')` (user decision 2026-12-01): the
 * game's Car Status fuel of an AI car there is not its tank. The whole fuel object, mix included (it is one `Known`).
 * AI-driven = the `aiControlled` signal step 1 wrote this frame (C8, C13), so a driver change is followed frame by frame.
 */
export const energyUpdate: StateUpdate = { id: 'energy', apply: (frame, live, signals, out) => {
  const { status } = frame;
  if (!status) return maskForRealism(live, 'energy');
  const at = frame.sessionTime;
  const online = networked(frame, live);
  for (const car of live.cars) {
    const s = status.carStatusData[car.id];
    if (!s) continue;
    car.updatedAt.status = at;
    const visibility = visibilityIn(frame, car, signals);
    car.energy = {
      fuel: online && aiControlled(signals, car)
        ? unknown('notReceived')
        : knownUnlessRestricted(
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
