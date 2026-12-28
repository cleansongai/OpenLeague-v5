# Legal posture

_This is the project's working approach, not legal advice. Get a lawyer's review before the v1 and AssetKit releases._

## The model: bring your own assets

OpenLeague follows the same approach as OpenMW, OpenRCT2 and devilutionX: the project ships its own engine and art, and anyone who wants the original look supplies files from their own legally obtained copy.

- No Rocket League code, meshes, textures, audio or branding in any OpenLeague repo, release or mod-directory entry.
- The optional **AssetKit** is a separate download that the user runs on their own computer, against their own install. Its output stays in their local data folder and is never uploaded or shared.
- Mod packaging refuses any file whose fingerprint matches the user's extracted official assets.

## Known risk areas

| Area | Risk | Mitigation |
|---|---|---|
| Decrypting game packages | US DMCA §1201 anti-circumvention is separate from copyright | No hardcoded keys; read from the user's install; legal review before release |
| Epic/Psyonix EULA | Likely forbids extraction | The user runs the tool and accepts that choice; the project ships nothing |
| Paid cosmetics | Showing every item for free competes with the Item Shop | Limit garage extraction to bodies, defaults or owned items |
| Original art | Car designs are copyrighted | Original designs only; no tracing official cars |
| Trademarks | "Rocket League", logos | No use in branding; non-affiliation notice |
| Physics constants | Facts, generally not copyrightable | Taken from public sources and measurements, not extracted |

## RocketSim

RocketSim is under the standard MIT license (Copyright (c) 2022 ZealanL, no extra clauses; confirmed 2026-12-28), which is compatible with GPL-3.0. The one requirement is to keep its copyright and license notice, which `THIRD_PARTY_NOTICES.md` and the About screen cover. Its README says it contains no code from the game. It also **strongly discourages using it to make and sell a playable Rocket League clone**, and asks for compliance with Rocket League's terms of use. OpenLeague is free, but it is a playable game. So:

- OpenLeague is **free and not for sale**, so contacting ZealanL isn't required for the current plan.
- **If OpenLeague is ever sold, monetized or paywalled, contact ZealanL first**, because RocketSim's README discourages selling a playable clone built on it. If the answer is no, switch to the Rust core (Plan §2) before any sale.

## Not affiliated

OpenLeague is not affiliated with, endorsed by or connected to Psyonix LLC or Epic Games, Inc.
