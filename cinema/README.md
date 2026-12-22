# Deep Cut's 3D film

The penalty scenes of **Deep Cut** are drawn live in 3D: a floodlit stadium, two players with the crew's faces, a cloth net, fire, and a camera that cuts like a match film. Nothing here is a video. It is downloaded only when someone opens Deep Cut (about 1.1 MB, roughly 440 KB compressed) and only where it can run well.

| File | What it does |
|---|---|
| `index.js` | Entry point. Builds the engine once, moves its canvas into the page, opens the cinema view while a shot plays, keeps the frame rate steady, and frees the memory when nobody is playing. |
| `scene.js` | The director: openings, face-off, the five finishes, the save, the bus, cameras and timing. |
| `body.js`, `heads.js` | The players: a skinned body built from rings, and the photo heads with blinking, mouth and brows. |
| `world.js` | Stadium, crowd, pitch, goal, net, ball, sky and lights. |
| `fx.js`, `film.js` | Fire, trails, confetti, titles, the banner, the bus; then glow, lens blur, colour and the ink frames. |
| `hand.js` | The keeper's golden hand: a smooth mesh worked out when the engine starts, and its light. |
| `sound.js` | Every sound is synthesised, so there is nothing to download. |
| `moves.bin` | Motion-capture clips, packed. |

`online.js` talks to it through `PEN.mount()`. The older drawn scene in `online.js` has the same controls and is used in eco mode, with reduced motion, when a player picks **⚡ Light**, on devices without a capable graphics chip, and whenever the film can't load or stops for any reason.

## Finishes

| Answer | Finish | Points |
|---|---|---|
| ⚪ Easy goal | a simple penalty | 10 |
| 🟢 Woodwork | in off the post or the bar | 25 |
| 🔵 Panenka | chipped down the middle | 45 |
| 🔥 Screamer | a burning free kick over the wall | 70 |
| ☄️ Comet shot | from almost midfield: a spinning leap inside a tornado of fire, a volley in mid-air, up to the clouds and into the top corner | 100 |

Skipping parks a bus in front of the goal. Two wrong names, or running out of time, end in a save: the keeper stops the ball with a giant golden hand (`hand.js`).

## Changing the faces

The heads are `faces/h1.webp` to `h4.webp` (3D) and `f1.webp` to `f4.webp` (drawn version). **Never commit the original photos.** Everything runs on your own machine:

```
pip install numpy scipy opencv-python-headless mediapipe
mkdir -p model      # put face_landmarker.task and selfie_multiclass.tflite here (MediaPipe's model pages)
python tools/film/landmarks.py <folder with 1.webp … 4.webp>
python tools/film/heads.py <same folder>
python tools/film/cutout.py <same folder> 1 2 3 4
```

To change only one person, add their number: `landmarks.py <folder> 1`, `heads.py <folder> 1`, `cutout.py <folder> 1`. `GLASS` in `heads.py` lists the portraits with glasses. Taking someone out means deleting their two pictures and their entry in `heads.json`, and changing the lists of four in `scene.js`, `index.js` and `online.js`.

## Changing the movements

`tools/film/moves.py` turns takes from the CMU motion-capture library (`mocap/<take>.bvh`) into `moves.bin`. The dives, the slide and most poses are made by hand in `scene.js`.

## Testing

Set this before the page loads to force a quality level (0 to 2) on a computer without a graphics chip. `blind` runs the story without drawing it, `manual` stops the clock so a script can step it.

```js
window.__CINEMA_TEST = {tier: 0, blind: true};
```

## Credits

- [three.js](https://threejs.org) 0.180.0, MIT licence (`vendor/three.LICENSE.txt`).
- Motion capture: the data used in this project was obtained from [mocap.cs.cmu.edu](http://mocap.cs.cmu.edu). The database was created with funding from NSF EIA-0196217.
