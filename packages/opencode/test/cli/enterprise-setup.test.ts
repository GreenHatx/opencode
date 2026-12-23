import { ConfigV1 } from "@opencode-ai/core/v1/config/config"
import { afterEach, describe, expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { ConfigParse } from "../../src/config/parse"
import { EnterpriseSetup } from "../../src/cli/enterprise-setup"

const roots: string[] = []
const tempFile = async (name: string) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "opencode-enterprise-setup-"))
  roots.push(root)
  return path.join(root, "nested", name)
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
})

describe("EnterpriseSetup.endpoints", () => {
  test("derives the chat base URL and model list from what the user typed", () => {
    const expected = { baseURL: "https://gw.internal.local/v1", models: "https://gw.internal.local/v1/models" }
    expect(EnterpriseSetup.endpoints("https://gw.internal.local/v1")).toEqual(expected)
    expect(EnterpriseSetup.endpoints(" https://gw.internal.local ")).toEqual(expected)
    expect(EnterpriseSetup.endpoints("https://gw.internal.local/api/v1/")).toEqual({
      baseURL: "https://gw.internal.local/api/v1",
      models: "https://gw.internal.local/api/v1/models",
    })
  })
})

describe("EnterpriseSetup.validateURL", () => {
  test("accepts internal gateways and explains every refusal", () => {
    expect(EnterpriseSetup.validateURL("https://llm-gateway.internal.local/v1")).toBeUndefined()
    expect(EnterpriseSetup.validateURL("")).toBe("Required")
    expect(EnterpriseSetup.validateURL("gateway")).toContain("full URL")
    expect(EnterpriseSetup.validateURL("ftp://gw.internal.local")).toContain("http://")
    expect(EnterpriseSetup.validateURL("https://api.openai.com/v1")).toContain("not allowed by your organization")
  })
})

describe("EnterpriseSetup config", () => {
  test("writes a config the loader's schema accepts and finds it afterwards", async () => {
    const file = await tempFile("opencode.json")
    expect(await EnterpriseSetup.existing([file])).toBeUndefined()

    await EnterpriseSetup.write(
      {
        baseURL: "https://gw.internal.local/v1",
        apiKey: "secret",
        model: "openai/glm-4.7-flash",
        models: [{ id: "openai/glm-4.7-flash", context: 131072 }, { id: "zeta" }],
        context: 16384,
      },
      file,
    )
    const text = await fs.readFile(file, "utf8")

    expect(await EnterpriseSetup.existing([file])).toEqual({
      file,
      baseURL: "https://gw.internal.local/v1",
      model: "kurumici/openai/glm-4.7-flash",
    })
    expect(JSON.parse(text)).toEqual({
      $schema: "https://schemas.internal.local/opencode/config.json",
      provider: {
        kurumici: {
          name: "Kurum Ici LLM",
          npm: "@ai-sdk/openai-compatible",
          options: { baseURL: "https://gw.internal.local/v1", apiKey: "secret" },
          // A reported window is kept; the others get the one the user confirmed.
          models: {
            "openai/glm-4.7-flash": { name: "openai/glm-4.7-flash", limit: { context: 131072, output: 8192 } },
            zeta: { name: "zeta", limit: { context: 16384, output: 4096 } },
          },
        },
      },
      model: "kurumici/openai/glm-4.7-flash",
      small_model: "kurumici/openai/glm-4.7-flash",
    })
    // Config loading decodes the file with this schema, so setup output must pass it unchanged.
    const decoded = ConfigParse.schema(ConfigV1.Info, ConfigParse.jsonc(text, file), file)
    expect(decoded.model).toBe("kurumici/openai/glm-4.7-flash")
  })

  test("edits an existing config in place and replaces a stale model list", async () => {
    const file = await tempFile("opencode.jsonc")
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(
      file,
      `{
  // keep me
  "theme": "nord",
  "model": "kurumici/old",
  "provider": { "kurumici": { "options": { "baseURL": "https://old.internal.local/v1", "apiKey": "old" }, "models": { "old": {} } } }
}
`,
    )

    await EnterpriseSetup.write(
      { baseURL: "https://gw.internal.local/v1", apiKey: "", model: "typed", models: [], context: 32768 },
      file,
    )
    const text = await fs.readFile(file, "utf8")
    const written = ConfigParse.jsonc(text, file) as Record<string, any>

    expect(text).toContain("// keep me")
    expect(written.theme).toBe("nord")
    expect(written.model).toBe("kurumici/typed")
    expect(written.provider.kurumici.options).toEqual({ baseURL: "https://gw.internal.local/v1" })
    expect(written.provider.kurumici.models).toEqual({
      typed: { name: "typed", limit: { context: 32768, output: 8192 } },
    })
  })
})

describe("EnterpriseSetup.existing", () => {
  const writeConfig = async (file: string, content: string) => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, content)
  }

  test("returns the first candidate that names a gateway, skipping unreadable and gateway-less files", async () => {
    const custom = await tempFile("custom.json")
    const jsonc = path.join(path.dirname(custom), "opencode.jsonc")
    const json = path.join(path.dirname(custom), "opencode.json")
    const missing = path.join(path.dirname(custom), "config.json")
    // The MSI seeds OPENCODE_CONFIG with the schema only; the gateway lives in a global file.
    await writeConfig(custom, `{ "$schema": "https://schemas.internal.local/opencode/config.json" }`)
    await writeConfig(jsonc, `{ "provider": { "kurumici": { "options": { "baseURL": 42 } } } }`)
    await writeConfig(
      json,
      `{
  // carried over from an earlier install
  "model": "kurumici/glm",
  "provider": { "kurumici": { "options": { "baseURL": "https://gw.internal.local/v1" } } },
}`,
    )

    expect(await EnterpriseSetup.existing([custom, jsonc, json, missing])).toEqual({
      file: json,
      baseURL: "https://gw.internal.local/v1",
      model: "kurumici/glm",
    })
    expect(await EnterpriseSetup.existing([custom, jsonc, missing])).toBeUndefined()
  })

  test("reports a config without a model", async () => {
    const file = await tempFile("opencode.json")
    await writeConfig(
      file,
      `{ "provider": { "kurumici": { "options": { "baseURL": "https://gw.internal.local/v1" } } } }`,
    )
    expect((await EnterpriseSetup.existing([file]))?.model).toBeUndefined()
  })
})

describe("EnterpriseSetup acknowledgements", () => {
  test("remembers each confirmed config file once, across calls", async () => {
    const marker = await tempFile("state/enterprise-setup.json")
    const first = path.join(path.dirname(marker), "..", "opencode.json")
    const second = path.join(path.dirname(marker), "..", "other.json")

    expect(await EnterpriseSetup.acknowledged(first, marker)).toBe(false)
    await EnterpriseSetup.acknowledge(first, marker)
    await EnterpriseSetup.acknowledge(first, marker)

    expect(await EnterpriseSetup.acknowledged(first, marker)).toBe(true)
    // A relative spelling of the same file counts as the same file.
    expect(await EnterpriseSetup.acknowledged(path.relative(process.cwd(), first), marker)).toBe(true)
    expect(await EnterpriseSetup.acknowledged(second, marker)).toBe(false)
    expect(JSON.parse(await fs.readFile(marker, "utf8")).acknowledged).toEqual([path.resolve(first)])
  })

  test("treats a damaged marker as nothing confirmed and repairs it", async () => {
    const marker = await tempFile("enterprise-setup.json")
    const file = path.join(path.dirname(marker), "opencode.json")
    await fs.mkdir(path.dirname(marker), { recursive: true })
    await fs.writeFile(marker, "{ not json")

    expect(await EnterpriseSetup.acknowledged(file, marker)).toBe(false)
    await EnterpriseSetup.acknowledge(file, marker)
    expect(await EnterpriseSetup.acknowledged(file, marker)).toBe(true)
  })
})

describe("EnterpriseSetup.validateContext", () => {
  test("accepts a token count and rejects anything else", () => {
    expect(EnterpriseSetup.validateContext(" 32768 ")).toBeUndefined()
    expect(EnterpriseSetup.validateContext("")).toContain("number of tokens")
    expect(EnterpriseSetup.validateContext("32k")).toContain("number of tokens")
    expect(EnterpriseSetup.validateContext("512")).toContain("number of tokens")
  })
})

describe("EnterpriseSetup.listModels", () => {
  test("lists the models the gateway offers to the given key", async () => {
    const seen: (string | null)[] = []
    const server = Bun.serve({
      port: 0,
      fetch: (request) => {
        seen.push(request.headers.get("authorization"))
        return Response.json({
          data: [
            { id: "zeta" },
            { id: "" },
            { object: "model" },
            { id: "openai/glm-4.7-flash", max_model_len: 131072 },
            { id: "lm", context_length: 8192.5 },
          ],
        })
      },
    })
    try {
      expect(await EnterpriseSetup.listModels(`http://127.0.0.1:${server.port}/v1/models`, "secret")).toEqual([
        { id: "lm" },
        { id: "openai/glm-4.7-flash", context: 131072 },
        { id: "zeta" },
      ])
      expect(seen).toEqual(["Bearer secret"])
    } finally {
      await server.stop(true)
    }
  })

  test("reports a gateway that refuses the key", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("no", { status: 401, statusText: "Unauthorized" }) })
    try {
      await expect(EnterpriseSetup.listModels(`http://127.0.0.1:${server.port}/v1/models`, "bad")).rejects.toThrow(
        "The gateway answered 401",
      )
    } finally {
      await server.stop(true)
    }
  })
})
