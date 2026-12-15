# CITY DRIVE 1.2.2 — Audio Revision 2

## Changes
- Removed the repeated short engine-acceleration sound. Engine pitch and loudness now respond smoothly to throttle and vehicle speed using the existing idle-engine recording as a continuous bed.
- Delayed the idle loop until the engine-start sound finishes to avoid two engine clips fighting each other.
- Replaced the short police-siren sample loop with a generated, softly alternating two-tone siren that fades in and out during pursuit. The audio context is initialized from the Start interaction for browser compatibility.
- Reduced city ambience, tire squeal, horn, gear and UI effect levels; added longer cooldowns to tire and collision sounds.
- Kept the 3D game logic, vehicle physics, police chase logic, and existing asset paths intact.

## Validation
- JavaScript syntax checked for audio manager, game, and bootstrap.
- All referenced audio files exist.
- ZIP archive integrity checked.
- Actual speaker/browser listening test is still required; sound balance can vary by device.
