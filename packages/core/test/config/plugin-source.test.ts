import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer, Logger, Schema } from "effect"
import { Config } from "@opencode/core/config"
import { ConfigPluginSource } from "@opencode/core/config/plugin/source"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Location } from "@opencode/core/location"
import { AbsolutePath } from "@opencode/core/schema"
import { Directory, Document, Info, type Entry } from "@opencode/schema/config"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { location } from "../fixture/location"
import { tmpdir } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.merge(AppNodeBuilder.build(LayerNode.group([FSUtil.node])), Watcher.testLayer))
const decode = Schema.decodeUnknownSync(Info)

const load = (directory: string, home: string, plugins: readonly unknown[], roots: readonly Entry[] = []) =>
  Effect.gen(function* () {
    const source = yield* ConfigPluginSource.Service
    return yield* source.operations()
  }).pipe(
    Effect.scoped,
    Effect.provide(ConfigPluginSource.layer),
    Effect.provide(Config.testLayer([...roots, new Document({ type: "document", info: decode({ plugins }) })])),
    Effect.provideService(Global.Service, Global.Service.of({ ...Global.make(), home })),
    Effect.provideService(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(directory) }))),
  )

describe("ConfigPluginSource", () => {
  it.live("expands ~ and ~/ plugin paths to the home directory", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const home = path.join(tmp.path, "home")
          const plugin = path.join(home, "rel/p")
          yield* Effect.promise(async () => {
            await fs.mkdir(plugin, { recursive: true })
            await Bun.write(path.join(home, "index.js"), "export default { id: 'home-probe', setup() {} }\n")
            await Bun.write(path.join(plugin, "index.js"), "export default { id: 'probe', setup() {} }\n")
          })
          const operations = yield* load(tmp.path, home, [{ package: "~/rel/p" }, { package: "~" }, { package: "~other/p" }])
          expect(operations).toEqual([
            expect.objectContaining({ type: "add", target: plugin }),
            expect.objectContaining({ type: "add", target: home }),
            expect.objectContaining({ type: "add", target: "~other/p" }),
          ])
        }),
      ),
    ),
  )

  it.live("expands Windows backslash home paths only for Windows homes", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const win = yield* load(tmp.path, "C:\\Users\\opencode-nonexistent", [
            { package: "~\\rel\\p" },
            { package: "~/rel/p" },
            { package: "~" },
            { package: "~other\\p" },
          ])
          expect(win).toEqual([
            expect.objectContaining({ type: "add", target: "C:\\Users\\opencode-nonexistent\\rel\\p" }),
            expect.objectContaining({ type: "add", target: "C:\\Users\\opencode-nonexistent\\rel\\p" }),
            expect.objectContaining({ type: "add", target: "C:\\Users\\opencode-nonexistent" }),
            expect.objectContaining({ type: "add", target: "~other\\p" }),
          ])

          const posix = yield* load(tmp.path, "/home/opencode-nonexistent", [{ package: "~\\rel\\p" }])
          expect(posix).toEqual([expect.objectContaining({ type: "add", target: "~\\rel\\p" })])
        }),
      ),
    ),
  )

  it.live("warns about a configured plugin directory without an entrypoint", () => {
    const warnings: unknown[] = []
    const logger = Logger.make(({ logLevel, message }) => {
      if (logLevel === "Warn") warnings.push(message)
    })
    return Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const empty = path.join(tmp.path, "empty")
          const server = path.join(tmp.path, "server")
          const tui = path.join(tmp.path, "tui")
          const native = path.join(tmp.path, "native")
          const root = path.join(tmp.path, ".opencode")
          yield* Effect.promise(async () => {
            await fs.mkdir(empty)
            await fs.mkdir(path.join(root, "plugins", "helpers"), { recursive: true })
            await Bun.write(path.join(server, "index.js"), "export default { id: 'server', setup() {} }\n")
            await Bun.write(path.join(tui, "tui.js"), "export default { id: 'tui', setup() {} }\n")
            await Bun.write(path.join(native, "plugin.toml"), 'id = "native"\ncontract = "2.0"\n')
          })
          const operations = yield* load(
            tmp.path,
            tmp.path,
            [empty, server, tui, native],
            [new Directory({ type: "directory", path: AbsolutePath.make(root) })],
          )
          expect(operations).toEqual([expect.objectContaining({ type: "add", target: server })])
          expect(warnings).toEqual([["ignoring configured plugin directory without an entrypoint", { target: empty }]])
        }),
      ),
      Effect.provide(Logger.layer([logger])),
    )
  })
})
