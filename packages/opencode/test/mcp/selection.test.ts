import { describe, expect, test } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { McpSelection } from "../../src/mcp/selection"

describe("McpSelection", () => {
  test("reads the default when the file is missing or damaged", async () => {
    const file = path.join(path.dirname(McpSelection.file()), "selection-damaged.json")
    expect(await McpSelection.read(file)).toEqual(McpSelection.ALL)
    await fs.writeFile(file, `{ "mode": "some" }`)
    expect(await McpSelection.read(file)).toEqual(McpSelection.ALL)
    await McpSelection.write(McpSelection.only(["a", "a", "b"]), file)
    expect(await McpSelection.read(file)).toEqual({ mode: "selected", enabled: ["a", "b"], disabled: [] })
    await fs.rm(file)
  })

  test("decides each server from the mode, the lists and the server's own config", () => {
    const all = McpSelection.toggle(McpSelection.toggle(McpSelection.ALL, "noisy", false), "optin", true)
    expect(all).toEqual({ mode: "all", enabled: ["optin"], disabled: ["noisy"] })
    expect(McpSelection.isEnabled(all, "other", {})).toBe(true)
    expect(McpSelection.isEnabled(all, "noisy", {})).toBe(false)
    expect(McpSelection.isEnabled(all, "off-in-config", { enabled: false })).toBe(false)
    expect(McpSelection.isEnabled(all, "optin", { enabled: false })).toBe(true)

    const picked = McpSelection.toggle(McpSelection.NONE, "github", true)
    expect(McpSelection.isEnabled(picked, "github", {})).toBe(true)
    // In "selected" mode a server nobody picked stays off, including ones added later.
    expect(McpSelection.isEnabled(picked, "added-later", {})).toBe(false)
    expect(McpSelection.toggle(picked, "github", false)).toEqual({
      mode: "selected",
      enabled: [],
      disabled: ["github"],
    })
  })
})
