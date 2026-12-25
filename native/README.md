# Tab Application Switcher - Native App

macOS menu bar app for switching browser tabs with Alt+Tab. Built with Electron.

## Features

- Menu bar app (no dock icon)
- Global Alt+Tab keyboard shortcut (works even when Chrome doesn't have focus)
- Connects to browser extension via WebSocket
- Displays tabs in MRU (Most Recently Used) order
- Automatic updates via GitHub Releases

## Development

```bash
npm run dev    # Start in development mode
npm run build  # Build for production
npm start      # Run built app
```

## Architecture

- **Main Process**: Menu bar, WebSocket server (port 48125), global shortcuts
- **Renderer**: Tab switcher overlay, Settings, Tab Management panels
- **Extension Communication**: WebSocket protocol for tab data sync

## Publishing

### One-Time Setup

1. **Create GitHub Token**
   - Go to https://github.com/settings/tokens/new
   - Name: "Tab App Switcher Releases"
   - Scope: `repo`
   - Copy the token

2. **Create .env file**
   ```bash
   cp .env.example .env
   ```
   Edit `.env`:
   ```
   GH_TOKEN=your_github_token_here
   ```

### Publishing a Release

```bash
npm run publish:mac   # Build and publish to GitHub Releases
```

Or use the monorepo release command:

```bash
npm run release patch   # From root directory
```

This builds the app, uploads to GitHub Releases, and enables auto-updates for users.

## Auto-Updates

- Checks for updates 10 seconds after startup, then hourly
- Downloads silently in background
- Installs by itself once the Mac has been idle for 10 minutes or is locked, if none of the app's
  windows is open. A failed install is tried again a day later
- Also installs when the app quits, but not when the Mac restarts: macOS shuts down before the
  installer can start. The menu bar's "Restart to Install Update" installs it right away
- The installer's log is `~/Library/Caches/com.tabappswitcher.native.ShipIt/ShipIt_stderr.log`

## Installation (for users)

1. Download the ZIP from GitHub Releases
2. Extract and move the app to your Applications folder
3. Double-click to open

## Troubleshooting

- **"GH_TOKEN not found"**: Ensure `.env` exists with a valid token
- **Build fails with signing errors**: Run `export CSC_IDENTITY_AUTO_DISCOVERY=false` before building
- **Auto-update not working**: Ensure the release is published (not draft) on GitHub

## Other Platforms

For Windows and Linux development, see [CROSS_PLATFORM.md](./CROSS_PLATFORM.md).
