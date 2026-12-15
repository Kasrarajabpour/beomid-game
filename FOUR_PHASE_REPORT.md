# CITY DRIVE 1.2.2 — Repair Shop Patch Report

## Scope
Based on the user's requested 1.2.2 Police Escape / HP build. Only city repair locations, the repair interaction, the repair allowance display, minimap markers and the normal reset key's free-heal bypass were changed.

## Implemented
1. Three existing commercial building slots are converted to visually distinct 3D AUTO REPAIR shops with two service bays, sign, canopy, lights and a drive-through apron.
2. Each shop can be used by stopping near the green R marker and pressing E, or using the on-screen action button.
3. All shops share three full HP repairs per run. A repair restores 100 HP and clears handling disruption.
4. Green R markers appear on the minimap.
5. The R key returns the car to spawn without restoring HP, so it cannot bypass the limited repair allowance. Restart after a defeat still restores full HP.

## Source accuracy
The project contains generic Kenney commercial/suburban building models, not named hospital models or hospital IDs. The patch therefore replaces three existing commercial building slots with repair-shop buildings rather than claiming to edit a dedicated hospital model.

## Protected systems
Police chase, wanted levels, speed tuning, NPC logic, race routes, race checkpoints and day/night logic were not edited in this patch.

## Validation
Run `node --input-type=module --check < game.js` for module syntax validation. ZIP integrity and the GitHub file count were also checked. Real WebGL rendering and in-browser interaction still require testing on the target browser/device.


## Audio integration extension
The later four-phase sound integration is documented in `AUDIO_INTEGRATION_FOUR_PHASES.md`. It adds event-driven OGG audio to the Three.js 3D game without changing vehicle physics or police logic. The separate 2D Lite game mode has been removed from this delivery.
