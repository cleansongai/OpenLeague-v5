# Making maps

Press **Tab** in Freeplay to open the editor, and **Tab** again to drive on what you just built. There is no build,
cook or load step, and collision is made for you. **T** drops the car where you're looking.

| | |
|---|---|
| Move around the map | drag with the middle mouse button |
| Look / fly | hold right mouse, W A S D, Q E down and up, Shift faster, wheel forward |
| Place | drag a shape, ball or zone from the left panel. It rests on whatever is under the cursor and lines up with nearby pieces |
| While dragging | wheel turns it 15°, Shift tilts it to the surface, Ctrl turns snapping off, Esc cancels |
| Slide | drag a selected object along surfaces |
| Select | click (click again for what's behind), Esc to clear |
| Move, rotate, scale | G, R, S, then drag the handles |
| Duplicate, delete, focus | Shift+D, X, F |
| Undo, redo | Ctrl+Z, Ctrl+Y |

## Bringing in a Blender scene
Export **glTF Binary (.glb)** and drop it on the window. 1 metre = 100 uu, the scene keeps its position, and
materials and textures come along. `.fbx` (cm), `.obj` (m) and `.stl` (uu) also work. Up to 40 MB and 150,000
collision triangles per file.

Object names say what a thing is for:

| Name | Meaning |
|---|---|
| `UCX_anything`, `anything_col` | Collision only, invisible. If a file has any of these, only they collide. |
| `anything_nocol`, `anything_ghost` | Visible, no collision |
| `OL_start`, `OL_checkpoint_1`, `OL_finish`, `OL_boost`, `OL_launch`, `OL_teleport`, `OL_kill`, `OL_goal`, `OL_ball`, `OL_ballspawn`, `OL_trigger_door` | Gameplay zone. A box mesh sets its size; its +X axis is the facing direction. |

## Learn by doing
Press **Tutorial** at the top of the editor (or Esc, Creative, Maps) for three hands-on lessons: **Basic** (fly, place, move, drive a track), **Intermediate** (roads, races, moving and dangerous pieces) and **Advanced** (exact numbers, fair arenas, ball physics, launchers, twists). They run on a practice map; your own map comes back afterwards, even if you close the page halfway.

## Game modes
A map carries its mode, so whoever you share it with plays it the way you meant. Pick it at the top of the editor's Map panel (it tells you what's still missing), or start from a template there or in Esc, Play.

| Mode | What it needs | Templates |
|---|---|---|
| Default | nothing | Stadium, Freestyle Park |
| Time Trials | Start and Finish, checkpoints in between | First Lap, Skyline Run |
| Hide and Seek | ground to drive on; Hiding spots are optional | Container Yard (you seek), Night City (you hide) |
| MiniGame: collect the coins | Coins | Coin Rush |
| MiniGame: survive | Ball spawners. They aim at the player and speed up | Dodgeball Drop |
| MiniGame: goal rush | balls and Goals | Goal Rush |

Hide and Seek is played against bots until online play exists. Bots work out where a car can drive from the map's collision, so they handle imported models too, with limits: they don't jump gaps, use launchers or teleports, or ride moving pieces. Use several Starts so cars don't spawn in a row. A hider who sits somewhere no car can drive to gets a warning, then loses the round.

Loading a template from the menu keeps the map you were building; "Bring back" returns to it.

## Build modes
The four buttons at the top left of the editor swap in tools for one kind of map. They came out of looking at what people actually build and film (`docs/creator-notes.md`).

- **Rings & Races**: *Ring run* adds a level of shrinking rings, and the next level carries on from the last ring. *P* drops a single ring where you are, facing where you look. *Draw a road* follows your clicks with a smooth, banked road; *Gates along a road* and *Moving obstacles* turn it into a race or an obstacle run.
- **Sports & Goals**: *Pitch maker* builds a whole court (basketball, net game, air hockey, four goals, inside out or your own), *Hoop goal* adds one basket, *Fair sides* copies your half to the other team exactly. Goals can be worth more than one point.
- **Party Arenas**: *Sumo platform*, *Building maker* (rooms that can all be reached), *Scatter cover*, *Find hiding spots*, *The floor is lava*.
- **Twists**: "Rocket car soccer, but…" Seeker ball, power-ups, faster every hit, growing ball, freezing ball, changing gravity, moody ball, swap places, pitch black, car size. They work in matches against bots, and can be combined.

Tick **Lava** on any shape, moving ones and rings included, and touching it sends the car back. **Check this map** lists what would stop a map from playing.

### Seeker ball
After a touch the ball curves towards the goal that team scores in, faster each time. If it bounces off the wall behind a goal it turns around. Bots keep goal: they rehearse saves in a hidden copy of the arena while the ball is on its way and play the best one. Rookie misjudges on purpose. Use the twist for the main ball, or give any placed ball the Seeker preset. On your own maps it looks for Goal zones.

**Seeker: players** hunts someone on the other team instead. Drive into it to turn it on them. If it catches you it throws your car, waits a moment, and stays after your team. Goals still count. A player seeker placed on a map starts hunting by itself, which makes a good enemy for Survive.

### Power-ups
Long Punch, Shockwave, Freeze, Magnet, Trade Places, Grapple, Sticky Car, Twister and Dash. Middle mouse, G or the right stick button uses the one you hold. On maps without a main ball only the ones that act on cars are dealt.

## Moving pieces
"Make it move" sends a piece back and forth and/or spins it. Cars ride on moving pieces and get hit by them, and it
all stays deterministic. At most 64 per map, 50,000 triangles each.

## Balls
**Ball** places a ball with its own radius, weight, bounce, grip, gravity, drag, hit power and top speed (start from a
preset such as Beach ball or Bowling ball). **Ball spawner** drops or fires balls when a car drives into it, when a car
enters a zone you pick, on a timer, or from Lua with `ol.spawn_ball(name)`. Up to 64 balls per map, counting each
spawner's limit. Any ball can wear an uploaded 3D model; it's scaled to the ball's width and still rolls as a sphere.
**Clear** (nothing selected) removes all balls, all objects, or everything. Ctrl+Z brings it back.

## Courses
Add a Start, numbered Checkpoints and a Finish. The clock starts when the car moves, R returns to the last checkpoint,
T restarts, and your best run comes back as a ghost. Boost is always limited on timed courses. Changing the map starts
a new record.

## Scripting
A trigger zone calls `on_enter(zone_name, car_id)` in the mode script (Lua). See `docs/mod-format.md`.

## Limits today
One car (or bots in the stadium) only: no online play yet. Rewind is off on maps with zones. Boost pads built into the
stadium can't be moved; use Open world, or add Boost zones.
