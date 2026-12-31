import { expect, test } from "bun:test"
import type { OpenCodeClient } from "@opencode/client"
import { Effect, Exit } from "effect"
import { PluginsNotLoadedError, waitForModel, waitForPlugins } from "../src/services/plugin-startup"

const client = (list: () => Promise<{ data: unknown[] }>) => ({ plugin: { list } }) as unknown as OpenCodeClient

test("waits until plugins are listed", async () => {
  let calls = 0
  const exit = await Effect.runPromiseExit(
    waitForPlugins(
      client(async () => ({ data: ++calls < 3 ? [] : [{}] })),
      "/project",
    ),
  )
  expect(Exit.isSuccess(exit)).toBe(true)
  expect(calls).toBe(3)
})

test("fails instead of returning silently when plugins never finish loading", async () => {
  const error = await Effect.runPromise(
    Effect.flip(
      waitForPlugins(
        client(async () => ({ data: [] })),
        "/project",
        "100 millis",
      ),
    ),
  )
  expect(error).toBeInstanceOf(PluginsNotLoadedError)
  expect(error.message).toBe("No plugins were active in /project after 100ms, so the result would be incomplete")
})

test("leaves a failed request to the read that follows", async () => {
  const exit = await Effect.runPromiseExit(
    waitForPlugins(
      client(() => Promise.reject(new Error("offline"))),
      "/project",
    ),
  )
  expect(Exit.isSuccess(exit)).toBe(true)
})

const models = (list: () => Promise<{ data: { providerID: string; id: string }[] }>) =>
  ({ model: { list } }) as unknown as OpenCodeClient
const qwen = { providerID: "ollama", id: "qwen3:8b" }

test("waits until the model is listed, not just its provider or other models", async () => {
  const lists = [[], [{ providerID: "opencode", id: "qwen3:8b" }], [{ providerID: "ollama", id: "gemma3:4b" }], [qwen]]
  let calls = 0
  await Effect.runPromise(
    waitForModel(
      models(async () => ({ data: lists[calls++] })),
      "/project",
      qwen,
    ),
  )
  expect(calls).toBe(4)
})

test("stops waiting for a model that never appears or a request that fails", async () => {
  let calls = 0
  await Effect.runPromise(
    waitForModel(
      models(async () => ({ data: (calls++, []) })),
      "/project",
      qwen,
      "250 millis",
    ),
  )
  expect(calls).toBeGreaterThan(1)
  await Effect.runPromise(
    waitForModel(
      models(() => Promise.reject(new Error("offline"))),
      "/project",
      qwen,
    ),
  )
})
