# Building Ultranote for iPhone

```sh
src-tauri/ios/tauri build --debug --target aarch64-sim    # simulator app: src-tauri/gen/apple/build/arm64-sim/Ultranote.app
src-tauri/ios/tauri dev "iPhone 17"                       # live reload in a simulator
src-tauri/ios/tauri build                                 # device build and .ipa (needs a development team, below)
src-tauri/ios/tauri dev --open                            # the same project in Xcode
```

`ios/tauri` is `npx tauri ios …` with this folder first in `PATH`. Always use it (or Xcode, whose build phase does the
same): plain `npx tauri ios build` fails with "Library not found … make sure your Cargo.toml file has a `[lib]` block".

You need Xcode with its licence accepted and an iOS runtime,
`rustup target add aarch64-apple-ios aarch64-apple-ios-sim`, and `brew install xcodegen cocoapods libimobiledevice`.

| File | Why |
|---|---|
| `cargo` | Adds the staticlib that iOS links to this one build. Naming it in `Cargo.toml` would cost every desktop build ~1.2 GB |
| `xcrun` (also `xcodebuild`, `xcode-select`) | Finds Xcode when `xcode-select` points at the Command Line Tools |
| `icon.svg` | The app icon without its own rounded corners: iOS cuts them. After a change, see below |
| `../tauri.ios.conf.json`, `../Info.ios.plist` | Merged over `tauri.conf.json` and into the generated `Info.plist` |
| `../gen/apple/` | The Xcode project. Generated once, then edited by hand: it is source, so commit it |

**Changes made to the generated project**, to repeat if `tauri ios init` ever has to start over: `project.yml` puts
`ios/` in the build phase's `PATH`, sets `TARGETED_DEVICE_FAMILY: "1"` and portrait only; `LaunchScreen.storyboard` and
`Assets.xcassets/LaunchCanvas.colorset` paint the app's own canvas colours. After editing `project.yml` run
`xcodegen generate --spec project.yml` in `gen/apple`.

**A new icon:** render `icon.svg` to a 1024 px PNG, run `npx tauri icon icon.png -o /tmp/icons`, copy `/tmp/icons/ios/*`
into `gen/apple/Assets.xcassets/AppIcon.appiconset/` and remove the alpha channel: the App Store refuses one, even when
it is fully opaque.

**The phone frontend** is built with `VITE_PHONE=only` into `src-tauri/dist-ios`, so it never mixes with the desktop's
`dist`.

## Where things are

`cfg(mobile)` is iOS. `src/platform/ios.rs` holds every UIKit call, `src/lifecycle.rs` leaving and returning,
`src/share.rs` files in and out, `src/biometric.rs` and `src/commands/phone.rs` Face ID and the phone's own commands
(`commands::PHONE_COMMANDS`, granted only by `capabilities/mobile.json`).

```sh
cargo clippy -p emp-app --lib --target aarch64-apple-ios-sim -- -D warnings
```

Logs: `xcrun simctl get_app_container booted com.devartin.ultranote data`, then
`Library/Application Support/com.devartin.ultranote/logs/emp.log`.

## Face ID in the simulator

Features › Face ID › Enrolled, then Matching Face. The simulator's keychain ignores access rules and has no passcode,
so it proves the prompt and the flow, not the protection. That needs an iPhone: enrol a second face and the workspace must
ask for its password.
