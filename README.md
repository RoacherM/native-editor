<div align="center">
  <img src="assets/icon.png" width="108" height="108" alt="Aed Icon" />
  <h1>Aed</h1>
  <p><strong>Another editor for code, documents, data and media.</strong></p>
  <p>
    Lightweight native macOS editor, 10-format previewer, and multi-tab PTY terminal built on Native Shell (<code>nsh 0.6.1</code>).<br />
    Zero Electron. Zero network telemetry. ~17 MB standalone Apple Silicon bundle.
  </p>
  <p>
    <a href="#installation">Install</a> ·
    <a href="#format-matrix">Format Matrix</a> ·
    <a href="#keyboard-shortcuts">Shortcuts</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#development">Development</a> ·
    <a href="DESIGN.md">Design Spec</a>
  </p>
</div>

---

## Installation

### One-Line Install (macOS Apple Silicon)

Downloads the latest signed release, installs `/Applications/Aed.app`, and clears macOS Gatekeeper quarantine attributes automatically:

```sh
curl -fsSL https://raw.githubusercontent.com/RoacherM/native-editor/master/install.sh | sh
```

### Manual Download (DMG / ZIP)

Grab `Aed-<version>-macos-arm64.dmg` or `.zip` from the [latest release](https://github.com/RoacherM/native-editor/releases/latest) (all versions: [Releases](https://github.com/RoacherM/native-editor/releases)), drag **Aed.app** into `/Applications`, and clear quarantine on first launch:

```sh
xattr -cr "/Applications/Aed.app"
```

### Opening Files & Workspaces from Finder or CLI

- **Finder**: Double-click any associated file, choose Aed under Open With, or drop files and folders on the **Aed** Dock icon. Files open together as tabs of a window without a file tree; each folder gets a window of its own. All windows run in one Aed process (`File ▸ New Window`, `⌘⇧N`).
- **Terminal**: link `scripts/aed` into a directory on your `PATH` (`ln -s "$PWD/scripts/aed" ~/.local/bin/aed`), then:
  ```sh
  aed /path/to/project          # a folder
  aed src/App.tsx:120:5 README.md  # files, optionally at a line and column
  ```
  `open -a Aed <path>` works too, without line numbers.

---

## Format Matrix

Aed classifies every file by extension, content signature, and byte stream (`src/classify.ts`), routing it to a dedicated native view:

| Category | Formats | Renderer & Capabilities |
|---|---|---|
| **Code** | `.ts` `.tsx` `.js` `.rs` `.py` `.go` `.c` `.m` `.swift` `.json` `.toml` `.yaml` `.sh` `.sql` + 30 more | Native `CodeEditor` with syntax highlighting, inline Find (`⌘F`), dirty tracking (`●`), and `⌘S` save |
| **Markdown** | `.md` `.mdx` `.markdown` | Switchable **Preview / Editor** (`⌘⇧V`). Inline ` ```mermaid ` fences render offline via headless WebKit SVG + 2x Retina PNG |
| **Mermaid** | `.mmd` `.mermaid` | Standalone diagram canvas with `25%`–`300%` zoom, `1:1` reset, and **Diagram / Code** toggle |
| **Tables** | `.csv` `.tsv` `.jsonl` | Native `DataTable` grid (up to 500 rows) with RFC-4180 quote parsing, column/row badge, and **Table / Raw Source** toggle |
| **Git Diff** | `.diff` `.patch` & modified workspace files | Native `DiffView` supporting **Unified** and **Split** side-by-side comparison with `+N / -N` line counters |
| **Images** | `.png` `.jpg` `.jpeg` `.gif` `.webp` `.bmp` `.ico` `.tiff` `.svg` | Resolution inspection via `sips`, `25%`–`400%` zoom controls, and dark/checkerboard backdrop toggle |
| **PDF** | `.pdf` | 2x Retina (`1800px`) rasterization mounted on an archival `#f7f4ee` paper sheet with `50%`–`300%` zoom |
| **Video** | `.mp4` `.mov` `.m4v` `.webm` | Native macOS `Video` player with playback controls and file size metadata |
| **Audio** | `.wav` `.mp3` `.m4a` `.aac` `.flac` `.ogg` | Native macOS `Audio` player card with transport controls |
| **Binary** | Executables, archives, or streams with `NUL` bytes | First `4096` bytes formatted as a 16-byte-aligned Hex + printable ASCII dump |

---

## Workspace, Terminal & Themes

- **A macOS window**:
  - Follows the system's light and dark appearance by default: the sidebar on the system's sidebar material, a unified 52pt toolbar around the traffic lights (title, branch, search, view switcher), document tabs, Liquid Glass for what floats (Quick Open, the find bar, zoom controls), the system's alerts and context menus.
  - An Xcode-style welcome page (Open Folder…, Recent), a Settings window (`⌘,`) grouped as System Settings groups its panes, and several windows in one process (`⌘⇧N`).
  - A `760 × 520pt` minimum window size (the window's own `minSize`) so panes never collapse or overlap; closing a window or quitting with unsaved tabs asks first.
- **Interactive Multi-Tab PTY Terminal**:
  - A real TTY: xterm.js draws it in a WebView and a Python `pty.fork()` bridge runs your login shell (`src/TerminalPane.tsx`, `src/terminalPage.ts`), so `vim`, `less`, `top`, Ctrl-C, Tab completion and the shell's own history work as in any terminal; each tab keeps its scrollback, and a shell you have not typed into follows the folder you open.
  - Switch between installed shells (`zsh`, `fish`, `bash`, `nu`, `sh`) directly from the terminal header or Settings (`⌘,`).
  - Automatically inherits `font-family` and `font-size` from `~/.config/ghostty/config` when present.
- **Themes**:
  - **macOS** (the default: the system's palette and Xcode's syntax colors, light or dark with the system).
  - **Industrial Paper** & **Industrial Carbon** (Aed's earlier look), **Kanagawa Dragon**, **Tokyo Night**, **Catppuccin Mocha**, **One Dark Pro**, **Rosé Pine** and **GitHub Light**. Every theme is a set of design tokens (`src/ui/theme.ts`), so the whole window follows a change at once.

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `⌘O` | Open Folder / Workspace via native macOS file panel |
| `⌘P` / `⌘K` | Quick Open file in workspace (`QuickOpenDialog`) |
| `⇧⌘P` | Command Palette (`CommandPaletteDialog`) |
| `⌘B` | Toggle left File Explorer / Git Changes sidebar |
| `⌘J` / `` Ctrl+` `` | Toggle bottom interactive PTY terminal panel |
| `⌘F` | Toggle inline Find bar in code & text editors |
| `⌘S` | Write active buffer to disk and refresh Git status |
| `⌘W` | Close active tab |
| `⌘⇧V` | Toggle Markdown rendered preview vs. source editor |
| `⌘,` | Open Preferences (Theme, Font Family, Font Size, Default Shell) |
| `⌘=` / `⌘-` / `⌘0` | Zoom editor & terminal font size (`10px` – `26px`, reset `13px`) |

---

## Architecture

```mermaid
flowchart LR
  Finder["Finder / Open With\nfileTypes -> openFiles"] --> App["App.tsx\nMenu, Shortcuts, Quit, Windows"]
  CLI["scripts/aed\naed://open?ref=…"] --> App
  App --> Windows["src/windows.ts\nWhich window opens what"]
  App --> Workspace["src/workspace.ts\nWorkspace Tree + Git Status"]
  App --> Sidebar["src/Sidebar.tsx\nFiles + Git Diff Tree"]
  App --> Classify["src/classify.ts\n10-Kind Classifier + sips / Hex"]
  Classify --> Preview["src/PreviewPane.tsx\nCode / MD / Table / Diff / Media / PDF"]
  Preview --> Mermaid["src/mermaid.tsx\nOffscreen WebKit SVG -> 2x PNG"]
  App --> Terminal["src/TerminalPane.tsx\nPython pty.fork() + Ghostty Probe"]
```

| Path | Responsibility |
|---|---|
| [`App.tsx`](App.tsx) | The app root: its windows (editor windows, Settings, the UI gallery), opening from Finder and `aed://`, quitting |
| [`src/app/shell.ts`](src/app/shell.ts) | The menu bar and shortcuts every window shares, and where an external open goes |
| [`src/editor/`](src/editor) | One editor window (`EditorWindow`: workspace, tabs, terminal, toolbar, status bar) |
| [`src/windows.ts`](src/windows.ts) | Open windows, the active window, where an external open goes, and the per-window quit check |
| [`src/preferences.ts`](src/preferences.ts) | Theme, font, shell and Recent, shared by every window |
| [`src/workspace.ts`](src/workspace.ts) | Directory scanner, Git status/diff runner, external file references and `aed://open` links |
| [`src/classify.ts`](src/classify.ts) | 10-format file classifier, CSV/TSV/JSONL parser, Hex formatter, and `sips` PDF/image probe |
| [`src/PreviewPane.tsx`](src/PreviewPane.tsx) | Format-specific viewers (`CodeEditor`, `Markdown`, `DataTable`, `DiffView`, `Image`, `Video`, `Audio`, `QuickLookBody`, `Binary`) |
| [`src/mermaid.tsx`](src/mermaid.tsx) | Offline Mermaid syntax validator, offscreen WebKit SVG renderer, and 2x Retina PNG cache |
| [`src/TerminalPane.tsx`](src/TerminalPane.tsx) | Multi-tab PTY session manager, shell selector, and Ghostty config detector |
| [`src/Sidebar.tsx`](src/Sidebar.tsx) | Collapsible directory tree and Git working-tree change list |
| [`src/themes.ts`](src/themes.ts) | 8 color palettes, syntax token colors, and font stacks |
| [`scripts/`](scripts/) | `package-macos.sh` (wraps `nsh package`), the `aed` command, `set_default_handlers.m`, and the vendored runtime builds |

For persistence keys (`aed.*`), the `aed://open` link, the cache path (`~/Library/Caches/dev.byronwayne.aed/`) and packaging, see [`DESIGN.md`](DESIGN.md).

---

## Development

Requires [Native Shell (`nsh 0.6.1`)](https://nsh.dev) and Xcode Command Line Tools on macOS 14 or later (Apple Silicon):

```sh
nsh check                           # TypeScript 7 native typecheck (~0.2s)
nsh test --trace                    # Headless unit + desktop E2E test suite
nsh test App.tsx --target macos     # Real AppKit window integration test
nsh run --target macos              # Development host with hot reload
sh scripts/package-macos.sh         # Build, sign, install /Applications/Aed.app, and create DMG/ZIP (add --set-default to also register default handlers)
```

To register **Aed** as the macOS default handler for core document/data types (`.md`, `.txt`, `.json`, `.jsonl`, `.yaml`, `.toml`, `.csv`, `.tsv`), or for all supported source extensions:

```sh
sh scripts/package-macos.sh --set-default   # Core 8 document/data UTIs, after installing
# Or by hand, with more types:
clang -framework Foundation -framework CoreServices -framework UniformTypeIdentifiers \
  scripts/set_default_handlers.m -o /tmp/set_default_handlers
/tmp/set_default_handlers --all               # All 50+ code & document UTIs
/tmp/set_default_handlers md json             # Specific extensions only
```
