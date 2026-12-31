# Making maps

Press **Tab** in Freeplay to open the editor, and **Tab** again to drive on what you just built. There is no build,
cook or load step, and collision is made for you. **T** drops the car where you're looking.

| | |
|---|---|
| Move around the map | drag with the middle mouse button |
| Look / fly | hold right mouse, W A S D, Space up, Ctrl down (or E and Q), Shift faster, wheel forward. In a browser, Ctrl+W closes the tab, so use Q to go down while flying forward |
| Place | drag a picture from the inventory at the bottom, or click it to add it in the middle. It rests on whatever is under the cursor and lines up with nearby pieces |
| While dragging | wheel turns it 15°, Shift tilts it to the surface, Ctrl turns snapping off, Esc cancels |
| Slide | drag a selected object along surfaces. Arrow keys nudge it (Shift for up and down, Alt for fine steps), **[** and **]** turn it, **End** sets it on the ground |
| Select | click (click again for what's behind), Shift+click for more, or drag a box. Esc to clear |
| Tools on the left | **1** move, **2** turn, **3** size, **4** paint, **5** erase, **M** mirror, **N** snap. G, R and S work too |
| Duplicate, delete, focus | Shift+D, X, F |
| Undo, redo | Ctrl+Z, Ctrl+Y |
| Hide the tools | H |

## Mirror
**M** repeats everything on the other side as you build: adding, moving, painting and deleting. A see-through blue wall
shows where the middle is. *Side to side*, *End to end* (goals swap teams), *Four corners*, or *Half turn*, which is the
fair one for two teams. Things that were there before you switched it on are left alone until you change one that
already has a twin. Imported 3D files are turned to match but not flipped.

## My parts
Select one or more things and choose **Save as a part**. It gets a picture in the **My parts** tab and can be dragged
onto any map, links between its zones included. Parts live in your browser. Imported 3D files are in the same tab.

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
| MiniGame: Knockout | ground with an edge to fall off, or Reset zones; Starts are optional | Thorn Ring, The Crossing, King of the Hill |
| MiniGame: Bullet Ball | a floor with Starts and a main ball | The Ring, Pillar Hall |
| MiniGame: survive | Ball spawners. They aim at the player and speed up | Dodgeball Drop |
| MiniGame: goal rush | balls and Goals | Goal Rush |

### Knockout
Everyone for themselves, three lives each (1 to 9 in the Map panel), up to eight cars with bots in the empty seats. Last car with lives left wins.

- **Dodge into a car** to send it flying. The faster you hit, the farther it goes, and near the end every hit gets stronger.
- **Dodge backwards** to block. An attack that lands on a block bounces back on the attacker.
- **Hold powerslide while you dodge** to grab a car; dodge again to throw it.
- A block stops an attack, an attack beats a grab, a grab beats a block.
- The safe zone shrinks, so nobody can hide. **Party Arenas > Knockout arena** in the Builders tab makes one for you.

### Bullet Ball
Last car standing, on the rules of Rocket League's limited-time mode. A homing ball is after one car, marked with a red ring, and demolishes it on impact unless that car acts:

- **Attack:** dodge into the ball and it goes after someone else, whoever you dodged towards.
- **Freeze:** backflip just as it hits and it stops in mid-air for a moment. Then it takes the closest car, so get away from it.
- **Grab:** hold powerslide while you dodge into a car, and the ball is after them instead.
- Whoever hit the ball last can't be next. If it's frozen beside you, dodge into it to make it safe for you.

Our own choices, because the official rules don't give numbers: one life (1 to 9 in the Map panel), eight cars with bots in the empty seats, unlimited boost, a 1.5 second freeze, and a ball that gets 9% faster with every parry. If it gets stuck it comes down from above. **Party Arenas > Bullet Ball arena** makes one: round, square, or with pillars.

Hide and Seek is played against bots for now, even in an online game. Bots work out where a car can drive from the map's collision, so they handle imported models too, with limits: they don't jump gaps, use launchers or teleports, or ride moving pieces. Use several Starts so cars don't spawn in a row. A hider who sits somewhere no car can drive to gets a warning, then loses the round.

Loading a template from the menu keeps the map you were building; "Bring back" returns to it.

## Builders
The **Builders** tab has tools that make whole pieces of a map for you, one set for each kind of map. They came out of looking at what people actually build and film (`docs/creator-notes.md`).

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

## Custom moves
Esc, **Creative**, **Moves**. Pick a set (Ninja, Flyer, Bouncy) or build your own, up to six moves on three keys (X, Z and B, or whatever you set under Controls). Two moves can share a key: a jump on the ground and a slam in the air, say.

- **Extra dodges in the air** (0 to 9) and **Dodge strength** (0 to 300%) change the ordinary jump.
- Each move has a key, *on a press* or *while held*, where it works, which way "forward" is, a push (forward, sideways, up), how much speed it keeps, spins, boost used, a wait, and a limit per trip through the air.
- *Speed kept* at 0% on a press stops the car dead before the push. On a hold it's a brake: the lower, the harder.
- Bots use dashes, slams and big jumps too, unless you turn that off.

Moves work in every mode, travel in the `.olmod` file, and friends in an online game get the host's. Best times with moves on are kept apart from those without. Knockout counts its own dodges, so the extra ones don't apply there.

## Moving pieces
"Make it move" sends a piece back and forth and/or spins it. Cars ride on moving pieces and get hit by them, and it
all stays deterministic. At most 64 per map, 50,000 triangles each.

## The stadium and its ball
The default preset and everything else in the stadium can be changed too.

- **Main ball**: click it. Place, size, weight, bounce, grip, gravity, colour, model and seeker all apply to kickoffs, matches and bots.
- **Stadium**: click a wall or the floor, then **Take it apart** (or **Map**, World, *Stadium, in parts*). The floor, ceiling, two side walls, four corners, two end walls, two goal boxes, two goals and 34 boost pads become separate things of exactly the same shape. Bots and matches keep working, and bots aim for the goals wherever you put them. To move a goal, select the *Goal box* and the *Goal* zone together (Shift+click). World, *Stadium* puts the built-in one back.

## Balls
**Ball** places a ball with its own radius, weight, bounce, grip, gravity, drag, hit power and top speed (start from a
preset such as Beach ball or Bowling ball). **Ball spawner** drops or fires balls when a car drives into it, when a car
enters a zone you pick, on a timer, or from Lua with `ol.spawn_ball(name)`. Up to 64 balls per map, counting each
spawner's limit. Any ball can wear an uploaded 3D model; it's scaled to the ball's width and still rolls as a sphere.
**Clear**, under **Map** at the top, removes all balls, all objects, or everything. Ctrl+Z brings it back.

## Courses
Add a Start, numbered Checkpoints and a Finish. The clock starts when the car moves, R returns to the last checkpoint,
T restarts, and your best run comes back as a ghost. Boost is always limited on timed courses. Changing the map starts
a new record.

## Scripting
A trigger zone calls `on_enter(zone_name, car_id)` in the mode script (Lua). See `docs/mod-format.md`.

## Limits today
Online play covers matches, Knockout and driving around a map together, not yet the other rounds ([online.md](online.md)). Rewind is off on maps with zones. Boost pads built into the
stadium can't be moved; use Open world, or add Boost zones.
