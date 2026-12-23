# VeeDeck

English | [简体中文](README.md)

## Features

**Ping wheel**
- Hold the hotkey (default `V`, configurable) to open an 8-sector wheel; slide to a sector and release to fire the ping where you opened the wheel, with icon animation and sound
- 13 built-in signals, plus custom signals with your own name, color, icon and sound
- Two pages, switch with the mouse wheel or `Tab`; `Esc` / right-click cancels; middle-click to screenshot and ask AI
- Quick-ping hotkey and repeat-last-ping, without opening the wheel

**14 desktop tools**
Screenshot (region select, copy / ask AI / save), color picker, magnifier, OCR, translate clipboard, scheduled reminder, timer, quick phrases, clipboard history, notes, media control, mute, emote, and the screenshot assistant. Drop them into wheel slots and pick from the sub-menu on release.

**AI screenshot assistant**
- Auto-captures the screen and hands it to AI when you fire a signal like "enemy missing"; also triggerable by region select or middle-click
- Multi-turn follow-up questions; it reads the image, searches the web and reviews its own answer for accuracy
- Built-in provider presets, or any OpenAI-compatible endpoint
- Streaming answers with a visible reasoning panel; the AI can even reply to you with wheel signals

**Appearance**
Light / dark / follow system, six accent colors; signals, emotes and quick phrases are all configured in Settings.

## Download & install
- Windows 10 / 11, 64-bit
- Installer or portable build, see Releases
- Unsigned: when SmartScreen says "Windows protected your PC", click "More info → Run anyway"

## Quick start
- Hold the hotkey (default `V`) to open the wheel → slide toward the sector → release
- In browser / chat / editor input fields, plain `V` won't trigger; press `Alt+V` to force it
- Mouse wheel or `Tab` to switch pages, `Esc` / right-click to cancel, middle-click to screenshot and ask AI
- `Ctrl+Alt+Q` opens the screenshot assistant, `Ctrl+Alt+P` pauses / resumes
- First launch shows an onboarding guide; signals, actions and theme are all under "Settings"

## Connecting an AI model
In the assistant's "Model settings" (top right), pick a provider preset (OpenAI, Gemini, DeepSeek, Qwen, Kimi, Zhipu, SiliconFlow, Ollama, custom gateway, etc.), or enter Base URL, model and key manually, then click "Test connection". Use a vision-capable model.

## Data & privacy
Screenshots are only sent to the API address you configure when you actively click "Analyze"; history sessions are never uploaded. API key, chat history, custom signals and notes are stored locally in `%APPDATA%\VeeDeck`.

## Known limitations
- Windows only; no auto-update, upgrade by downloading the new version and reinstalling
- Exclusive-fullscreen games cover the overlay; use borderless windowed fullscreen
- The wheel can't open over windows running as administrator

## Assets & copyright
This repository contains no Riot Games assets. It ships with self-made placeholder icons and sounds (MIT, distributed with the repo). To use the original assets, run `npm run fetch-assets` yourself (read Riot's fan content policy first); use `npm run pack:clean` when building a release so Riot assets are not bundled. See `NOTICE`.

## Development
```
npm install
npm start      # run in dev
npm run pack   # build installer + portable
```

## License
MIT, see [LICENSE](LICENSE).