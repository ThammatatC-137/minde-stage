# Audio credits

All 21 files were generated locally; no third-party recordings are used, so no attribution or licence terms apply.
Synthesized with ffmpeg (lavfi aevalsrc/anoisesrc/sine + filters), loudness-normalised with loudnorm, encoded as 160 kbps MP3 at 44.1 kHz.
Loops (amb_*, wind, sfx_scorpions, sfx_rumble) were crossfaded at the loop point; periodic ones (amb_hum, amb_ore, sfx_heartbeat, sfx_dig) are built with exact whole-cycle lengths.

| file | source type | title / author / URL | licence |
|---|---|---|---|
| amb_city | synthesized with ffmpeg | n/a | n/a (original) |
| wind | synthesized with ffmpeg | n/a | n/a (original) |
| sfx_signal | synthesized with ffmpeg | n/a | n/a (original) |
| vo_announcement | **not shipped** — voice team records it (TTS placeholder moved to `audio-placeholders/`, not served) | Microsoft David Desktop (en-US), English line, processed with ffmpeg | n/a (generated speech) |
| amb_hum | synthesized with ffmpeg | n/a | n/a (original) |
| amb_mine | synthesized with ffmpeg | n/a | n/a (original) |
| sfx_scan | synthesized with ffmpeg | n/a | n/a (original) |
| vo_capital_info | **not shipped** — voice team records it (TTS placeholder moved to `audio-placeholders/`, not served) | Microsoft Zira Desktop (en-US), English line, processed with ffmpeg | n/a (generated speech) |
| sfx_scorpions | synthesized with ffmpeg | n/a | n/a (original) |
| sfx_snake | synthesized with ffmpeg | n/a | n/a (original) |
| sfx_bite | synthesized with ffmpeg | n/a | n/a (original) |
| amb_ore | synthesized with ffmpeg | n/a | n/a (original) |
| sfx_miracle | synthesized with ffmpeg | n/a | n/a (original) |
| amb_tension | synthesized with ffmpeg | n/a | n/a (original) |
| sfx_heartbeat | synthesized with ffmpeg | n/a | n/a (original) |
| sfx_dig | synthesized with ffmpeg | n/a | n/a (original) |
| sfx_rumble | synthesized with ffmpeg | n/a | n/a (original) |
| sfx_fight | synthesized with ffmpeg | n/a | n/a (original) |
| sfx_collapse | synthesized with ffmpeg | n/a | n/a (original) |
| amb_dust | synthesized with ffmpeg | n/a | n/a (original) |
| music_ending | synthesized with ffmpeg | n/a | n/a (original) |

Replace any of these with real CC0 / CC-BY recordings (opengameart.org, Wikimedia Commons, archive.org) and record the credit here.

## Update: sfx_collapse
Layered with real recording "Cave In" by StarNinjas (CC0), https://opengameart.org/content/cave-in, mixed over the synthesized rumble. Original synthesized-only version replaced.

## Update: real recordings (OpenGameArt.org), second pass
All files re-processed with ffmpeg (mp3 160 kbps / 44.1 kHz, loudnorm). "Layered" = real recording mixed with the earlier synthesized file; "real" = real recording(s) only. Loops were made seamless with a crossfade.

| file | mode | title | author | URL | licence |
|---|---|---|---|---|---|
| sfx_fight | layered (7 punches + synth scuffle at low level) | Punch SFX | DavidW | https://opengameart.org/content/punch-sfx | CC-BY 3.0 |
| sfx_snake | layered (hiss + synth) | A Lonely Nightmare - Minimare (Monster) SFX, "Minimare_Hiss" | WakianTech | https://opengameart.org/content/a-lonely-nightmare-minimare-monster-sfx | CC-BY 3.0 |
| sfx_bite | layered (bites + synth) | Crunchy bite; Apple Bite | fvcalderan; AntumDeluge | https://opengameart.org/content/crunchy-bite ; https://opengameart.org/content/apple-bite | CC0 |
| sfx_scorpions | layered (clicks + synth) | Insect Sounds; Spider Chattering | fvcalderan (CC0); spookymodem (CC-BY 3.0) | https://opengameart.org/content/insect-sounds ; https://opengameart.org/content/spider-chattering | CC0 / CC-BY 3.0 |
| amb_city | real bed + wind + fire | Abandoned Building Ambience; windy ambient noise; Fire Crackling | tcarisland (CC-BY 3.0); Some Weirdo (CC0); AntumDeluge (CC0) | https://opengameart.org/content/abandoned-building-ambience ; https://opengameart.org/content/windy-ambient-noise ; https://opengameart.org/content/fire-crackling | CC-BY 3.0 / CC0 |
| wind | real | windy ambient noise | Some Weirdo | https://opengameart.org/content/windy-ambient-noise | CC0 |
| amb_mine | real | Loopable Dungeon Ambience | JaggedStone | https://opengameart.org/content/loopable-dungeon-ambience | CC0 |
| sfx_dig | layered (pick + synth) | Mining Pick | spookymodem | https://opengameart.org/content/mining-pick | CC-BY 3.0 |
| music_ending | real | EmptyCity: Background Music | yd | https://opengameart.org/content/emptycity-background-music | CC0 |
| sfx_miracle | layered (real chime w/ echo + synth swell) | Magic Words + Healing Sound Effect ("health_restore") | Spring Spring | https://opengameart.org/content/magic-words-healing-sound-effect | CC0 |
| sfx_heartbeat | real (tempo-adjusted to ~70 bpm) | Heartbeat sounds ("heartbeat_slow") | bart | https://opengameart.org/content/heartbeat-sounds | CC0 |


## Voice-over (round 8)

`vo_announcement.mp3` and `vo_capital_info.mp3` will be recorded by the voice team. Drop the finished files into `public/audio/` with exactly these names (then press ⟳ (rescan) in the operator's audio panel). Until then the audio panel shows "รอไฟล์เสียงพากย์" for those rows. The old Windows-TTS placeholders are kept, unserved, in `audio-placeholders/` at the project root.
