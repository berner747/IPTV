# Lumen TV for iPhone

The native iPhone version of Lumen TV. It plays the IPTV service you already have, straight from the phone, so no PC needs to be running.

- **Services:** Xtream Codes login or M3U link, several at once, stored in the iPhone's Keychain
- **Live TV:** player on top, channel list with now and next below. Turn the phone sideways for full screen, with a channel guide over the video. Touch and hold a channel for favorites and its full schedule.
- **TV Shows and Movies:** categories, search, sorting, details, resume, next episode, sound and subtitle tracks
- **Categories:** hide or show any of them; non-English ones are hidden automatically unless you turn that off
- **Formats:** plays MPEG-TS, HLS, MKV and MP4, including Dolby sound, through [VLCKit](https://code.videolan.org/videolan/VLCKit) (LGPL 2.1, packaged by [vlckit-spm](https://github.com/tylerjonesio/vlckit-spm))

Needs iOS 17 or later.

## Trial and unlock

Free for 7 days, then a one-time $9.99. The trial starts when the person accepts it, because Apple's rule 3.1.1 asks for a free "7-day Trial" purchase. When it ends, browsing still works but nothing plays until the app is unlocked.

Before selling the app, create two **non-consumable** in-app purchases in App Store Connect:

| Product ID | Reference name | Price |
|---|---|---|
| `com.lumentv.app.trial7` | 7-day Trial | Free |
| `com.lumentv.app.unlock` | Unlock forever | $9.99 |

If you change the IDs, change them in `App/Unlock.swift` too. Builds you run from Xcode skip the trial, so your own phone stays unlocked.

## Put it on your iPhone

You need a Mac with Xcode 16 or later.

1. Open `LumenTV.xcodeproj` and wait for the VLCKit download (about 800 MB).
2. Under **Signing & Capabilities**, choose your team. If Xcode says the bundle ID is taken, change `com.lumentv.app` to one of your own.
3. Connect the iPhone, select it at the top of the window, and press **Run**.

With a free Apple ID the app stops opening after 7 days until you run it again. An Apple Developer account removes that limit and lets you use TestFlight.

## Tests

GitHub Actions builds the app and runs the tests on every push. Screenshots are in the run's `lumen-tv-test-results` file. To run them yourself, start the pretend provider first:

```
python3 TestSupport/mock_xtream.py 8790
```

Then press **⌘U** in Xcode. The pretend provider's login is `demo` / `demo` at `localhost:8790`.
