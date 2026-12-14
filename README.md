# Window Color

Tell your VS Code windows apart at a glance. Give each workspace its own title bar, activity bar, and status bar colors without switching editor themes.

![Palette Preview showing built-in palettes, saved custom palettes, and three colored window bars](docs/screenshots/palette-preview.png)

## Install

Download the `.vsix` from [GitHub Releases](https://github.com/DK6v/vscode-window-color/releases) and run **Extensions: Install from VSIX…** in VS Code.

## Choose and customize colors

1. Open a folder or saved workspace.
2. Run **Window Color: Choose Palette** from the Command Palette. Pick a palette to apply it directly, or open **Preview Colors** to compare palettes before applying.

   ![Choose Palette dropdown with Preview Colors, custom palettes, and built-in palettes](docs/screenshots/choose-palette.png)

3. Choose **Add Palette** or click a saved palette’s pencil button. Select the bars to color and turn off **Sync panel colors** to set them independently. Click **Save & Apply**. Custom palettes are available across workspaces in the same VS Code profile.

![Custom palette editor with individual colors for each bar and a separate text and icon color](docs/screenshots/custom-palette.png)

Use **Window Color: Select Bars** to change which bars are colored. Run **Window Color: Reset Colors** before uninstalling to restore the previous workspace colors. If the title bar does not change, set `window.titleBarStyle` to `custom`.

## Build and release

In the project’s Dev Container:

```sh
npm test
npm run package
```

The `.vsix` is written to `.artifacts/`, outside Git.

To publish a GitHub Release, push a `v<version>` tag matching `package.json`. From **Actions → Release VSIX → Run workflow** on `main`, enter that tag. The workflow builds the tagged source and attaches the `.vsix` to the release.

## License

[GPL-3.0-only](LICENSE). Copyright (c) 2026 Window Color contributors.
