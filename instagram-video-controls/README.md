# Instagram Video Controls (v2)

Adds a control bar to every video on instagram.com — posts, carousels, Reels and the feed.
Hover a video to show it.

- Play / pause, back / forward 5 seconds
- Seek bar (click or drag, with a time preview)
- Mute and volume slider
- Playback speed 0.25×–3× (remembered for all videos)
- Picture-in-picture and fullscreen

## Install

1. If you have the old version installed, remove it first on `chrome://extensions`
   (otherwise you get two control bars).
2. Unzip this folder somewhere permanent.
3. Open `chrome://extensions`, turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `instagram-video-controls` folder.

Already-open Instagram tabs get the controls automatically. No refresh needed.

## Keyboard shortcuts (while the pointer is over a video)

| Key | Action |
| --- | --- |
| Space or K | Play / pause |
| J or ← | Back 5 seconds |
| L or → | Forward 5 seconds |
| M | Mute / unmute |
| F | Fullscreen |
| Shift + , / Shift + . | Slower / faster |

## Why v1 seemed broken

Chrome only runs an extension's scripts in pages loaded *after* the extension is
installed or reloaded. An Instagram tab that was already open showed no controls until
it was refreshed. v2 adds its controls to already-open Instagram tabs as soon as
it's installed or reloaded.
