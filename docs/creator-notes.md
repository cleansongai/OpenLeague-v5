# What map creators build
Notes behind the four build modes (December 2026). Main source: the map list on lethamyr.com, by Rocket League creator Lethamyr. We read 75 of its 204 maps (pages 1 to 3 of `lethamyr.com/api/v1/maps`), plus titles of recent videos. This project isn't connected to him, and no map, name or asset of his is used here.

| Group | Examples seen | Build mode |
|---|---|---|
| Car skill against a course | ring maps with shrinking levels, race tracks, a dribbling course, a Fall Guys style climb | Rings & Races |
| Other sports and odd goals | basketball, tennis, air hockey, pool, foosball, three goals a side, goals in mid-field | Sports & Goals |
| Games between friends | sumo, the floor is lava, hide and seek in a town, a hospital or a spaceship, prop hunt | Party Arenas |
| Normal play with one rule bent | half and double size, pitch black, freezing ball, zero gravity; videos titled "Rocket League, but…" | Twists |

What the usual route costs: model in Blender, assemble in a 2013 version of UDK with Kismet logic, swap the file for a stock map, load it with a separate tool, and use more tools to play with friends. Comments on his ring maps also ask for fewer false resets, so a ring here resets you only when the car's hitbox really touches it.

Not covered yet: playing with friends online, prop hunt disguises, more than two teams' colours on goals.
