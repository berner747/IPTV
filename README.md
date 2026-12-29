> This repository also holds **Lumen TV for iPhone**, in [`LumenTV/`](LumenTV/README.md).

# StreamGuide

iOS IPTV app for Xtream Codes–compatible providers. Enter your portal link, username, and password to browse **Live TV**, **Movies**, **Series**, and an **EPG** guide.

## Features

- Save IPTV credentials securely in the iOS Keychain
- Live TV with category filters and search
- Movies (VOD) grid with detail pages and playback
- TV series with seasons and episodes
- EPG guide with channel list and now/next schedule
- Full-screen AVPlayer streaming (HLS `.m3u8`)

## Requirements

- Xcode 15+
- iOS 16+
- An Xtream Codes–compatible IPTV account you are authorized to use

## Open & Run

1. Clone this repository
2. Open `StreamGuide.xcodeproj` in Xcode
3. Select an iPhone simulator or device
4. Set your Team under **Signing & Capabilities**
5. Press **Run**

On first launch, enter:

- **IPTV Server / Link** — e.g. `http://provider.example:8080`
- **Username**
- **Password**

## Project layout

```
StreamGuide/
├── Models/          # API and credential models
├── Services/        # Xtream client, Keychain, session
├── Views/           # Login, Live, Movies, Series, EPG, Player
└── Theme/           # Colors and shared styling
```

## Notes

- Many IPTV portals use plain HTTP; App Transport Security allows arbitrary loads so those portals can connect.
- Playback uses HLS (`/live/.../id.m3u8`). Some providers only expose MPEG-TS; if a stream stalls, ask your provider for HLS support or adjust the stream extension in `XtreamAPIClient`.
- Only use providers and content you have permission to access.
