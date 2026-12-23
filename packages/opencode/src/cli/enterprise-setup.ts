import * as prompts from "@clack/prompts"
import { EnterprisePolicy } from "@opencode-ai/core/enterprise-policy"
import { Flag } from "@opencode-ai/core/flag/flag"
import { Global } from "@opencode-ai/core/global"
import { applyEdits, modify, parse } from "jsonc-parser"
import { existsSync } from "fs"
import fs from "fs/promises"
import path from "path"

// The enterprise gateway's URL, key and models change too often to ship in a build, so each user
// connects it once. This module stays free of the Config service on purpose: the TUI command runs
// it before starting the worker, and must not pull the config graph into the UI thread.

/** The file setup writes: the one OPENCODE_CONFIG names (the Windows MSI sets it), else the global config. */
export function configFile() {
  if (Flag.OPENCODE_CONFIG) return Flag.OPENCODE_CONFIG
  // Same candidates, in the same order, as Config's own global file lookup.
  const candidates = ["opencode.jsonc", "opencode.json", "config.json"].map((file) =>
    path.join(Global.Path.config, file),
  )
  return candidates.find((file) => existsSync(file)) ?? candidates[0]
}

/**
 * Runs on every interactive launch. With no gateway configured it starts setup. When a config that
 * names a gateway already exists, it asks once per file whether to keep using it, so an upgrade or a
 * config carried over from another install is confirmed instead of silently taken or overwritten.
 */
export async function firstRun(marker = markerFile()) {
  const found = await existing()
  if (!found) return run()
  if (await acknowledged(found.file, marker)) return true

  prompts.intro("Existing OpenCode configuration found")
  prompts.note(
    [`File:    ${found.file}`, `Gateway: ${found.baseURL}`, `Model:   ${found.model ?? "(not set)"}`].join("\n"),
  )
  const keep = await prompts.select({
    message: "Continue with this configuration?",
    options: [
      { value: true, label: "Yes, use it" },
      { value: false, label: "No, set up the gateway again" },
    ],
  })
  // Cancelling leaves the question for the next launch; OpenCode still opens with the config as is.
  if (prompts.isCancel(keep)) return false
  if (!keep) return run(found.file, marker)
  await acknowledge(found.file, marker)
  prompts.outro("Using the existing configuration. Run `opencode setup` to change it.")
  return true
}

/** Config files OpenCode reads, highest precedence first: OPENCODE_CONFIG is merged over the global files. */
export function candidateFiles() {
  return [
    ...(Flag.OPENCODE_CONFIG ? [Flag.OPENCODE_CONFIG] : []),
    ...["opencode.jsonc", "opencode.json", "config.json"].map((file) => path.join(Global.Path.config, file)),
  ]
}

/** The first config file that names a gateway for the enterprise provider, if any. */
export async function existing(candidates = candidateFiles()) {
  const configs = await Promise.all(
    candidates.map(async (file) => ({ file, config: parse(await fs.readFile(file, "utf8").catch(() => "")) })),
  )
  const found = configs.find(
    (item) => typeof item.config?.provider?.[EnterprisePolicy.PROVIDER_ID]?.options?.baseURL === "string",
  )
  if (!found) return undefined
  return {
    file: found.file,
    baseURL: found.config.provider[EnterprisePolicy.PROVIDER_ID].options.baseURL as string,
    model: typeof found.config.model === "string" ? found.config.model : undefined,
  }
}

/** Where the config files the user has already confirmed are recorded. */
export function markerFile() {
  return path.join(Global.Path.state, "enterprise-setup.json")
}

export async function acknowledged(file: string, marker = markerFile()) {
  return (await readAcknowledged(marker)).includes(normalize(file))
}

export async function acknowledge(file: string, marker = markerFile()) {
  const files = await readAcknowledged(marker)
  if (files.includes(normalize(file))) return
  await fs.mkdir(path.dirname(marker), { recursive: true })
  await fs.writeFile(marker, JSON.stringify({ acknowledged: [...files, normalize(file)] }, null, 2) + "\n")
}

async function readAcknowledged(marker: string) {
  const content = parse(await fs.readFile(marker, "utf8").catch(() => ""))
  const files: unknown = content?.acknowledged
  return Array.isArray(files) ? files.filter((file): file is string => typeof file === "string") : []
}

// Windows paths compare case-insensitively.
function normalize(file: string) {
  const resolved = path.resolve(file)
  return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

export async function run(target = configFile(), marker = markerFile()) {
  prompts.intro("Connect your organization's AI gateway")
  const url = await prompts.text({
    message: "Gateway URL",
    placeholder: "https://llm-gateway.example.com/v1",
    validate: validateURL,
  })
  if (prompts.isCancel(url)) return cancelled()
  const apiKey = await prompts.password({ message: "API key (leave empty if the gateway needs none)" })
  if (prompts.isCancel(apiKey)) return cancelled()

  const gateway = endpoints(url)
  const spinner = prompts.spinner()
  spinner.start("Fetching the models your key can use...")
  const models = await listModels(gateway.models, apiKey ?? "").then(
    (ids) => {
      spinner.stop(`Found ${ids.length} model${ids.length === 1 ? "" : "s"}`)
      return ids
    },
    (error) => {
      spinner.stop("Could not list models", 1)
      prompts.log.warn(failureHint(error))
      return [] as Model[]
    },
  )
  const model = models.length
    ? await prompts.select({ message: "Model", options: models.map((item) => ({ value: item.id, label: item.id })) })
    : await prompts.text({ message: "Model name", validate: (value) => (value?.trim() ? undefined : "Required") })
  if (prompts.isCancel(model)) return cancelled()

  // Without a context window OpenCode reserves 32k output tokens per request and never compacts on
  // its own, which a smaller gateway model rejects on every turn. Ask when the gateway does not say.
  const reported = models.find((item) => item.id === model.trim())?.context
  const context =
    reported ??
    (await prompts.text({
      message: `Context window of ${model.trim()} in tokens (ask your administrator if unsure)`,
      initialValue: String(DEFAULT_CONTEXT),
      validate: validateContext,
    }))
  if (prompts.isCancel(context)) return cancelled()

  const file = await write(
    {
      baseURL: gateway.baseURL,
      apiKey: apiKey ?? "",
      model: model.trim(),
      models,
      context: Number(context),
    },
    target,
  )
  // A config the user has just written needs no "keep it?" question on the next launch.
  await acknowledge(file, marker)
  prompts.outro(`Saved to ${file}. Run \`opencode setup\` again to change it.`)
  return true
}

function cancelled() {
  prompts.cancel("Gateway not configured. Run `opencode setup` whenever you are ready.")
  return false
}

/** A model the gateway lists, with its context window when the gateway reports one. */
type Model = { id: string; context?: number }

/** Used for models whose context window the gateway does not report and the user did not change. */
export const DEFAULT_CONTEXT = 32_768

export async function listModels(url: string, apiKey: string) {
  const response = await fetch(url, {
    headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`The gateway answered ${response.status} ${response.statusText}`)
  const body: unknown = await response.json()
  const data = typeof body === "object" && body !== null && "data" in body && Array.isArray(body.data) ? body.data : []
  return data
    .flatMap((item: unknown): Model[] => {
      if (typeof item !== "object" || item === null || !("id" in item) || typeof item.id !== "string" || !item.id)
        return []
      const context = reportedContext(item)
      return [context ? { id: item.id, context } : { id: item.id }]
    })
    .toSorted((a, b) => a.id.localeCompare(b.id))
}

// OpenAI's own model list has no context window; vLLM, LM Studio, OpenRouter and Groq each add one
// under a different name.
function reportedContext(item: object) {
  const fields = item as Record<string, unknown>
  return ["max_model_len", "context_length", "context_window", "max_context_length"]
    .map((key) => fields[key])
    .find((value): value is number => typeof value === "number" && Number.isInteger(value) && value > 0)
}

export async function write(
  input: { baseURL: string; apiKey: string; model: string; models: readonly Model[]; context: number },
  file = configFile(),
) {
  const current = await fs.readFile(file, "utf8").catch(() => "")
  const provider = ["provider", EnterprisePolicy.PROVIDER_ID]
  // Every model the key can use is written, so switching models later needs no second setup. A
  // typed model that the gateway did not list is kept as well. Each gets a limit, because without one
  // OpenCode asks for 32k output tokens and never compacts, which small context windows reject.
  const models = [...input.models, { id: input.model }].filter(
    (item, index, all) => all.findIndex((other) => other.id === item.id) === index,
  )
  const edits: [string[], unknown][] = [
    [["$schema"], parse(current)?.$schema ?? EnterprisePolicy.configSchemaURL(process.env)],
    [[...provider, "name"], EnterprisePolicy.PROVIDER_NAME],
    [[...provider, "npm"], "@ai-sdk/openai-compatible"],
    [[...provider, "options", "baseURL"], input.baseURL],
    [[...provider, "options", "apiKey"], input.apiKey || undefined],
    [[...provider, "models"], Object.fromEntries(models.map((item) => [item.id, entry(item, input.context)]))],
    // "provider/model" is split on the first slash, so gateway IDs that contain slashes stay intact.
    [["model"], `${EnterprisePolicy.PROVIDER_ID}/${input.model}`],
    [["small_model"], `${EnterprisePolicy.PROVIDER_ID}/${input.model}`],
  ]
  const next = edits.reduce(
    (content, [key, value]) =>
      applyEdits(content, modify(content, key, value, { formattingOptions: { tabSize: 2, insertSpaces: true } })),
    current.trim() ? current : "{}\n",
  )
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, next.endsWith("\n") ? next : `${next}\n`)
  return file
}

// A quarter of the window, capped at 8k, leaves room for the conversation and keeps replies whole.
function entry(model: Model, fallback: number) {
  const context = model.context ?? fallback
  return { name: model.id, limit: { context, output: Math.min(8192, Math.floor(context / 4)) } }
}

export function validateContext(value: string | undefined) {
  const tokens = Number(value?.trim())
  if (!Number.isInteger(tokens) || tokens < 1024) return "Enter the number of tokens, for example 32768"
  return undefined
}

/** Normalizes what the user typed into the chat base URL and the model-list URL. */
export function endpoints(input: string) {
  const url = new URL(input.trim())
  const base = `${url.origin}${url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "")}`
  return { baseURL: `${base}/v1`, models: `${base}/v1/models` }
}

export function validateURL(value: string | undefined) {
  const input = value?.trim()
  if (!input) return "Required"
  if (!URL.canParse(input)) return "Enter a full URL, for example https://llm-gateway.example.com/v1"
  if (!["http:", "https:"].includes(new URL(input).protocol)) return "The URL must start with http:// or https://"
  if (!EnterprisePolicy.isBaseURLAllowed(input))
    return "This host is not allowed by your organization's policy. Ask your administrator for the gateway address."
  return undefined
}

function failureHint(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error)
  if (/certificate/i.test(detail))
    return `${detail}\nThe gateway uses a certificate this machine does not trust. OpenCode Private trusts the operating system's certificate store, so ask IT to install your organization's root CA there, or point NODE_EXTRA_CA_CERTS at a PEM bundle of it. You can also enter the model name by hand.`
  return `${detail}\nYou can enter the model name by hand.`
}

export * as EnterpriseSetup from "./enterprise-setup"
