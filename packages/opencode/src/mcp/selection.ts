import { Global } from "@opencode-ai/core/global"
import { Option, Schema } from "effect"
import fs from "fs/promises"
import path from "path"

// Which MCP servers connect, remembered across launches. A server that is not connected contributes no
// tool definitions, so turning unused servers off keeps them out of the model's context.
//
// "all" connects every configured server except the ones in `disabled` (servers added later join it).
// "selected" connects only the ones in `enabled` (servers added later stay off). In "all", `enabled`
// also turns on a server its config disables.
export const Info = Schema.Struct({
  mode: Schema.Literals(["all", "selected"]),
  enabled: Schema.Array(Schema.String),
  disabled: Schema.Array(Schema.String),
}).annotate({ identifier: "MCPSelection" })
export type Info = typeof Info.Type

export const ALL: Info = { mode: "all", enabled: [], disabled: [] }
export const NONE: Info = { mode: "selected", enabled: [], disabled: [] }

export function only(names: readonly string[]): Info {
  return { mode: "selected", enabled: [...new Set(names)], disabled: [] }
}

export function file() {
  return path.join(Global.Path.state, "mcp-selection.json")
}

/** The saved selection; a missing or unreadable file means the default, every configured server. */
export async function read(target = file()) {
  const text = await fs.readFile(target, "utf8").catch(() => "")
  return Option.getOrElse(Schema.decodeUnknownOption(Schema.fromJsonString(Info))(text), () => ALL)
}

export async function write(selection: Info, target = file()) {
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, JSON.stringify(selection, null, 2) + "\n")
}

export function isEnabled(selection: Info, name: string, config: { enabled?: boolean }) {
  if (selection.enabled.includes(name)) return true
  if (selection.disabled.includes(name)) return false
  return selection.mode === "all" && config.enabled !== false
}

/** Records one server turned on or off, keeping the mode, so a later launch connects the same set. */
export function toggle(selection: Info, name: string, on: boolean): Info {
  const enabled = selection.enabled.filter((item) => item !== name)
  const disabled = selection.disabled.filter((item) => item !== name)
  return {
    mode: selection.mode,
    enabled: on ? [...enabled, name] : enabled,
    disabled: on ? disabled : [...disabled, name],
  }
}

export * as McpSelection from "./selection"
