# OneLinkAI Brand Assets

`originals/` stores the provided brand artwork. `npm run icons` extracts the silver symbol from its dark canvas and removes source padding, then renders platform icon sizes from those originals. The wordmark continues to use its existing white-background extraction.

- The source brand symbol keeps its aspect ratio when fitted into each existing artwork area. The silver mark uses a dark gradient tile in app and UI icons. The legacy ICNS image is exported with a rounded-square mask because Electron's ICNS icon is shown square in the target Dock unless corners are present in the bitmap.
- Windows uses a dedicated tile with an 800 px mark in a 960 px dark rounded background on a 1024 px transparent canvas. All seven ICO sizes use this larger artwork, as does the Windows window icon.
- Linux keeps its existing dark rounded tile and artwork inset.
- Browser tabs use dedicated 16 px and 32 px icons so the mark stays legible at favicon sizes.
- Linux packages use a size-named PNG icon directory.
- The macOS menu bar uses a separate monochrome template image.

Generated assets are kept in `build/icons/`; the app UI and browser favicon use the cleaned symbol and wordmark in this directory.
