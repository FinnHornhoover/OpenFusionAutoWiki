import { buildFamilyForBuild, type BuildFamily } from './buildFamily';

interface CharacterCreationDefaults {
  clothes: readonly [number, number, number];
  weapon: number | null;
  equippedNano: number | null;
  completedMissions: readonly number[];
}

// CreationItemTable row 2 for pre-Academy/Retrobution; row 3 for Academy
// training armor. Academy row 2 contains naked placeholders.
const defaults: Record<BuildFamily, CharacterCreationDefaults> = {
  'non-academy-beta': { clothes: [67, 47, 34], weapon: 328, equippedNano: 1, completedMissions: [1, 2] },
  'academy-beta': { clothes: [502, 484, 491], weapon: null, equippedNano: null, completedMissions: [] },
  retrobution: { clothes: [67, 47, 34], weapon: 328, equippedNano: 1, completedMissions: [1, 2] }
};

export function characterCreationDefaults(build: string): CharacterCreationDefaults {
  return defaults[buildFamilyForBuild(build)];
}

export function characterCreationEquipment(build: string): { slot: number; id: number; type: number }[] {
  const { clothes, weapon } = characterCreationDefaults(build);
  return [
    ...(weapon === null ? [] : [{ slot: 0, id: weapon, type: 0 }]),
    ...clothes.map((id, index) => ({ slot: index + 1, id, type: index + 1 }))
  ];
}
