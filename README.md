<div align="center">

<img src=".github/assets/banner-en.jpg" alt="Gandi 3 — Scratch, rebuilt as a visual 2D game engine" width="100%">

**English** · [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-12E8E0?style=flat-square)](LICENSE) [![GitHub stars](https://img.shields.io/github/stars/kukemc/gandi3?style=flat-square&label=Stars&color=FFE600)](https://github.com/kukemc/gandi3/stargazers) [![Forks](https://img.shields.io/github/forks/kukemc/gandi3?style=flat-square&label=Forks&color=12E8E0)](https://github.com/kukemc/gandi3/forks) [![Open issues](https://img.shields.io/github/issues/kukemc/gandi3?style=flat-square)](https://github.com/kukemc/gandi3/issues) [![CI status on main](https://img.shields.io/github/actions/workflow/status/kukemc/gandi3/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/kukemc/gandi3/actions/workflows/ci.yml) [![Latest release](https://img.shields.io/github/v/release/kukemc/gandi3?style=flat-square&label=release&color=646CFF)](https://github.com/kukemc/gandi3/releases/latest) [![PRs welcome](https://img.shields.io/badge/PRs-welcome-FFE600?style=flat-square)](CONTRIBUTING.md)
<br>
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white) ![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black) ![Vite](https://img.shields.io/badge/Vite-5-646CFF?style=flat-square&logo=vite&logoColor=white) ![WebGPU](https://img.shields.io/badge/WebGPU-in--house_renderer-005A9C?style=flat-square&logo=webgpu&logoColor=white) ![pnpm](https://img.shields.io/badge/pnpm-workspace-F69220?style=flat-square&logo=pnpm&logoColor=white)

**[Launch Editor](https://gandi.kuke.ink/editor/)** · **[Documentation](https://gandi.kuke.ink/docs/en/)** · [Trailer](https://www.bilibili.com/video/BV1XvyTzqEdG) · [Website](https://gandi.kuke.ink) · [Contributing](CONTRIBUTING.md) · [Changelog](https://gandi.kuke.ink/docs/en/changelog)

<sub>[Workspace](#design-language-multi-window-and-custom-layouts) · [2D Engine](#built-in-2d-game-engine) · [Themes & Plugins](#custom-themes-plugins-and-extensions) · [Art & Audio](#built-in-art-and-audio-tools) · [Debugger](#debug-workbench-and-diagnostics) · [Performance](#compiler-clones-and-runtime-performance) · [Text & AI](#text-syntax-code-mode-and-ai-workflows) · [Getting Started](#getting-started) · [Star History](#star-history)</sub>

</div>

---

**Gandi 3** rebuilds Scratch—the visual block language millions learned to program with—into a **visual 2D game engine**. You still write logic with familiar blocks, backed by a modern design language, a dockable multi-window workspace, built-in 2D engine systems (physics, lighting, particles, tile maps, animation state machines, input, and a full debugger), and deep customization across themes, plugins, and extensions. Both the editor and runtime are engineered to stay smooth even on projects with tens of thousands of blocks.

Standard Scratch `.sb3` files and Gandi 2 projects open directly out of the box.

<div align="center">
<a href="https://www.bilibili.com/video/BV1XvyTzqEdG"><img src=".github/assets/en/trailer.jpg" alt="Watch the Gandi 3.0 trailer on Bilibili (3:25)" width="96%"></a>
<br>
<sub><a href="https://www.bilibili.com/video/BV1XvyTzqEdG">Watch the trailer on Bilibili</a> (on-screen text in Chinese)</sub>
</div>

<div align="center">
<img src=".github/assets/en/editor.png" alt="The Gandi 3 editor: sprites and block palette on the left, a workspace in the center, and the stage floating at the top right" width="96%">
</div>

## Core Features

### Design Language, Multi-Window and Custom Layouts

Gandi 3 is redesigned from the ground up around a cohesive, low-noise **game-engine design language**—unified hierarchy, crisp surfaces, optional glassmorphism, consistent context menus, and customizable shortcuts—built for long creative sessions.

- **Multi-Window, Multi-Target Editing:** Break out of Scratch's single-sprite view. Open workspaces, costume editors, or sound editors for multiple sprites side by side and **drag blocks, costumes, or sounds directly across windows**. Split a sprite's logic into multiple script pages and fold long scripts into named code frames.
- **Dockable Everything & Custom Layouts:** Stage, sprite tree, standalone block palette, workspaces, costumes, audio, assets, and debugger are all independent panels. Split, tab, float, edge-snap, or collapse any window into a mini bar; save named layouts (e.g. *Coding*, *Art*, *Level Design*), lock them against accidental drags, switch in one click, or share via import/export.
- **Multi-Scene Architecture:** Organize a game into separate scenes (menus, levels, boss arenas), each with its own stage, sprites, and variables. Run scenes concurrently in the background or render one inside another as a picture-in-picture view.
- **Fast Global Search & Quick Add:** Search live blocks across every sprite and scene (with pinyin matching), batch find-and-replace values or entire blocks, and middle-click **Quick Add** to turn a typed phrase into a ready-to-drop stack of blocks.

| Multi-window cross-sprite block dragging | Free-form split docking & custom layouts |
|:--|:--|
| <img src="packages/editor/docs/features/images/multi-workspace-2-drag.png" alt="Dragging a block directly from one sprite's workspace into another sprite's floating workspace"> | <img src="packages/editor/docs/features/images/dock-layout-5-drop-split.png" alt="Live split-pane docking zone while dragging a panel"> |

<div align="center">
<img src=".github/assets/en/search.png" alt="Global search rendering live block matches across every sprite" width="76%">
</div>

### Built-In 2D Game Engine

Configure core engine systems visually without boilerplate code—ready the moment you click the green flag:

| | |
|:--|:--|
| **2D Lighting**<br>Point, spot, and directional lights, real-time sprite shadows, normal maps, emission, and bloom. Pick a preset atmosphere and place a few lights to turn a scene into night, an interior, or a warm town square. | **Particles**<br>A full real-time VFX editor for fire, smoke, rain, snow, explosions, and magic—with multi-layer emitters, sub-emitters, and live preview. Attach effects to sprites or place them directly in a scene. |
| <img src=".github/assets/en/lighting.png" alt="2D lighting editor adjusting lights and shadows on a live stage"> | <img src=".github/assets/en/particles.png" alt="Particle editor previewing a campfire effect"> |
| **Animation**<br>Automatic clip detection from costume names, a timeline with event and property tracks, and state machines with transitions, blend spaces, layers, and parameters. Imports sprite sheets, Aseprite files, and GIFs. | **Tile Maps**<br>Square, isometric, and hex grids with terrain brushes, rule layers, and per-tile collisions and tags. Imports maps directly from Tiled, LDtk, and RPG Maker. |
| <img src=".github/assets/en/animation.png" alt="Animation state machine editor"> | <img src=".github/assets/en/tilemap.png" alt="Tile map editor"> |
| **Physics**<br>Rigid bodies, colliders, joints, fluids, soft bodies, ropes, and force fields. Configure physical behavior visually in the rig editor—no glue scripts needed. | **Input System**<br>Action-based input abstraction with rebindable keys, key groups, gamepad support, on-screen touch controls, and a ready-to-use in-game keybindings screen. |

### Custom Themes, Plugins and Extensions

Every layer of Gandi 3—from visual appearance and block geometry to editor UI and engine capabilities—is designed to be freely customized and extended.

- **Theme Engine & Theme Studio:** Far more than a dark/light toggle. Ships with **11 distinct presets** (*Dark, Light, Deep Sea, Pine, Amethyst Glass, Ember, Warm Sand, Morning Mist, High Contrast, Terminal Pixel,* and *Candy*). **Theme Studio** exposes core palettes, corner radius, shadows, glass blur, motion intensity, fonts, background images, UI sound effects, and even **Scratch block geometry** (unit scale, notch height/width, corner radius, hat curve, input roundness, and category colors)—all exportable and shareable.

| Candy preset: pastel surfaces, pill geometry & soft glass | Pixel preset: monospace terminal & sharp 90° blocks |
|:--|:--|
| <img src="packages/editor/docs/features/images/theme-8-preset-candy.png" alt="Candy theme with pastel palette and rounded pill blocks"> | <img src="packages/editor/docs/features/images/theme-9-preset-pixel.png" alt="Pixel theme with monospace font and sharp rectangular blocks"> |

- **Editor Plugin SDK:** Extend the **editor itself** via URL or local `.js` files using the same versioned [`ctx.editor` SDK](packages/editor/docs/features/plugin-editor-api.md) that powers built-in enhancements (batch block marquee selection, searchable dropdowns, jump-to-custom-block definition, and multi-line block input editors). Plugins can register **native dockable/floating panels, top-bar buttons, settings pages, commands, and shortcuts**, and programmatically manipulate layouts, themes, scenes, and the workspace—with automatic cleanup on unload.

```js
window.MyGandiPlugin = {
    id: 'me.hello-panel',
    name: 'Hello Panel',
    setup(ctx) {
        ctx.registerPanel('main', 'Hello Panel', host => {
            host.textContent = `Sprites: ${ctx.vm.runtime.targets.length}`;
        });
        ctx.registerEntry({
            id: 'open',
            label: 'Hello Panel',
            onClick: () => ctx.openPanel('main', true)
        });
    }
};
```

- **Open Extension Library & Engine Extension API:** Compatible with Scratch, Gandi, and community extensions—browse and install from the built-in Extension Library or load any custom extension URL/file. Beyond adding blocks, third-party extensions can use the **[Engine Extension API](packages/editor/docs/features/engine-api.md)** (`window.__gandi3Engine`) to mount native inspector sections, custom tools, stage overlays, and scene settings right inside the editor—the exact same API powering Gandi 3's own physics, lighting, and particle engines.

<div align="center">
<img src="packages/editor/docs/features/images/extensions-1-library.png" alt="Built-in Extension Library with search and category filters" width="92%">
</div>

### Built-In Art and Audio Tools

- **Costume Editor:** An infinite-canvas vector and bitmap editor with layers, boolean path operations, masks, blend modes, text on a path, onion skinning, tweens, and WebM export. GIFs and videos work natively as costumes.
- **Music Workstation:** A multi-track arranger, piano roll, per-track mixer with effect chains, a SoundFont instrument library, and a waveform editor.

<div align="center">
<img src=".github/assets/en/paint.png" alt="Costume editor" width="88%">
</div>

### Debug Workbench and Diagnostics

An 11-tab **Debug Workbench** built to surface both logic bugs and frame drops:

- **Breakpoints & Stepping:** Step in, step over, and step out, alongside conditional, variable, broadcast, and clone breakpoints.
- **Profiling & Inspection:** Frame performance recording, live watch expressions, render statistics, and memory inspection.
- **Automated Diagnostics & Live Overlays:** 13 built-in diagnostic rules explain what is slowing your project down and how to fix it, complemented by an F3-style on-stage overlay and a static **Problems** panel while you edit.

<div align="center">
<img src=".github/assets/en/debug.png" alt="Debug workbench overview and performance diagnostics" width="66%">
</div>

### Compiler, Clones and Runtime Performance

Gandi 3 deeply re-engineered the VM compiler, thread scheduler, clone lifecycle, broadcast dispatch, renderer, and block workspace for large-scale projects. Every number below comes from measured before-and-after runs on the same machine; see the [editor](packages/editor/docs/features/performance-editor.md) and [runtime](packages/editor/docs/features/performance-runtime.md) performance reports for methodology and full benchmarks.

- **Deep VM Compiler Optimizations:** Project-wide unboxed numeric variable slots, constant folding, custom-block inlining, and constant-argument specialization; non-yielding scripts and `forever` loop bodies compile into plain JS functions (eliminating generator resume overhead); synchronous direct calls, monomorphic argument shapes, and inline `compile` templates accelerate extension-heavy loops by **2–7×**.
- **10,000+ Clones & High-Churn Particle Loops:** Per-sprite thread tracking and two-ended removal eliminate O(N) full-table scans when spawning or deleting clones—over **10,000–11,450 active clones** run at a locked **60 fps**, and 5,000-clone particle churn (100 spawned & deleted per frame) stays at **57–60 fps**.
- **Indexed Broadcasts & Zero-Churn Scheduling:** Per-broadcast receiver caching, incremental thread-table maintenance, compiled-artifact reuse across threads, and reduced short-lived GC pressure lift a broadcast-driven action engine (2,700 new threads and 34,000 extension calls per frame) from **25 fps to 60–76 fps**.
- **In-House WebGPU Renderer with WebGL 2 Fallback:** The rendering engine is written from the ground up for Gandi 3. Sprites live in one GPU-readable table and share a costume atlas, so neighbouring sprites on a layer draw in a single call; split screens, minimaps and parallax run through the same path, and the stage recovers by itself after the GPU device is lost.
- **Large-Workspace Viewport Culling:** Three-tier SVG block culling with hysteresis and incremental DOM diffing keeps a single **19,899-block** sprite smooth to pan and zoom.

| Benchmark | Before | Gandi 3 |
|:--|--:|--:|
| Zoom a sprite with **19,899 blocks** | 1,679 ms / frame | **17 ms** (97×) |
| DOM nodes in that workspace | 106,690 | **3,345** (32×) |
| **10,000 clones**, each running its own script (60 / 120 cap) | 38 fps | **60 / 97 fps** |
| **11,450 bouncing clones** stress test | ~5 fps | **60 fps** (locked) |
| **5,000 clones**, spawning & deleting 100 per frame | 30–38 fps | **57–60 fps** |
| Broadcast-driven action engine (2,700 threads & 34k ext calls / frame) | 25 fps | **60–76 fps** |
| Software raytracer written in blocks | 2.3 fps | **7.9 fps** (3.4×) |
| Canvas-extension project (120 fps cap) | 30 fps | **118 fps** (3.9×) |

### Text Syntax, Code Mode and AI Workflows

- **Block Text Syntax:** Every script converts losslessly to a JavaScript-like text syntax and compiles back into identical blocks. Control flow, operators, variables, and lists read like familiar code.
- **Code Mode (Experimental):** Edit a script page directly as text with autocompletion and debugger integration.
- **[Gandi CLI](packages/cli):** Connect AI coding agents such as Claude Code and Codex directly to the project open in your browser. Agents can create sprites, write blocks, draw costumes, configure physics and lighting, then run the game headlessly, capture screenshots, and verify runtime variables before handing the result back.

```js
const score = stage.variable("score", 0);

when.flagclicked(() => {
    score = 0;
    repeat(10, () => {
        motion.movesteps(10);
        if (sensing.touchingobject("_edge_")) {
            score += 1;
            looks.say(`bounced ${score} times`);
        }
    });
});
```

```sh
npm install -g @kukemc/gandi-cli
gandi up          # connect to the editor open in your browser
```

### More Capabilities

- **Collaboration & Version History:** Real-time multiplayer editing (live collaborator cursors and per-user undo), automatic version history, and a project-level asset library.
- **Embedded Code Files:** Store and edit JS, Python, JSON, GLSL, and other text/code files directly inside `.sb3` projects with Monaco Editor.
- **Expressive Blocks:** Expandable-argument blocks (`➕` / `➖`) and enhanced custom blocks supporting C shapes, return values, custom colors, and async execution.
- **Bilingual & Touch-Ready:** Native English and Simplified Chinese interface with full tablet touch support.

**[Browse the full feature documentation →](https://gandi.kuke.ink/docs/en/)**

## Getting Started

Requires [Node.js](https://nodejs.org) 20+ and [pnpm](https://pnpm.io) 9 (run `corepack enable` to activate the matching pnpm version).

```sh
git clone https://github.com/kukemc/gandi3.git
cd gandi3
pnpm install
pnpm dev          # start the editor at http://localhost:5173
```

Common workspace commands:

```sh
pnpm typecheck                      # type-check the editor
pnpm test                           # run runtime and CLI unit tests
pnpm build                          # production build (engine extensions + editor)
pnpm build:blocks                   # recompile the block engine with Closure Compiler (see packages/blocks)
```

## Repository Structure

Gandi 3 uses a pnpm monorepo organized by engine subsystem so cross-cutting changes can land in a single pull request:

```
packages/
  editor/    Editor UI: Vite + React + TypeScript
  vm/        Runtime: threads, scheduler, compiler, scenes, tile maps, animation, input
  render/    In-house WebGPU / WebGL 2 rendering engine: sprites, tile maps, lighting, cameras, tilted 3D view
  blocks/    Block editor, forked from scratch-blocks (Blockly)
  fx/        Lighting, particle, and physics engine extensions
  cli/       Gandi CLI for AI agents (published to npm as @kukemc/gandi-cli)
tests/e2e/   Browser acceptance tests
examples/    Sample projects
```

Feature documentation lives in [`packages/editor/docs/features`](packages/editor/docs/features/README.md). The hosted online services (collaboration backend, community workshop, and website) are maintained separately and are not included in this repository.

## Why Gandi 3

I'm an independent developer who genuinely loves Scratch. Visual blocks remain the most approachable way to program I know—direct manipulation, immediate feedback, and clear logic make building things a joy. Yet the moment you try to build a full-scale game, the ceiling shows up quickly: there is no built-in physics, 2D lighting, scene management, tile maps, or real debugger, and a single sprite with ten thousand blocks brings the editor to a crawl.

**Gandi 3 aims to bring a Godot- or Unity-caliber 2D game engine workflow to Scratch**—so newcomers can start in minutes and ship real games with the blocks they already know. A solid foundation is already in place, though there is still plenty left to build; that is why the entire engine and editor are open-sourced under the **MIT License** so the Scratch community can shape it together.

> **Note:** Gandi 3 is an independent open-source project supported and sponsored by **[Cocrea](https://www.cocrea.world)**. It is not affiliated with or endorsed by the Scratch Foundation.

## Official Partner & Sponsor

Gandi 3 is proudly supported and sponsored by **[Cocrea](https://www.cocrea.world)**, where it serves as a core creation tool for the community.

## Contributing

Contributions of every size matter—whether fixing a typo, improving translations, writing documentation, creating a plugin or example project, reporting a bug, or building a new engine system.

- Read the **[Contributing Guide](CONTRIBUTING.md)** for development setup, code conventions, and pull request guidelines.
- Browse issues labeled `good first issue` to find approachable starting points.
- Follow our **[Code of Conduct](CODE_OF_CONDUCT.md)**.
- Found a security vulnerability? Please report it privately via **[SECURITY.md](SECURITY.md)** rather than opening a public issue.

## Contributors

Thanks to everyone who has contributed to Gandi 3!

<a href="https://github.com/kukemc/gandi3/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=kukemc/gandi3" alt="Contributors to Gandi 3">
</a>

## Star History

<div align="center">
<a href="https://www.star-history.com/#kukemc/gandi3&amp;type=date&amp;legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=kukemc/gandi3&amp;type=date&amp;legend=top-left&amp;theme=dark">
    <img src="https://api.star-history.com/chart?repos=kukemc/gandi3&amp;type=date&amp;legend=top-left" alt="Cumulative GitHub stars for Gandi 3 over time" width="88%">
  </picture>
</a>
</div>

## Acknowledgements

Gandi 3 stands on the shoulders of the open-source Scratch ecosystem. Our sincere thanks to the projects and teams that made this possible:

- **[Scratch Foundation](https://scratch.mit.edu)** · [GitHub](https://github.com/scratchfoundation)<br>
  For creating Scratch and open-sourcing its runtime, renderer, and block architecture—inspiring millions of creators around the world. Gandi 3 builds directly upon [`scratch-vm`](https://github.com/scratchfoundation/scratch-vm), [`scratch-blocks`](https://github.com/scratchfoundation/scratch-blocks), and [`scratch-parser`](https://github.com/scratchfoundation/scratch-parser). Its early versions drew the stage with [`scratch-render`](https://github.com/scratchfoundation/scratch-render), whose behavior our own renderer still follows for compatibility.
- **[TurboWarp](https://turbowarp.org)** · [GitHub](https://github.com/TurboWarp)<br>
  For pioneering the Scratch compiler and runtime optimizations that dramatically expanded what Scratch projects can run. Gandi 3's runtime draws directly on [`TurboWarp/scratch-vm`](https://github.com/TurboWarp/scratch-vm) and `@turbowarp/*` packages.
- **[Gandi-IDE](https://github.com/Gandi-IDE)**<br>
  For open-sourcing runtime and renderer enhancements built for ambitious projects and helping grow the Scratch creator community, including [`Gandi-IDE/scratch-vm`](https://github.com/Gandi-IDE/scratch-vm) and [`Gandi-IDE/scratch-render`](https://github.com/Gandi-IDE/scratch-render).
- **[Google Blockly](https://developers.google.com/blockly)** · [GitHub](https://github.com/google/blockly)<br>
  For building the extensible visual programming library that underpins `scratch-blocks` and Gandi 3's block workspace.

We are also grateful to the broader open-source community and every contributor who reports issues, shares ideas, or submits pull requests.

## License

Gandi 3 is open-sourced under the **[MIT License](LICENSE)**.

This includes the rendering engine (`packages/render`), which is developed in-house. Directories derived from upstream projects retain their original open-source licenses:

- **Runtime** (`packages/vm`): **[MPL-2.0](packages/vm/LICENSE)** (`scratch-parser` under BSD-3-Clause)
- **Block Editor** (`packages/blocks`): **[Apache-2.0](packages/blocks/LICENSE)**

See **[COPYRIGHT.md](COPYRIGHT.md)** for full directory-level attributions and bundled asset licenses.

"Scratch" is a trademark of the Scratch Foundation. Gandi 3 is not affiliated with or endorsed by the Scratch Foundation.

The MIT License applies to the source code only and **does not grant any trademark or branding rights**. The **"Gandi"** name, the Gandi logo, and related visual brand assets are the copyright and trademark property of **[Cocrea](https://www.cocrea.world)**. Derivatives and third-party commercial distributions may not use these names or logos, or imply official endorsement, without prior written permission.

<div align="center">
<br>
<sub>If Gandi 3 helps you build something you're proud of, consider leaving a ⭐ so more creators can find it.</sub>
</div>
